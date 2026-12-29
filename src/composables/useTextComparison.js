import { ref, shallowRef, computed, watch, onScopeDispose } from 'vue'
import { computeDiff } from '../utils/diff.js'
import { buildMerged, defaultChoices } from '../utils/merge.js'
import { buildPatch } from '../utils/patch.js'

export function useTextComparison(initial = {}, opts = {}) {
  const leftText = ref(initial.leftText ?? '')
  const rightText = ref(initial.rightText ?? '')
  const leftName = ref(initial.leftName ?? '')
  const rightName = ref(initial.rightName ?? '')
  const ignoreCase = ref(!!opts.ignoreCase)
  const ignoreWhitespace = ref(!!opts.ignoreWhitespace)
  const live = ref(!!opts.live)

  const canCompare = computed(() => !!(leftText.value || rightText.value))
  const result = shallowRef(null)
  const choices = ref({})
  const stale = ref(false)
  const compareError = ref('')
  let timer

  function compare() {
    clearTimeout(timer)
    stale.value = false
    compareError.value = ''
    if (!canCompare.value) return
    try {
      const next = computeDiff(leftText.value, rightText.value, {
        ignoreCase: ignoreCase.value,
        ignoreWhitespace: ignoreWhitespace.value,
      })
      choices.value = defaultChoices(next.hunks)
      result.value = next
    } catch {
      result.value = null
      choices.value = {}
      compareError.value = '对比失败，请缩小文本范围后重试。'
    }
  }

  // 输入变化时立即清除旧结果，只有重新计算需要防抖。
  // 同步监听也保证交换、写回后手动 compare() 能取消本轮的定时任务。
  watch(
    [leftText, rightText, leftName, rightName, ignoreCase, ignoreWhitespace],
    () => {
      clearTimeout(timer)
      stale.value = canCompare.value && (stale.value || !!result.value)
      result.value = null
      choices.value = {}
      compareError.value = ''
      if (live.value && canCompare.value) timer = setTimeout(compare, 300)
    },
    { flush: 'sync' }
  )
  watch(
    live,
    (on) => {
      clearTimeout(timer)
      if (on && !result.value) compare()
    },
    { flush: 'sync' }
  )
  onScopeDispose(() => clearTimeout(timer))

  function swap() {
    const refresh = !!result.value || live.value
    ;[leftText.value, rightText.value] = [rightText.value, leftText.value]
    ;[leftName.value, rightName.value] = [rightName.value, leftName.value]
    if (refresh) compare()
  }

  const merged = computed(() => {
    if (!result.value || result.value.stats.identical) return null
    return buildMerged(result.value.rows, result.value.hunks, choices.value)
  })

  function applyMerged() {
    if (!merged.value) return
    rightText.value = merged.value.text
    compare()
  }

  // 仅补丁视图、复制或下载会读取该值。生成失败仍可查看普通差异和合并。
  const patch = computed(() => {
    if (!result.value || result.value.stats.identical) return null
    try {
      // 上传的两份文件常有不同的版本后缀，补丁应修改原文件。
      const target = leftName.value || rightName.value
      return buildPatch(leftText.value, rightText.value, {
        oldName: target,
        newName: target,
        rawChanges: result.value.rawChanges,
      })
    } catch {
      return null
    }
  })

  return {
    leftText, rightText, leftName, rightName, ignoreCase, ignoreWhitespace, live,
    canCompare, result, choices, stale, compareError, merged, patch,
    compare, swap, applyMerged,
  }
}
