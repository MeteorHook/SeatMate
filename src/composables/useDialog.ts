import { reactive } from 'vue'
import { openDownloadsFolder } from '../utils/system'

export type DialogKind = 'alert' | 'confirm' | 'prompt' | 'choices'

export interface DialogChoice {
  label: string
  value: string
}

export interface DialogRequest {
  kind: DialogKind
  title: string
  message: string
  icon: string
  defaultValue?: string
  openDownloads?: boolean
  downloadFileName?: string
  choices?: DialogChoice[]
  resolve: (value: string | boolean | null) => void
}

const state = reactive<{ current: DialogRequest | null }>({ current: null })
let mounted = false

/** AppDialog 挂载后使用应用内弹窗；未挂载时（如测试环境）回退到原生弹窗 */
export function setDialogMounted(value: boolean) {
  mounted = value
}

export const dialogState = state

function ask(
  kind: DialogKind,
  title: string,
  message: string,
  icon: string,
  defaultValue?: string,
  openDownloads = false,
  downloadFileName?: string,
  choices?: DialogChoice[],
): Promise<string | boolean | null> {
  if (!mounted) {
    if (kind === 'prompt') return Promise.resolve(window.prompt(message, defaultValue))
    if (kind === 'confirm') return Promise.resolve(window.confirm(message))
    if (kind === 'choices') return Promise.resolve(null)
    window.alert(message)
    if (openDownloads) void openDownloadsFolder(downloadFileName)
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    state.current = {
      kind,
      title,
      message,
      icon,
      defaultValue,
      openDownloads,
      downloadFileName,
      choices,
      resolve,
    }
  })
}

export function alertDialog(title: string, message: string, icon = 'ℹ️'): Promise<void> {
  return ask('alert', title, message, icon).then(() => undefined)
}

/** 下载完成弹窗：关闭后打开下载文件夹并选中文件 */
export function downloadDialog(
  title: string,
  message: string,
  fileName: string,
  icon = '⬇️',
): Promise<void> {
  return ask('alert', title, message, icon, undefined, true, fileName).then(() => undefined)
}

export function confirmDialog(title: string, message: string, icon = '❓'): Promise<boolean> {
  return ask('confirm', title, message, icon) as Promise<boolean>
}

export function promptDialog(
  title: string,
  message: string,
  defaultValue = '',
  icon = '✏️',
): Promise<string | null> {
  return ask('prompt', title, message, icon, defaultValue) as Promise<string | null>
}

/** 多选项弹窗：返回选中项的 value，关闭/取消返回 null */
export function choicesDialog(
  title: string,
  message: string,
  choices: DialogChoice[],
  icon = '❓',
): Promise<string | null> {
  return ask('choices', title, message, icon, undefined, false, undefined, choices) as Promise<string | null>
}

export function closeDialog(value: string | boolean | null) {
  const current = state.current
  state.current = null
  current?.resolve(value)
}
