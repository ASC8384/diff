// 复用左图的像素缓冲区，避免再为整张结果图分配一份内存。
export function markDifferences(left, right, [mr, mg, mb]) {
  const threshold = 30
  for (let i = 0; i < left.length; i += 4) {
    const dr = Math.abs(left[i] - right[i])
    const dg = Math.abs(left[i + 1] - right[i + 1])
    const db = Math.abs(left[i + 2] - right[i + 2])
    const da = Math.abs(left[i + 3] - right[i + 3])
    if (dr + dg + db + da > threshold) {
      left[i] = mr
      left[i + 1] = mg
      left[i + 2] = mb
    } else {
      const gray = (left[i] + left[i + 1] + left[i + 2]) / 3
      left[i] = left[i + 1] = left[i + 2] = 200 + gray * 0.2
    }
    left[i + 3] = 255
  }
}
