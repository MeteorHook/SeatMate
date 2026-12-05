import { invoke } from '@tauri-apps/api/core'
import { downloadDir } from '@tauri-apps/api/path'
import { openPath } from '@tauri-apps/plugin-opener'

/** 打开下载文件夹并选中指定文件；非 Tauri 环境直接跳过。返回是否成功 */
export async function openDownloadsFolder(fileName?: string): Promise<boolean> {
  if (!('__TAURI_INTERNALS__' in window)) return true
  try {
    if (fileName) {
      // Rust 端在下载目录查找实际文件（含 (1) 等后缀）并选中
      const found = await invoke<boolean>('reveal_downloaded_file', { fileName })
      if (found) return true
    }
    await openPath(await downloadDir())
    return true
  } catch (error) {
    console.error('打开下载文件夹失败：', error)
    return false
  }
}
