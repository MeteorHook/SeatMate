import { computed, ref, watch } from 'vue'
import { sampleStudents } from '../data/sampleStudents'
import { useLocalStorage } from './useLocalStorage'
import { alertDialog, confirmDialog, promptDialog } from './useDialog'
import {
  arrangeSeats,
  computeBalancedLayout,
  createEmptyGrid,
  describeArrangeSettings,
  defaultSettings,
  rotateColumn,
  rotateRow,
  resizeGrid,
  snakeShift,
  crossRowShift,
  swapSeats,
  toggleSeatLock,
  type ArrangeSettings,
  type PodiumPosition,
  type Position,
  type SeatGrid,
  type Student,
} from '../utils/seating'
import { isSamePerson, type ImportedSeatLayout } from '../utils/roster'

export interface SeatSnapshot {
  id: string
  time: number
  label: string
  grid: SeatGrid
  /** 快照时刻的名单与身份库，用于撤销删除/新增等名单变更 */
  students?: Student[]
  identityBook?: Student[]
}

export interface ClassData {
  id: string
  name: string
  students: Student[]
  settings: ArrangeSettings
  grid: SeatGrid
  history: SeatSnapshot[]
  /** 历史名单快照，用于按姓名恢复性别/身高/分数等身份信息 */
  identityBook: Student[]
}

export interface DisplaySettings {
  hideInfo: boolean
  showRole: boolean
  theme: number
  maleColor: string
  femaleColor: string
}

interface PersistedState {
  version: number
  activeClassId: string
  classes: ClassData[]
  display: DisplaySettings
  /** 欢迎弹窗是否已确认（勾选不再显示后置 true） */
  welcomeSeen: boolean
}

export interface ClassSummary {
  id: string
  name: string
  count: number
}

export interface NewClassOptions {
  name: string
  rowCount?: number
  colCount?: number
  seatTotal?: number
  aisleEvery?: number
  podiumPosition?: PodiumPosition
}

const STORAGE_KEY = 'seatmate:state:v2'
const LEGACY_KEY = 'seatmate:state:v1'
const HISTORY_LIMIT = 20

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`
}

function freshClass(name: string, withSample: boolean): ClassData {
  return {
    id: createId('class'),
    name,
    students: withSample ? clone(sampleStudents) : [],
    settings: { ...defaultSettings },
    grid: [],
    history: [],
    identityBook: withSample ? clone(sampleStudents) : [],
  }
}

function defaultDisplay(): DisplaySettings {
  return {
    hideInfo: false,
    showRole: true,
    theme: 0,
    maleColor: '#10b981',
    femaleColor: '#f472b6',
  }
}

function createState(): PersistedState {
  const first = freshClass('三年二班', true)
  return {
    version: 2,
    activeClassId: first.id,
    classes: [first],
    display: defaultDisplay(),
    welcomeSeen: false,
  }
}

/** 兼容缺少新字段的旧数据 */
/** 旧版座位表直接存学生对象，升级时转换为只存 id */
function migrateGrid(raw: unknown): SeatGrid {
  if (!Array.isArray(raw)) return []
  return raw.map((row) => {
    if (!Array.isArray(row)) return []
    return row.map((cell) => {
      const value = (cell ?? {}) as {
        student?: Student | null
        studentId?: string | null
        locked?: boolean
      }
      if ('studentId' in value) {
        return { studentId: value.studentId ?? null, locked: Boolean(value.locked) }
      }
      return { studentId: value.student?.id ?? null, locked: Boolean(value.locked) }
    })
  })
}

function normalizeState(state: PersistedState): PersistedState {
  state.version = 2
  state.classes = state.classes.map((item) => ({
    ...item,
    settings: { ...defaultSettings, ...item.settings },
    grid: migrateGrid(item.grid),
    history: (item.history ?? []).map((snapshot) => ({
      ...snapshot,
      grid: migrateGrid(snapshot.grid),
    })),
    identityBook: item.identityBook ?? [...item.students],
  }))
  state.display = { ...defaultDisplay(), ...state.display }
  state.welcomeSeen = Boolean(state.welcomeSeen)
  if (!state.classes.some((item) => item.id === state.activeClassId)) {
    state.activeClassId = state.classes[0]!.id
  }
  return state
}

/** 兼容旧版单班级存储，首次升级时迁移到班级集合 */
function loadInitialState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedState
      if (parsed.classes?.length) return normalizeState(parsed)
    }
    const legacyRaw = window.localStorage.getItem(LEGACY_KEY)
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Omit<ClassData, 'id' | 'name' | 'identityBook'>
      const migrated = createState()
      const first = migrated.classes[0]!
      first.students = legacy.students ?? sampleStudents
      first.settings = legacy.settings ?? { ...defaultSettings }
      first.grid = legacy.grid ?? []
      first.history = legacy.history ?? []
      first.identityBook = [...first.students]
      return migrated
    }
  } catch {
    // 存储不可用或数据损坏时使用全新状态
  }
  return createState()
}

export function useSeating() {
  const state = useLocalStorage<PersistedState>(STORAGE_KEY, loadInitialState(), normalizeState)

  const activeClass = computed(
    () => state.value.classes.find((item) => item.id === state.value.activeClassId)
      ?? state.value.classes[0]!,
  )

  const classList = computed<ClassSummary[]>(() =>
    state.value.classes.map((item) => ({
      id: item.id,
      name: item.name,
      count: item.students.length,
    })),
  )

  const activeClassId = computed({
    get: () => state.value.activeClassId,
    set: (id: string) => {
      state.value.activeClassId = id
    },
  })

  const students = computed<Student[]>({
    get: () => activeClass.value.students,
    set: (value) => {
      activeClass.value.students = value
    },
  })
  // 名单引用变化就递增，供子组件统计强制刷新
  const rosterTick = ref(0)
  watch(students, () => {
    rosterTick.value += 1
  })
  const settings = computed<ArrangeSettings>({
    get: () => activeClass.value.settings,
    set: (value) => {
      activeClass.value.settings = value
    },
  })

  // 完全随机不遵守任何规则；选中该项时立即清空界面上的规则选项
  function applyRandomOptions() {
    Object.assign(settings.value, {
      mode: 'random',
      visionFirst: false,
      avoidForbidden: false,
      balancedGroups: false,
      genderRule: 'off',
    })
  }
  watch(
    () => settings.value.mode,
    (mode) => {
      if (mode === 'random') applyRandomOptions()
    },
  )

  const grid = computed<SeatGrid>({
    get: () => activeClass.value.grid,
    set: (value) => {
      activeClass.value.grid = value
    },
  })
  const history = computed<SeatSnapshot[]>({
    get: () => activeClass.value.history,
    set: (value) => {
      activeClass.value.history = value
    },
  })
  const identityBook = computed<Student[]>({
    get: () => activeClass.value.identityBook,
    set: (value) => {
      activeClass.value.identityBook = value
    },
  })
  const display = computed<DisplaySettings>({
    get: () => state.value.display,
    set: (value) => {
      state.value.display = value
    },
  })
  const welcomeSeen = computed(() => state.value.welcomeSeen)

  function setWelcomeSeen(seen: boolean) {
    state.value.welcomeSeen = seen
  }

  const seed = ref(1)
  const message = ref('')
  // 换位后短暂高亮两个座位
  const highlightSeatIds = ref<string[]>([])
  let highlightSeatTimer: number | undefined

  function flashSeats(ids: string[]) {
    highlightSeatIds.value = ids
    window.clearTimeout(highlightSeatTimer)
    highlightSeatTimer = window.setTimeout(() => {
      highlightSeatIds.value = []
    }, 800)
  }

  // 「换一个智能方案」依次切换的完整规则组合，切换后界面选项会同步勾选
  const smartVariants: Array<Partial<ArrangeSettings>> = [
    {
      mode: 'scoreHigh',
      visionFirst: true,
      avoidForbidden: true,
      balancedGroups: true,
      genderRule: 'mixed',
    },
    {
      mode: 'heightLow',
      visionFirst: true,
      avoidForbidden: true,
      balancedGroups: true,
      genderRule: 'same',
    },
    {
      mode: 'scoreLow',
      visionFirst: false,
      avoidForbidden: true,
      balancedGroups: true,
      genderRule: 'mixed',
    },
    {
      mode: 'heightHigh',
      visionFirst: false,
      avoidForbidden: true,
      balancedGroups: true,
      genderRule: 'off',
    },
    {
      mode: 'mutual',
      visionFirst: true,
      avoidForbidden: true,
      balancedGroups: true,
      genderRule: 'off',
    },
  ]
  const variantIndex = ref(0)

  function record(label: string) {
    const snapshot: SeatSnapshot = {
      id: createId('snapshot'),
      time: Date.now(),
      label,
      grid: clone(grid.value),
      students: clone(students.value),
      identityBook: clone(identityBook.value),
    }
    history.value = [snapshot, ...history.value].slice(0, HISTORY_LIMIT)
  }

  function arrange() {
    // 下拉选中“完全随机”时，一键智能排座也执行完全随机（清空所有规则）
    if (settings.value.mode === 'random') {
      randomize()
      return
    }
    const result = arrangeSeats(students.value, settings.value, grid.value, seed.value++)
    grid.value = result.grid
    message.value = result.message
    record(`智能排座：${describeArrangeSettings(settings.value)}`)
  }

  /** 换一个智能方案：切换下一套规则组合并重新排座，记录具体方案 */
  function alternative() {
    const variant = smartVariants[variantIndex.value % smartVariants.length]!
    variantIndex.value += 1
    Object.assign(settings.value, variant)

    const result = arrangeSeats(students.value, settings.value, grid.value, seed.value + 10)
    seed.value += 10
    grid.value = result.grid
    const description = describeArrangeSettings(settings.value)
    message.value = `已换方案：${description}`
    record(`换一个方案：${description}`)
  }

  function randomize() {
    // 完全随机不遵守排座规则，界面上的规则和性别选项一并清空
    applyRandomOptions()
    const result = arrangeSeats(students.value, settings.value, grid.value, seed.value++)
    grid.value = result.grid
    message.value = `${result.message}（完全随机，不遵守排座规则）`
    record(`完全随机：${describeArrangeSettings(settings.value)}`)
  }

  // 输入框是直接 v-model 到设置的，校验失败时需要把无效值回滚
  const lastValidLayout = ref({
    rowCount: settings.value.rowCount,
    colCount: settings.value.colCount,
    seatTotal: settings.value.seatTotal,
  })

  function rememberLayout() {
    lastValidLayout.value = {
      rowCount: settings.value.rowCount,
      colCount: settings.value.colCount,
      seatTotal: settings.value.seatTotal,
    }
  }

  function revertLayout() {
    settings.value.rowCount = lastValidLayout.value.rowCount
    settings.value.colCount = lastValidLayout.value.colCount
    settings.value.seatTotal = lastValidLayout.value.seatTotal
  }

  /** 讲台位置单独生效，不参与座位不足时的回滚 */
  function setPodiumPosition(position: PodiumPosition) {
    settings.value.podiumPosition = position
    message.value = `讲台位置已设为${position}`
  }

  /** 调整布局只改变网格尺寸，保留学生当前座位，不重新排座 */
  function updateLayout(): boolean {
    settings.value.rowCount = Math.max(1, Math.floor(settings.value.rowCount) || 1)
    settings.value.colCount = Math.max(1, Math.floor(settings.value.colCount) || 1)
    // 过道范围 0 ~ 列数，0 表示不设过道
    settings.value.aisleEvery = Math.min(
      Math.max(0, Math.floor(settings.value.aisleEvery) || 0),
      settings.value.colCount,
    )
    settings.value.seatTotal = settings.value.rowCount * settings.value.colCount
    // 小组行数限制在 1 ~ 排数
    settings.value.groupRows = Math.min(
      Math.max(1, Math.floor(settings.value.groupRows) || 2),
      settings.value.rowCount,
    )
    const capacity = settings.value.rowCount * settings.value.colCount
    if (capacity < students.value.length) {
      message.value = `座位不足：${capacity} 个座位放不下 ${students.value.length} 名学生，请增加排数或每排座位数`
      return false
    }
    settings.value.seatTotal = capacity
    settings.value.autoGenerate = false
    grid.value = resizeGrid(grid.value, settings.value.rowCount, settings.value.colCount)
    message.value = `教室布局已更新：${settings.value.rowCount} 排 × ${settings.value.colCount} 座，学生座位保持不变`
    rememberLayout()
    record('更新教室布局')
    return true
  }

  /** 手动指定座位总数：按每排座位数换算排数，并保证能放下全部学生 */
  function applySeatTotal(total: number): boolean {
    const count = Math.max(1, Math.floor(Number(total) || 1))
    const colCount = Math.max(1, settings.value.colCount)
    const rowCount = Math.max(1, Math.ceil(count / colCount))
    if (count < students.value.length) {
      message.value = `座位不足：${count} 个座位放不下 ${students.value.length} 名学生，请增加座位总数`
      return false
    }
    settings.value.seatTotal = count
    settings.value.autoGenerate = false
    settings.value.rowCount = rowCount
    grid.value = resizeGrid(grid.value, rowCount, colCount)
    message.value = `座位总数已设为 ${count}，共 ${rowCount} 排，学生座位保持不变`
    rememberLayout()
    record('设置座位总数')
    return true
  }

  /** 自动生成开关：打开后座位总数跟随当前学生人数 */
  function toggleAutoGenerate(enabled: boolean) {
    settings.value.autoGenerate = enabled
    message.value = enabled
      ? '已开启自动生成座位：下次向空班级导入名单时生效'
      : '已关闭自动生成座位'
  }

  function clearSeats() {
    // 先记录清空前状态，保证清空后可以通过撤销恢复
    record('清空座位前')
    const base = grid.value.length
      ? grid.value
      : createEmptyGrid(settings.value.rowCount, settings.value.colCount)
    // 锁定座位保持原样，其余座位清空
    grid.value = base.map((row) =>
      row.map((cell) => (cell.locked ? { ...cell } : { studentId: null, locked: false })),
    )
    message.value = '座位已清空（锁定座位保留）'
    record('清空座位')
  }

  function swap(a: Position, b: Position) {
    grid.value = swapSeats(grid.value, a, b)
    message.value = '座位已交换'
    record('交换座位')
  }

  /** 把名单中的学生放到指定座位；若双方都已排位则交换，并高亮两个座位 */
  function placeStudentAt(studentId: string, pos: Position) {
    const student = students.value.find((item) => item.id === studentId)
    if (!student) return
    const target = grid.value[pos.row]?.[pos.col]
    if (!target || target.locked) return
    const displacedId = target.studentId
    const displaced = displacedId
      ? students.value.find((item) => item.id === displacedId)
      : undefined

    // 目标座位有学生，且被拖学生也已排位 → 交换两人座位
    if (displacedId && displacedId !== studentId) {
      let source: Position | null = null
      grid.value.forEach((row, rowIndex) =>
        row.forEach((cell, colIndex) => {
          if (cell.studentId === studentId) source = { row: rowIndex, col: colIndex }
        }),
      )
      if (source) {
        grid.value = swapSeats(grid.value, source, pos)
        flashSeats([studentId, displacedId])
        message.value = `${student.name} 与 ${displaced?.name ?? '该学生'} 已交换座位`
        record('名单拖入座位交换')
        return
      }
    }

    grid.value = grid.value.map((row, rowIndex) =>
      row.map((cell, colIndex) => {
        if (rowIndex === pos.row && colIndex === pos.col) return { studentId, locked: false }
        if (cell.studentId === studentId) return { studentId: null, locked: false }
        return { ...cell }
      }),
    )
    message.value = displaced
      ? `已将 ${student.name} 安排到座位，${displaced.name} 变为未排位`
      : `已将 ${student.name} 安排到座位`
    if (displaced) flashSeats([studentId])
    record('名单拖入座位')
  }

  function toggleLock(pos: Position) {
    grid.value = toggleSeatLock(grid.value, pos)
    const cell = grid.value[pos.row]?.[pos.col]
    message.value = cell?.locked ? '座位已锁定' : '座位已解锁'
    record(message.value)
  }

  function shiftRow(row: number, direction: 'left' | 'right', keepLocked = true) {
    grid.value = rotateRow(grid.value, row, direction, keepLocked)
    message.value = `${direction === 'left' ? '整行已向左轮换' : '整行已向右轮换'}${keepLocked ? '（锁定座位未动）' : '（已解除锁定）'}`
    record(message.value)
  }

  function shiftColumn(col: number, direction: 'forward' | 'backward', keepLocked = true) {
    grid.value = rotateColumn(grid.value, col, direction, settings.value, keepLocked)
    message.value = `${direction === 'forward' ? '整列已向前轮换' : '整列已向后轮换'}${keepLocked ? '（锁定座位未动）' : '（已解除锁定）'}`
    record(message.value)
  }

  function shiftSnake(direction: 'forward' | 'backward', keepLocked = true) {
    grid.value = snakeShift(grid.value, direction, keepLocked)
    message.value = `已蛇形移位${keepLocked ? '（锁定座位未动）' : '（已解除锁定）'}`
    record(message.value)
  }

  function shiftCrossRow(direction: 'left' | 'right', keepLocked = true) {
    grid.value = crossRowShift(grid.value, direction, keepLocked)
    message.value = `已跨排横移${keepLocked ? '（锁定座位未动）' : '（已解除锁定）'}`
    record(message.value)
  }

  async function undo() {
    // 快照记录的是“操作之后”的状态，所以撤销要回到上一条快照
    const [latest, previous, ...rest] = history.value
    if (!latest || !previous) {
      message.value = '没有可撤销的记录'
      await alertDialog('无法撤销', '没有可撤销的记录', '⚠️')
      return
    }
    history.value = [previous, ...rest]
    grid.value = clone(previous.grid)
    if (previous.students) students.value = clone(previous.students)
    if (previous.identityBook) identityBook.value = clone(previous.identityBook)
    // 旧快照可能包含已删除的学生，清掉失效座位
    pruneMissingStudents()
    message.value = `已撤销：${latest.label}`
  }

  function restoreHistory(id: string) {
    const snapshot = history.value.find((item) => item.id === id)
    if (!snapshot) return
    grid.value = clone(snapshot.grid)
    if (snapshot.students) students.value = clone(snapshot.students)
    if (snapshot.identityBook) identityBook.value = clone(snapshot.identityBook)
    pruneMissingStudents()
    message.value = `已恢复：${snapshot.label}`
    record('恢复历史记录')
  }

  function clearHistory() {
    history.value = []
    message.value = '历史记录已清空'
  }

  function resetAll() {
    const first = freshClass('三年二班', true)
    state.value.classes = [first]
    state.value.activeClassId = first.id
    seed.value = 1
    arrange()
    rememberLayout()
    message.value = '已重置为示例数据'
  }

  /** 在历史名单中查找同一学生：优先姓名+学号，其次唯一的同名记录 */
  function findIdentity(book: Student[], target: Student): Student | undefined {
    const sameNo = book.find((item) => item.name === target.name && item.no === target.no)
    if (sameNo) return sameNo
    const sameName = book.filter((item) => item.name === target.name)
    return sameName.length === 1 ? sameName[0] : undefined
  }

  /** 导入名单：按姓名继承已有身份信息，并按人数重新生成座位 */
  function importStudents(
    imported: Student[],
    singleSheet = false,
    seatLayout?: ImportedSeatLayout,
    append = false,
  ) {
    if (!imported.length) {
      message.value = '未解析到学生，导入取消'
      return
    }

    // 粘贴导入为追加模式：与现有学生比对去重，只新增判定为新学生的条目
    if (append) {
      const existing = students.value
      const accepted: Student[] = []
      let skipped = 0
      for (const student of imported) {
        if ([...existing, ...accepted].some((old) => isSamePerson(student, old))) {
          skipped += 1
        } else {
          accepted.push(student)
        }
      }
      // 从最大学号往后分配，避免与现有学号撞号，并保留已有空号
      let nextNo = Math.max(0, ...existing.map((student) => student.no)) + 1
      const newOnes = accepted.map((student) => ({
        ...student,
        no: nextNo++,
        locked: false,
        forbiddenWith: [],
      }))
      const all = [...existing, ...newOnes]
      students.value = all
      settings.value.seatTotal = all.length
      identityBook.value = [
        ...identityBook.value,
        ...newOnes.filter((item) => !identityBook.value.some((old) => old.id === item.id)),
      ]
      if (settings.value.autoGenerate) {
        while (settings.value.rowCount * settings.value.colCount < all.length) {
          expandSmallerDimension()
        }
        grid.value = resizeGrid(grid.value, settings.value.rowCount, settings.value.colCount)
        pruneStaleLocked()
        rememberLayout()
      }
      message.value = `已新增 ${newOnes.length} 名学生（跳过 ${skipped} 名重复），共 ${all.length} 名学生`
      return
    }

    // 自动生成座位：空班按人数生成近方形布局；非空班在座位不足时扩位
    const autoLayout = settings.value.autoGenerate
    const wasEmpty = students.value.length === 0
    const book = [...identityBook.value]
    for (const student of students.value) {
      if (!book.some((item) => item.id === student.id)) book.push(student)
    }
    identityBook.value = book

    const merged = imported.map((student, index) => {
      const old = findIdentity(book, student)
      return {
        ...student,
        id: old?.id ?? student.id,
        no: student.no || index + 1,
        gender: student.gender || old?.gender || '女',
        height: student.height || old?.height || 0,
        score: student.score || old?.score || 0,
        role: student.role || old?.role || '',
        group: student.group || old?.group || ((index % 4) + 1),
        vision: student.vision || old?.vision || false,
        locked: old?.locked ?? false,
        forbiddenWith: old?.forbiddenWith ?? [],
      }
    })

    identityBook.value = [
      ...book,
      ...merged.filter((student) => !book.some((item) => item.id === student.id)),
    ]
    students.value = merged
    // 关闭「自动生成座位」时只导入学生，不改动座位与布局
    if (autoLayout) {
      if (seatLayout) {
        // 导入名单带座位信息：按位置复刻。逐维取较大值，保证任一维小于导入布局时自动扩充
        const targetRow = Math.max(settings.value.rowCount, seatLayout.rowCount)
        const targetCol = Math.max(settings.value.colCount, seatLayout.colCount)
        settings.value.rowCount = targetRow
        settings.value.colCount = targetCol
        settings.value.seatTotal = targetRow * targetCol
        const next = createEmptyGrid(targetRow, targetCol)
        // 同名学生按出现顺序依次分配，避免 Map 覆盖导致座位错位
        const byName = new Map<string, Student[]>()
        for (const student of merged) {
          const queue = byName.get(student.name) ?? []
          queue.push(student)
          byName.set(student.name, queue)
        }
        seatLayout.seats.forEach((row, rowIndex) => {
          row.forEach((name, colIndex) => {
            const student = name ? byName.get(name)?.shift() : undefined
            if (student) {
              next[rowIndex]![colIndex] = { studentId: student.id, locked: false }
            }
          })
        })
        grid.value = next
        pruneStaleLocked()
        rememberLayout()
      } else {
        if (wasEmpty) {
          const layout = computeBalancedLayout(merged.length)
          settings.value.rowCount = layout.rowCount
          settings.value.colCount = layout.colCount
          settings.value.seatTotal = merged.length
        } else {
          while (settings.value.rowCount * settings.value.colCount < merged.length) {
            expandSmallerDimension()
          }
        }
        // 纯名单文件（单工作表）生成空座位网格但不排位；导出的座位表文件保留座位并重新排位
        grid.value = singleSheet
          ? createEmptyGrid(settings.value.rowCount, settings.value.colCount)
          : resizeGrid(grid.value, settings.value.rowCount, settings.value.colCount)
        pruneStaleLocked()
        if (!singleSheet) arrange()
        rememberLayout()
      }
    }
    message.value = !autoLayout
      ? `已导入 ${merged.length} 名学生，未生成座位`
      : seatLayout
        ? `已导入 ${merged.length} 名学生，座位已按导入位置复刻`
        : singleSheet
          ? `已导入 ${merged.length} 名学生，座位已生成，请手动排座`
          : `已导入 ${merged.length} 名学生，座位已重新生成`
  }

  /** 从历史名单中按姓名恢复性别、身高、分数等信息 */
  async function restoreIdentities() {
    const book = identityBook.value
    if (!book.length) {
      message.value = '没有可恢复的身份信息'
      await alertDialog('无法恢复', '没有可恢复的身份信息', '⚠️')
      return
    }
    students.value = students.value.map((student) => {
      const old = findIdentity(book, student)
      if (!old) return student
      return {
        ...student,
        gender: old.gender,
        height: old.height,
        score: old.score,
        role: old.role,
        group: old.group,
        vision: old.vision,
      }
    })
    message.value = '已按姓名恢复学生身份信息'
  }

  /** 已不在名单中的学生若仍占着锁定座位，解除锁定并清空该座位 */
  function pruneStaleLocked() {
    const ids = new Set(students.value.map((student) => student.id))
    grid.value = grid.value.map((row) =>
      row.map((cell) =>
        cell.locked && cell.studentId && !ids.has(cell.studentId)
          ? { studentId: null, locked: false }
          : cell,
      ),
    )
  }

  /** 清掉座位上已不在名单中的学生 id（撤销/恢复旧快照后使用） */
  function pruneMissingStudents() {
    const ids = new Set(students.value.map((student) => student.id))
    grid.value = grid.value.map((row) =>
      row.map((cell) =>
        cell.studentId && !ids.has(cell.studentId)
          ? { studentId: null, locked: false }
          : { ...cell },
      ),
    )
  }

  /** 把学生放进第一个空位，不改动其他学生的座位 */
  function placeInFirstEmptySeat(student: Student): boolean {
    let placed = false
    grid.value = grid.value.map((row) =>
      row.map((cell) => {
        if (!placed && !cell.studentId) {
          placed = true
          return { studentId: student.id, locked: false }
        }
        return { ...cell }
      }),
    )
    return placed
  }

  function hasEmptySeat(): boolean {
    return grid.value.some((row) => row.some((cell) => !cell.studentId))
  }

  /** 满座时增加排数/列数中较小的一侧，只新增空座位，不挪动已有学生 */
  function expandSmallerDimension(): 'row' | 'col' {
    let added: 'row' | 'col'
    if (settings.value.rowCount < settings.value.colCount) {
      settings.value.rowCount += 1
      added = 'row'
    } else {
      settings.value.colCount += 1
      added = 'col'
    }
    settings.value.seatTotal = settings.value.rowCount * settings.value.colCount
    grid.value = resizeGrid(grid.value, settings.value.rowCount, settings.value.colCount)
    rememberLayout()
    return added
  }

  /** 清空指定座位的学生（学生仍保留在名单中，变为未排位） */
  function clearSeatAt(pos: Position) {
    const cell = grid.value[pos.row]?.[pos.col]
    if (!cell?.studentId || cell.locked) return
    const student = students.value.find((item) => item.id === cell.studentId)
    grid.value = grid.value.map((row, rowIndex) =>
      row.map((c, colIndex) =>
        rowIndex === pos.row && colIndex === pos.col
          ? { studentId: null, locked: false }
          : { ...c },
      ),
    )
    message.value = `${student?.name ?? '该学生'} 已移回未排位`
    record('座位学生移回未排位')
  }

  function clearStudentSeat(id: string) {
    grid.value = grid.value.map((row) =>
      row.map((cell) =>
        cell.studentId === id ? { studentId: null, locked: false } : { ...cell },
      ),
    )
  }

  /** 插入模式：把 >= no 的学号整体后移一位，为新增学号腾出位置 */
  function shiftNosFrom(no: number, excludeId?: string) {
    const patch = (student: Student): Student =>
      student.id !== excludeId && student.no >= no ? { ...student, no: student.no + 1 } : student
    students.value = students.value.map(patch)
    identityBook.value = identityBook.value.map(patch)
  }

  function addStudent(data: Omit<Student, 'id' | 'locked' | 'forbiddenWith'>, shiftExisting = false) {
    if (shiftExisting) shiftNosFrom(data.no)
    const student: Student = {
      ...data,
      id: createId('stu'),
      no: data.no,
      locked: false,
      forbiddenWith: [],
    }
    students.value = [...students.value, student]
    identityBook.value = [...identityBook.value, student]
    // 满座时自动扩位，只新增空座位，不会挪动已有学生
    grid.value = resizeGrid(grid.value, settings.value.rowCount, settings.value.colCount)

    let expanded: 'row' | 'col' | null = null
    while (!hasEmptySeat()) {
      expanded = expandSmallerDimension()
    }

    const placed = placeInFirstEmptySeat(student)
    const suffix = expanded === 'row' ? '已增加一排' : expanded === 'col' ? '已增加一列' : '已安排到空位'
    message.value = placed
      ? `已添加学生：${student.name}，${suffix}并安排到新座位`
      : `已添加学生：${student.name}，暂无空位，请增加座位数`
  }

  function updateStudent(id: string, data: Partial<Student>, shiftExisting = false) {
    if (shiftExisting && data.no !== undefined) shiftNosFrom(data.no, id)
    const patch = (student: Student): Student =>
      student.id === id ? { ...student, ...data, id: student.id } : student
    students.value = students.value.map(patch)
    identityBook.value = identityBook.value.map(patch)
    message.value = '学生信息已更新'
  }

  function removeStudent(id: string, renumber = true) {
    const target = students.value.find((student) => student.id === id)
    if (!target) return
    // 先记录删除前状态（含名单），保证撤销能完整恢复该学生
    record('删除学生前')
    const rest = students.value
      .filter((student) => student.id !== id)
      .map((student) => ({
        ...student,
        forbiddenWith: (student.forbiddenWith ?? []).filter((other) => other !== id),
      }))
    // 前移只影响被删学号之后的号码，保留原有的空号结构
    students.value = renumber
      ? rest.map((student) => ({
          ...student,
          no: student.no > target.no ? student.no - 1 : student.no,
        }))
      : rest
    identityBook.value = identityBook.value.filter((student) => student.id !== id)
    // 只空出该学生的座位，其他学生原位不动，也不判断锁定状态
    clearStudentSeat(id)
    record(`删除学生：${target.name}`)
    message.value = `已删除学生：${target.name}，座位已空出${renumber ? '，后续学号已前移' : ''}`
  }

  /** 删除全部学生：清空名单和座位，保留班级与布局，可撤销 */
  async function removeAllStudents() {
    if (!students.value.length) {
      message.value = '当前班级没有学生'
      await alertDialog('无可删除', '当前班级没有学生', '⚠️')
      return
    }
    const confirmed = await confirmDialog(
      '删除全部学生',
      `确定删除当前班级全部 ${students.value.length} 名学生吗？座位会一并清空，可通过撤销恢复。`,
      '🗑️',
    )
    if (!confirmed) return
    record('删除全部学生前')
    students.value = []
    grid.value = grid.value.map((row) =>
      row.map(() => ({ studentId: null, locked: false })),
    )
    message.value = '已删除全部学生'
    record('删除全部学生')
  }

  const forbiddenPairs = computed<Array<{ a: string; b: string }>>(() => {
    const seen = new Set<string>()
    const pairs: Array<{ a: string; b: string }> = []
    for (const student of students.value) {
      for (const other of student.forbiddenWith ?? []) {
        const ids = [student.id, other].sort()
        const key = ids.join('|')
        if (seen.has(key)) continue
        seen.add(key)
        pairs.push({ a: ids[0]!, b: ids[1]! })
      }
    }
    return pairs
  })

  function addForbiddenPair(a: string, b: string) {
    if (a === b) return
    students.value = students.value.map((student) => {
      if (student.id === a) {
        return {
          ...student,
          forbiddenWith: [...(student.forbiddenWith ?? []).filter((id) => id !== b), b],
        }
      }
      if (student.id === b) {
        return {
          ...student,
          forbiddenWith: [...(student.forbiddenWith ?? []).filter((id) => id !== a), a],
        }
      }
      return student
    })
    message.value = '已添加禁止相邻，点击一键智能排座生效'
  }

  function removeForbiddenPair(a: string, b: string) {
    students.value = students.value.map((student) => {
      if (student.id !== a && student.id !== b) return student
      const other = student.id === a ? b : a
      return {
        ...student,
        forbiddenWith: (student.forbiddenWith ?? []).filter((id) => id !== other),
      }
    })
    message.value = '已移除禁止相邻'
  }

  function clearForbidden() {
    students.value = students.value.map((student) => ({ ...student, forbiddenWith: [] }))
    message.value = '已清空禁止相邻名单'
  }

  function backup() {
    const payload = JSON.stringify(
      { app: 'seatmate', version: 2, exportedAt: new Date().toISOString(), state: state.value },
      null,
      2,
    )
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `座位数据备份-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
    message.value = '备份文件已下载'
  }

  /** 从 JSON 备份恢复全部班级、设置和座位 */
  async function restoreBackup(file: File): Promise<boolean> {
    try {
      const payload = JSON.parse(await file.text())
      if (
        payload?.app !== 'seatmate' ||
        !payload.state ||
        !Array.isArray(payload.state.classes)
      ) {
        message.value = '备份文件格式无效'
        return false
      }

      const classes = payload.state.classes.filter(
        (item: ClassData) =>
          item && Array.isArray(item.students) && item.settings && Array.isArray(item.grid),
      )
      if (!classes.length) {
        message.value = '备份文件中没有有效班级'
        return false
      }

      const restored = normalizeState({ ...payload.state, classes } as PersistedState)
      state.value = restored
      seed.value = 1

      if (activeClass.value.students.length && !activeClass.value.grid.length) arrange()
      rememberLayout()
      message.value = `已从备份恢复 ${restored.classes.length} 个班级`
      return true
    } catch {
      message.value = '备份文件解析失败'
      return false
    }
  }

  async function addClass(options?: NewClassOptions) {
    let name: string | null | undefined = options?.name
    if (!name) {
      name = await promptDialog(
        '新建班级',
        '请输入新班级名称',
        `新班级 ${state.value.classes.length + 1}`,
        '🏫',
      )
    }
    if (!name?.trim()) return

    const created = freshClass(name.trim(), false)
    const requestedSeats = options?.seatTotal
    // 默认 6 排 8 列；仅按座位总数反推时以 8 列为基准（48 → 8 列 6 排）
    const colCount = Math.max(
      1,
      Math.floor(options?.colCount ?? 8),
    )
    const rowCount = Math.max(
      1,
      Math.floor(options?.rowCount ?? (requestedSeats ? Math.ceil(requestedSeats / colCount) : 6)),
    )
    created.settings.rowCount = rowCount
    created.settings.colCount = colCount
    created.settings.seatTotal = Math.max(
      1,
      Math.floor(requestedSeats ?? rowCount * colCount),
    )
    // 过道范围 0 ~ 列数，0 表示不设过道
    const aisleEvery = Math.floor(options?.aisleEvery ?? 2)
    created.settings.aisleEvery = Math.min(Math.max(0, aisleEvery), colCount)
    // 每几行学生为一组：新建时默认取新班级的最大行数
    created.settings.groupRows = rowCount
    created.settings.podiumPosition = options?.podiumPosition ?? '上方'
    created.grid = createEmptyGrid(rowCount, colCount)

    state.value.classes.push(created)
    state.value.activeClassId = created.id
    message.value = `已创建班级：${created.name}（${rowCount} 排 × ${colCount} 座）`
  }

  async function renameClass(id: string) {
    const target = state.value.classes.find((item) => item.id === id)
    if (!target) return
    const name = await promptDialog('重命名班级', '请输入新的班级名称', target.name, '✏️')
    if (!name?.trim()) return
    target.name = name.trim()
    message.value = '班级已重命名'
  }

  async function deleteClass(id: string) {
    if (state.value.classes.length <= 1) {
      message.value = '至少需要保留一个班级'
      await alertDialog('无法删除', '至少需要保留一个班级', '⚠️')
      return
    }
    const index = state.value.classes.findIndex((item) => item.id === id)
    if (index < 0) return
    const target = state.value.classes[index]!
    const confirmed = await confirmDialog(
      '删除班级',
      `确定删除班级「${target.name}」吗？该班级的座位和名单会一并删除。`,
      '🗑️',
    )
    if (!confirmed) return
    state.value.classes.splice(index, 1)
    if (state.value.activeClassId === id) {
      state.value.activeClassId = state.value.classes[
        Math.min(index, state.value.classes.length - 1)
      ]!.id
    }
    message.value = `已删除班级：${target.name}`
  }

  function switchClass(id: string) {
    if (!state.value.classes.some((item) => item.id === id)) return
    state.value.activeClassId = id
    message.value = `已切换到：${activeClass.value.name}`
    if (activeClass.value.students.length && !activeClass.value.grid.length) arrange()
    rememberLayout()
  }

  const seatedCount = computed(() =>
    grid.value.reduce(
      (total, row) => total + row.filter((cell) => cell.studentId !== null).length,
      0,
    ),
  )

  // 首次打开（本地无数据）时排一次，之后直接恢复上次的状态
  if (!grid.value.length && students.value.length) arrange()

  return {
    students,
    rosterTick,
    settings,
    grid,
    highlightSeatIds,
    history,
    message,
    seatedCount,
    classList,
    activeClassId,
    display,
    welcomeSeen,
    setWelcomeSeen,
    arrange,
    alternative,
    randomize,
    updateLayout,
    revertLayout,
    setPodiumPosition,
    clearSeats,
    swap,
    placeStudentAt,
    clearSeatAt,
    toggleLock,
    shiftRow,
    shiftColumn,
    shiftSnake,
    shiftCrossRow,
    undo,
    restoreHistory,
    clearHistory,
    resetAll,
    backup,
    restoreBackup,
    importStudents,
    restoreIdentities,
    applySeatTotal,
    toggleAutoGenerate,
    addStudent,
    updateStudent,
    removeStudent,
    removeAllStudents,
    forbiddenPairs,
    addForbiddenPair,
    removeForbiddenPair,
    clearForbidden,
    addClass,
    renameClass,
    deleteClass,
    switchClass,
  }
}
