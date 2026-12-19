import { copyFile, rename, rm } from 'node:fs/promises'

/**
 * 文件移动：生产容器里 /data（工作区）与 /media（媒体存储）分属不同挂载卷，
 * rename 跨卷抛 EXDEV，回退复制+删源。
 */
export async function moveFile(from: string, to: string): Promise<void> {
  await rm(to, { force: true })
  try {
    await rename(from, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    await copyFile(from, to)
    await rm(from, { force: true })
  }
}
