import test from 'node:test'
import assert from 'node:assert/strict'
import { useFileInput } from '../src/composables/useFileInput.js'

const small = { name: 'small.txt', size: 42 }
const large = { name: 'large.txt', size: 8 * 1024 * 1024 }

function setup(t) {
  const events = []
  const readers = []
  const previous = globalThis.FileReader
  globalThis.FileReader = class {
    readAsText(file) {
      this.result = file.name + ' 内容'
      readers.push(this)
    }
    abort() {
      this.aborted = true
    }
  }
  t.after(() => {
    if (previous === undefined) delete globalThis.FileReader
    else globalThis.FileReader = previous
  })
  const input = useFileInput({ maxSizeMB: 5 }, (...event) => events.push(event))
  return { input, readers, events }
}

test('连续换文件时取消旧读取，即使它最后完成也不会覆盖新文件', (t) => {
  const { input, readers, events } = setup(t)
  input.readFile(small)
  input.readFile({ name: 'new.txt', size: 35 })
  assert.equal(readers[0].aborted, true)
  readers[1].onload()
  readers[0].onload()
  readers[0].onerror()
  assert.deepEqual(events, [
    ['update:modelValue', 'new.txt 内容'],
    ['file-name', 'new.txt'],
  ])
  assert.equal(input.error.value, '')
})

test('清空、手动编辑和父组件取消都能使旧回调失效', (t) => {
  const { input, readers, events } = setup(t)
  input.readFile(small)
  input.clear()
  readers[0].onload()
  input.readFile(small)
  input.onInput({ target: { value: '输入的内容' } })
  readers[1].onload()
  input.readFile(small)
  input.cancelLoad()
  readers[2].onload()
  assert.ok(readers.every((reader) => reader.aborted))
  assert.deepEqual(events, [
    ['update:modelValue', ''],
    ['file-name', ''],
    ['update:modelValue', '输入的内容'],
  ])
})

test('超限文件等待确认期间不能回填旧读取或用无效上限绕过确认', (t) => {
  const { input, readers, events } = setup(t)
  input.readFile(small)
  input.readFile(large)
  readers[0].onload()
  for (const value of ['', 0, -1, 0.5, Infinity, NaN]) {
    input.limitDraft.value = value
    input.applyLimit()
    assert.equal(input.pending.value, large)
    assert.ok(input.error.value)
  }
  assert.deepEqual(events, [])
  assert.equal(readers.length, 1)
  input.limitDraft.value = 8
  input.applyLimit()
  assert.equal(input.error.value, '')
  assert.equal(input.pending.value, null)
  assert.equal(readers.length, 2)
  assert.deepEqual(events, [['update:maxSizeMB', 8]])
})

test('超限后仍可明确确认载入，取消后不能再确认', (t) => {
  const { input, readers } = setup(t)
  input.readFile(large)
  input.cancelLoad()
  input.confirmPending()
  assert.equal(readers.length, 0)
  input.readFile(large)
  input.confirmPending()
  assert.equal(readers.length, 1)
  assert.equal(input.pending.value, null)
})

test('读取失败保留原输入，并在下次读取时清除提示', (t) => {
  const { input, readers, events } = setup(t)
  input.readFile(small)
  readers[0].onerror()
  assert.deepEqual(events, [])
  assert.match(input.error.value, /small\.txt/)
  input.readFile(small)
  assert.equal(input.error.value, '')
})
