// 文本面板用 v-show 保留状态，切到图片时窗口监听器仍在。
export function canUseShortcut(event, viewer) {
  if (
    !event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.defaultPrevented ||
    event.isComposing ||
    !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)
  ) {
    return false
  }
  if (
    event.target?.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName)
  ) {
    return false
  }
  return (
    !!viewer?.getClientRects().length &&
    !viewer.ownerDocument.querySelector('dialog[open]')
  )
}

// 未定位时，向上从最后一处开始，向下从第一处开始。
export function adjacentHunk(current, step, count) {
  if (!count) return -1
  if (current < 0) return step < 0 ? count - 1 : 0
  return (current + step + count) % count
}
