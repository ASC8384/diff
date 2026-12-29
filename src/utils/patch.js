import { diffArrays } from 'diff'
import { splitLines } from './diff.js'

// 空区间的起点为前一行的行号，其他区间从 1 开始。
function range(offset, count) {
  return (count ? offset + 1 : offset) + ',' + count
}

function fileLabel(name) {
  return /[\t\r\n"\\]/.test(name) ? JSON.stringify(name) : name
}

// 逐行输出 unified diff，避免 jsdiff 5 对大块调用 push(...lines) 超过参数上限。
// 忽略大小写或空白时没有可复用的原文差异，按原文重新计算以保证补丁可应用。
export function buildPatch(oldText, newText, options = {}, context = 3) {
  const { oldName, newName, rawChanges } = options
  const changes = rawChanges ?? diffArrays(splitLines(oldText), splitLines(newText))
  const output = [
    '===================================================================',
    '--- ' + fileLabel(oldName || 'original'),
    '+++ ' + fileLabel(newName || 'modified'),
  ]

  function append(prefix, lines) {
    for (const line of lines) {
      if (line.endsWith('\n')) output.push(prefix + line.slice(0, -1))
      else output.push(prefix + line, '\\ No newline at end of file')
    }
  }

  let left = 0
  let right = 0
  let i = 0
  while (i < changes.length) {
    const part = changes[i]
    if (!part.added && !part.removed) {
      left += part.count
      right += part.count
      i++
      continue
    }

    // 上下文相交的变更属于同一块。前后文只写入输出，不重复推进行号。
    const before = i > 0 && context > 0 ? changes[i - 1].value.slice(-context) : []
    const oldStart = left - before.length
    const newStart = right - before.length
    const header = output.length
    output.push('')
    append(' ', before)
    while (i < changes.length) {
      const change = changes[i]
      const unchanged = !change.added && !change.removed
      if (unchanged && (change.count > context * 2 || i === changes.length - 1)) break
      append(change.added ? '+' : change.removed ? '-' : ' ', change.value)
      if (!change.added) left += change.count
      if (!change.removed) right += change.count
      i++
    }
    const after = changes[i]?.value.slice(0, context) ?? []
    append(' ', after)
    const from = range(oldStart, left - oldStart + after.length)
    const to = range(newStart, right - newStart + after.length)
    output[header] = '@@ -' + from + ' +' + to + ' @@'
  }
  return output.join('\n') + '\n'
}

export function parsePatchLines(patch) {
  let inHunk = false
  return patch.replace(/\n$/, '').split('\n').map((value) => {
    let type = 'context'
    if (value.startsWith('@@')) {
      inHunk = true
      type = 'hunk'
    } else if (!inHunk) {
      type = 'meta'
    } else if (value.startsWith('+')) {
      type = 'added'
    } else if (value.startsWith('-')) {
      type = 'removed'
    }
    return { value, type }
  })
}
