import test from 'node:test'
import assert from 'node:assert/strict'
import { applyPatch, parsePatch } from 'diff'
import { buildPatch, parsePatchLines } from '../src/utils/patch.js'
import { computeDiff } from '../src/utils/diff.js'

test('15 万行纯新增和删除可以对比、生成完整补丁，不超过调用栈限制', () => {
  const large = '1\n'.repeat(150000)
  for (const [left, right, header, sign] of [
    ['', large, '@@ -0,0 +1,150000 @@', '+'],
    [large, '', '@@ -1,150000 +0,0 @@', '-'],
  ]) {
    const { rawChanges, rows, stats } = computeDiff(left, right)
    assert.equal(rows.length, 150000)
    assert.equal(stats.degraded, true)
    const patch = buildPatch(left, right, { rawChanges })
    assert.ok(patch.endsWith(header + '\n' + (sign + '1\n').repeat(150000)))
  }
})

test('补丁按原文输出，含忽略项、CRLF、空文件和缺末尾换行的情况', () => {
  for (const [left, right] of [
    ['A\nx\n', 'a\ny\n'], ['x  y\nx', 'x y\ny'],
    ['a\r\n', 'b\r\n'], ['abc', 'abc\n'], ['aaa', 'bbb'], ['abc\n', ''], ['', 'abc'],
  ]) {
    const { rawChanges } = computeDiff(left, right, { ignoreCase: true, ignoreWhitespace: true })
    assert.equal(rawChanges, null)
    const patch = buildPatch(left, right, { rawChanges })
    assert.equal(applyPatch(left, patch), right)
  }
})

test('相邻补丁块按上下文长度合并，分开时保留正确行号', () => {
  const left = 'old\n' + 'same\n'.repeat(6) + 'delete\n'
  const right = 'new\nmore\n' + 'same\n'.repeat(6)
  for (const context of [0, 1, 2, 3]) {
    const patch = buildPatch(left, right, {}, context)
    assert.equal(parsePatch(patch)[0].hunks.length, context < 3 ? 2 : 1)
    assert.equal(applyPatch(left, patch), right)
  }
})

test('变更正文以加减号开头时仍能正确识别行类型', () => {
  const lines = parsePatchLines(buildPatch('--old\n', '++new\n'))
  assert.equal(lines.find((l) => l.value === '---old').type, 'removed')
  assert.equal(lines.find((l) => l.value === '+++new').type, 'added')
  assert.equal(lines.find((l) => l.value === '+++ modified').type, 'meta')
})

test('文件名里的制表符和换行不会拆坏补丁头', () => {
  const name = '版本\t"1"\n.txt'
  const patch = buildPatch('a', 'b', { oldName: name, newName: name })
  assert.deepEqual(patch.split('\n').slice(1, 3), [
    '--- ' + JSON.stringify(name), '+++ ' + JSON.stringify(name),
  ])
})
