import { diffWordsWithSpace, diffArrays } from 'diff'

/**
 * 差异对比核心工具。
 *
 * 基于 jsdiff：
 *  - diffArrays 按带行尾的原始行计算增删
 *  - 对成对出现的「删除块 + 新增块」逐行做字符级 diffWordsWithSpace，
 *    实现行内精确高亮
 *
 * 输出两套结构：
 *  - rows：并排视图（左右两列对齐）
 *  - inlineRows：行内统一视图（单列，带 +/- 标记）
 *
 * 另输出 hunks：把连续的非 equal 行归为一处「差异」，携带两侧原始行文本（含行尾）。
 * 每行都带 hunkId 指回所属差异（equal 行为 null），供差异跳转与挑选合并使用。
 */

/**
 * 每个元素恰好是一行原文，保留 LF、CRLF 或最后一行没有换行的状态。
 * 先拆行再归一化，这样末尾只有空格的一行即便归一化成空串也仍占一行。
 */
export function splitLines(text) {
  return text.match(/[^\n]*\n|[^\n]+/g) ?? []
}

function stripLineEnding(line) {
  return line.replace(/\r?\n$/, '')
}

// 比较键与原始行一一对应，仅用于 diff，不参与展示与合并。
function normalize(lines, { ignoreCase, ignoreWhitespace }) {
  if (!ignoreCase && !ignoreWhitespace) return lines
  return lines.map((line) => {
    let key = ignoreCase ? line.toLowerCase() : line
    if (ignoreWhitespace) {
      key = key.trim().replace(/\s+/g, ' ') + (line.endsWith('\n') ? '\n' : '')
    }
    return key
  })
}

// 含中日韩等无空格分词的文字。diffWordsWithSpace 靠空格切词，
// 对这类文字会把整行当成一个 token（改一个字整行标红），故需特殊处理。
const CJK_RE =
  /[぀-ヿ㐀-䶿一-鿿豈-﫿ｦ-ﾟ가-힯]/

// 分词器缓存（Intl.Segmenter 构造开销不小，按 locale 复用）
let wordSegmenter = null
function getWordSegmenter() {
  if (wordSegmenter === null && typeof Intl !== 'undefined' && Intl.Segmenter) {
    try {
      wordSegmenter = new Intl.Segmenter('zh', { granularity: 'word' })
    } catch {
      wordSegmenter = false // 标记不可用，避免反复重试
    }
  }
  return wordSegmenter || null
}

/**
 * 将一行切成 token 数组，供 diffArrays 使用。
 * 优先用 Intl.Segmenter 做词级切分（对 CJK 与拉丁词都合适），
 * 不可用时退化为逐字符切分（对 CJK 仍比整行标红精确）。
 */
function tokenizeLine(line) {
  const seg = getWordSegmenter()
  if (seg) {
    const out = []
    for (const { segment } of seg.segment(line)) out.push(segment)
    return out
  }
  return Array.from(line)
}

// 压缩代码可能只有一行。先限制分词规模，再给 jsdiff 设置编辑距离上限。
const CHAR_DIFF_LENGTH_LIMIT = 8192
const CHAR_DIFF_OPTIONS = { maxEditLength: 256 }

/**
 * 对一对「删除行 / 新增行」计算字符级片段。
 * 返回 { leftSegments, rightSegments }，超过预算返回 null。
 * type: 'equal' | 'removed' | 'added'
 */
function charDiff(oldLine, newLine) {
  if (Math.max(oldLine.length, newLine.length) > CHAR_DIFF_LENGTH_LIMIT) {
    return null
  }

  const cjk = CJK_RE.test(oldLine) || CJK_RE.test(newLine)
  const parts = cjk
    ? diffArrays(tokenizeLine(oldLine), tokenizeLine(newLine), CHAR_DIFF_OPTIONS)
    : diffWordsWithSpace(oldLine, newLine, CHAR_DIFF_OPTIONS)
  if (!parts) return null

  const leftSegments = []
  const rightSegments = []
  for (const part of parts) {
    const value = cjk ? part.value.join('') : part.value
    if (part.added) {
      rightSegments.push({ value, type: 'added' })
    } else if (part.removed) {
      leftSegments.push({ value, type: 'removed' })
    } else {
      leftSegments.push({ value, type: 'equal' })
      rightSegments.push({ value, type: 'equal' })
    }
  }
  return { leftSegments, rightSegments }
}

// 超过该行数（两侧之和）时进入降级模式：跳过字符级行内高亮，
// 只做行级 diff，避免大文本下逐行做字符级 diff（diffWordsWithSpace /
// diffArrays）拖慢或卡住 UI。
const CHAR_DIFF_LINE_LIMIT = 5000

/**
 * 主入口。
 * @param {string} oldText 原始文本
 * @param {string} newText 新文本
 * @param {object} options { ignoreCase, ignoreWhitespace }
 * @returns {{ rows, inlineRows, hunks, rawChanges, stats }}
 */
export function computeDiff(oldText, newText, options = {}) {
  const opts = {
    ignoreCase: !!options.ignoreCase,
    ignoreWhitespace: !!options.ignoreWhitespace,
  }

  const oldOrig = splitLines(oldText)
  const newOrig = splitLines(newText)

  // 大文本降级：跳过字符级行内高亮
  const skipCharDiff = oldOrig.length + newOrig.length > CHAR_DIFF_LINE_LIMIT
  let degraded = skipCharDiff

  const changes = diffArrays(normalize(oldOrig, opts), normalize(newOrig, opts))

  const rows = []
  const inlineRows = []
  let oldIdx = 0
  let newIdx = 0
  let addedCount = 0
  let removedCount = 0

  // 差异块（hunk）累积：连续的非 equal 行归为一处差异，
  // 遇到 equal 行即封块。id 递增，同时充当差异跳转的编号。
  const hunks = []
  let hunk = null

  function openHunk() {
    if (!hunk) {
      hunk = { id: hunks.length, leftLines: [], rightLines: [] }
      hunks.push(hunk)
    }
    return hunk
  }

  // 将 changes 转成块序列，便于把相邻的 removed/added 配对
  const blocks = changes.map((c) => ({
    type: c.added ? 'added' : c.removed ? 'removed' : 'equal',
    count: c.count,
  }))

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]

    if (block.type === 'equal') {
      hunk = null // 相同行封上前一处差异
      for (let k = 0; k < block.count; k++) {
        const left = stripLineEnding(oldOrig[oldIdx])
        const right = stripLineEnding(newOrig[newIdx])
        rows.push({
          type: 'equal',
          hunkId: null,
          rightRaw: newOrig[newIdx],
          leftNo: oldIdx + 1,
          rightNo: newIdx + 1,
          leftSegments: [{ value: left, type: 'equal' }],
          rightSegments: [{ value: right, type: 'equal' }],
        })
        inlineRows.push({
          type: 'equal',
          hunkId: null,
          leftNo: oldIdx + 1,
          rightNo: newIdx + 1,
          segments: [{ value: right, type: 'equal' }],
        })
        oldIdx++
        newIdx++
      }
      continue
    }

    // 处理 removed，可能后跟一个 added 块（视为「修改」）
    if (block.type === 'removed') {
      const next = blocks[i + 1]
      const pairedAdded = next && next.type === 'added' ? next : null
      const pairCount = pairedAdded
        ? Math.min(block.count, pairedAdded.count)
        : 0

      // 配对部分：逐行字符级 diff（降级时退化为整行增删）
      for (let k = 0; k < pairCount; k++) {
        const oldLine = stripLineEnding(oldOrig[oldIdx])
        const newLine = stripLineEnding(newOrig[newIdx])
        const segments = skipCharDiff ? null : charDiff(oldLine, newLine)
        if (!segments) degraded = true
        const { leftSegments, rightSegments } = segments ?? {
          leftSegments: [{ value: oldLine, type: 'removed' }],
          rightSegments: [{ value: newLine, type: 'added' }],
        }
        const h = openHunk()
        h.leftLines.push(oldOrig[oldIdx])
        h.rightLines.push(newOrig[newIdx])
        rows.push({
          type: 'modified',
          hunkId: h.id,
          leftNo: oldIdx + 1,
          rightNo: newIdx + 1,
          leftSegments,
          rightSegments,
        })
        inlineRows.push({
          type: 'removed',
          hunkId: h.id,
          leftNo: oldIdx + 1,
          rightNo: null,
          segments: leftSegments,
        })
        inlineRows.push({
          type: 'added',
          hunkId: h.id,
          leftNo: null,
          rightNo: newIdx + 1,
          segments: rightSegments,
        })
        removedCount++
        addedCount++
        oldIdx++
        newIdx++
      }

      // removed 块剩余行（纯删除）
      for (let k = pairCount; k < block.count; k++) {
        const oldLine = stripLineEnding(oldOrig[oldIdx])
        const h = openHunk()
        h.leftLines.push(oldOrig[oldIdx])
        rows.push({
          type: 'removed',
          hunkId: h.id,
          leftNo: oldIdx + 1,
          rightNo: null,
          leftSegments: [{ value: oldLine, type: 'removed' }],
          rightSegments: null,
        })
        inlineRows.push({
          type: 'removed',
          hunkId: h.id,
          leftNo: oldIdx + 1,
          rightNo: null,
          segments: [{ value: oldLine, type: 'removed' }],
        })
        removedCount++
        oldIdx++
      }

      // added 块剩余行（纯新增）
      if (pairedAdded) {
        for (let k = pairCount; k < pairedAdded.count; k++) {
          const newLine = stripLineEnding(newOrig[newIdx])
          const h = openHunk()
          h.rightLines.push(newOrig[newIdx])
          rows.push({
            type: 'added',
            hunkId: h.id,
            leftNo: null,
            rightNo: newIdx + 1,
            leftSegments: null,
            rightSegments: [{ value: newLine, type: 'added' }],
          })
          inlineRows.push({
            type: 'added',
            hunkId: h.id,
            leftNo: null,
            rightNo: newIdx + 1,
            segments: [{ value: newLine, type: 'added' }],
          })
          addedCount++
          newIdx++
        }
        i++ // 已消费下一个 added 块
      }
      continue
    }

    // 单独的 added 块（前面没有 removed 配对）
    if (block.type === 'added') {
      for (let k = 0; k < block.count; k++) {
        const newLine = stripLineEnding(newOrig[newIdx])
        const h = openHunk()
        h.rightLines.push(newOrig[newIdx])
        rows.push({
          type: 'added',
          hunkId: h.id,
          leftNo: null,
          rightNo: newIdx + 1,
          leftSegments: null,
          rightSegments: [{ value: newLine, type: 'added' }],
        })
        inlineRows.push({
          type: 'added',
          hunkId: h.id,
          leftNo: null,
          rightNo: newIdx + 1,
          segments: [{ value: newLine, type: 'added' }],
        })
        addedCount++
        newIdx++
      }
    }
  }

  return {
    rows,
    inlineRows,
    hunks,
    // 没有归一化时，补丁可直接复用本次行级计算。
    rawChanges: opts.ignoreCase || opts.ignoreWhitespace ? null : changes,
    stats: {
      added: addedCount,
      removed: removedCount,
      identical: addedCount === 0 && removedCount === 0,
      degraded,
    },
  }
}
