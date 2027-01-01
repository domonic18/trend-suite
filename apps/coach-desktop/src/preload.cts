import { contextBridge, ipcRenderer } from 'electron'
import type { StartupErrorView } from './startup.js'

export interface CoachDesktopBridge {
  getStartupError(): Promise<StartupErrorView>
  retry(): Promise<void>
  quit(): Promise<void>
  copyDiagnostics(): Promise<void>
  onStartupError(listener: (error: StartupErrorView) => void): () => void
}

const bridge: CoachDesktopBridge = {
  getStartupError: () => ipcRenderer.invoke('coach-desktop:startup-error'),
  retry: () => ipcRenderer.invoke('coach-desktop:retry'),
  quit: () => ipcRenderer.invoke('coach-desktop:quit'),
  copyDiagnostics: () => ipcRenderer.invoke('coach-desktop:copy-diagnostics'),
  onStartupError: (listener) => {
    const handler = (_event: unknown, error: StartupErrorView): void => listener(error)
    ipcRenderer.on('coach-desktop:startup-error', handler)
    return () => ipcRenderer.removeListener('coach-desktop:startup-error', handler)
  },
}

contextBridge.exposeInMainWorld('coachDesktop', bridge)
