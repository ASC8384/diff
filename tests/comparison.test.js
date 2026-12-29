import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope } from 'vue'
import { useTextComparison } from '../src/composables/useTextComparison.js'

function setup(t, live = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const scope = effectScope()
  t.after(() => scope.stop())
  const state = scope.run(() => useTextComparison({ leftText: 'A', rightText: 'B' }, { live }))
  state.compare()
  return state
}

test('手动模式编辑后立即丢弃旧补丁与合并结果，延迟到达的写回也不会覆盖新输入', (t) => {
  const s = setup(t)
  assert.match(s.patch.value, /^\+B$/m)
  assert.equal(s.merged.value.text, 'B')
  s.rightText.value = 'C'
  assert.equal(s.stale.value, true)
  assert.equal(s.result.value, null)
  assert.equal(s.patch.value, null)
  assert.equal(s.merged.value, null)
  s.applyMerged()
  assert.equal(s.rightText.value, 'C')
  s.compare()
  assert.equal(s.stale.value, false)
  assert.match(s.patch.value, /^\+C$/m)
  assert.equal(s.merged.value.text, 'C')
})

test('文件名、忽略选项变化及两侧清空后不保留旧结果', (t) => {
  const s = setup(t)
  for (const [field, value] of [
    ['leftName', 'a.txt'], ['rightName', 'b.txt'],
    ['ignoreCase', true], ['ignoreWhitespace', true],
  ]) {
    s[field].value = value
    assert.equal(s.patch.value, null)
    assert.equal(s.merged.value, null)
    s.compare()
  }
  assert.match(s.patch.value, /--- a\.txt\n\+\+\+ a\.txt/)
  s.swap()
  assert.match(s.patch.value, /--- b\.txt\n\+\+\+ b\.txt/)
  s.leftText.value = s.rightText.value = ''
  assert.equal(s.canCompare.value, false)
  assert.equal(s.stale.value, false)
  assert.equal(s.result.value, null)
})

test('实时模式等待期间无法写回，最后一次编辑 300 毫秒后才重新对比', (t) => {
  const s = setup(t, true)
  s.rightText.value = 'C'
  t.mock.timers.tick(250)
  s.rightText.value = 'D'
  s.applyMerged()
  t.mock.timers.tick(299)
  assert.equal(s.merged.value, null)
  t.mock.timers.tick(1)
  assert.equal(s.merged.value.text, 'D')
  s.rightText.value = 'E'
  s.live.value = false
  t.mock.timers.tick(300)
  assert.equal(s.result.value, null)
  s.live.value = true
  assert.equal(s.merged.value.text, 'E')
})

test('实时模式交换、写回时只计算一次，后续选边不会被重置', (t) => {
  const s = setup(t, true)
  s.swap()
  assert.equal(s.merged.value.text, 'A')
  s.choices.value = { 0: 'both' }
  t.mock.timers.tick(300)
  assert.equal(s.merged.value.text, 'B\nA')
  s.applyMerged()
  assert.equal(s.rightText.value, 'B\nA')
  s.choices.value = { 0: 'left' }
  t.mock.timers.tick(300)
  assert.equal(s.merged.value.text, 'B')
  s.applyMerged()
  assert.equal(s.result.value.stats.identical, true)
})

test('只差末尾换行时选左写回，差异可消除', (t) => {
  const s = setup(t)
  s.leftText.value = 'abc\r\n'
  s.rightText.value = 'abc'
  s.compare()
  s.choices.value = { 0: 'left' }
  s.applyMerged()
  assert.equal(s.rightText.value, 'abc\r\n')
  assert.equal(s.result.value.stats.identical, true)
})
