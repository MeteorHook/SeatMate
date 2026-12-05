import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** 与 localStorage 双向同步的响应式引用，数据始终只留在当前浏览器 */
export function useLocalStorage<T>(
  key: string,
  initialValue: T,
  normalize?: (value: T) => T,
): Ref<T> {
  const read = (): T => {
    try {
      const raw = window.localStorage.getItem(key)
      const value = raw === null ? clone(initialValue) : (JSON.parse(raw) as T)
      return normalize ? normalize(value) : value
    } catch {
      return clone(initialValue)
    }
  }

  const stored = ref<T>(read()) as Ref<T>
  let applyingRemote = false
  // 连续操作时合并写入，避免每次拖动/输入都同步序列化整个状态
  let saveTimer: ReturnType<typeof setTimeout> | undefined

  const flushSave = () => {
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer)
      saveTimer = undefined
    }
    if (applyingRemote) return
    try {
      window.localStorage.setItem(key, JSON.stringify(stored.value))
    } catch {
      // 隐私模式或超出配额时静默失败，不影响页面正常使用
    }
  }

  watch(
    stored,
    () => {
      // 来自其它标签页的更新不再写回，避免标签间来回触发
      if (applyingRemote) return
      if (saveTimer !== undefined) clearTimeout(saveTimer)
      saveTimer = setTimeout(flushSave, 300)
    },
    { deep: true },
  )

  function onStorage(event: StorageEvent) {
    if (event.key !== key) return
    let next: T
    if (event.newValue === null) {
      next = clone(initialValue)
    } else {
      try {
        next = JSON.parse(event.newValue) as T
      } catch {
        return
      }
    }
    applyingRemote = true
    try {
      stored.value = normalize ? normalize(next) : next
    } finally {
      applyingRemote = false
    }
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', onStorage)
    // 关闭/刷新前把防抖中的改动立即落盘
    window.addEventListener('pagehide', flushSave)
    if (getCurrentScope()) {
      onScopeDispose(() => {
        flushSave()
        window.removeEventListener('storage', onStorage)
        window.removeEventListener('pagehide', flushSave)
      })
    }
  }

  return stored
}
