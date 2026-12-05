<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import BaseModal from './BaseModal.vue'
import { alertDialog, closeDialog, dialogState, setDialogMounted } from '../composables/useDialog'
import { openDownloadsFolder } from '../utils/system'

const input = ref('')

onMounted(() => setDialogMounted(true))
onUnmounted(() => setDialogMounted(false))

watch(
  () => dialogState.current,
  (current) => {
    if (current?.kind === 'prompt') input.value = current.defaultValue ?? ''
  },
)

async function finishDownloads(fileName?: string) {
  if (!(await openDownloadsFolder(fileName))) {
    await alertDialog('无法打开', '无法自动打开下载文件夹，请手动到系统下载目录查看。', '⚠️')
  }
}

async function submit() {
  const current = dialogState.current
  if (!current || current.kind === 'choices') return
  if (current.kind === 'prompt') {
    closeDialog(input.value.trim() ? input.value.trim() : null)
  } else {
    closeDialog(true)
  }
  if (current.openDownloads) await finishDownloads(current.downloadFileName)
}

function cancel() {
  const kind = dialogState.current?.kind
  closeDialog(kind === 'prompt' || kind === 'choices' ? null : false)
}

async function closeByMask() {
  const current = dialogState.current
  if (!current) return
  closeDialog(
    current.kind === 'confirm'
      ? false
      : current.kind === 'prompt' || current.kind === 'choices'
        ? null
        : true,
  )
  if (current.openDownloads) await finishDownloads(current.downloadFileName)
}
</script>

<template>
  <BaseModal
    v-if="dialogState.current"
    :icon="dialogState.current.icon"
    :title="dialogState.current.title"
    @close="closeByMask"
  >
    <div class="dialog-body">
      <p class="dialog-message">{{ dialogState.current.message }}</p>
      <input
        v-if="dialogState.current.kind === 'prompt'"
        v-model="input"
        class="dialog-input"
        placeholder="请输入名称"
        @keyup.enter="submit"
      />
      <div v-if="dialogState.current.kind === 'choices'" class="dialog-choices">
        <button
          v-for="choice in dialogState.current.choices"
          :key="choice.value"
          class="dialog-btn choice"
          type="button"
          @click="closeDialog(choice.value)"
        >
          {{ choice.label }}
        </button>
      </div>
      <div v-else class="dialog-actions">
        <button
          v-if="dialogState.current.kind !== 'alert'"
          class="dialog-btn secondary"
          type="button"
          @click="cancel"
        >
          取消
        </button>
        <button class="dialog-btn primary" type="button" @click="submit">
          {{
            dialogState.current.kind === 'confirm'
              ? '确定'
              : dialogState.current.kind === 'prompt'
                ? '保存'
                : '知道了'
          }}
        </button>
      </div>
    </div>
  </BaseModal>
</template>

<style scoped>
.dialog-body {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.dialog-message {
  margin: 0;
  font-size: 14px;
  line-height: 1.7;
  color: #475569;
  text-align: center;
}

.dialog-input {
  width: 100%;
  padding: 11px 13px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  font-size: 14px;
  outline: none;
}

.dialog-input:focus {
  border-color: #10b981;
}

.dialog-actions {
  display: flex;
  justify-content: center;
  gap: 10px;
}

.dialog-choices {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dialog-btn.choice {
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #334155;
}

.dialog-btn.choice:hover {
  border-color: #10b981;
  background: #ecfdf5;
}

.dialog-btn {
  min-width: 104px;
  padding: 11px 18px;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.dialog-btn.primary {
  border: none;
  background: linear-gradient(135deg, #10b981, #059669);
  color: #fff;
  box-shadow: 0 6px 14px rgba(16, 185, 129, 0.25);
}

.dialog-btn.secondary {
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #475569;
}
</style>
