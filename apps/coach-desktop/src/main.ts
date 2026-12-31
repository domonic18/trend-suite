import { app, BrowserWindow, clipboard, ipcMain, shell } from 'electron'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DshProcess } from './dsh.js'
import { syncProfileTemplate } from './profile.js'
import { desktopRuntime } from './runtime.js'
import { startupErrorView, type StartupErrorView } from './startup.js'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const runtime = desktopRuntime({
  appRoot,
  env: process.env,
  ...(app.isPackaged
    ? {
        packaged: {
          resourcesPath: process.resourcesPath,
          userData: app.getPath('userData'),
        },
      }
    : {}),
})
const dsh = new DshProcess(runtime)
let mainWindow: BrowserWindow | undefined
let errorWindow: BrowserWindow | undefined
let startPromise: Promise<void> | undefined
let quitting = false
let startupError: StartupErrorView = { diagnostic: '尚未产生启动诊断。' }

async function createStudentWindow(url: string): Promise<BrowserWindow> {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: '趋势伴学',
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f7f7f5',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
    },
  })
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith('https://')) void shell.openExternal(target)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, target) => {
    if (target !== url && !target.startsWith(`${new URL(url).origin}/`)) event.preventDefault()
  })
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false)
  })
  try {
    await window.loadURL(url)
    window.show()
    return window
  } catch (error) {
    window.destroy()
    throw error
  }
}

async function showStartupError(error: StartupErrorView): Promise<void> {
  startupError = error
  console.error(error.diagnostic)
  if (errorWindow !== undefined && !errorWindow.isDestroyed()) {
    errorWindow.webContents.send('coach-desktop:startup-error', startupError)
    errorWindow.show()
    errorWindow.focus()
    return
  }
  const window = new BrowserWindow({
    width: 880,
    height: 700,
    minWidth: 600,
    minHeight: 620,
    title: '趋势伴学 · 启动未完成',
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f5f5f1',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
      preload: resolve(appRoot, 'dist/preload.cjs'),
    },
  })
  errorWindow = window
  window.on('closed', () => {
    if (errorWindow === window) errorWindow = undefined
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false)
  })
  try {
    await window.loadFile(resolve(appRoot, 'assets/startup-error.html'))
    window.show()
  } catch (pageError) {
    console.error(startupErrorView(pageError, process.env.HOME).diagnostic)
  }
}

async function runStart(): Promise<void> {
  try {
    if (runtime.profileTemplate !== undefined) {
      await syncProfileTemplate(
        runtime.profileTemplate,
        resolve(runtime.home, 'profiles', runtime.profile),
      )
    }
    const url = await dsh.start()
    const window = await createStudentWindow(url)
    mainWindow = window
    window.on('closed', () => {
      if (mainWindow === window) mainWindow = undefined
    })
    errorWindow?.close()
  } catch (error) {
    await dsh.stop()
    await showStartupError(startupErrorView(error, process.env.HOME))
  }
}

function start(): Promise<void> {
  startPromise ??= runStart().finally(() => {
    startPromise = undefined
  })
  return startPromise
}

ipcMain.handle('coach-desktop:startup-error', () => startupError)
ipcMain.handle('coach-desktop:retry', () => start())
ipcMain.handle('coach-desktop:quit', () => app.quit())
ipcMain.handle('coach-desktop:copy-diagnostics', () => {
  clipboard.writeText(startupError.diagnostic)
})

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow === undefined) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
  void app.whenReady().then(start)
}

app.on('window-all-closed', () => app.quit())
app.on('before-quit', (event) => {
  if (quitting) return
  quitting = true
  event.preventDefault()
  void dsh.stop().finally(() => app.exit(0))
})
