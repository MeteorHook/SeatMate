<script setup lang="ts">
import { nextTick, ref } from 'vue'
import ControlSidebar from './components/ControlSidebar.vue'
import SeatBoard from './components/SeatBoard.vue'
import StudentPanel from './components/StudentPanel.vue'
import BaseModal from './components/BaseModal.vue'
import AppDialog from './components/AppDialog.vue'
import { useSeating } from './composables/useSeating'
import { alertDialog, confirmDialog, downloadDialog } from './composables/useDialog'
import { exportSeatExcel, exportSeatImage, printSeatTable } from './utils/exporter'
import {
  findForbiddenConflicts,
  rotateColumn,
  rotateRow,
  snakeShift,
  crossRowShift,
  swapSeats,
  type Position,
  type SeatGrid,
} from './utils/seating'

const {
  students,
  rosterTick,
  settings,
  grid,
  highlightSeatIds,
  history,
  classList,
  activeClassId,
  display,
  welcomeSeen,
  setWelcomeSeen,
  message,
  seatedCount,
  arrange,
  alternative,
  randomize,
  updateLayout,
  revertLayout,
  setPodiumPosition,
  clearSeats,
  toggleLock,
  swap,
  placeStudentAt,
  clearSeatAt,
  undo,
  restoreHistory,
  clearHistory,
  resetAll,
  backup,
  restoreBackup,
  importStudents,
  restoreIdentities,
  addStudent,
  updateStudent,
  removeStudent,
  removeAllStudents,
  forbiddenPairs,
  addForbiddenPair,
  removeForbiddenPair,
  clearForbidden,
  applySeatTotal,
  toggleAutoGenerate,
  shiftRow,
  shiftColumn,
  shiftSnake,
  shiftCrossRow,
  addClass,
  renameClass,
  deleteClass,
  switchClass,
} = useSeating()

const restoreInput = ref<HTMLInputElement | null>(null)
const restoring = ref(false)

async function onRestoreFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const confirmed = await confirmDialog(
    '恢复备份',
    '恢复备份会覆盖当前所有本地数据，确定继续吗？',
    '📂',
  )
  if (!confirmed) {
    input.value = ''
    return
  }
  restoring.value = true
  const ok = await restoreBackup(file)
  restoring.value = false
  input.value = ''
  await alertDialog(
    ok ? '恢复成功' : '恢复失败',
    ok ? '备份已恢复' : '备份恢复失败：文件格式无效或损坏',
    ok ? '✅' : '⚠️',
  )
}

const showWelcome = ref(!welcomeSeen.value)
const dontShowAgain = ref(false)

function closeWelcome() {
  if (dontShowAgain.value) setWelcomeSeen(true)
  showWelcome.value = false
}

const showNewClass = ref(false)
const newClassName = ref('')
const newSeatTotal = ref('48')
const newRowCount = ref('6')
const newColCount = ref('8')
const newAisleEvery = ref('2')
const newPodiumPosition = ref<'上方' | '下方' | '左侧' | '右侧'>('上方')

function openNewClass() {
  newClassName.value = ''
  newSeatTotal.value = '48'
  newRowCount.value = '6'
  newColCount.value = '8'
  newAisleEvery.value = '2'
  newPodiumPosition.value = '上方'
  showNewClass.value = true
}

function optionalNumber(value: string | number | null | undefined, fallback: number): number {
  const text = String(value ?? '').trim()
  if (!text) return fallback
  const parsed = Number(text)
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback
}

/** 按近方形规则，根据人数算行列（与 computeBalancedLayout 一致） */
function balancedRowsCols(count: number): { row: number; col: number } {
  const total = Math.max(1, Math.floor(count))
  let best = { row: 1, col: total, diff: total - 1 }
  for (let col = 1; col <= total; col++) {
    const row = Math.ceil(total / col)
    const diff = Math.abs(row - col)
    if (diff < best.diff) best = { row, col, diff }
  }
  return { row: best.row, col: best.col }
}

function hasValue(value: string | number | null | undefined): boolean {
  return String(value ?? '').trim().length > 0
}

// 弹窗内实时联动：输入总数按近方形更新行列；输入行列更新总数
function onTotalInput() {
  if (!hasValue(newSeatTotal.value)) return
  const { row, col } = balancedRowsCols(optionalNumber(newSeatTotal.value, 48))
  newRowCount.value = String(row)
  newColCount.value = String(col)
}
function onRowInput() {
  if (!hasValue(newRowCount.value)) return
  const row = optionalNumber(newRowCount.value, 6)
  const col = optionalNumber(newColCount.value, 8)
  newSeatTotal.value = String(row * col)
}
function onColInput() {
  if (!hasValue(newColCount.value)) return
  const row = optionalNumber(newRowCount.value, 6)
  const col = optionalNumber(newColCount.value, 8)
  newSeatTotal.value = String(row * col)
}

async function submitNewClass() {
  if (!newClassName.value.trim()) {
    await alertDialog('无法创建', '请输入班级名称', '⚠️')
    return
  }
  // 直接提交弹窗上最终显示的三个值
  const row = optionalNumber(newRowCount.value, 6)
  const col = optionalNumber(newColCount.value, 8)
  const total = optionalNumber(newSeatTotal.value, row * col)
  const aisle = optionalNumber(newAisleEvery.value, 2)

  // 过道校验：0~列数，0 表示不设过道
  if (aisle < 0 || aisle > col) {
    await alertDialog(
      '创建失败',
      `每几列设过道需在 0 到 ${col} 之间，当前为 ${aisle}。`,
      '⚠️',
    )
    return
  }

  try {
    await addClass({
      name: newClassName.value.trim(),
      seatTotal: total,
      rowCount: row,
      colCount: col,
      aisleEvery: aisle,
      podiumPosition: newPodiumPosition.value,
    })
    viewMode.value = 'student'
  } finally {
    showNewClass.value = false
  }
}

function handleSwitchClass(id: string) {
  switchClass(id)
  viewMode.value = 'student'
}

const highlightedStudentId = ref<string | null>(null)
const selectedStudentId = ref<string | null>(null)
// 从座位定位学生时递增，令名单滚动到该项
const studentScrollTick = ref(0)
let highlightTimer: number | undefined

function selectStudentFromSeat(id: string) {
  // 只同步名单选中并定位，不再触发座位闪烁高亮
  selectedStudentId.value = id
  studentScrollTick.value += 1
}

function highlightStudent(id: string) {
  // 单击名单同时选中该学生（名单行高亮），并高亮对应座位
  selectedStudentId.value = id
  highlightedStudentId.value = id
  window.clearTimeout(highlightTimer)
  highlightTimer = window.setTimeout(() => {
    highlightedStudentId.value = null
  }, 800)
}

const showExport = ref(false)
const showHistory = ref(false)
const showStudents = ref(true)
const viewMode = ref<'teacher' | 'student'>('student')

function formatTime(time: number) {
  return new Date(time).toLocaleString('zh-CN', { hour12: false })
}

async function confirmReset() {
  const confirmed = await confirmDialog(
    '重置数据',
    '确定要清空本地数据并恢复示例班级吗？此操作不可撤销。',
    '⟳',
  )
  if (confirmed) resetAll()
}

const exportingImage = ref(false)

function currentClassName() {
  return classList.value.find((item) => item.id === activeClassId.value)?.name ?? '座位表'
}

async function handleBackup() {
  const fileName = `座位数据备份-${new Date().toISOString().slice(0, 10)}.json`
  backup()
  await downloadDialog('下载完成', `文件「${fileName}」已开始下载，请到系统下载文件夹查看。`, fileName, '⬇️')
}

async function handleImageExport() {
  const element = document.getElementById('seat-board-body')
  if (!element) return
  exportingImage.value = true
  try {
    const fileName = `${currentClassName()}座位表.jpg`
    await exportSeatImage(element, currentClassName())
    message.value = '高清图片已导出'
    showExport.value = false
    await downloadDialog(
      '下载完成',
      `文件「${fileName}」已开始下载，请到系统下载文件夹查看。`,
      fileName,
      '⬇️',
    )
  } catch {
    await alertDialog('导出失败', '图片导出失败，请重试', '⚠️')
  } finally {
    exportingImage.value = false
  }
}

async function handleExcelExport() {
  try {
    const fileName = `${currentClassName()}座位表.xlsx`
    await exportSeatExcel(grid.value, settings.value, currentClassName(), students.value)
    message.value = 'Excel 座位表已导出'
    showExport.value = false
    await downloadDialog(
      '下载完成',
      `文件「${fileName}」已开始下载，请到系统下载文件夹查看。`,
      fileName,
      '⬇️',
    )
  } catch {
    await alertDialog('导出失败', 'Excel 导出失败，请重试', '⚠️')
  }
}

async function handlePrint() {
  showExport.value = false
  await nextTick()
  printSeatTable()
}

async function handleUpdateLayout() {
  if (!updateLayout()) {
    revertLayout()
    await alertDialog('座位不足', '座位不足，请增加排数或每排座位数后再应用。', '⚠️')
  }
}

async function handleApplySeatTotal(total: number) {
  if (!applySeatTotal(total)) {
    revertLayout()
    await alertDialog('座位不足', '座位不足，请增加座位总数后再应用。', '⚠️')
  }
}

type Conflict = { a: string; b: string }

function conflictLabel(conflicts: Conflict[]): string {
  return conflicts
    .map(({ a, b }) => {
      const nameA = students.value.find((student) => student.id === a)?.name ?? a
      const nameB = students.value.find((student) => student.id === b)?.name ?? b
      return `${nameA} 与 ${nameB}`
    })
    .join('、')
}

/** 操作结果若新增禁止相邻冲突，先询问用户是否继续 */
async function confirmForbidden(nextGrid: SeatGrid, action: string): Promise<boolean> {
  if (!settings.value.avoidForbidden) return true
  const before = findForbiddenConflicts(grid.value, students.value, settings.value)
  const existing = new Set(before.map(({ a, b }) => `${a}|${b}`))
  const added = findForbiddenConflicts(nextGrid, students.value, settings.value).filter(
    ({ a, b }) => !existing.has(`${a}|${b}`),
  )
  if (!added.length) return true
  return confirmDialog(
    '禁止相邻冲突',
    `${action}后 ${conflictLabel(added)} 会成为同桌，确定仍要执行吗？`,
    '🚫',
  )
}

async function handleSwap(from: Position, to: Position) {
  if (!(await confirmForbidden(swapSeats(grid.value, from, to), '交换座位'))) return
  swap(from, to)
}

async function handleShift(payload: { mode: string; indices: number[] }) {
  const { mode, indices } = payload

  // 整体操作：蛇形移位 / 跨排横移，不走逐行循环
  if (mode === '蛇形移位' || mode === '跨排横移') {
    const hasLocked = grid.value.some((row) => row.some((cell) => cell.locked && cell.studentId))
    const keepLocked = hasLocked
      ? await confirmDialog(
          '锁定座位平移',
          `${mode}时检测到锁定学生。确定：保持锁定且不参与移动；取消：解除锁定后移动。`,
          '🔒',
        )
      : true
    const isSnake = mode === '蛇形移位'
    const preview = isSnake
      ? snakeShift(grid.value, 'forward', keepLocked)
      : crossRowShift(grid.value, 'right', keepLocked)
    if (!(await confirmForbidden(preview, mode))) return
    if (isSnake) shiftSnake('forward', keepLocked)
    else shiftCrossRow('right', keepLocked)
    return
  }

  const isRow = mode.includes('行')
  const direction = (isRow
    ? mode === '整行向左轮换' ? 'left' : 'right'
    : mode === '整列向前轮换' ? 'forward' : 'backward') as
    | 'left'
    | 'right'
    | 'forward'
    | 'backward'

  for (const index of indices) {
    const position = index - 1
    const hasLocked = isRow
      ? Boolean(grid.value[position]?.some((cell) => cell.locked && cell.studentId))
      : grid.value.some((row) => Boolean(row[position]?.locked && row[position]?.studentId))
    const keepLocked = hasLocked
      ? await confirmDialog(
          '锁定座位轮换',
          isRow
            ? `第 ${index} 排有锁定学生。确定：保持锁定且不参与轮换；取消：解除锁定后轮换。`
            : `第 ${index} 列有锁定学生。确定：保持锁定且不参与轮换；取消：解除锁定后轮换。`,
          '🔒',
        )
      : true

    const preview = isRow
      ? rotateRow(grid.value, position, direction as 'left' | 'right', keepLocked)
      : rotateColumn(
          grid.value,
          position,
          direction as 'forward' | 'backward',
          settings.value,
          keepLocked,
        )
    if (!(await confirmForbidden(preview, '本次平移'))) continue

    if (isRow) shiftRow(position, direction as 'left' | 'right', keepLocked)
    else shiftColumn(position, direction as 'forward' | 'backward', keepLocked)
  }
  message.value = `已平移 ${indices.length} ${isRow ? '行' : '列'}`
}
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-logo">班</span>
        <div>
          <div class="brand-name">智慧班级 · 智能排座助手</div>
          <div class="brand-sub">响应式布局 · 学生信息默认仅本地存储</div>
        </div>
      </div>
      <div class="top-actions">
        <button class="ghost" type="button" @click="undo">↩ 撤销</button>
        <button class="ghost" type="button" @click="confirmReset">⟳ 重置</button>
        <input
          ref="restoreInput"
          type="file"
          accept=".json,application/json"
          class="hidden-file"
          @change="onRestoreFile"
        />
        <button class="ghost" type="button" @click="handleBackup">💾 备份</button>
        <button class="ghost" type="button" :disabled="restoring" @click="restoreInput?.click()">
          {{ restoring ? '恢复中…' : '📂 恢复' }}
        </button>
        <button class="export" type="button" @click="showExport = true">↗ 导出</button>
      </div>
    </header>

    <div class="workspace">
      <ControlSidebar
        :settings="settings"
        :message="message"
        :students="students"
        :roster-tick="rosterTick"
        :seated-count="seatedCount"
        :class-list="classList"
        :active-class-id="activeClassId"
        :display="display"
        :forbidden-pairs="forbiddenPairs"
        @arrange="arrange"
        @alternative="alternative"
        @random="randomize"
        @update-layout="handleUpdateLayout"
        @update-podium="setPodiumPosition"
        @clear="clearSeats"
        @history="showHistory = true"
        @import-students="importStudents"
        @restore-identities="restoreIdentities"
        @remove-all-students="removeAllStudents"
        @apply-seat-total="handleApplySeatTotal"
        @toggle-auto-generate="toggleAutoGenerate"
        @shift="handleShift"
        @add-forbidden="(payload) => addForbiddenPair(payload.a, payload.b)"
        @remove-forbidden="(payload) => removeForbiddenPair(payload.a, payload.b)"
        @clear-forbidden="clearForbidden"
        @add-class="openNewClass"
        @rename-class="renameClass(activeClassId)"
        @delete-class="deleteClass(activeClassId)"
        @switch-class="handleSwitchClass"
      />
      <SeatBoard
        v-model:view-mode="viewMode"
        :grid="grid"
        :settings="settings"
        :display="display"
        :message="message"
        :seated-count="seatedCount"
        :total-count="students.length"
        :students-visible="showStudents"
        :students="students"
        :class-name="currentClassName()"
        :highlight-student-id="highlightedStudentId"
        :highlight-seat-ids="highlightSeatIds"
        @toggle-lock="toggleLock"
        @swap="handleSwap"
        @toggle-students="showStudents = !showStudents"
        @select-student="selectStudentFromSeat"
        @drop-student="placeStudentAt"
      />
      <StudentPanel
        v-if="showStudents"
        :students="students"
        :roster-tick="rosterTick"
        :grid="grid"
        :selected-student-id="selectedStudentId"
        :scroll-tick="studentScrollTick"
        @select-student="highlightStudent"
        @close="showStudents = false"
        @add-student="(payload) => addStudent(payload.data, payload.shiftExisting)"
        @update-student="(payload) => updateStudent(payload.id, payload.data, payload.shiftExisting)"
        @remove-student="(payload) => removeStudent(payload.id, payload.renumber)"
        @clear-seat="clearSeatAt"
      />
    </div>

    <BaseModal
      v-if="showWelcome"
      icon="🏫"
      title="欢迎使用智能排座助手"
      subtitle="你可以新建自己的空白班级，也可以先使用示例名单体验智能排座、拖拽换座和座位平移。"
      @close="closeWelcome"
    >
      <div class="welcome">
        <button class="welcome-primary" type="button" @click="closeWelcome(); openNewClass()">
          + 新建我的班级
        </button>
        <button class="welcome-secondary" type="button" @click="closeWelcome">先体验示例班级</button>
        <label class="welcome-check">
          <input v-model="dontShowAgain" type="checkbox" />
          不再显示此弹窗
        </label>
        <small>所有学生数据仅保存在当前电脑的浏览器中，不会上传网络。</small>
      </div>
    </BaseModal>

    <BaseModal
      v-if="showExport"
      icon="📤"
      title="选择导出格式"
      subtitle="把当前座位表保存到本地"
      @close="showExport = false"
    >
      <div class="export-options">
        <button
          class="opt opt-purple"
          type="button"
          :disabled="exportingImage"
          @click="handleImageExport"
        >
          {{ exportingImage ? '正在生成图片…' : '🖼 导出为高清图片（JPG）' }}
        </button>
        <button class="opt opt-green" type="button" @click="handleExcelExport">
          📊 导出为 Excel 表格
        </button>
        <button class="opt opt-light" type="button" @click="handlePrint">🖨 A4 横向打印</button>
        <p>图片会按照当前主题、隐藏信息设置生成。</p>
        <p class="download-tip">⬇️ 导出文件会保存到系统下载文件夹，请在下载目录中查看。</p>
      </div>
    </BaseModal>

    <BaseModal
      v-if="showHistory"
      icon="📜"
      title="历史记录"
      subtitle="选择一条记录，恢复到当时的排座状态"
      @close="showHistory = false"
    >
      <div class="history-list">
        <div class="history-scroll">
          <p v-if="!history.length" class="history-empty">暂无历史记录</p>
          <div v-for="item in history" :key="item.id" class="history-item">
            <div class="history-info">
              <strong>{{ item.label }}</strong>
              <span>{{ formatTime(item.time) }}</span>
            </div>
            <button
              class="history-restore"
              type="button"
              @click="restoreHistory(item.id); showHistory = false"
            >
              恢复
            </button>
          </div>
        </div>
        <button v-if="history.length" class="history-clear" type="button" @click="clearHistory">
          清空历史记录
        </button>
      </div>
    </BaseModal>

    <BaseModal
      v-if="showNewClass"
      persistent
      icon="🏫"
      title="新建班级"
      subtitle="班级名称为必填项，其余留空则使用默认教室布局"
      @close="showNewClass = false"
    >
      <div class="new-class-form">
        <label class="new-class-field">
          <span>班级名称 *</span>
          <input v-model="newClassName" class="field" placeholder="例如：三年三班" />
        </label>
        <div class="new-class-grid">
          <label class="new-class-field">
            <span>座位总数</span>
            <input v-model="newSeatTotal" type="number" class="field" placeholder="48" @input="onTotalInput" />
          </label>
          <label class="new-class-field">
            <span>每几列设过道</span>
            <input v-model="newAisleEvery" type="number" class="field" placeholder="2" />
          </label>
          <label class="new-class-field">
            <span>排数</span>
            <input v-model="newRowCount" type="number" class="field" placeholder="6" @input="onRowInput" />
          </label>
          <label class="new-class-field">
            <span>每排座位数</span>
            <input v-model="newColCount" type="number" class="field" placeholder="8" @input="onColInput" />
          </label>
        </div>
        <label class="new-class-field">
          <span>讲台位置</span>
          <select v-model="newPodiumPosition" class="field">
            <option>上方</option>
            <option>下方</option>
            <option>左侧</option>
            <option>右侧</option>
          </select>
        </label>
        <button class="welcome-primary" type="button" @click="submitNewClass">创建班级</button>
      </div>
    </BaseModal>

    <AppDialog />
  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  height: 60px;
  padding: 0 20px;
  background: #ffffff;
  border-bottom: 1px solid #e2e8f0;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.brand-logo {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: linear-gradient(135deg, #10b981, #059669);
  color: #fff;
  font-weight: 700;
}

.brand-name {
  font-size: 15px;
  font-weight: 700;
  color: #1e293b;
}

.brand-sub {
  font-size: 11px;
  color: #94a3b8;
}

.top-actions {
  display: flex;
  gap: 8px;
}

.top-actions button {
  padding: 7px 14px;
  border-radius: 8px;
  font-size: 12px;
  cursor: pointer;
}

.top-actions .ghost {
  border: 1px solid #e2e8f0;
  background: #fff;
  color: #475569;
}

.top-actions .ghost:hover {
  background: #f8fafc;
}

.hidden-file {
  display: none;
}

.top-actions button:disabled {
  opacity: 0.6;
  cursor: wait;
}

.top-actions .export {
  border: none;
  background: linear-gradient(135deg, #7c3aed, #6d28d9);
  color: #fff;
  font-weight: 600;
}

.workspace {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
}

/* 欢迎弹窗 */
.welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 8px 12px 4px;
  text-align: center;
}

.welcome button {
  width: 100%;
  max-width: 320px;
  padding: 13px;
  border-radius: 11px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.welcome-primary {
  border: none;
  background: linear-gradient(135deg, #10b981, #059669);
  color: #fff;
}

.welcome-secondary {
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #334155;
}

.welcome small {
  font-size: 12px;
  color: #94a3b8;
}

.welcome-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #64748b;
  cursor: pointer;
}

.welcome-check input {
  accent-color: #10b981;
}

/* 导出弹窗 */
.export-options {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 8px;
}

.export-options .opt {
  padding: 13px 16px;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.export-options .download-tip {
  color: #0284c7;
  text-align: center;
}

.opt-purple {
  border: none;
  background: linear-gradient(135deg, #7c3aed, #6d28d9);
  color: #fff;
}

.opt-green {
  border: none;
  background: linear-gradient(135deg, #10b981, #059669);
  color: #fff;
}

.opt-light {
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #334155;
}

.export-options p {
  font-size: 12px;
  color: #94a3b8;
  text-align: center;
}

.export-options .opt:disabled {
  opacity: 0.65;
  cursor: wait;
}

/* 历史记录 */
.history-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px 8px 4px;
}

.history-scroll {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: min(340px, 52vh);
  padding-right: 8px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: #cbd5e1 transparent;
}

.history-scroll::-webkit-scrollbar {
  width: 6px;
}

.history-scroll::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: #cbd5e1;
}

.history-empty {
  padding: 24px 0;
  color: #94a3b8;
  font-size: 13px;
  text-align: center;
}

.history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
}

.history-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.history-info strong {
  font-size: 13px;
  color: #334155;
}

.history-info span {
  font-size: 11px;
  color: #94a3b8;
}

.history-restore {
  padding: 5px 12px;
  border: none;
  border-radius: 7px;
  background: #7c3aed;
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}

.history-clear {
  margin-top: 4px;
  padding: 8px;
  border: 1px solid #ffe4e6;
  border-radius: 8px;
  background: #fff1f2;
  color: #e11d48;
  font-size: 12px;
  cursor: pointer;
}

/* 新建班级表单 */
.new-class-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.new-class-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.new-class-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: #475569;
}

.new-class-field .field {
  width: 100%;
  padding: 9px 11px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  font-size: 13px;
  outline: none;
}

.new-class-field .field:focus {
  border-color: #10b981;
}

.new-class-form .welcome-primary {
  width: 100%;
  padding: 12px;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 6px 14px rgba(16, 185, 129, 0.25);
}
</style>
