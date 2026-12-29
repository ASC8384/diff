import { onScopeDispose, ref, shallowRef } from 'vue'

// 每侧各自维护正在解码的图片，成功后才替换预览。切换标签页时一并释放。
export function useImageFile({ Image, URL } = globalThis) {
  const image = shallowRef(null)
  const error = ref('')
  let pending = null

  function cancelPending() {
    if (!pending) return
    pending.img.onload = pending.img.onerror = null
    URL.revokeObjectURL(pending.url)
    pending = null
  }

  function load(file) {
    if (!file) return
    cancelPending()
    error.value = ''
    if (!file.type.startsWith('image/')) {
      error.value = '请选择图片文件。'
      return
    }

    const img = new Image()
    const url = URL.createObjectURL(file)
    pending = { img, url }
    img.onload = () => {
      if (pending?.img !== img) return
      pending = null
      img.onload = img.onerror = null
      if (image.value) URL.revokeObjectURL(image.value.url)
      image.value = {
        img,
        url,
        name: file.name,
        width: img.naturalWidth,
        height: img.naturalHeight,
      }
    }
    img.onerror = () => {
      if (pending?.img !== img) return
      cancelPending()
      error.value = '图片加载失败，请检查文件格式或重新选择。'
    }
    img.src = url
  }

  onScopeDispose(() => {
    cancelPending()
    if (image.value) URL.revokeObjectURL(image.value.url)
  })
  return { image, error, load }
}
