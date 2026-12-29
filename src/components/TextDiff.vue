<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import DiffInput from './DiffInput.vue'
import DiffViewer from './DiffViewer.vue'
import MergePanel from './MergePanel.vue'
import { useTextComparison } from '../composables/useTextComparison.js'
import { parsePatchLines } from '../utils/patch.js'
import { defaultChoices, countChoices } from '../utils/merge.js'
import { load, save, loadTextSnapshot, saveTextSnapshot } from '../utils/storage.js'
import 'highlight.js/styles/github.css'

const OPTS_KEY = 'text-opts'
const opts = load(OPTS_KEY) ?? {}
const mode = ref(['split', 'inline', 'patch'].includes(opts.mode) ? opts.mode : 'split')
const highlight = ref(opts.highlight !== false)
const picking = ref(!!opts.picking)
const maxSizeMB = ref(Number.isFinite(opts.maxSizeMB) && opts.maxSizeMB > 0 ? opts.maxSizeMB : 5)
const leftInput = ref(null)
const rightInput = ref(null)
const viewerRef = ref(null)

const {
  leftText, rightText, leftName, rightName, ignoreCase, ignoreWhitespace, live,
  canCompare, result, choices, stale, compareError, merged, patch,
  compare, swap: swapTexts, applyMerged: writeMerged,
} = useTextComparison(loadTextSnapshot() ?? {}, opts)

const stats = computed(() => result.value?.stats)
const hasChanges = computed(() => !!stats.value && !stats.value.identical)
const patchLines = computed(() =>
  mode.value === 'patch' && patch.value ? parsePatchLines(patch.value) : []
)
const patchFailed = computed(() => mode.value === 'patch' && hasChanges.value && !patch.value)

function swap() {
  leftInput.value?.cancelLoad()
  rightInput.value?.cancelLoad()
  swapTexts()
}

function applyMerged() {
  if (!merged.value) return
  rightInput.value?.cancelLoad()
  writeMerged()
}

/* ---------- 挑选合并 ---------- */
function choose(hunkId, kind) {
  choices.value = { ...choices.value, [hunkId]: kind }
}

// 批量：全部用左侧 / 全部用右侧
function chooseAll(kind) {
  const next = {}
  for (const h of result.value?.hunks ?? []) next[h.id] = kind
  choices.value = next
}

function resetChoices() {
  choices.value = defaultChoices(result.value?.hunks)
}

const mergeCounts = computed(() => countChoices(result.value?.hunks, choices.value))

/* ---------- 导出 ---------- */
const copied = ref(false)
const mergeCopied = ref(false)
const exporting = ref(false)
const actionError = ref('')
const patchError = '补丁生成失败，请缩小文本范围后重试。'
let copyTimer
watch(result, () => {
  copied.value = mergeCopied.value = false
  actionError.value = ''
})
watch(choices, () => { mergeCopied.value = false })

async function copyText(text, flag) {
  const current = result.value
  const selection = choices.value
  actionError.value = ''
  try {
    await navigator.clipboard.writeText(text)
    if (current !== result.value || (flag === mergeCopied && selection !== choices.value)) return
    clearTimeout(copyTimer)
    copied.value = mergeCopied.value = false
    flag.value = true
    copyTimer = setTimeout(() => (flag.value = false), 1600)
  } catch {
    if (current === result.value) actionError.value = '复制失败，请允许访问剪贴板或使用下载功能。'
  }
}

function downloadText(text, type, filename) {
  actionError.value = ''
  const url = URL.createObjectURL(new Blob([text], { type }))
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}

function copyMerged() {
  if (merged.value) copyText(merged.value.text, mergeCopied)
}

function downloadMerged() {
  if (merged.value) downloadText(merged.value.text, 'text/plain;charset=utf-8', 'merged.txt')
}

function downloadPatch() {
  if (!hasChanges.value) return
  if (patch.value) downloadText(patch.value, 'text/x-patch', 'changes.patch')
  else actionError.value = patchError
}

function copyPatch() {
  if (!hasChanges.value) return
  if (patch.value) copyText(patch.value, copied)
  else actionError.value = patchError
}

async function exportImage() {
  const node = viewerRef.value?.$el
  if (!node || !hasChanges.value || patchFailed.value) return
  const current = result.value
  actionError.value = ''
  exporting.value = true
  try {
    const { toPng } = await import('html-to-image')
    const bg = getComputedStyle(document.body).backgroundColor
    const dataUrl = await toPng(node, {
      backgroundColor: bg,
      pixelRatio: 2,
      // 选取条等交互元素不进导出图。注意无值属性的 dataset 取到空串（falsy），
      // 故按「属性是否存在」判断而非取值。
      filter: (n) => !(n.dataset && 'exportIgnore' in n.dataset),
    })
    if (current !== result.value) return
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = 'diff.png'
    a.click()
  } catch {
    if (current === result.value) actionError.value = '导出图片失败，请减少显示的行数后重试。'
  } finally {
    exporting.value = false
  }
}

/* ---------- 本地持久化 ---------- */
const saveFailed = ref(false)
let saveTimer = null

function persistTexts() {
  if (saveTimer === null) return
  clearTimeout(saveTimer)
  saveTimer = null
  saveFailed.value = !saveTextSnapshot({
    leftText: leftText.value,
    rightText: rightText.value,
    leftName: leftName.value,
    rightName: rightName.value,
  })
}

watch([leftText, rightText, leftName, rightName], () => {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(persistTexts, 300)
  if (!canCompare.value) persistTexts()
})

// 选项/视图即时写入
watch(
  [mode, ignoreCase, ignoreWhitespace, highlight, live, picking, maxSizeMB],
  () => {
    save(OPTS_KEY, {
      mode: mode.value,
      ignoreCase: ignoreCase.value,
      ignoreWhitespace: ignoreWhitespace.value,
      highlight: highlight.value,
      live: live.value,
      picking: picking.value,
      maxSizeMB: maxSizeMB.value,
    })
  }
)

onMounted(() => {
  window.addEventListener('pagehide', persistTexts)
  if (canCompare.value) compare()
})

onBeforeUnmount(() => {
  window.removeEventListener('pagehide', persistTexts)
  persistTexts()
  clearTimeout(copyTimer)
})
</script>

<template>
  <section>
    <div class="inputs">
      <DiffInput
        ref="leftInput"
        v-model="leftText"
        label="原始内容"
        :max-size-m-b="maxSizeMB"
        @update:max-size-m-b="maxSizeMB = $event"
        @file-name="leftName = $event"
      />
      <DiffInput
        ref="rightInput"
        v-model="rightText"
        label="修改后内容"
        :max-size-m-b="maxSizeMB"
        @update:max-size-m-b="maxSizeMB = $event"
        @file-name="rightName = $event"
      />
    </div>

    <div class="toolbar">
      <div class="toolbar__group">
        <button
          class="btn btn--primary"
          :disabled="!canCompare || live"
          :title="live ? '实时对比已开启，无需手动点击' : ''"
          @click="compare"
        >
          对比差异
        </button>
        <button class="btn" @click="swap">交换两侧</button>
        <button
          class="btn"
          :class="{ 'btn--toggle-on': live }"
          :aria-pressed="live"
          @click="live = !live"
        >
          实时对比{{ live ? '：开' : '：关' }}
        </button>
        <button
          class="btn"
          :class="{ 'btn--toggle-on': picking }"
          :aria-pressed="picking"
          title="逐处选择采用左侧还是右侧，在下方生成合并结果"
          @click="picking = !picking"
        >
          挑选合并{{ picking ? '：开' : '：关' }}
        </button>
      </div>

      <div class="toolbar__group toolbar__opts">
        <label class="opt"
          ><input type="checkbox" v-model="ignoreCase" />忽略大小写</label
        >
        <label class="opt"
          ><input type="checkbox" v-model="ignoreWhitespace" />忽略空白</label
        >
        <label class="opt"
          ><input type="checkbox" v-model="highlight" />语法高亮</label
        >
      </div>

      <div class="view-switch">
        <button
          class="view-switch__btn"
          :class="{ 'view-switch__btn--active': mode === 'split' }"
          @click="mode = 'split'"
        >
          并排视图
        </button>
        <button
          class="view-switch__btn"
          :class="{ 'view-switch__btn--active': mode === 'inline' }"
          @click="mode = 'inline'"
        >
          行内视图
        </button>
        <button
          class="view-switch__btn"
          :class="{ 'view-switch__btn--active': mode === 'patch' }"
          @click="mode = 'patch'"
        >
          补丁
        </button>
      </div>
    </div>

    <p v-if="saveFailed" class="notice" role="alert">
      当前输入未能保存到本地。刷新后可能恢复上次保存的内容，请先复制或下载。
    </p>
    <p v-if="compareError" class="notice" role="alert">{{ compareError }}</p>
    <p v-else-if="stale && !live" class="notice" role="status">
      内容或对比选项已变更，请重新对比。
    </p>

    <div v-if="stats" class="result-bar">
      <div class="stats">
        <template v-if="stats.identical">
          <span class="stats__pill stats__pill--same">{{ leftText === rightText ? '两侧内容完全相同' : '按当前选项未发现差异' }}</span>
        </template>
        <template v-else>
          <span class="stats__pill stats__pill--added">+{{ stats.added }} 行新增</span>
          <span class="stats__pill stats__pill--removed">−{{ stats.removed }} 行删除</span>
        </template>
        <span v-if="stats.degraded" class="stats__note">
          内容较大或差异较多，部分行已跳过字符级高亮
        </span>
      </div>

      <div v-if="!stats.identical" class="export">
        <button class="btn btn--sm" @click="downloadPatch">下载 .patch</button>
        <button class="btn btn--sm" @click="copyPatch">
          {{ copied ? '已复制' : '复制补丁' }}
        </button>
        <button class="btn btn--sm" :disabled="exporting || patchFailed" @click="exportImage">
          {{ exporting ? '导出中…' : '导出图片' }}
        </button>
      </div>
    </div>

    <p v-if="patchFailed || actionError" class="notice" role="alert">
      {{ patchFailed ? patchError : actionError }}
    </p>

    <DiffViewer
      v-if="hasChanges && !patchFailed"
      ref="viewerRef"
      :rows="result.rows"
      :inline-rows="result.inlineRows"
      :patch-lines="patchLines"
      :hunks="result.hunks"
      :choices="choices"
      :picking="picking"
      :mode="mode"
      :highlight="highlight"
      @choose="choose"
      @bulk="chooseAll"
    />

    <MergePanel
      v-if="picking && merged"
      :lines="merged.lines"
      :text="merged.text"
      :counts="mergeCounts"
      :copied="mergeCopied"
      @copy="copyMerged"
      @download="downloadMerged"
      @apply="applyMerged"
      @reset="resetChoices"
    />
  </section>
</template>

<style scoped>
.inputs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 20px;
  flex-wrap: wrap;
  margin: 16px 0;
}
/* 操作聚拢：同组按钮紧挨，组间用中等间距区隔 */
.toolbar__group {
  display: flex;
  align-items: center;
  gap: 8px;
}
.toolbar__opts {
  gap: 16px;
}
.btn {
  border: 1px solid var(--border-strong);
  background: var(--panel);
  padding: 8px 16px;
  border-radius: var(--radius-sm);
  font-size: 13.5px;
  font-weight: 500;
  color: var(--text);
  transition: border-color 0.16s, color 0.16s, background 0.16s;
}
.btn:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--primary);
}
.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.btn--primary {
  background: var(--primary);
  color: #fff;
  border-color: var(--primary);
}
.btn--primary:hover:not(:disabled) {
  background: var(--primary-hover);
  border-color: var(--primary-hover);
  color: #fff;
}
.btn--sm {
  padding: 6px 12px;
  font-size: 12.5px;
}
.btn--toggle-on {
  background: var(--primary-soft);
  color: var(--primary);
  border-color: var(--primary);
}
.btn--toggle-on:hover:not(:disabled) {
  background: var(--primary-soft);
  color: var(--primary);
  border-color: var(--primary);
}
.opt {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--text-muted);
  cursor: pointer;
  user-select: none;
}
.opt input {
  accent-color: var(--primary);
  width: 15px;
  height: 15px;
}
.view-switch {
  display: flex;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--panel);
}
.view-switch__btn {
  border: none;
  background: transparent;
  padding: 8px 14px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-muted);
  transition: background 0.16s, color 0.16s;
}
.view-switch__btn:hover:not(.view-switch__btn--active) {
  background: var(--panel-soft);
  color: var(--text);
}
.view-switch__btn--active {
  background: var(--primary-soft);
  color: var(--primary);
}
.notice {
  color: var(--warn-fg);
  font-size: 13px;
  margin: 12px 0;
}
.result-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.stats {
  display: flex;
  align-items: center;
  gap: 10px;
}
.stats__pill {
  font-family: var(--font-mono);
  font-size: 12.5px;
  font-weight: 600;
  padding: 4px 12px;
  border-radius: 6px;
}
.stats__pill--added {
  color: var(--added-fg);
  background: var(--added-bg);
}
.stats__pill--removed {
  color: var(--removed-fg);
  background: var(--removed-bg);
}
.stats__pill--same {
  color: var(--added-fg);
  background: var(--added-bg);
}
.stats__note {
  font-size: 12px;
  color: var(--text-muted);
}
.export {
  display: flex;
  gap: 8px;
}
@media (max-width: 720px) {
  .inputs {
    grid-template-columns: 1fr;
  }
}
</style>
