/**
 * localStorage 读写封装。
 *
 * 隐私模式、配额超限或被禁用时返回失败，交由调用方提示。
 * value 统一 JSON 序列化。
 */

const PREFIX = 'diff-checker:'

export function load(key, fallback = null) {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    if (raw === null) return fallback
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
    return true
  } catch {
    // 配额超限 / 隐私模式：放弃持久化，不抛出
    return false
  }
}

export function remove(key) {
  try {
    localStorage.removeItem(PREFIX + key)
    return true
  } catch {
    return false
  }
}

const SNAPSHOT = 'text-snapshot'
const LEGACY_KEYS = ['text-left', 'text-right', 'text-names']

export function loadTextSnapshot() {
  const snapshot = load(SNAPSHOT)
  if (snapshot !== null) {
    const valid = ['leftText', 'rightText', 'leftName', 'rightName'].every(
      (key) => typeof snapshot[key] === 'string'
    )
    return valid ? snapshot : null
  }

  // 兼容 v1.4.0 及以前的保存格式，下一次成功写入后再移除旧键。
  const names = load('text-names')
  const stringOrEmpty = (value) => typeof value === 'string' ? value : ''
  return {
    leftText: stringOrEmpty(load('text-left')),
    rightText: stringOrEmpty(load('text-right')),
    leftName: stringOrEmpty(names?.left),
    rightName: stringOrEmpty(names?.right),
  }
}

// 文本与文件名只能整体替换。超配额时保留上次成功保存的完整版本。
export function saveTextSnapshot(snapshot) {
  // 即使空间已满，清空两栏也无需写入新数据。
  if (!snapshot.leftText && !snapshot.rightText && !snapshot.leftName && !snapshot.rightName) {
    return [...LEGACY_KEYS, SNAPSHOT].map(remove).every(Boolean)
  }
  if (!save(SNAPSHOT, snapshot)) return false
  for (const key of LEGACY_KEYS) remove(key)
  return true
}
