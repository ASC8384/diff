import { ref, shallowRef } from 'vue'

const MB = 1024 * 1024

// 每个输入栏单独管理文件读取和超限确认，只有最后一次读取可以回填。
export function useFileInput(props, emit) {
  const pending = shallowRef(null)
  const limitDraft = ref(props.maxSizeMB)
  const error = ref('')
  let activeReader = null

  function cancelLoad() {
    const reader = activeReader
    activeReader = null
    reader?.abort()
    pending.value = null
    error.value = ''
  }

  function doRead(file) {
    const reader = new FileReader()
    activeReader = reader
    reader.onload = () => {
      if (activeReader !== reader) return
      activeReader = null
      emit('update:modelValue', String(reader.result ?? ''))
      emit('file-name', file.name)
    }
    function fail() {
      if (activeReader !== reader) return
      activeReader = null
      error.value = `无法读取「${file.name}」，请重新选择文件。`
    }
    reader.onerror = fail
    try {
      reader.readAsText(file)
    } catch {
      fail()
    }
  }

  function readFile(file) {
    if (!file) return
    cancelLoad()
    if (props.maxSizeMB > 0 && file.size > props.maxSizeMB * MB) {
      pending.value = file
      limitDraft.value = props.maxSizeMB
      return
    }
    doRead(file)
  }

  function confirmPending() {
    const file = pending.value
    if (!file) return
    pending.value = null
    error.value = ''
    doRead(file)
  }

  function applyLimit() {
    const next = Number(limitDraft.value)
    if (!Number.isSafeInteger(next) || next < 1) {
      error.value = '文件上限请填写正整数，单位为 MB。'
      return
    }
    error.value = ''
    emit('update:maxSizeMB', next)
    if (pending.value && pending.value.size <= next * MB) confirmPending()
  }

  function onInput(e) {
    cancelLoad()
    emit('update:modelValue', e.target.value)
  }

  function clear() {
    cancelLoad()
    emit('update:modelValue', '')
    emit('file-name', '')
  }

  return {
    pending, limitDraft, error, readFile, confirmPending, applyLimit,
    cancelLoad, onInput, clear,
  }
}
