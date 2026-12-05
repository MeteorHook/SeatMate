<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import BaseModal from './BaseModal.vue'
import type { Position, SeatGrid, Student } from '../utils/seating'
import { alertDialog, choicesDialog } from '../composables/useDialog'

const props = defineProps<{
  students: Student[]
  rosterTick: number
  grid: SeatGrid
  selectedStudentId: string | null
  /** 每次从座位定位学生时递增，用于触发名单滚动；单击名单不滚动 */
  scrollTick: number
}>()
const emit = defineEmits<{
  close: []
  'add-student': [payload: { data: Omit<Student, 'id' | 'locked' | 'forbiddenWith'>; shiftExisting?: boolean }]
  'update-student': [payload: { id: string; data: Partial<Student>; shiftExisting?: boolean }]
  'remove-student': [payload: { id: string; renumber: boolean }]
  'select-student': [id: string]
  'drag-student': [id: string]
  'clear-seat': [pos: Position]
}>()

const studentList = ref<HTMLUListElement | null>(null)

// 座位点击选中学生后，列表滚动到该项；单击名单本身不触发滚动
watch(
  () => props.scrollTick,
  async () => {
    const id = props.selectedStudentId
    if (!id) return
    await nextTick()
    const list = studentList.value
    const row = list?.querySelector(`[data-student-id="${CSS.escape(id)}"]`)
    if (!list || !row) return
    const listRect = list.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    const hidden = rowRect.top < listRect.top || rowRect.bottom > listRect.bottom
    if (hidden) {
      list.scrollBy({ top: rowRect.top - listRect.top - 24, behavior: 'smooth' })
    }
  },
)

function onListDragOver(event: DragEvent) {
  // dragover 阶段读不到 getData()，只能通过 types 判断自定义 MIME
  if (!event.dataTransfer?.types.includes('application/x-seatmate-seat')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
}

function onListDrop(event: DragEvent) {
  const payload = event.dataTransfer?.getData('application/x-seatmate-seat') ?? ''
  if (!payload) return
  event.preventDefault()
  const [row, col] = payload.split('-').map(Number)
  if (row === undefined || col === undefined) return
  if (Number.isInteger(row) && Number.isInteger(col)) emit('clear-seat', { row, col })
}

function onDragStart(event: DragEvent, id: string) {
  if (!event.dataTransfer) return
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('application/x-seatmate-student', id)
  event.dataTransfer.setData('text/plain', `student:${id}`)
  emit('drag-student', id)
}

const keyword = ref('')
const showForm = ref(false)
const editingId = ref<string | null>(null)
const form = reactive({
  no: 1,
  name: '',
  gender: '男' as Student['gender'],
  height: 165,
  score: 80,
  role: '',
  group: 1,
  vision: false,
})

const seatMap = computed(() => {
  const map = new Map<string, string>()
  props.grid.forEach((row, rowIndex) => {
    row.forEach((cell, colIndex) => {
      if (cell.studentId) map.set(cell.studentId, `${rowIndex + 1}排${colIndex + 1}座`)
    })
  })
  return map
})

const stats = computed(() => {
  void props.rosterTick
  return [
    { label: '总数', value: props.students.length },
    { label: '男生', value: props.students.filter((student) => student.gender === '男').length },
    { label: '女生', value: props.students.filter((student) => student.gender === '女').length },
    {
      label: '未排位',
      value: props.students.filter((student) => !seatMap.value.has(student.id)).length,
    },
  ]
})

const filteredStudents = computed(() => {
  void props.rosterTick
  const text = keyword.value.trim()
  const list = text
    ? props.students.filter(
        (student) => student.name.includes(text) || String(student.no).includes(text),
      )
    : [...props.students]
  // 未排位优先；组内按学号从小到大
  return list.sort((a, b) => {
    const aSeated = seatMap.value.has(a.id)
    const bSeated = seatMap.value.has(b.id)
    if (aSeated !== bSeated) return aSeated ? 1 : -1
    return a.no - b.no
  })
})

function openAdd() {
  editingId.value = null
  Object.assign(form, {
    no: Math.max(0, ...props.students.map((student) => student.no)) + 1,
    name: '',
    gender: '男',
    height: 165,
    score: 80,
    role: '',
    group: 1,
    vision: false,
  })
  showForm.value = true
}

function openEdit(student: Student) {
  editingId.value = student.id
  Object.assign(form, {
    no: student.no,
    name: student.name,
    gender: student.gender,
    height: student.height,
    score: student.score,
    role: student.role ?? '',
    group: student.group ?? 1,
    vision: student.vision ?? false,
  })
  showForm.value = true
}

async function save() {
  const name = form.name.trim()
  if (!name) {
    await alertDialog('无法保存', '请填写学生姓名', '⚠️')
    return
  }
  let no = Math.floor(Number(form.no) || 0)
  // 学号从 1 开始；留空或非法时自动取第一个空号
  if (no < 1) {
    const used = new Set(
      props.students.filter((student) => student.id !== editingId.value).map((student) => student.no),
    )
    no = 1
    while (used.has(no)) no += 1
    form.no = no
  }
  let shiftExisting = false
  // 学号冲突：让用户在顺延、插入后移、重新输入之间选择
  if (props.students.some((student) => student.no === no && student.id !== editingId.value)) {
    const choice = await choicesDialog(
      '学号冲突',
      `学号 ${no} 已被占用，请选择处理方式：`,
      [
        { label: '顺延到下一个空号', value: 'shift' },
        { label: '插入并后移现有学号', value: 'insert' },
        { label: '取消并重新输入学号', value: 'cancel' },
      ],
      '⚠️',
    )
    if (!choice || choice === 'cancel') return
    if (choice === 'shift') {
      const used = new Set(
        props.students.filter((student) => student.id !== editingId.value).map((student) => student.no),
      )
      let next = no
      while (used.has(next)) next += 1
      no = next
      form.no = next
    } else {
      shiftExisting = true
    }
  }
  const data = {
    no,
    name,
    gender: form.gender,
    height: Number(form.height) || 0,
    score: Number(form.score) || 0,
    role: form.role.trim(),
    group: Number(form.group) || 1,
    vision: form.vision,
  }
  if (editingId.value) {
    emit('update-student', { id: editingId.value, data, shiftExisting })
  } else {
    emit('add-student', { data, shiftExisting })
  }
  showForm.value = false
}

async function remove(student: Student) {
  const choice = await choicesDialog(
    '删除学生',
    `确定删除学生「${student.name}」吗？该学生的座位会空出。请选择后续学号的处理方式：`,
    [
      { label: '删除并前移后续学号', value: 'renumber' },
      { label: '删除并保留空号（不前移）', value: 'keep' },
      { label: '取消删除', value: 'cancel' },
    ],
    '🗑️',
  )
  if (!choice || choice === 'cancel') return
  emit('remove-student', { id: student.id, renumber: choice === 'renumber' })
}
</script>

<template>
  <aside class="student-panel">
    <header class="panel-header">
      <div>
        <h3>学生名单</h3>
        <span>未排位 {{ stats[3]?.value ?? 0 }}</span>
      </div>
      <div class="header-actions">
        <button class="icon" type="button" title="添加学生" @click="openAdd">+</button>
        <button class="icon" type="button" title="关闭" @click="$emit('close')">×</button>
      </div>
    </header>

    <div class="stats">
      <span v-for="item in stats" :key="item.label">
        <strong>{{ item.value }}</strong> {{ item.label }}
      </span>
    </div>

    <input v-model="keyword" class="search" placeholder="搜索学生姓名或学号" />

    <ul
      class="student-list"
      ref="studentList"
      @dragover="onListDragOver"
      @drop="onListDrop"
    >
      <li
        v-for="student in filteredStudents"
        :key="student.id"
        class="student-row"
        :class="{ selected: student.id === props.selectedStudentId }"
        :data-student-id="student.id"
        :draggable="true"
        :title="`单击定位座位，双击编辑，或拖动到座位上安排`"
        @click="emit('select-student', student.id)"
        @dblclick="openEdit(student)"
        @dragstart="onDragStart($event, student.id)"
      >
        <span class="avatar" :class="student.gender === '男' ? 'male' : 'female'">
          {{ student.no }}
        </span>
        <div class="info">
          <div class="name">
            {{ student.name }}
            <span v-if="student.role" class="role">{{ student.role }}</span>
            <span v-if="student.vision" class="vision">视力</span>
          </div>
          <div class="meta">
            {{ student.gender }} · {{ student.height }}cm · {{ student.score }}分
          </div>
        </div>
        <div class="row-end">
          <span class="status" :class="{ unseated: !seatMap.has(student.id) }">
            {{ seatMap.get(student.id) ?? '未排位' }}
          </span>
          <span class="row-actions">
            <button type="button" title="编辑" @click.stop="openEdit(student)" @dblclick.stop>✎</button>
            <button type="button" title="删除" @click.stop="remove(student)" @dblclick.stop>×</button>
          </span>
        </div>
      </li>
      <li v-if="!filteredStudents.length" class="empty">没有匹配的学生</li>
    </ul>

    <BaseModal
      v-if="showForm"
      persistent
      :icon="editingId ? '✏️' : '🎓'"
      :title="editingId ? '编辑学生' : '添加学生'"
      subtitle="填写学生的基本信息，带 * 的信息会影响排座规则"
      @close="showForm = false"
    >
      <div class="student-form">
        <label>
          <span>姓名</span>
          <input v-model="form.name" class="field" placeholder="学生姓名" />
        </label>
        <label>
          <span>学号</span>
          <input v-model.number="form.no" type="number" class="field" />
        </label>
        <label>
          <span>性别 *</span>
          <select v-model="form.gender" class="field">
            <option value="男">男</option>
            <option value="女">女</option>
          </select>
        </label>
        <div class="form-row">
          <label>
            <span>身高(cm) *</span>
            <input v-model.number="form.height" type="number" class="field" />
          </label>
          <label>
            <span>分数 *</span>
            <input v-model.number="form.score" type="number" class="field" />
          </label>
        </div>
        <div class="form-row">
          <label>
            <span>职务</span>
            <input v-model="form.role" class="field" placeholder="如班长" />
          </label>
          <label>
            <span>小组</span>
            <input v-model.number="form.group" type="number" class="field" />
          </label>
        </div>
        <label class="check-row">
          <input v-model="form.vision" type="checkbox" />
          视力较差（排座时优先靠前）*
        </label>
        <button class="submit" type="button" @click="save">保存</button>
      </div>
    </BaseModal>
  </aside>
</template>

<style scoped>
.student-panel {
  display: flex;
  flex-direction: column;
  flex: 0 0 240px;
  width: 240px;
  min-height: 0;
  border-left: 1px solid #e2e8f0;
  background: #fff;
}

.panel-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 14px 14px 8px;
}

.panel-header h3 {
  font-size: 14px;
  font-weight: 700;
  color: #1e293b;
}

.panel-header span {
  font-size: 11px;
  color: #94a3b8;
}

.header-actions {
  display: flex;
  gap: 4px;
}

.icon {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: #f1f5f9;
  color: #64748b;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.icon:hover {
  background: #e2e8f0;
}

.stats {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 14px 10px;
}

.stats span {
  flex: 1 1 40%;
  padding: 6px;
  border-radius: 7px;
  background: #f8fafc;
  font-size: 10px;
  color: #64748b;
  text-align: center;
}

.stats strong {
  color: #1e293b;
  font-size: 13px;
}

.search {
  margin: 0 14px 10px;
  padding: 8px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  font-size: 12px;
  outline: none;
}

.search:focus {
  border-color: #10b981;
}

.student-list {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 0 10px 14px;
  list-style: none;
  overflow-y: auto;
}

.student-list li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 4px;
  border-bottom: 1px solid #f1f5f9;
}

.student-list li.student-row {
  cursor: pointer;
}

.student-list li.student-row:hover {
  background: #f8fafc;
}

.student-list li.student-row.selected {
  background: #eef2ff;
  outline: 2px solid #6366f1;
  outline-offset: -2px;
}

.avatar {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  border-radius: 50%;
  font-size: 12px;
}

.avatar.male {
  background: #d1fae5;
  color: #047857;
}

.avatar.female {
  background: #ffe4e6;
  color: #be123c;
}

.info {
  flex: 1;
  min-width: 0;
}

.name {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  color: #334155;
}

.role,
.vision {
  padding: 0 4px;
  border-radius: 4px;
  font-size: 9px;
  font-weight: 500;
}

.role {
  background: #ede9fe;
  color: #6d28d9;
}

.vision {
  background: #fef3c7;
  color: #b45309;
}

.meta {
  font-size: 10px;
  color: #94a3b8;
}

.row-end {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.status {
  flex-shrink: 0;
  font-size: 10px;
  color: #10b981;
}

.status.unseated {
  color: #e11d48;
}

.row-actions {
  display: none;
  gap: 4px;
}

.student-list li:hover .row-actions {
  display: flex;
}

.row-actions button {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  background: #fff;
  color: #64748b;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}

.row-actions button:hover {
  border-color: #10b981;
  color: #10b981;
}

.empty {
  justify-content: center;
  padding: 18px 0 !important;
  color: #94a3b8;
  font-size: 12px;
}

/* 学生表单 */
.student-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 8px;
}

.student-form label {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1;
  font-size: 12px;
  color: #475569;
}

.form-row {
  display: flex;
  gap: 10px;
}

.field {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  font-size: 13px;
  outline: none;
}

.field:focus {
  border-color: #10b981;
}

.check-row {
  flex-direction: row !important;
  align-items: center;
  gap: 7px !important;
}

.check-row input {
  accent-color: #10b981;
}

.submit {
  padding: 11px;
  border: none;
  border-radius: 9px;
  background: linear-gradient(135deg, #10b981, #059669);
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
</style>
