import assert from 'node:assert/strict'
import test from 'node:test'
import { computeDiff } from '../src/utils/diff.js'
import { buildMerged, defaultChoices } from '../src/utils/merge.js'

test('全选任意一侧都能原样还原该侧，包括空文本、空行、混合行尾和未换行的末行', () => {
  const samples = [
    '', 'a', 'a\n', 'a\r\n', '\n', '\r\n', 'a\n\n', 'a\nb',
    'a\nb\n', 'a\r\nb\n', 'a\n  ', '中文\r\n\t',
  ]
  for (const left of samples) {
    for (const right of samples) {
      const { rows, hunks, stats } = computeDiff(left, right)
      const context = JSON.stringify({ left, right })
      const allLeft = Object.fromEntries(hunks.map((h) => [h.id, 'left']))
      assert.equal(stats.identical, left === right, context)
      assert.equal(buildMerged(rows, hunks, allLeft).text, left, context)
      assert.equal(buildMerged(rows, hunks, defaultChoices(hunks)).text, right, context)
    }
  }
})

test('忽略空白仍保留未换行的纯空白末行', () => {
  const right = 'new\r\n  \t'
  const { rows, hunks } = computeDiff('old', right, { ignoreWhitespace: true })
  const merged = buildMerged(rows, hunks)
  assert.equal(merged.text, right)
  assert.deepEqual(merged.lines.map((line) => line.text), ['new', '  \t'])
})

test('忽略大小写和空白时相同行采用右侧原文，差异行跟随选择', () => {
  const right = '  A    B\r\nnew\n\t'
  const { rows, hunks } = computeDiff('a b\nold\r\n   ', right, {
    ignoreCase: true,
    ignoreWhitespace: true,
  })
  assert.deepEqual(rows.map((row) => row.type), ['equal', 'modified', 'equal'])
  assert.equal(buildMerged(rows, hunks).text, right)
  assert.equal(buildMerged(rows, hunks, { 0: 'left' }).text, '  A    B\r\nold\r\n\t')
})

test('混选和弃用末块时保留最后一个输出行的原始行尾', () => {
  const { rows, hunks } = computeDiff('a\r\nkeep\nx\r\n', 'b\nkeep\ny')
  assert.equal(buildMerged(rows, hunks, { 0: 'left', 1: 'right' }).text, 'a\r\nkeep\ny')
  assert.equal(buildMerged(rows, hunks, { 0: 'right', 1: 'left' }).text, 'b\nkeep\nx\r\n')
  assert.equal(buildMerged(rows, hunks, { 0: 'none', 1: 'none' }).text, 'keep\n')
})

test('两者按块拼接，左块没有换行时只补块间分隔符', () => {
  const { rows, hunks } = computeDiff('a\r\nb', 'x\r\ny')
  const merged = buildMerged(rows, hunks, { 0: 'both' })
  assert.equal(merged.text, 'a\r\nb\r\nx\r\ny')
  assert.deepEqual(merged.lines, [
    { text: 'a', from: 'left' },
    { text: 'b', from: 'left' },
    { text: 'x', from: 'right' },
    { text: 'y', from: 'right' },
  ])
  assert.deepEqual(buildMerged(rows, hunks, { 0: 'none' }), { text: '', lines: [] })
})

test('超长行及编辑距离过大的行降级为整行高亮，不影响相邻短行或合并原文', () => {
  for (const [a, b] of [
    ['a'.repeat(20_000), 'b'],
    ['a '.repeat(400), 'b '.repeat(400)],
    ['中文 '.repeat(400), '英文 '.repeat(400)],
  ]) {
    const right = b + '\r\nhello new'
    const { rows, hunks, stats } = computeDiff(a + '\nhello old', right)
    assert.equal(stats.degraded, true)
    assert.deepEqual(rows[0].leftSegments, [{ value: a, type: 'removed' }])
    assert.deepEqual(rows[0].rightSegments, [{ value: b, type: 'added' }])
    assert.equal(rows[1].rightSegments[0].type, 'equal')
    assert.equal(buildMerged(rows, hunks).text, right)
  }
})
