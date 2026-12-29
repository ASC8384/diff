<script setup>
import { ref, onBeforeUnmount } from 'vue'
import { useFileInput } from '../composables/useFileInput.js'

const props = defineProps({
  modelValue: { type: String, default: '' },
  label: { type: String, default: '' },
  placeholder: { type: String, default: '在此粘贴文本，或拖入 / 选择文件…' },
  maxSizeMB: { type: Number, default: 5 }, // 文件大小上限（MB），0 表示不限制
})
const emit = defineEmits(['update:modelValue', 'file-name', 'update:maxSizeMB'])

const dragOver = ref(false)
const fileInput = ref(null)

const {
  pending, limitDraft, error, readFile, confirmPending, applyLimit,
  cancelLoad, onInput, clear,
} = useFileInput(props, emit)

// 交换两侧或写回合并结果时，父组件也需要取消待处理文件。
defineExpose({ cancelLoad })
onBeforeUnmount(cancelLoad)

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

function onDrop(e) {
  dragOver.value = false
  const file = e.dataTransfer?.files?.[0]
  readFile(file)
}

function onFileChange(e) {
  readFile(e.target.files?.[0])
  e.target.value = '' // 允许重复选择同一文件
}
</script>

<template>
  <div class="input-pane">
    <div class="input-pane__bar">
      <span class="input-pane__label">{{ label }}</span>
      <div class="input-pane__actions">
        <button class="link-btn" @click="fileInput.click()">上传文件</button>
        <button class="link-btn" @click="clear">清空</button>
      </div>
    </div>
    <div
      class="input-pane__drop"
      :class="{ 'input-pane__drop--over': dragOver }"
      @dragover.prevent="dragOver = true"
      @dragleave.prevent="dragOver = false"
      @drop.prevent="onDrop"
    >
      <textarea
        class="input-pane__textarea"
        :value="modelValue"
        :placeholder="placeholder"
        :aria-label="label"
        spellcheck="false"
        @input="onInput"
      ></textarea>
      <div v-if="dragOver" class="input-pane__overlay">松开以载入文件</div>
    </div>

    <!-- 超上限确认条 -->
    <div v-if="pending" class="oversize">
      <p class="oversize__msg">
        「{{ pending.name }}」大小 {{ formatSize(pending.size) }}，
        超过上限 {{ maxSizeMB }}MB。大文件可能导致页面卡顿。
      </p>
      <div class="oversize__actions">
        <label class="oversize__limit">
          上限
          <input
            type="number"
            min="1"
            step="1"
            v-model.number="limitDraft"
            @keyup.enter="applyLimit"
          />
          MB
          <button class="link-btn" @click="applyLimit">应用</button>
        </label>
        <span class="oversize__sep">·</span>
        <button class="link-btn oversize__force" @click="confirmPending">
          仍要载入
        </button>
        <button class="link-btn" @click="cancelLoad">取消</button>
      </div>
    </div>
    <p v-if="error" class="input-pane__error" role="alert">{{ error }}</p>

    <input
      ref="fileInput"
      type="file"
      class="input-pane__file"
      @change="onFileChange"
    />
  </div>
</template>

<style scoped>
.input-pane {
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
  box-shadow: var(--shadow-sm);
  transition: border-color 0.18s, box-shadow 0.18s;
}
.input-pane:focus-within {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px var(--ring);
}
.input-pane__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--panel-soft);
}
.input-pane__label {
  font-weight: 600;
  font-size: 13px;
  letter-spacing: 0.01em;
}
.input-pane__actions {
  display: flex;
  gap: 14px;
}
.link-btn {
  border: none;
  background: none;
  color: var(--text-muted);
  font-size: 13px;
  padding: 0;
  transition: color 0.16s;
}
.link-btn:hover {
  color: var(--primary);
}
.input-pane__drop {
  position: relative;
  flex: 1;
}
.input-pane__drop--over .input-pane__textarea {
  filter: blur(1px);
}
.input-pane__textarea {
  width: 100%;
  height: 300px;
  resize: none;
  border: none;
  outline: none;
  padding: 14px;
  background: transparent;
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.7;
  color: var(--text);
  display: block;
}
.input-pane__textarea::placeholder {
  color: var(--text-muted);
  opacity: 0.7;
}
.input-pane__overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: var(--primary-soft);
  border: 2px dashed var(--primary);
  border-radius: var(--radius);
  color: var(--primary);
  font-weight: 600;
  pointer-events: none;
}
.input-pane__file {
  display: none;
}
.input-pane__error {
  margin: 0;
  padding: 8px 14px;
  color: var(--removed-fg);
  font-size: 12.5px;
}

/* 超上限确认条 */
.oversize {
  padding: 10px 14px;
  border-top: 1px solid var(--border);
  background: var(--panel-soft);
  font-size: 12.5px;
}
.oversize__msg {
  margin: 0 0 8px;
  color: var(--text);
  line-height: 1.6;
}
.oversize__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.oversize__limit {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
}
.oversize__limit input {
  width: 56px;
  padding: 3px 6px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12.5px;
}
.oversize__sep {
  color: var(--border-strong);
}
.oversize__force {
  color: var(--removed-fg);
}
</style>
