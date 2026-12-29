<script setup>
import { ref, computed, watch } from 'vue'
import { useImageFile } from '../composables/useImageFile.js'
import { markDifferences } from '../utils/image.js'

const { image: left, error: leftError, load: loadLeft } = useImageFile()
const { image: right, error: rightError, load: loadRight } = useImageFile()

const mode = ref('side') // 'side' | 'slider' | 'diff'
const sliderPos = ref(50)
const diffCanvas = ref(null)
const diffError = ref('')

function onFile(e, load) {
  load(e.target.files?.[0])
  e.target.value = ''
}

const bothLoaded = computed(() => left.value && right.value)
const sizeMismatch = computed(
  () =>
    bothLoaded.value &&
    (left.value.width !== right.value.width || left.value.height !== right.value.height)
)

// 读取 CSS 变量 --diff-mark（hex）并解析为 RGB，供 canvas 染色与图例、
// 主题保持一致。解析失败回退到洋红。
function markRGB() {
  const hex = getComputedStyle(document.documentElement)
    .getPropertyValue('--diff-mark')
    .trim()
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return [255, 0, 128]
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

// 图片已在载入时解码，切换视图后直接绘制，避免重复加载和异步回调乱序。
function renderDiff() {
  const canvas = diffCanvas.value
  if (!canvas || !bothLoaded.value) return
  const w = Math.min(left.value.width, right.value.width)
  const h = Math.min(left.value.height, right.value.height)
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.drawImage(left.value.img, 0, 0, w, h)
  const a = ctx.getImageData(0, 0, w, h)
  // 复用画布前清空，避免透明像素下透出上一张图。
  ctx.clearRect(0, 0, w, h)
  ctx.drawImage(right.value.img, 0, 0, w, h)
  const b = ctx.getImageData(0, 0, w, h)
  markDifferences(a.data, b.data, markRGB())
  ctx.putImageData(a, 0, 0)
}

watch(
  [mode, left, right],
  () => {
    if (mode.value !== 'diff') return
    diffError.value = ''
    try {
      renderDiff()
    } catch {
      diffError.value = '无法生成差异图，请尝试缩小图片尺寸后重试。'
    }
  },
  { flush: 'post' }
)
</script>

<template>
  <section>
    <!-- 上传区 -->
    <div class="uploads">
      <div
        class="upload"
        @dragover.prevent
        @drop.prevent="loadLeft($event.dataTransfer?.files?.[0])"
      >
        <div class="upload__bar">
          <span>原始图片</span>
          <label class="link-btn"
            >选择<input type="file" accept="image/*" @change="onFile($event, loadLeft)"
          /></label>
        </div>
        <div class="upload__body">
          <img v-if="left" :src="left.url" alt="原始图片" />
          <span v-else class="upload__hint">拖入或选择图片</span>
        </div>
        <div v-if="leftError" class="upload__meta warn" role="alert">{{ leftError }}</div>
        <div v-if="left" class="upload__meta">
          {{ left.name }} · {{ left.width }}×{{ left.height }}
        </div>
      </div>

      <div
        class="upload"
        @dragover.prevent
        @drop.prevent="loadRight($event.dataTransfer?.files?.[0])"
      >
        <div class="upload__bar">
          <span>对比图片</span>
          <label class="link-btn"
            >选择<input
              type="file"
              accept="image/*"
              @change="onFile($event, loadRight)"
          /></label>
        </div>
        <div class="upload__body">
          <img v-if="right" :src="right.url" alt="对比图片" />
          <span v-else class="upload__hint">拖入或选择图片</span>
        </div>
        <div v-if="rightError" class="upload__meta warn" role="alert">{{ rightError }}</div>
        <div v-if="right" class="upload__meta">
          {{ right.name }} · {{ right.width }}×{{ right.height }}
        </div>
      </div>
    </div>

    <div v-if="bothLoaded" class="mode-bar">
      <div class="view-switch">
        <button
          class="view-switch__btn"
          :class="{ 'view-switch__btn--active': mode === 'side' }"
          @click="mode = 'side'"
        >
          并排
        </button>
        <button
          class="view-switch__btn"
          :class="{ 'view-switch__btn--active': mode === 'slider' }"
          @click="mode = 'slider'"
        >
          滑块对比
        </button>
        <button
          class="view-switch__btn"
          :class="{ 'view-switch__btn--active': mode === 'diff' }"
          @click="mode = 'diff'"
        >
          差异高亮
        </button>
      </div>
      <span v-if="sizeMismatch" class="warn">
        ⚠ 两张图片尺寸不同，差异高亮将按较小尺寸比较
      </span>
    </div>

    <!-- 并排 -->
    <div v-if="bothLoaded && mode === 'side'" class="result-side">
      <img :src="left.url" alt="原始图片" />
      <img :src="right.url" alt="对比图片" />
    </div>

    <!-- 滑块 -->
    <div v-if="bothLoaded && mode === 'slider'" class="result-slider">
      <div class="slider-stage">
        <img
          class="slider-stage__base"
          :src="right.url"
          alt="对比图片"
          :style="{ clipPath: `inset(0 0 0 ${sliderPos}%)` }"
        />
        <img
          class="slider-stage__overlay"
          :src="left.url"
          alt="原始图片"
          :style="{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }"
        />
        <div class="slider-stage__handle" :style="{ left: sliderPos + '%' }"></div>
      </div>
      <input
        class="slider-range"
        aria-label="两张图片的分界位置"
        type="range"
        min="0"
        max="100"
        v-model.number="sliderPos"
      />
      <div class="slider-labels">
        <span>原始图片</span><span>对比图片</span>
      </div>
    </div>

    <!-- 差异高亮 -->
    <div v-if="bothLoaded && mode === 'diff'" class="result-diff">
      <canvas v-show="!diffError" ref="diffCanvas"></canvas>
      <p v-if="diffError" class="warn" role="alert">{{ diffError }}</p>
      <p v-else class="result-diff__legend">
        <span class="dot"></span>洋红色区域表示两张图片存在差异的像素
      </p>
    </div>
  </section>
</template>

<style scoped>
.uploads {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.upload {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
  box-shadow: var(--shadow-sm);
}
.upload__bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 9px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--panel-soft);
  font-weight: 600;
  font-size: 13px;
}
.link-btn {
  color: var(--text-muted);
  font-size: 13px;
  cursor: pointer;
  transition: color 0.16s;
}
.link-btn:hover {
  color: var(--primary);
}
.link-btn input {
  display: none;
}
.upload__body,
.result-side img,
.slider-stage {
  background: repeating-conic-gradient(
      var(--bg-soft) 0% 25%,
      var(--panel) 0% 50%
    )
    50% / 20px 20px;
}
.upload__body {
  min-height: 220px;
  display: grid;
  place-items: center;
  padding: 12px;
}
.upload__body img {
  max-width: 100%;
  max-height: 400px;
  border-radius: 4px;
}
.upload__hint {
  color: var(--text-muted);
}
.upload__meta {
  padding: 7px 14px;
  font-size: 12px;
  font-family: var(--font-mono);
  color: var(--text-muted);
  border-top: 1px solid var(--border);
}
.mode-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  margin: 18px 0;
  flex-wrap: wrap;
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
  padding: 8px 16px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-muted);
  transition: background 0.18s, color 0.18s;
}
.view-switch__btn:hover:not(.view-switch__btn--active) {
  background: var(--panel-soft);
  color: var(--text);
}
.view-switch__btn--active {
  background: var(--primary-soft);
  color: var(--primary);
}
.warn {
  font-size: 13px;
  color: var(--warn-fg);
}
.result-side {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.result-side img {
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
.result-slider {
  max-width: 720px;
}
.slider-stage {
  position: relative;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  overflow: hidden;
  user-select: none;
}
.slider-stage__base {
  display: block;
  width: 100%;
}
.slider-stage__overlay {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
}
.slider-stage__handle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--primary);
  transform: translateX(-1px);
}
.slider-range {
  width: 100%;
  margin-top: 10px;
  accent-color: var(--primary);
}
.slider-labels {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-muted);
}
.result-diff canvas {
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
.result-diff__legend {
  font-size: 13px;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  gap: 6px;
}
.dot {
  width: 12px;
  height: 12px;
  border-radius: 3px;
  background: var(--diff-mark);
  display: inline-block;
}
@media (max-width: 720px) {
  .uploads,
  .result-side {
    grid-template-columns: 1fr;
  }
}
</style>
