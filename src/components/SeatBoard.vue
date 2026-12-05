<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { DisplaySettings } from '../composables/useSeating'
import { highlightColorOf } from '../utils/theme'
import {
  buildStudentMap,
  mirrorGrid,
  mirrorPodiumPosition,
  mirrorPosition,
  rotateLayout,
  rotateLayoutPosition,
  studentAt,
  isHorizontalPodium,
  type ArrangeSettings,
  type Position,
  type SeatGrid,
  type Student,
} from '../utils/seating'

const props = defineProps<{
  grid: SeatGrid
  settings: ArrangeSettings
  display: DisplaySettings
  viewMode: 'teacher' | 'student'
  message: string
  seatedCount: number
  totalCount: number
  studentsVisible: boolean
  students: Student[]
  className: string
  highlightStudentId: string | null
  highlightSeatIds: string[]
}>()

// 高亮描边随当前配色方案变化
const highlightColor = computed(() => highlightColorOf(props.display.theme))

function seatStyle(cell: { student?: Student } | undefined) {
  if (!cell?.student) return {}
  const color = cell.student.gender === '男' ? props.display.maleColor : props.display.femaleColor
  return { background: `linear-gradient(145deg, ${color}33, ${color}88)` }
}

// 教师视角看完整信息；学生视角只显示姓名与职务
// 隐藏信息开启时只保留姓名，隐藏学号、性别、身高、分数和职务
const showSeatNumber = computed(() => !props.display.hideInfo)
const showDetails = computed(() => props.viewMode === 'teacher' && !props.display.hideInfo)
const showRoleLabel = computed(() => props.display.showRole && !props.display.hideInfo)

// 教师视角按讲台方向镜像；学生视角保持真实布局
const displayPodiumPosition = computed(() =>
  props.viewMode === 'teacher'
    ? mirrorPodiumPosition(props.settings.podiumPosition)
    : props.settings.podiumPosition,
)
const displayGrid = computed(() => {
  const base = props.viewMode === 'teacher'
    ? mirrorGrid(props.grid, props.settings.podiumPosition)
    : props.grid
  const rotated = rotateLayout(base, props.settings.podiumPosition)
  // 座位只存学生 id，渲染时按名单查学生（改名/改学号后自动同步）
  const byId = buildStudentMap(props.students)
  return rotated.map((row) => row.map((cell) => ({ ...cell, student: studentAt(cell, byId) })))
})

const isRotated90 = computed(() =>
  ['左侧', '右侧'].includes(props.settings.podiumPosition),
)
// 过道间隔；0 表示不设过道，模板里用 hasAisle 判断是否插入过道
const hasAisle = computed(() => props.settings.aisleEvery > 0)
const aisleSize = computed(() => Math.max(1, props.settings.aisleEvery))

/** 显示坐标 → 基准网格坐标（先撤销旋转，再撤销教师镜像） */
function toRealPosition(pos: Position): Position {
  const unrotated = rotateLayoutPosition(
    pos,
    props.settings.podiumPosition,
    props.settings.rowCount,
    props.settings.colCount,
    true,
  )
  return props.viewMode === 'teacher'
    ? mirrorPosition(
        unrotated,
        props.settings.podiumPosition,
        props.settings.rowCount,
        props.settings.colCount,
      )
    : unrotated
}

const podiumClass = computed(() => {
  const classes: Record<string, string> = {
    上方: 'podium-top',
    下方: 'podium-bottom',
    左侧: 'podium-left',
    右侧: 'podium-right',
  }
  return classes[displayPodiumPosition.value] ?? 'podium-top'
})
const isVertical = computed(() => isHorizontalPodium(displayPodiumPosition.value))

const emit = defineEmits<{
  'update:viewMode': [value: 'teacher' | 'student']
  'toggle-lock': [pos: Position]
  swap: [from: Position, to: Position]
  'toggle-students': []
  'select-student': [id: string]
  'drop-student': [id: string, pos: Position]
}>()

const dragged = ref<Position | null>(null)
const hovered = ref<Position | null>(null)

// 高亮目标座位不在可视区时滚动到它，并额外留 24px 余量（避免贴边）
function scrollSeatIntoView(seat: Element) {
  const container = document.getElementById('seat-board-body')
  if (!container) return
  const extra = 24
  const seatRect = seat.getBoundingClientRect()
  const boxRect = container.getBoundingClientRect()
  // 用 clientWidth/clientHeight 排除滚动条：滚动条只占右侧和底部，
  // 若用外边界计算，向右/向下的可视余量会被吃掉，看起来比向上/向左小
  const viewTop = boxRect.top + container.clientTop
  const viewLeft = boxRect.left + container.clientLeft
  const viewRight = viewLeft + container.clientWidth
  const viewBottom = viewTop + container.clientHeight

  let top = 0
  let left = 0
  if (seatRect.top < viewTop) top = seatRect.top - viewTop - extra
  else if (seatRect.bottom > viewBottom) top = seatRect.bottom - viewBottom + extra
  if (seatRect.left < viewLeft) left = seatRect.left - viewLeft - extra
  else if (seatRect.right > viewRight) left = seatRect.right - viewRight + extra

  if (!top && !left) return

  // 水平与垂直都需滚动时：先滚距离长的方向，到位后再滚距离短的
  if (top && left) {
    const verticalFirst = Math.abs(top) >= Math.abs(left)
    const first = verticalFirst ? { top, left: 0 } : { top: 0, left }
    const second = verticalFirst ? { top: 0, left } : { top, left: 0 }
    container.scrollBy({ ...first, behavior: 'smooth' })
    let done = false
    const finish = () => {
      if (done) return
      done = true
      container.removeEventListener('scrollend', finish)
      container.scrollBy({ ...second, behavior: 'smooth' })
    }
    container.addEventListener('scrollend', finish)
    window.setTimeout(finish, 600) // scrollend 不触发时的兜底
  } else {
    container.scrollBy({ top, left, behavior: 'smooth' })
  }
}

// 高亮目标座位不在可视区时自动滚动到该座位
watch(
  () => props.highlightStudentId,
  async (id) => {
    if (!id) return
    await nextTick()
    const seat = document.getElementById('seat-board-body')?.querySelector(
      `[data-student-id="${CSS.escape(id)}"]`,
    )
    if (seat) scrollSeatIntoView(seat)
  },
)

function isDragging(row: number, col: number) {
  const real = toRealPosition({ row, col })
  return dragged.value?.row === real.row && dragged.value?.col === real.col
}

function isHovered(row: number, col: number) {
  const real = toRealPosition({ row, col })
  return hovered.value?.row === real.row && hovered.value?.col === real.col
}

function onDragStart(event: DragEvent, pos: Position) {
  dragged.value = pos
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    // 自定义 MIME 在 dragover 阶段可通过 types 读取（text/plain 的数据此时不可读）
    event.dataTransfer.setData('application/x-seatmate-seat', `${pos.row}-${pos.col}`)
    event.dataTransfer.setData('text/plain', `seat:${pos.row}-${pos.col}`)
  }
}

function isStudentDrag(event: DragEvent): boolean {
  return Boolean(event.dataTransfer?.types.includes('application/x-seatmate-student'))
}

function onDragOver(event: DragEvent, pos: Position) {
  if ((!dragged.value && !isStudentDrag(event)) || props.grid[pos.row]?.[pos.col]?.locked) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  hovered.value = pos
}

function onDragLeave(pos: Position) {
  if (hovered.value?.row === pos.row && hovered.value?.col === pos.col) {
    hovered.value = null
  }
}

function onDrop(event: DragEvent, pos: Position) {
  event.preventDefault()
  const from = dragged.value
  dragged.value = null
  hovered.value = null
  if (props.grid[pos.row]?.[pos.col]?.locked) return
  // 名单拖来的学生：自定义 MIME 里是学生 id
  const payload = event.dataTransfer?.getData('application/x-seatmate-student') ?? ''
  if (payload) {
    emit('drop-student', payload, pos)
    return
  }
  if (!from || (from.row === pos.row && from.col === pos.col)) return
  emit('swap', from, pos)
}

function onDragEnd() {
  dragged.value = null
  hovered.value = null
}

function onSeatClick(student: Student | undefined) {
  if (student) emit('select-student', student.id)
}
</script>

<template>
  <section
    id="seat-board"
    class="seat-board"
    :style="{ '--seat-highlight': highlightColor }"
  >
    <header class="board-header">
      <div>
        <h2>{{ className }}座位表</h2>
        <p v-if="message" class="board-message">{{ message }}</p>
      </div>
      <div class="board-tools">
        <div class="view-toggle">
          <button
            :class="{ active: viewMode === 'teacher' }"
            type="button"
            @click="emit('update:viewMode', 'teacher')"
          >
            教师视角
          </button>
          <button
            :class="{ active: viewMode === 'student' }"
            type="button"
            @click="emit('update:viewMode', 'student')"
          >
            学生视角
          </button>
        </div>
        <span class="saved">已安排 {{ seatedCount }}/{{ totalCount }} · 拖动换座 · 双击锁定</span>
        <button
          class="collapse"
          type="button"
          :title="studentsVisible ? '收起学生名单' : '展开学生名单'"
          @click="emit('toggle-students')"
        >
          {{ studentsVisible ? '›' : '‹' }}
        </button>
      </div>
    </header>

    <div id="seat-board-body" class="board-body">
      <div class="classroom-layout" :class="podiumClass">
        <div class="podium" :class="{ vertical: isVertical }">
          <span class="podium-title">讲台 / 黑板 / 投影区域</span>
        </div>

        <div class="seat-grid">
          <template v-for="(row, rowIndex) in displayGrid" :key="rowIndex">
            <div class="seat-row">
              <template v-for="(cell, colIndex) in row" :key="colIndex">
                <div
                  class="seat"
                  :class="[
                    !cell.student ? 'empty' : cell.student.gender === '男' ? 'male' : 'female',
                    {
                      locked: cell.locked,
                      highlight: Boolean(cell.student && cell.student.id === props.highlightStudentId),
                      'swap-highlight': Boolean(cell.student && props.highlightSeatIds.includes(cell.student.id)),
                      dragging: isDragging(rowIndex, colIndex),
                      'drop-target': isHovered(rowIndex, colIndex),
                    },
                  ]"
                  :style="seatStyle(cell)"
                  :data-student-id="cell.student?.id"
                  :draggable="Boolean(cell.student) && !cell.locked"
                  :title="cell.locked ? '双击解锁座位' : '拖动换座 / 双击锁定'"
                  @dragstart="onDragStart($event, toRealPosition({ row: rowIndex, col: colIndex }))"
                  @dragover="onDragOver($event, toRealPosition({ row: rowIndex, col: colIndex }))"
                  @dragleave="onDragLeave(toRealPosition({ row: rowIndex, col: colIndex }))"
                  @drop="onDrop($event, toRealPosition({ row: rowIndex, col: colIndex }))"
                  @dragend="onDragEnd"
                  @click="onSeatClick(cell.student)"
                  @dblclick="emit('toggle-lock', toRealPosition({ row: rowIndex, col: colIndex }))"
                >
                  <span v-if="cell.locked" class="lock-mark" title="座位已锁定">🔒</span>
                  <template v-if="cell.student">
                    <span v-if="showSeatNumber" class="seat-no">{{ cell.student.no }}</span>
                    <span class="seat-name">{{ cell.student.name }}</span>
                    <template v-if="showDetails">
                      <span class="seat-meta">
                        {{ cell.student.gender }} · {{ cell.student.height }}cm
                      </span>
                      <span class="seat-score">{{ cell.student.score }}</span>
                    </template>
                    <span
                      v-if="showRoleLabel && cell.student.role"
                      class="seat-role"
                    >{{ cell.student.role }}</span>
                  </template>
                  <span v-else class="empty-text">空位</span>
                </div>
                <span
                  v-if="hasAisle && !isRotated90 && (colIndex + 1) % aisleSize === 0 && colIndex < row.length - 1"
                  class="aisle"
                >过道</span>
              </template>
            </div>
            <div
              v-if="hasAisle && isRotated90 && (rowIndex + 1) % aisleSize === 0 && rowIndex < displayGrid.length - 1"
              class="aisle-row"
            >过道</div>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.seat-board {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  background: linear-gradient(150deg, #f5f8ff 0%, #ffffff 60%, #f0fdfa 100%);
}

.board-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  padding: 14px 20px;
  border-bottom: 1px solid #e2e8f0;
  background: rgba(255, 255, 255, 0.75);
}

.board-header h2 {
  font-size: 16px;
  font-weight: 700;
  color: #1e293b;
}

.board-message {
  margin-top: 2px;
  font-size: 11px;
  color: #10b981;
}

.board-tools {
  display: flex;
  align-items: center;
  gap: 10px;
}

.view-toggle {
  display: flex;
  padding: 2px;
  border-radius: 8px;
  background: #f1f5f9;
}

.view-toggle button {
  padding: 5px 12px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  font-size: 11px;
  cursor: pointer;
}

.view-toggle button.active {
  background: #fff;
  color: #0f766e;
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.1);
}

.saved {
  font-size: 11px;
  color: #94a3b8;
}

.collapse {
  width: 24px;
  height: 24px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  color: #94a3b8;
  cursor: pointer;
}

.board-body {
  flex: 1;
  min-height: 0;
  display: flex;
  padding: 20px;
  overflow: auto;
}

/* 讲台相对整个座位区域摆放，而不是只改文字 */
.classroom-layout {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: max-content;
  margin: auto;
  gap: 22px;
}

.podium-top {
  flex-direction: column;
}

.podium-bottom {
  flex-direction: column-reverse;
}

.podium-left {
  flex-direction: row;
}

.podium-right {
  flex-direction: row-reverse;
}

.podium {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46%;
  min-width: 260px;
  height: 64px;
  min-height: 64px;
  padding: 11px;
  border-radius: 10px;
  background: linear-gradient(135deg, #ec4899, #8b5cf6);
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-align: center;
  box-shadow: 0 8px 18px rgba(139, 92, 246, 0.25);
}

.podium.vertical {
  width: 64px;
  min-width: 64px;
  height: 46%;
  min-height: 260px;
  writing-mode: vertical-rl;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 14px 8px;
}

.seat-grid {
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.seat-row {
  display: flex;
  align-items: stretch;
  gap: 11px;
}

.seat {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  width: 76px;
  height: 84px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.8);
  box-shadow: 0 2px 7px rgba(15, 23, 42, 0.09);
  cursor: grab;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.seat:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 14px rgba(15, 23, 42, 0.16);
}

.seat:not([draggable='true']) {
  cursor: default;
}

.seat.dragging {
  opacity: 0.4;
  transform: scale(0.96);
}

.seat.drop-target {
  outline: 2px dashed #6366f1;
  outline-offset: 2px;
  box-shadow: 0 0 0 5px rgba(99, 102, 241, 0.18);
}

.seat.male {
  background: linear-gradient(145deg, #d1fae5, #a7f3d0);
}

.seat.female {
  background: linear-gradient(145deg, #ffe4e6, #fecdd3);
}

.seat.locked {
  outline: 2px solid #7c3aed;
  outline-offset: 1px;
}

@keyframes seat-locate {
  0% { transform: scale(1); }
  50% { transform: scale(1.18); }
  100% { transform: scale(1); }
}

.seat.highlight {
  z-index: 3;
  /* 描边跟随圆角，颜色由当前配色方案决定 */
  box-shadow: 0 0 0 2px var(--seat-highlight, #047857), 0 2px 7px rgba(15, 23, 42, 0.09);
  animation: seat-locate 0.8s ease-in-out 1;
}

.seat.swap-highlight {
  z-index: 4;
  box-shadow: 0 0 0 2px var(--seat-highlight, #047857), 0 2px 7px rgba(15, 23, 42, 0.09);
  animation: seat-locate 0.8s ease-in-out 1;
}

.seat.empty {
  border: 1px dashed #cbd5e1;
  background: rgba(255, 255, 255, 0.5);
  color: #94a3b8;
  font-size: 11px;
  box-shadow: none;
}

.empty-text {
  font-size: 11px;
  color: #94a3b8;
}

.seat-no {
  position: absolute;
  top: 4px;
  left: 6px;
  font-size: 9px;
  color: rgba(15, 23, 42, 0.4);
}

.seat-name {
  font-size: 13px;
  font-weight: 700;
  color: #1f2937;
}

.seat-meta,
.seat-score {
  font-size: 10px;
  color: #64748b;
}

.seat-role {
  margin-top: 2px;
  padding: 1px 6px;
  border-radius: 999px;
  background: #7c3aed;
  color: #fff;
  font-size: 9px;
}

.lock-mark {
  position: absolute;
  top: 3px;
  right: 5px;
  font-size: 10px;
}

.aisle {
  align-self: center;
  writing-mode: vertical-rl;
  font-size: 10px;
  letter-spacing: 2px;
  color: #cbd5e1;
}

.aisle-row {
  padding: 2px 0;
  text-align: center;
  font-size: 10px;
  letter-spacing: 2px;
  color: #cbd5e1;
}
</style>
