import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope } from 'vue'
import { useImageFile } from '../src/composables/useImageFile.js'
import { markDifferences } from '../src/utils/image.js'

test('仅透明度改变的黑色像素也要标记，保留原有颜色差异阈值', () => {
  const left = new Uint8ClampedArray([
    0, 0, 0, 0,
    0, 0, 0, 255,
    0, 0, 0, 255,
    0, 0, 0, 255,
  ])
  const right = new Uint8ClampedArray([
    0, 0, 0, 255,
    0, 0, 0, 128,
    30, 0, 0, 255,
    31, 0, 0, 255,
  ])
  const mark = [255, 0, 128]
  markDifferences(left, right, mark)
  assert.deepEqual([...left], [
    ...mark, 255,
    ...mark, 255,
    200, 200, 200, 255,
    ...mark, 255,
  ])
})

function setup(t) {
  const images = []
  const revoked = []
  const scope = effectScope()
  t.after(() => scope.stop())
  const slot = scope.run(() => useImageFile({
    Image: class {
      constructor() { images.push(this) }
    },
    URL: {
      createObjectURL: (file) => 'blob:' + file.name,
      revokeObjectURL: (url) => revoked.push(url),
    },
  }))
  function select(name) {
    slot.load({ name, type: 'image/png' })
    return images.at(-1)
  }
  return { ...slot, scope, revoked, select }
}

test('同侧连续换图，过期回调不会覆盖新图片或报错', (t) => {
  const { select, image, error, revoked } = setup(t)
  const { onload, onerror } = select('first')
  select('second').onload()
  onload()
  onerror()
  assert.equal(image.value.name, 'second')
  assert.equal(error.value, '')
  assert.deepEqual(revoked, ['blob:first'])
})

test('换图失败保留当前预览，成功后再释放旧图', (t) => {
  const { select, image, error, revoked } = setup(t)
  select('first').onload()
  select('broken').onerror()
  assert.equal(image.value.name, 'first')
  assert.ok(error.value)
  assert.deepEqual(revoked, ['blob:broken'])
  select('second').onload()
  assert.equal(image.value.name, 'second')
  assert.equal(error.value, '')
  assert.deepEqual(revoked, ['blob:broken', 'blob:first'])
})

test('卸载组件时释放预览和待加载的 URL，之后完成的回调失效', (t) => {
  const { select, scope, image, revoked } = setup(t)
  select('first').onload()
  const { onload } = select('pending')
  scope.stop()
  onload()
  assert.notEqual(image.value?.name, 'pending')
  assert.deepEqual(revoked.sort(), ['blob:first', 'blob:pending'])
})
