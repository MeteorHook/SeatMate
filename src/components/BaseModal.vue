<script setup lang="ts">
const props = withDefaults(
  defineProps<{ title?: string; subtitle?: string; icon?: string; persistent?: boolean }>(),
  { icon: '✨', persistent: false },
)
const emit = defineEmits<{ close: [] }>()

function onOverlayClick() {
  // 输入类弹窗不允许点遮罩关闭，防止误触丢失数据
  if (!props.persistent) emit('close')
}
</script>

<template>
  <div class="modal-overlay" @click.self="onOverlayClick">
    <div class="modal-card">
      <button class="modal-close" type="button" @click="$emit('close')">×</button>

      <div class="modal-header">
        <span class="deco deco-a"></span>
        <span class="deco deco-b"></span>
        <div class="modal-icon-wrap">
          <span class="modal-icon">{{ icon }}</span>
        </div>
        <h2 v-if="title" class="modal-title">{{ title }}</h2>
        <p v-if="subtitle" class="modal-subtitle">{{ subtitle }}</p>
      </div>

      <div class="modal-body"><slot /></div>
    </div>
  </div>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(148, 163, 184, 0.35);
  backdrop-filter: blur(3px);
}

.modal-card {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(440px, 100%);
  max-height: calc(100vh - 48px);
  overflow: hidden;
  padding: 0;
  border-radius: 22px;
  background: #fff;
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.18);
}

.modal-close {
  position: absolute;
  top: 14px;
  right: 14px;
  z-index: 2;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.8);
  color: #64748b;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.modal-close:hover {
  background: #e2e8f0;
}

.modal-header {
  position: relative;
  flex-shrink: 0;
  overflow: hidden;
  padding: 28px 28px 20px;
  text-align: center;
  background: linear-gradient(135deg, #eef2ff 0%, #f0fdfa 100%);
  border-bottom: 1px solid #e2e8f0;
}

.deco {
  position: absolute;
  border-radius: 50%;
  filter: blur(1px);
  opacity: 0.5;
}

.deco-a {
  width: 90px;
  height: 90px;
  top: -34px;
  left: -26px;
  background: rgba(129, 140, 248, 0.28);
}

.deco-b {
  width: 70px;
  height: 70px;
  right: -20px;
  bottom: -30px;
  background: rgba(16, 185, 129, 0.22);
}

.modal-icon-wrap {
  position: relative;
  display: grid;
  place-items: center;
  width: 58px;
  height: 58px;
  margin: 0 auto 12px;
  border-radius: 18px;
  background: linear-gradient(135deg, #10b981, #0ea5e9);
  box-shadow: 0 8px 18px rgba(16, 185, 129, 0.28);
}

.modal-icon {
  font-size: 28px;
  line-height: 1;
}

.modal-title {
  position: relative;
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  color: #1e293b;
}

.modal-subtitle {
  position: relative;
  margin: 7px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: #64748b;
}

.modal-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  margin: 0 6px 6px;
  padding: 22px 8px;
  border-radius: 0 0 16px 16px;
  scrollbar-width: thin;
  scrollbar-color: #cbd5e1 transparent;
}

.modal-body::-webkit-scrollbar {
  width: 6px;
}

.modal-body::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: #cbd5e1;
}
</style>
