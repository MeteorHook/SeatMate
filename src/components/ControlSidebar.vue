<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BaseModal from './BaseModal.vue'
import type { ClassSummary, DisplaySettings } from '../composables/useSeating'
import type { ArrangeSettings, PodiumPosition, Student } from '../utils/seating'
import {
  countDuplicateStudents,
  downloadTemplate,
  parseRosterFile,
  parseRosterText,
  type ImportedSeatLayout,
} from '../utils/roster'
import { themePalettes } from '../utils/theme'
import { alertDialog, downloadDialog } from '../composables/useDialog'

const props = defineProps<{
  settings: ArrangeSettings
  message: string
  students: Student[]
  rosterTick: number
  seatedCount: number
  classList: ClassSummary[]
  activeClassId: string
  display: DisplaySettings
  forbiddenPairs: Array<{ a: string; b: string }>
}>()
const emit = defineEmits<{
  arrange: []
  alternative: []
  random: []
  'update-layout': []
  clear: []
  history: []
  'add-class': []
  'rename-class': []
  'delete-class': []
  'switch-class': [id: string]
  'import-students': [students: Student[], singleSheet: boolean, seatLayout?: ImportedSeatLayout, append?: boolean]
  'restore-identities': []
  'remove-all-students': []
  'apply-seat-total': [total: number]
  'toggle-auto-generate': [enabled: boolean]
  shift: [payload: { mode: string; indices: number[] }]
  'add-forbidden': [payload: { a: string; b: string }]
  'remove-forbidden': [payload: { a: string; b: string }]
  'clear-forbidden': []
  'update-podium': [position: PodiumPosition]
}>()

function onPodiumChange(event: Event) {
  emit('update-podium', (event.target as HTMLSelectElement).value as PodiumPosition)
}

async function handleDownloadTemplate() {
  await downloadTemplate()
  await downloadDialog(
    '下载完成',
    '文件「学生名单模板.xlsx」已开始下载，请到系统下载文件夹查看。',
    '学生名单模板.xlsx',
    '⬇️',
  )
}

function syncSeatTotal() {
  props.settings.seatTotal = props.settings.rowCount * props.settings.colCount
}

// 过道值：0 表示不设过道；范围 0 ~ 列数，非负整数。输入只改本地值，点按钮才提交
const localAisleEvery = ref(props.settings.aisleEvery)
watch(
  () => props.settings.aisleEvery,
  (value) => { localAisleEvery.value = value },
)
function commitAisle() {
  const cols = Math.max(1, Math.floor(props.settings.colCount) || 1)
  const value = Math.max(0, Math.floor(Number(localAisleEvery.value) || 0))
  props.settings.aisleEvery = Math.min(value, cols)
}

function onClassChange(event: Event) {
  emit('switch-class', (event.target as HTMLSelectElement).value)
}

function onAutoGenerateChange(event: Event) {
  emit('toggle-auto-generate', (event.target as HTMLInputElement).checked)
}

const showForbidden = ref(false)
const forbidA = ref('')
const forbidB = ref('')

function studentName(id: string): string {
  return props.students.find((student) => student.id === id)?.name ?? '未知学生'
}

async function addForbidden() {
  if (!forbidA.value || !forbidB.value) {
    await alertDialog('无法添加', '请选择两名学生', '⚠️')
    return
  }
  if (forbidA.value === forbidB.value) {
    await alertDialog('无法添加', '请选择两名不同的学生', '⚠️')
    return
  }
  emit('add-forbidden', { a: forbidA.value, b: forbidB.value })
  forbidA.value = ''
  forbidB.value = ''
}

const fileInput = ref<HTMLInputElement | null>(null)
const showPaste = ref(false)
const pasteText = ref('')
const pasteResult = computed(() => parseRosterText(pasteText.value))
const pastePreview = computed(() => pasteResult.value.students)
const pasteErrors = computed(() => pasteResult.value.errors)
const pasteDuplicateCount = computed(() =>
  countDuplicateStudents(pastePreview.value, props.students),
)
const pasteNewCount = computed(() => pastePreview.value.length - pasteDuplicateCount.value)

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    const result = await parseRosterFile(file)
    if (result.students.length) {
      emit('import-students', result.students, result.singleSheet, result.seatLayout)
    } else {
      await alertDialog('导入失败', '未能从文件中解析出学生名单，请检查表格格式。', '⚠️')
    }
  } catch {
    await alertDialog('导入失败', '文件解析失败，请确认是有效的 xlsx / xls / csv 文件。', '⚠️')
  }
  input.value = ''
}

function confirmPaste() {
  if (!pastePreview.value.length) return
  emit('import-students', pastePreview.value, true, undefined, true)
  pasteText.value = ''
  showPaste.value = false
}

const stats = computed(() => {
  // 依赖名单版本号，增删学生后强制重算人数统计
  void props.rosterTick
  return [
    { label: '总数', value: props.students.length },
    { label: '男生', value: props.students.filter((student) => student.gender === '男').length },
    { label: '女生', value: props.students.filter((student) => student.gender === '女').length },
    { label: '未排座', value: props.students.length - props.seatedCount },
  ]
})

const rotation = ref('整列向前轮换')
const rotationRange = ref('')
const rotations = [
  '整列向前轮换',
  '整列向后轮换',
  '整行向左轮换',
  '整行向右轮换',
  '蛇形移位',
  '跨排横移',
]

const wholeGridModes = ['蛇形移位', '跨排横移']

async function applyShift() {
  if (wholeGridModes.includes(rotation.value)) {
    emit('shift', { mode: rotation.value, indices: [] })
    return
  }
  const isRow = rotation.value.includes('行')
  const max = isRow ? props.settings.rowCount : props.settings.colCount
  const text = rotationRange.value.trim()
  const indices = text
    ? text
        .split(/[,，\s]+/)
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value >= 1 && value <= max)
    : Array.from({ length: max }, (_, index) => index + 1)

  if (!indices.length) {
    await alertDialog('范围无效', `请输入 1 到 ${max} 之间的行号或列号，多个用逗号分隔。`, '⚠️')
    return
  }
  emit('shift', { mode: rotation.value, indices })
}

const arrangeModes = [
  { value: 'mutual', label: '互助模式（高分 + 低分结对）' },
  { value: 'scoreHigh', label: '分数优先（高分在前）' },
  { value: 'scoreLow', label: '分数优先（低分在前）' },
  { value: 'heightLow', label: '身高优先（矮 → 高）' },
  { value: 'heightHigh', label: '身高优先（高 → 矮）' },
  { value: 'random', label: '完全随机（不遵守规则）' },
]

const genderRules = [
  { value: 'off', label: '关闭性别规则（推荐）' },
  { value: 'same', label: '尽量同性同桌' },
  { value: 'mixed', label: '尽量异性同桌' },
]

function selectTheme(index: number) {
  const palette = themePalettes[index]
  if (!palette) return
  props.display.theme = index
  props.display.maleColor = palette.male
  props.display.femaleColor = palette.female
}
</script>

<template>
  <aside class="control-sidebar">
    <!-- 班级管理 -->
    <section class="block">
      <div class="block-title">
        <span>🏫 班级管理</span>
        <span class="count-tag">{{ classList.length }} 个班级</span>
      </div>
      <select :value="activeClassId" class="field" @change="onClassChange">
        <option v-for="item in classList" :key="item.id" :value="item.id">
          {{ item.name }}（{{ item.count }}人）
        </option>
      </select>
      <div class="btn-row">
        <button class="mini green" type="button" @click="emit('add-class')">+ 添加班级</button>
        <button class="mini light" type="button" @click="emit('rename-class')">重命名</button>
        <button class="mini pink" type="button" @click="emit('delete-class')">删除</button>
      </div>
      <p class="hint">每个班级的名字、座位方案和名单都是独立且互不影响的。</p>
    </section>

    <!-- 学生名单 -->
    <section class="block">
      <div class="block-title">
        <span>👥 学生名单</span>
        <span class="count-tag">{{ students.length }} 人</span>
      </div>
      <div class="stat-row">
        <div v-for="item in stats" :key="item.label" class="stat">
          <strong>{{ item.value }}</strong>
          <span>{{ item.label }}</span>
        </div>
      </div>
      <div class="import-card">
        <div class="import-title">导入 Excel 名单</div>
        <div class="import-sub">支持 xlsx / xls / csv</div>
        <input
          ref="fileInput"
          type="file"
          accept=".xlsx,.xls,.csv,.txt"
          class="hidden-file"
          @change="onFileChange"
        />
        <button class="wide green" type="button" @click="fileInput?.click()">选择名单文件</button>
        <button class="wide blue" type="button" @click="showPaste = true">粘贴名单导入</button>
      </div>
      <label class="check-row auto-generate-row">
        <input
          :checked="settings.autoGenerate"
          type="checkbox"
          @change="onAutoGenerateChange"
        />
        按导入人数自动生成座位
      </label>
      <div class="btn-row">
        <button class="mini light" type="button" @click="handleDownloadTemplate">下载模板</button>
        <button class="mini light" type="button" @click="emit('restore-identities')">
          恢复学生信息
        </button>
        <button class="mini pink" type="button" @click="emit('clear')">清空座位</button>
      </div>
      <div class="btn-row">
        <button class="wide purple" type="button" @click="emit('history')">📜 历史记录</button>
        <button class="wide pink" type="button" @click="emit('remove-all-students')">
          删除全部学生
        </button>
      </div>
    </section>

    <!-- 教室布局 -->
    <section class="block">
      <div class="block-title"><span>🏫 教室布局</span></div>
      <label class="field-label">座位总数（可大于 {{ students.length }} 人）</label>
      <div class="inline-field">
        <input v-model.number="settings.seatTotal" type="number" class="field" />
        <button
          class="mini green"
          type="button"
          @click="commitAisle(); emit('apply-seat-total', settings.seatTotal)"
        >
          应用
        </button>
      </div>
      <div class="two-cols">
        <div>
          <label class="field-label">排数</label>
          <input
            v-model.number="settings.rowCount"
            type="number"
            min="1"
            class="field"
            @input="syncSeatTotal"
          />
        </div>
        <div>
          <label class="field-label">每排座位数</label>
          <input
            v-model.number="settings.colCount"
            type="number"
            min="1"
            class="field"
            @input="syncSeatTotal"
          />
        </div>
      </div>
      <div class="two-cols">
        <div>
          <label class="field-label">每几列设过道</label>
          <input
            v-model.number="localAisleEvery"
            type="number"
            min="0"
            :max="settings.colCount"
            step="1"
            class="field"
          />
        </div>
        <div>
          <label class="field-label">讲台位置</label>
          <select :value="settings.podiumPosition" class="field" @change="onPodiumChange">
            <option>上方</option>
            <option>下方</option>
            <option>左侧</option>
            <option>右侧</option>
          </select>
        </div>
      </div>
      <button class="wide mint" type="button" @click="commitAisle(); emit('update-layout')">更新教室布局</button>
      <div class="sub-title">🔄 座位整体平移</div>
      <select v-model="rotation" class="field">
        <option v-for="item in rotations" :key="item">{{ item }}</option>
      </select>
      <input
        v-model="rotationRange"
        class="field"
        placeholder="指定范围，如 1,3,5（留空表示全部）"
      />
      <button class="wide mint" type="button" @click="applyShift">应用平移</button>
    </section>

    <!-- 排座规则 -->
    <section class="block">
      <div class="block-title"><span>📐 排座规则</span></div>
      <select v-model="settings.mode" class="field">
        <option v-for="mode in arrangeModes" :key="mode.value" :value="mode.value">
          {{ mode.label }}
        </option>
      </select>
      <label class="check-row">
        <input v-model="settings.visionFirst" type="checkbox" />
        <span>视力优先<small>视力较差的学生优先靠前</small></span>
      </label>
      <label class="check-row">
        <input v-model="settings.avoidForbidden" type="checkbox" />
        <span>避开指定同桌<small>读取“禁止相邻”名单</small></span>
      </label>
      <label class="check-row">
        <input v-model="settings.balancedGroups" type="checkbox" />
        <span>小组能力均衡<small>学习层级分散到各小组</small></span>
      </label>
      <label class="field-label">每几行学生为一组</label>
      <input
        v-model.number="settings.groupRows"
        type="number"
        min="1"
        :max="settings.rowCount"
        step="1"
        class="field"
      />
      <div class="sub-title">性别规则</div>
      <label v-for="rule in genderRules" :key="rule.value" class="radio-row">
        <input v-model="settings.genderRule" type="radio" :value="rule.value" />
        {{ rule.label }}
      </label>
      <button class="wide light" type="button" @click="showForbidden = true">
        🚫 禁止相邻名单（{{ forbiddenPairs.length }}）
      </button>
    </section>

    <!-- 排座操作 -->
    <section class="block">
      <button class="wide green strong" type="button" @click="emit('arrange')">✨ 一键智能排座</button>
      <button class="wide purple" type="button" @click="emit('alternative')">🔄 换一个智能方案</button>
      <button class="wide light" type="button" @click="emit('random')">🎲 完全随机</button>
      <p v-if="message" class="hint">{{ message }}</p>
    </section>

    <!-- 显示设置 -->
    <section class="block">
      <div class="block-title"><span>🎨 显示设置</span></div>
      <div class="switch-row">
        <span>隐藏除姓名外的信息</span>
        <input v-model="display.hideInfo" type="checkbox" class="switch" />
      </div>
      <div class="switch-row">
        <span>显示职务标签</span>
        <input v-model="display.showRole" type="checkbox" class="switch" />
      </div>
      <div class="field-label">主题配色（男女颜色都会变化）</div>
      <div class="themes">
        <button
          v-for="i in 3"
          :key="i"
          class="theme"
          :class="[`theme-${i - 1}`, { active: display.theme === i - 1 }]"
          type="button"
          @click="selectTheme(i - 1)"
        />
      </div>
      <div class="two-cols">
        <div>
          <div class="field-label">男生座位色</div>
          <input v-model="display.maleColor" type="color" class="color-input" />
        </div>
        <div>
          <div class="field-label">女生座位色</div>
          <input v-model="display.femaleColor" type="color" class="color-input" />
        </div>
      </div>
    </section>

    <BaseModal
      v-if="showPaste"
      persistent
      icon="📋"
      title="粘贴名单导入"
      subtitle="支持表格直接粘贴，或用逗号/制表符分隔；第一行可写表头。"
      @close="showPaste = false"
    >
      <div class="paste-panel">
        <textarea
          v-model="pasteText"
          class="paste-input"
          rows="9"
          placeholder="姓名  性别  身高  分数&#10;张三  男  165  85&#10;李四  女  158  92"
        />
        <p class="paste-preview">
          已识别 {{ pastePreview.length }} 名学生<template v-if="pasteDuplicateCount">，其中
          {{ pasteDuplicateCount }} 名已存在，将新增 {{ pasteNewCount }} 名</template>
        </p>
        <p v-for="error in pasteErrors" :key="error" class="paste-error">{{ error }}</p>
        <button class="wide green" type="button" :disabled="!pastePreview.length" @click="confirmPaste">
          导入 {{ pasteNewCount }} 名学生
        </button>
      </div>
    </BaseModal>

    <BaseModal
      v-if="showForbidden"
      persistent
      icon="🚫"
      title="禁止相邻名单"
      subtitle="开启「避开指定同桌」后，这些学生不会被排为同桌。"
      @close="showForbidden = false"
    >
      <div class="forbidden-panel">
        <select v-model="forbidA" class="field">
          <option value="" disabled>选择学生 A</option>
          <option v-for="student in students" :key="student.id" :value="student.id">
            {{ student.name }}
          </option>
        </select>
        <select v-model="forbidB" class="field">
          <option value="" disabled>选择学生 B</option>
          <option v-for="student in students" :key="student.id" :value="student.id">
            {{ student.name }}
          </option>
        </select>
        <button class="wide green" type="button" @click="addForbidden">添加禁对</button>
        <ul class="forbidden-list">
          <li v-for="pair in forbiddenPairs" :key="`${pair.a}-${pair.b}`">
            <span>{{ studentName(pair.a) }} ↔ {{ studentName(pair.b) }}</span>
            <button
              type="button"
              @click="emit('remove-forbidden', pair)"
            >
              移除
            </button>
          </li>
          <li v-if="!forbiddenPairs.length" class="empty-pair">暂无禁对</li>
        </ul>
        <button
          v-if="forbiddenPairs.length"
          class="wide pink"
          type="button"
          @click="emit('clear-forbidden')"
        >
          清空全部
        </button>
      </div>
    </BaseModal>
  </aside>
</template>

<style scoped>
.control-sidebar {
  display: flex;
  flex-direction: column;
  flex: 0 0 300px;
  width: 300px;
  min-height: 0;
  overflow-y: auto;
  padding: 14px;
  gap: 12px;
  background: #f8fafc;
  border-right: 1px solid #e2e8f0;
}

.block {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 14px;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06);
}

.block-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 700;
  color: #1e293b;
}

.count-tag {
  padding: 2px 8px;
  border-radius: 999px;
  background: #ecfdf5;
  color: #059669;
  font-size: 11px;
  font-weight: 500;
}

.sub-title {
  margin-top: 3px;
  font-size: 12px;
  font-weight: 600;
  color: #475569;
}

.field {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #334155;
  font-size: 12px;
  outline: none;
}

.field:focus {
  border-color: #10b981;
}

.field-label {
  font-size: 11px;
  color: #64748b;
}

.hint {
  font-size: 11px;
  line-height: 1.5;
  color: #94a3b8;
}

.btn-row {
  display: flex;
  gap: 6px;
}

.two-cols {
  display: flex;
  gap: 8px;
}

.two-cols > div {
  flex: 1;
  min-width: 0;
}

.inline-field {
  display: flex;
  gap: 6px;
}

.inline-field .field {
  flex: 1;
}

.mini,
.wide {
  border-radius: 8px;
  font-size: 12px;
  cursor: pointer;
}

.mini {
  flex: 1;
  padding: 7px 6px;
  border: 1px solid #e2e8f0;
  white-space: nowrap;
}

.wide {
  width: 100%;
  padding: 9px;
  border: 1px solid transparent;
}

.green {
  border-color: #10b981;
  background: #10b981;
  color: #fff;
}

.green:hover {
  background: #059669;
}

.blue {
  border-color: #3b82f6;
  background: #3b82f6;
  color: #fff;
}

.blue:hover {
  background: #2563eb;
}

.purple {
  border-color: #7c3aed;
  background: #7c3aed;
  color: #fff;
}

.purple:hover {
  background: #6d28d9;
}

.light {
  border-color: #e2e8f0;
  background: #f8fafc;
  color: #475569;
}

.light:hover {
  background: #f1f5f9;
}

.pink {
  border-color: #ffe4e6;
  background: #fff1f2;
  color: #e11d48;
}

.mint {
  border-color: #ccfbf1;
  background: #ecfdf5;
  color: #0d9488;
  font-weight: 600;
}

.strong {
  font-weight: 700;
  font-size: 13px;
}

.stat-row {
  display: flex;
  gap: 6px;
}

.stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 7px 2px;
  border-radius: 8px;
  background: #f8fafc;
}

.stat strong {
  font-size: 15px;
  color: #1e293b;
}

.stat span {
  font-size: 10px;
  color: #94a3b8;
}

.import-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border-radius: 9px;
  background: #f0fdfa;
}

.import-title {
  font-size: 12px;
  font-weight: 600;
  color: #0f766e;
}

.import-sub {
  font-size: 10px;
  color: #94a3b8;
}

.check-row,
.radio-row {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  font-size: 12px;
  color: #334155;
  cursor: pointer;
}

.auto-generate-row {
  padding: 8px 10px;
  border-radius: 8px;
  background: #f8fafc;
}

.check-row input,
.radio-row input {
  margin-top: 2px;
  accent-color: #10b981;
}

.check-row small {
  display: block;
  font-size: 10px;
  color: #94a3b8;
}

.switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #334155;
}

.switch {
  width: 34px;
  height: 18px;
  appearance: none;
  border-radius: 999px;
  background: #cbd5e1;
  position: relative;
  cursor: pointer;
  transition: background 0.2s;
}

.switch::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.2s;
}

.switch:checked {
  background: #10b981;
}

.switch:checked::after {
  transform: translateX(16px);
}

.themes {
  display: flex;
  gap: 8px;
}

.theme {
  width: 42px;
  height: 35px;
  border: 2px solid transparent;
  border-radius: 9px;
  cursor: pointer;
}

.theme.active {
  border-color: #10b981;
}

.theme-0 {
  background: linear-gradient(135deg, #10b981 50%, #a5b4fc 50%);
}

.theme-1 {
  background: linear-gradient(135deg, #f472b6 50%, #fbcfe8 50%);
}

.theme-2 {
  background: linear-gradient(135deg, #3b82f6 50%, #bfdbfe 50%);
}

.color-input {
  width: 100%;
  height: 34px;
  padding: 2px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  cursor: pointer;
}

.hidden-file {
  display: none;
}

.paste-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 4px 8px;
}

.paste-preview,
.paste-error {
  margin: 0;
  font-size: 12px;
  color: #64748b;
}

.paste-preview {
  color: #0d9488;
  font-weight: 600;
}

.paste-error {
  color: #e11d48;
}

.paste-input {
  width: 100%;
  padding: 10px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  resize: vertical;
  outline: none;
}

.paste-input:focus {
  border-color: #10b981;
}

.wide:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.forbidden-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 4px 8px;
}

.forbidden-list {
  flex: 1;
  min-height: 60px;
  max-height: 220px;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
}

.forbidden-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 8px;
  border-bottom: 1px solid #f1f5f9;
  font-size: 12px;
  color: #334155;
}

.forbidden-list li button {
  padding: 3px 8px;
  border: 1px solid #ffe4e6;
  border-radius: 6px;
  background: #fff1f2;
  color: #e11d48;
  font-size: 11px;
  cursor: pointer;
}

.empty-pair {
  justify-content: center;
  color: #94a3b8 !important;
}
</style>
