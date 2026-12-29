<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import hljs from 'highlight.js/lib/common'
import PickBar from './PickBar.vue'
import { adjacentHunk, canUseShortcut } from '../utils/shortcuts.js'

const props = defineProps({
  rows: { type: Array, default: () => [] },
  inlineRows: { type: Array, default: () => [] },
  patchLines: { type: Array, default: () => [] },
  hunks: { type: Array, default: () => [] },
  choices: { type: Object, default: () => ({}) },
  picking: { type: Boolean, default: false }, // 是否显示挑选合并的选取条
  mode: { type: String, default: 'split' }, // 'split' | 'inline' | 'patch'
  highlight: { type: Boolean, default: true },
  language: { type: String, default: '' }, // '' 表示自动检测
})

const emit = defineEmits(['choose', 'bulk'])

const CONTEXT = 3 // 折叠时变更块上下各保留的行数
const PAGE_SIZE = 1000
const HIGHLIGHT_LIMIT = 8192

// 对单个片段文本做语法高亮，返回 HTML 字符串。
// 语言用 detectedLanguage 统一确定：整份内容只检测一次，避免逐片段
// highlightAuto 造成「同一文件每行各猜一种语言、颜色乱跳」且缓慢。
function renderSegment(seg) {
  const value = seg.value ?? ''
  if (!props.highlight || value === '' || value.length > HIGHLIGHT_LIMIT) {
    return escapeHtml(value)
  }
  const lang = detectedLanguage.value
  if (!lang) return escapeHtml(value)
  try {
    // ignoreIllegals：片段常是不完整的代码碎片（如 `foo(`），
    // 关闭非法语法报错，尽力高亮。
    return hljs.highlight(value, { language: lang, ignoreIllegals: true }).value
  } catch {
    return escapeHtml(value)
  }
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * 统一检测整份内容的语言：拼接若干原始行做一次 highlightAuto，
 * 得到语言名后供 renderSegment 复用。相较逐片段自动检测，既保证
 * 全文件用同一套语法规则、颜色一致，也把 highlightAuto 从「每片段一次」
 * 降到「每轮对比一次」。language prop 显式指定时优先。
 */
const detectedLanguage = computed(() => {
  if (!props.highlight) return ''
  if (props.language && hljs.getLanguage(props.language)) return props.language

  // 优先用并排行的右侧原文（新内容），回退到行内行
  const source = props.rows.length ? props.rows : props.inlineRows
  const sample = []
  let remaining = HIGHLIGHT_LIMIT
  for (const row of source) {
    const segs = row.rightSegments || row.leftSegments || row.segments
    if (!segs) continue
    const line = segs.map((s) => s.value ?? '').join('').slice(0, remaining)
    sample.push(line)
    remaining -= line.length
    if (!remaining || sample.length >= 400) break
  }
  const text = sample.join('\n').trim()
  if (!text) return ''
  try {
    const { language, relevance } = hljs.highlightAuto(text)
    // relevance 过低说明多半是纯文本/无法判定，不强行套高亮
    return language && relevance >= 5 ? language : ''
  } catch {
    return ''
  }
})

function segClass(seg) {
  if (seg.type === 'added') return 'seg seg--added'
  if (seg.type === 'removed') return 'seg seg--removed'
  return 'seg'
}

function rowClass(type) {
  return {
    'row--added': type === 'added',
    'row--removed': type === 'removed',
    'row--modified': type === 'modified',
  }
}

/* ---------- 折叠未改动的行 ---------- */
const collapsed = ref(true)
// 记录被用户手动展开的折叠块 id
const expanded = ref(new Set())

watch(() => props.rows, () => { expanded.value = new Set() })

// 把行列表按连续 equal 段折叠，产出显示项：
// { kind: 'row', row, index } 或 { kind: 'fold', id, count }
function foldList(list) {
  if (!collapsed.value) {
    return list.map((row, index) => ({ kind: 'row', row, index }))
  }
  const out = []
  let i = 0
  while (i < list.length) {
    if (list[i].type !== 'equal') {
      out.push({ kind: 'row', row: list[i], index: i })
      i++
      continue
    }
    let j = i
    while (j < list.length && list[j].type === 'equal') j++
    const runLen = j - i
    const top = i === 0 ? 0 : CONTEXT // 段首（文件开头）不留上文
    const bottom = j === list.length ? 0 : CONTEXT // 段尾（文件结尾）不留下文
    const id = 'f' + i
    if (runLen > top + bottom + 1 && !expanded.value.has(id)) {
      for (let k = 0; k < top; k++)
        out.push({ kind: 'row', row: list[i + k], index: i + k })
      out.push({ kind: 'fold', id, count: runLen - top - bottom })
      for (let k = runLen - bottom; k < runLen; k++)
        out.push({ kind: 'row', row: list[i + k], index: i + k })
    } else {
      for (let k = 0; k < runLen; k++)
        out.push({ kind: 'row', row: list[i + k], index: i + k })
    }
    i = j
  }
  return out
}

function expandFold(id) {
  const s = new Set(expanded.value)
  s.add(id)
  expanded.value = s
  // 展开可能把已定位的差异挤到下一页，不能再用快捷键修改它。
  if (currentHunk.value >= 0 && !pageItems.value.some(item => item.row?.hunkId === currentHunk.value)) {
    clearNavigation()
  }
}

const displaySplit = computed(() => foldList(props.rows))
const displayInline = computed(() => foldList(props.inlineRows))
const activeDisplay = computed(() => {
  if (props.mode === 'patch') return props.patchLines
  return props.mode === 'inline' ? displayInline.value : displaySplit.value
})

// 分页只限制展示节点数，合并与补丁下载始终使用全部数据。
const page = ref(0)
const pageCount = computed(() => Math.ceil(activeDisplay.value.length / PAGE_SIZE))
const pageItems = computed(() => {
  const start = page.value * PAGE_SIZE
  return activeDisplay.value.slice(start, start + PAGE_SIZE)
})
watch([() => props.mode, () => props.rows, collapsed], () => changePage(0))

function changePage(index) {
  page.value = index
  clearNavigation()
}

function clearNavigation() {
  currentHunk.value = -1
  flashId.value = -1
}

/* ---------- 差异跳转 ---------- */
// 显示下标 → hunkId（仅每个 hunk 首次出现的显示项有值），
// 用于渲染跳转锚点与插入选取条。折叠只影响 equal 行，
// 故每个 hunk 必然有对应的显示行。
const hunkAt = computed(() => {
  const map = new Map()
  const seen = new Set()
  pageItems.value.forEach((item, idx) => {
    if (item.kind !== 'row') return
    const id = item.row.hunkId
    if (id == null || seen.has(id)) return
    seen.add(id)
    map.set(idx, id)
  })
  return map
})
const hunkCount = computed(() => props.hunks.length)

const currentHunk = ref(-1)
const flashId = ref(-1)
const rootEl = ref(null)

function goHunk(step) {
  const idx = adjacentHunk(currentHunk.value, step, hunkCount.value)
  if (idx < 0) return
  const offset = activeDisplay.value.findIndex((item) => item.row?.hunkId === idx)
  if (offset < 0) return
  page.value = Math.floor(offset / PAGE_SIZE)
  currentHunk.value = idx
  nextTick(() => {
    const el = rootEl.value?.querySelector('#diff-hunk-' + idx)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    flashId.value = idx
    setTimeout(() => {
      if (flashId.value === idx) flashId.value = -1
    }, 900)
  })
}

/* ---------- 挑选合并 ---------- */
function choiceOf(id) {
  return props.choices[id] || 'right'
}

function onKey(e) {
  if (props.mode === 'patch' || !canUseShortcut(e, rootEl.value)) return
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    goHunk(1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    goHunk(-1)
  } else if (
    props.picking &&
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
    currentHunk.value >= 0
  ) {
    // 先用 Alt+↑/↓ 定位到某处差异，再用 Alt+←/→ 选边
    e.preventDefault()
    emit('choose', currentHunk.value, e.key === 'ArrowLeft' ? 'left' : 'right')
  }
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

const hasContent = computed(
  () =>
    props.rows.length > 0 ||
    props.inlineRows.length > 0 ||
    props.patchLines.length > 0
)
</script>

<template>
  <div class="viewer" v-if="hasContent" ref="rootEl">
    <div v-if="pageCount > 1" class="viewer__pages" data-export-ignore>
      <button type="button" class="viewer__tool" :disabled="page === 0" @click="changePage(page - 1)">
        上一页
      </button>
      <span aria-live="polite">第 {{ page + 1 }} / {{ pageCount }} 页</span>
      <button type="button" class="viewer__tool" :disabled="page + 1 === pageCount" @click="changePage(page + 1)">
        下一页
      </button>
      <span>图片仅导出本页，合并和补丁包含全部内容。</span>
    </div>
    <!-- 结果区工具条：折叠开关 + 批量选取 + 差异跳转（补丁视图下隐藏）。
         data-export-ignore：导出图片时整条工具条不入图。 -->
    <div class="viewer__bar" v-if="mode !== 'patch'" data-export-ignore>
      <button
        class="viewer__tool"
        :class="{ 'viewer__tool--on': collapsed }"
        type="button"
        @click="collapsed = !collapsed"
      >
        {{ collapsed ? '已折叠相同行' : '显示全部行' }}
      </button>
      <div class="viewer__bulk" v-if="picking && hunkCount">
        <span class="viewer__bulk-label">批量：</span>
        <button class="viewer__tool" type="button" @click="emit('bulk', 'left')">
          全部用左侧
        </button>
        <button class="viewer__tool" type="button" @click="emit('bulk', 'right')">
          全部用右侧
        </button>
      </div>
      <div class="viewer__nav" v-if="hunkCount">
        <button
          class="viewer__tool"
          type="button"
          title="上一处差异 (Alt+↑)"
          @click="goHunk(-1)"
        >
          ↑
        </button>
        <span class="viewer__count">
          {{ currentHunk < 0 ? 0 : currentHunk + 1 }} / {{ hunkCount }}
        </span>
        <button
          class="viewer__tool"
          type="button"
          title="下一处差异 (Alt+↓)"
          @click="goHunk(1)"
        >
          ↓
        </button>
      </div>
    </div>

    <!-- 并排视图 -->
    <table v-if="mode === 'split'" class="diff-table">
      <colgroup>
        <col class="col-no" />
        <col class="col-code" />
        <col class="col-no" />
        <col class="col-code" />
      </colgroup>
      <tbody>
        <template v-for="(item, i) in pageItems" :key="'s' + i">
          <tr v-if="item.kind === 'fold'" class="fold-row">
            <td class="fold-cell" colspan="4" @click="expandFold(item.id)">
              <span class="fold-cell__text">
                ⋯ 展开 {{ item.count }} 行相同内容
              </span>
            </td>
          </tr>
          <template v-else>
            <PickBar
              v-if="picking && hunkAt.has(i)"
              :hunk-id="hunkAt.get(i)"
              :total="hunkCount"
              :choice="choiceOf(hunkAt.get(i))"
              @choose="(id, kind) => emit('choose', id, kind)"
            />
            <tr
              :id="hunkAt.has(i) ? 'diff-hunk-' + hunkAt.get(i) : null"
              :class="{ 'row--flash': hunkAt.get(i) === flashId }"
            >
              <td class="gutter">{{ item.row.leftNo ?? '' }}</td>
              <td
                class="code"
                :class="{
                  'cell--removed':
                    item.row.type === 'removed' || item.row.type === 'modified',
                }"
              >
                <template v-if="item.row.leftSegments">
                  <span
                    v-for="(seg, j) in item.row.leftSegments"
                    :key="j"
                    :class="segClass(seg)"
                    v-html="renderSegment(seg)"
                  ></span>
                </template>
              </td>
              <td class="gutter">{{ item.row.rightNo ?? '' }}</td>
              <td
                class="code"
                :class="{
                  'cell--added':
                    item.row.type === 'added' || item.row.type === 'modified',
                }"
              >
                <template v-if="item.row.rightSegments">
                  <span
                    v-for="(seg, j) in item.row.rightSegments"
                    :key="j"
                    :class="segClass(seg)"
                    v-html="renderSegment(seg)"
                  ></span>
                </template>
              </td>
            </tr>
          </template>
        </template>
      </tbody>
    </table>

    <!-- 行内视图 -->
    <table v-else-if="mode === 'inline'" class="diff-table">
      <colgroup>
        <col class="col-no" />
        <col class="col-no" />
        <col class="col-sign" />
        <col class="col-code" />
      </colgroup>
      <tbody>
        <template v-for="(item, i) in pageItems" :key="'i' + i">
          <tr v-if="item.kind === 'fold'" class="fold-row">
            <td class="fold-cell" colspan="4" @click="expandFold(item.id)">
              <span class="fold-cell__text">
                ⋯ 展开 {{ item.count }} 行相同内容
              </span>
            </td>
          </tr>
          <template v-else>
            <PickBar
              v-if="picking && hunkAt.has(i)"
              :hunk-id="hunkAt.get(i)"
              :total="hunkCount"
              :choice="choiceOf(hunkAt.get(i))"
              @choose="(id, kind) => emit('choose', id, kind)"
            />
            <tr
              :id="hunkAt.has(i) ? 'diff-hunk-' + hunkAt.get(i) : null"
              :class="[
                rowClass(item.row.type),
                { 'row--flash': hunkAt.get(i) === flashId },
              ]"
            >
              <td class="gutter">{{ item.row.leftNo ?? '' }}</td>
              <td class="gutter">{{ item.row.rightNo ?? '' }}</td>
              <td class="sign">
                <span v-if="item.row.type === 'added'">+</span>
                <span v-else-if="item.row.type === 'removed'">-</span>
              </td>
              <td
                class="code"
                :class="{
                  'cell--added': item.row.type === 'added',
                  'cell--removed': item.row.type === 'removed',
                }"
              >
                <span
                  v-for="(seg, j) in item.row.segments"
                  :key="j"
                  :class="segClass(seg)"
                  v-html="renderSegment(seg)"
                ></span>
              </td>
            </tr>
          </template>
        </template>
      </tbody>
    </table>

    <!-- 补丁视图（unified diff） -->
    <div v-else class="patch">
      <div
        v-for="(line, i) in pageItems"
        :key="'p' + i"
        class="patch__line"
        :class="'patch__line--' + line.type"
      >{{ line.value || ' ' }}</div>
    </div>
  </div>
</template>

<style scoped>
.viewer {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: auto;
  box-shadow: var(--shadow-sm);
}
.viewer__pages {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 12.5px;
}
.viewer__pages button:disabled {
  opacity: 0.5;
  cursor: default;
}
.viewer__bar {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  background: var(--panel-soft);
  border-bottom: 1px solid var(--border);
}
.viewer__nav {
  display: flex;
  align-items: center;
  gap: 6px;
}
.viewer__bulk {
  display: flex;
  align-items: center;
  gap: 6px;
  /* 吸收剩余空间，使批量按钮紧邻左侧折叠开关、跳转留在最右 */
  margin-right: auto;
}
.viewer__bulk-label {
  font-size: 12px;
  color: var(--text-muted);
  user-select: none;
}
.viewer__tool {
  border: 1px solid var(--border-strong);
  background: var(--panel);
  color: var(--text-muted);
  font-size: 12.5px;
  font-weight: 500;
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  transition: color 0.16s, border-color 0.16s;
}
.viewer__tool:hover {
  color: var(--primary);
  border-color: var(--primary);
}
.viewer__tool--on {
  color: var(--primary);
  border-color: var(--primary);
  background: var(--primary-soft);
}
.viewer__count {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-muted);
  min-width: 44px;
  text-align: center;
}
.diff-table {
  border-collapse: collapse;
  width: 100%;
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.7;
}
.col-no {
  width: 52px;
}
.col-sign {
  width: 26px;
}
.col-code {
  width: auto;
}
.gutter {
  text-align: right;
  padding: 0 10px;
  color: var(--text-muted);
  background: var(--gutter-bg);
  border-right: 1px solid var(--border);
  user-select: none;
  white-space: nowrap;
  vertical-align: top;
  font-size: 12px;
}
.sign {
  text-align: center;
  font-weight: 600;
  user-select: none;
  vertical-align: top;
}
.row--added .sign {
  color: var(--added-fg);
}
.row--removed .sign {
  color: var(--removed-fg);
}
.code {
  padding: 0 12px;
  white-space: pre-wrap;
  word-break: break-word;
  vertical-align: top;
}
.cell--added {
  background: var(--added-bg);
  box-shadow: inset 3px 0 0 var(--added-fg);
}
.cell--removed {
  background: var(--removed-bg);
  box-shadow: inset 3px 0 0 var(--removed-fg);
}
.seg--added {
  background: var(--added-char);
  border-radius: 3px;
  padding: 1px 0;
}
.seg--removed {
  background: var(--removed-char);
  border-radius: 3px;
  padding: 1px 0;
}

/* 折叠占位行 */
.fold-row .fold-cell {
  padding: 5px 12px;
  text-align: center;
  background: var(--gutter-bg);
  color: var(--text-muted);
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  cursor: pointer;
  user-select: none;
  font-family: var(--font-sans);
  font-size: 12.5px;
  transition: color 0.16s, background 0.16s;
}
.fold-row .fold-cell:hover {
  color: var(--primary);
  background: var(--primary-soft);
}

/* 差异跳转时的短暂高亮 */
.row--flash td {
  animation: flash 0.9s ease-out;
}
@keyframes flash {
  0% {
    box-shadow: inset 0 0 0 9999px var(--ring);
  }
  100% {
    box-shadow: none;
  }
}

/* 补丁视图 */
.patch {
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.7;
  padding: 8px 0;
}
.patch__line {
  padding: 0 14px;
  white-space: pre-wrap;
  word-break: break-word;
}
.patch__line--meta {
  color: var(--text-muted);
}
.patch__line--hunk {
  color: var(--primary);
  background: var(--primary-soft);
}
.patch__line--added {
  color: var(--added-fg);
  background: var(--added-bg);
}
.patch__line--removed {
  color: var(--removed-fg);
  background: var(--removed-bg);
}
</style>
