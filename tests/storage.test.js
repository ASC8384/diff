import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTextSnapshot, saveTextSnapshot, save } from '../src/utils/storage.js'

const old = { leftText: '旧左', rightText: '旧右', leftName: 'oldL', rightName: 'oldR' }
const next = { leftText: '新左', rightText: '新右', leftName: 'newL', rightName: 'newR' }

function setup(t) {
  const data = new Map()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, val) => data.set(key, val),
    removeItem: (key) => data.delete(key),
  }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  })
  return { data, storage }
}

test('整批保存，配额不足时只能恢复上一次的完整文本和文件名', (t) => {
  const { data, storage } = setup(t)
  assert.equal(saveTextSnapshot(old), true)
  assert.equal(data.size, 1)
  storage.setItem = () => { throw new Error('quota') }
  assert.equal(saveTextSnapshot(next), false)
  assert.deepEqual(loadTextSnapshot(), old)
})

test('升级可读取旧版三个键，写入成功后才清理旧数据', (t) => {
  const { data, storage } = setup(t)
  save('text-left', old.leftText)
  save('text-right', old.rightText)
  save('text-names', { left: old.leftName, right: old.rightName })
  assert.deepEqual(loadTextSnapshot(), old)
  const write = storage.setItem
  storage.setItem = () => { throw new Error('quota') }
  assert.equal(saveTextSnapshot(next), false)
  assert.deepEqual(loadTextSnapshot(), old)
  storage.setItem = write
  assert.equal(saveTextSnapshot(next), true)
  assert.deepEqual(loadTextSnapshot(), next)
  assert.equal(data.size, 1)
})

test('无效快照不会恢复一半数据', (t) => {
  setup(t)
  save('text-snapshot', { leftText: '不完整的内容' })
  assert.equal(loadTextSnapshot(), null)
})

test('存储已满时清空两栏可以移除本地文本和文件名', (t) => {
  const { data, storage } = setup(t)
  saveTextSnapshot(old)
  storage.setItem = () => { throw new Error('quota') }
  const empty = { leftText: '', rightText: '', leftName: '', rightName: '' }
  assert.equal(saveTextSnapshot(empty), true)
  assert.equal(data.size, 0)
  assert.deepEqual(loadTextSnapshot(), empty)
})
