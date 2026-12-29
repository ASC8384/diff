import test from 'node:test'
import assert from 'node:assert/strict'
import { adjacentHunk, canUseShortcut } from '../src/utils/shortcuts.js'

const viewer = {
  getClientRects: () => [{}],
  ownerDocument: { querySelector: () => null },
}
const event = { key: 'ArrowLeft', altKey: true, target: { tagName: 'BUTTON' } }

test('快捷键不拦截输入、组合键或已处理的按键', () => {
  assert.equal(canUseShortcut(event, viewer), true)
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
    assert.equal(canUseShortcut({ ...event, target: { tagName } }, viewer), false)
  }
  for (const change of [
    { target: { isContentEditable: true } },
    { altKey: false },
    { ctrlKey: true },
    { shiftKey: true },
    { metaKey: true },
    { isComposing: true },
    { defaultPrevented: true },
    { key: 'Enter' },
  ]) {
    assert.equal(canUseShortcut({ ...event, ...change }, viewer), false)
  }
})

test('切换到图片或打开帮助时，快捷键不能改变合并选项', () => {
  assert.equal(canUseShortcut(event, null), false)
  assert.equal(canUseShortcut(event, { ...viewer, getClientRects: () => [] }), false)
  const ownerDocument = { querySelector: (selector) => selector === 'dialog[open]' }
  assert.equal(canUseShortcut(event, { ...viewer, ownerDocument }), false)
})

test('差异跳转从首尾开始并循环', () => {
  assert.equal(adjacentHunk(-1, -1, 3), 2)
  assert.equal(adjacentHunk(-1, 1, 3), 0)
  assert.equal(adjacentHunk(0, -1, 3), 2)
  assert.equal(adjacentHunk(2, 1, 3), 0)
  assert.equal(adjacentHunk(0, 1, 1), 0)
  assert.equal(adjacentHunk(-1, -1, 0), -1)
})
