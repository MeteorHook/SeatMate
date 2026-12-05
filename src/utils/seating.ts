// 排座算法：纯 TypeScript，无 UI 依赖，方便单独测试与复用。

export type Gender = '男' | '女'
export type PodiumPosition = '上方' | '下方' | '左侧' | '右侧'
export type ArrangeMode =
  | 'mutual'
  | 'scoreHigh'
  | 'scoreLow'
  | 'heightLow'
  | 'heightHigh'
  | 'random'
export type GenderRule = 'off' | 'same' | 'mixed'

export interface Student {
  id: string
  no: number
  name: string
  gender: Gender
  height: number
  score: number
  /** 视力较差，开启视力优先时靠前安排 */
  vision?: boolean
  /** 座位被锁定，排座时保留原位 */
  locked?: boolean
  /** 禁止相邻的学生 id */
  forbiddenWith?: string[]
  /** 学习层级分组，用于小组能力均衡 */
  group?: number
  role?: string
}

export interface SeatCell {
  /** 只保存学生 id，学生信息统一从名单查询 */
  studentId: string | null
  locked: boolean
}

export type SeatGrid = SeatCell[][]

/** 名单索引：座位表只存 id，渲染和算法通过它查学生 */
export function buildStudentMap(students: Student[]): Map<string, Student> {
  return new Map(students.map((student) => [student.id, student]))
}

/** 取得座位上的学生（id 失效时返回 undefined） */
export function studentAt(cell: SeatCell, byId: Map<string, Student>): Student | undefined {
  return cell.studentId ? byId.get(cell.studentId) : undefined
}

export interface ArrangeSettings {
  mode: ArrangeMode
  rowCount: number
  colCount: number
  aisleEvery: number
  podiumPosition: PodiumPosition
  visionFirst: boolean
  avoidForbidden: boolean
  balancedGroups: boolean
  /** 小组行数：同一过道分区内连续几行为一个小组，默认 2，最大为排数 */
  groupRows: number
  genderRule: GenderRule
  /** 期望座位总数；开启 autoGenerate 时自动同步为学生人数 */
  seatTotal: number
  autoGenerate: boolean
}

export interface Position {
  row: number
  col: number
}

export interface ArrangeResult {
  grid: SeatGrid
  placed: number
  message: string
}

export const defaultSettings: ArrangeSettings = {
  mode: 'mutual',
  rowCount: 6,
  colCount: 8,
  aisleEvery: 2,
  podiumPosition: '上方',
  visionFirst: true,
  avoidForbidden: true,
  balancedGroups: true,
  // 默认与默认排数一致（6 排 → 每 6 行为一组，即整班一组）
  groupRows: 6,
  genderRule: 'off',
  seatTotal: 48,
  autoGenerate: true,
}

const MODE_LABELS: Record<ArrangeMode, string> = {
  mutual: '互助模式（高分+低分结对）',
  scoreHigh: '分数优先（高分在前）',
  scoreLow: '分数优先（低分在前）',
  heightLow: '身高优先（矮→高）',
  heightHigh: '身高优先（高→矮）',
  random: '完全随机',
}

const GENDER_LABELS: Record<GenderRule, string> = {
  off: '关闭性别规则',
  same: '尽量同性同桌',
  mixed: '尽量异性同桌',
}

/** 把当前排座设置转成可读的方案描述，用于操作记录 */
export function describeArrangeSettings(settings: ArrangeSettings): string {
  const rules = [GENDER_LABELS[settings.genderRule]]
  if (settings.visionFirst) rules.push('视力优先')
  if (settings.avoidForbidden) rules.push('避开指定同桌')
  if (settings.balancedGroups) rules.push('小组能力均衡')
  return `${MODE_LABELS[settings.mode]} · ${rules.join(' · ')}`
}

export function createEmptyGrid(rowCount: number, colCount: number): SeatGrid {
  return Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, () => ({ studentId: null, locked: false })),
  )
}

/** 按人数计算行列尽量接近、座位总数尽量小的布局 */
export function computeBalancedLayout(count: number): { rowCount: number; colCount: number } {
  const total = Math.max(1, Math.floor(count))
  let best = { rowCount: 1, colCount: total, diff: total - 1, capacity: total }

  for (let colCount = 1; colCount <= total; colCount++) {
    const rowCount = Math.ceil(total / colCount)
    const diff = Math.abs(rowCount - colCount)
    const capacity = rowCount * colCount
    if (diff < best.diff || (diff === best.diff && capacity < best.capacity)) {
      best = { rowCount, colCount, diff, capacity }
    }
  }
  return { rowCount: best.rowCount, colCount: best.colCount }
}

/** 调整网格尺寸，尽量保持学生原来的座位；被挤出网格的学生按原顺序填入空位 */
export function resizeGrid(grid: SeatGrid, rowCount: number, colCount: number): SeatGrid {
  const next = createEmptyGrid(rowCount, colCount)
  const displaced: SeatCell[] = []

  grid.forEach((row, rowIndex) => {
    row.forEach((cell, colIndex) => {
      if (!cell.studentId) return
      const copy = { ...cell }
      if (rowIndex < rowCount && colIndex < colCount) {
        next[rowIndex]![colIndex] = copy
      } else {
        displaced.push(copy)
      }
    })
  })

  for (let row = 0; row < rowCount; row++) {
    for (let col = 0; col < colCount; col++) {
      if (displaced.length === 0) break
      if (next[row]![col]!.studentId) continue
      next[row]![col] = displaced.shift()!
    }
  }

  return next
}

function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const temp = result[i]!
    result[i] = result[j]!
    result[j] = temp
  }
  return result
}

export function isHorizontalPodium(position: PodiumPosition): boolean {
  return position === '左侧' || position === '右侧'
}

/**
 * 教师视角镜像规则：
 * - 讲台在上下：上下、左右都翻转（整体旋转 180°），讲台移到对面
 * - 讲台在左右：不做任何镜像，讲台位置也不变
 */
export function mirrorPodiumPosition(position: PodiumPosition): PodiumPosition {
  if (position === '上方') return '下方'
  if (position === '下方') return '上方'
  return position
}

/** 只用于渲染的镜像，不改变真实数据 */
export function mirrorGrid(grid: SeatGrid, position: PodiumPosition): SeatGrid {
  if (isHorizontalPodium(position)) return grid
  return grid
    .slice()
    .reverse()
    .map((row) => [...row].reverse())
}

/** 把镜像后的显示坐标换算回真实座位坐标 */
export function mirrorPosition(
  pos: Position,
  position: PodiumPosition,
  rowCount: number,
  colCount: number,
): Position {
  if (isHorizontalPodium(position)) return pos
  return { row: rowCount - 1 - pos.row, col: colCount - 1 - pos.col }
}

/** 基准布局（讲台在上）按行优先填充，讲台方向通过整体旋转体现 */
export function getSlotsInFrontOrder(settings: ArrangeSettings): Position[] {
  const slots: Position[] = []
  for (let row = 0; row < settings.rowCount; row++) {
    for (let col = 0; col < settings.colCount; col++) slots.push({ row, col })
  }
  return slots
}

/**
 * 以讲台在上为基准，按讲台方向整体旋转座位网格：
 * 上 0°，左逆时针 90°，下 180°，右顺时针 90°
 */
export function rotateLayout(grid: SeatGrid, position: PodiumPosition): SeatGrid {
  const rows = grid.length
  const cols = rows ? grid[0]!.length : 0
  if (position === '上方' || !rows || !cols) return grid

  if (position === '下方') {
    return grid
      .slice()
      .reverse()
      .map((row) => [...row].reverse())
  }
  if (position === '左侧') {
    // 逆时针：new[i][j] = old[j][cols-1-i]
    return Array.from({ length: cols }, (_, i) =>
      Array.from({ length: rows }, (_, j) => grid[j]![cols - 1 - i]!),
    )
  }
  // 顺时针：new[i][j] = old[rows-1-j][i]
  return Array.from({ length: cols }, (_, i) =>
    Array.from({ length: rows }, (_, j) => grid[rows - 1 - j]![i]!),
  )
}

/** 座位坐标在基准网格与旋转后网格之间换算 */
export function rotateLayoutPosition(
  pos: Position,
  position: PodiumPosition,
  rowCount: number,
  colCount: number,
  inverse = false,
): Position {
  if (position === '上方') return pos

  if (position === '下方') {
    return { row: rowCount - 1 - pos.row, col: colCount - 1 - pos.col }
  }
  if (position === '左侧') {
    return inverse
      ? { row: pos.col, col: colCount - 1 - pos.row }
      : { row: colCount - 1 - pos.col, col: pos.row }
  }
  return inverse
    ? { row: rowCount - 1 - pos.col, col: pos.row }
    : { row: pos.col, col: rowCount - 1 - pos.row }
}

/** 同桌：同一行、同一过道分区内的其他列 */
export function getDeskmates(
  grid: SeatGrid,
  pos: Position,
  settings: ArrangeSettings,
): SeatCell[] {
  const row = grid[pos.row]
  if (!row) return []
  const aisle = settings.aisleEvery
  // 过道插在列 c 之后的条件（与 SeatBoard 渲染一致）：(c + 1) % aisleEvery === 0
  const hasAisleAfter = (col: number) => aisle > 0 && (col + 1) % aisle === 0
  const result: SeatCell[] = []
  // 左同桌：紧邻左列，且两者之间无过道
  if (pos.col > 0 && !hasAisleAfter(pos.col - 1)) {
    const cell = row[pos.col - 1]
    if (cell?.studentId) result.push(cell)
  }
  // 右同桌：紧邻右列，且两者之间无过道
  if (pos.col < row.length - 1 && !hasAisleAfter(pos.col)) {
    const cell = row[pos.col + 1]
    if (cell?.studentId) result.push(cell)
  }
  return result
}

/** 两座位是否同桌：同行、相邻列、且中间无过道 */
function isDeskmateSlot(a: Position, b: Position, settings: ArrangeSettings): boolean {
  if (a.row !== b.row || Math.abs(a.col - b.col) !== 1) return false
  const left = Math.min(a.col, b.col)
  const aisle = settings.aisleEvery
  return !(aisle > 0 && (left + 1) % aisle === 0)
}

/**
 * 高低结对（mutual）：按同桌判定分组，同桌两人一高一低。
 * 把 slots 按“同桌对 + 落单”切分，学生对按最高配最低依次填入同桌对。
 */
function buildMutualOrder(
  students: Student[],
  slots: Position[],
  settings: ArrangeSettings,
): Array<Student | undefined> {
  const sorted = [...students].sort((a, b) => b.score - a.score)
  const high: Student[] = []
  const low: Student[] = []
  sorted.forEach((student, index) => (index % 2 === 0 ? high : low).push(student))

  // 视力优先：靠前的同桌对优先拿到视力较差的学生，同时保持一高一低结对。
  // high 从前往后取，所以把视力学生排到队列前；low 从后往前取，所以排到队列后。
  if (settings.visionFirst) {
    high.sort((a, b) => Number(Boolean(b.vision)) - Number(Boolean(a.vision)))
    low.sort((a, b) => Number(Boolean(a.vision)) - Number(Boolean(b.vision)))
  }

  // 把 slots 切成同桌对 / 落单
  const used = new Set<number>()
  const groups: Array<[number] | [number, number]> = []
  slots.forEach((slot, i) => {
    if (used.has(i)) return
    const mate = slots.findIndex((other, j) => j !== i && !used.has(j) && isDeskmateSlot(slot, other, settings))
    if (mate >= 0) {
      groups.push([i, mate])
      used.add(i)
      used.add(mate)
    } else {
      groups.push([i])
      used.add(i)
    }
  })

  const result: Array<Student | undefined> = new Array(slots.length)
  let hi = 0
  let lo = low.length - 1
  const takeHigh = () => (hi < high.length ? high[hi++] : undefined)
  const takeLow = () => (lo >= 0 ? low[lo--] : undefined)
  for (const group of groups) {
    if (group.length === 2) {
      // 同桌对：一个高分 + 一个低分
      result[group[0]] = takeHigh() ?? takeLow()
      result[group[1]] = takeLow() ?? takeHigh()
    } else {
      // 落单座位：高低交替填入
      const pick = hi <= lo ? takeHigh() : takeLow()
      result[group[0]] = pick ?? takeHigh() ?? takeLow()
    }
  }
  // 返回与 slots 等长的数组（空位为 undefined），由调用方按 slot 索引填充
  return result
}

function buildOrderedStudents(
  students: Student[],
  settings: ArrangeSettings,
  rng: () => number,
): Student[] {
  let list = [...students]

  switch (settings.mode) {
    case 'random':
      list = shuffle(list, rng)
      break
    case 'mutual': {
      // 高低结对基于同桌判定，在 arrangeSeats 中按 slots 处理
      break
    }
    case 'scoreHigh':
      list.sort((a, b) => b.score - a.score)
      break
    case 'scoreLow':
      list.sort((a, b) => a.score - b.score)
      break
    case 'heightLow':
      list.sort((a, b) => a.height - b.height)
      break
    case 'heightHigh':
      list.sort((a, b) => b.height - a.height)
      break
  }

  if (settings.visionFirst) {
    const vision = list.filter((student) => student.vision)
    const rest = list.filter((student) => !student.vision)
    list = [...vision, ...rest]
  }

  return list
}

/**
 * 同性同桌：按真实同桌对结构把同性学生成对分配，组内保持原排序（如身高降序）。
 * 单纯提高性别惩罚权重无效——refine 只做两两交换，拆散一对同性必然制造另一对异性，净收益为零。
 */
function assignSameGenderPairs(
  list: Student[],
  slots: Position[],
  settings: ArrangeSettings,
): Student[] {
  const male = list.filter((student) => student.gender === '男')
  const female = list.filter((student) => student.gender === '女')
  const result: Array<Student | undefined> = new Array(slots.length)

  // 以同桌对为单位分组（与 buildMutualOrder 相同的切分逻辑）
  const used = new Set<number>()
  const groups: Array<[number] | [number, number]> = []
  slots.forEach((slot, i) => {
    if (used.has(i)) return
    const mate = slots.findIndex(
      (other, j) => j !== i && !used.has(j) && isDeskmateSlot(slot, other, settings),
    )
    if (mate >= 0) {
      groups.push([i, mate])
      used.add(i)
      used.add(mate)
    } else {
      groups.push([i])
      used.add(i)
    }
  })

  let mi = 0
  let fi = 0
  let maleTurn = male.length >= female.length
  for (const group of groups) {
    const pool = maleTurn ? male : female
    const idx = maleTurn ? mi : fi
    const other = maleTurn ? female : male
    const otherIdx = maleTurn ? fi : mi
    const take = Math.min(group.length, pool.length - idx)
    for (let k = 0; k < take; k++) result[group[k]!] = pool[idx + k]!
    if (maleTurn) mi += take
    else fi += take
    // 当前性别不够时，用另一性别补位（人数奇偶导致落单时无法避免）
    if (take < group.length) {
      const remain = Math.min(group.length - take, other.length - otherIdx)
      for (let k = 0; k < remain; k++) result[group[take + k]!] = other[otherIdx + k]!
      if (maleTurn) fi += remain
      else mi += remain
    }
    maleTurn = !maleTurn
  }

  // 兜底：剩余学生填入空位
  const rest = [...male.slice(mi), ...female.slice(fi)]
  let r = 0
  for (let i = 0; i < slots.length && r < rest.length; i++) {
    if (!result[i]) result[i] = rest[r++]!
  }
  return result.filter((student): student is Student => Boolean(student))
}

/**
 * 异性同桌：逐个座位交替取男/女，组内保持原排序（如身高降序）。
 * 同桌对由此保证一男一女；人数悬殊时多出的一方只能成对落单。
 */
function assignMixedGenderPairs(
  list: Student[],
  slots: Position[],
  settings: ArrangeSettings,
): Student[] {
  const male = list.filter((student) => student.gender === '男')
  const female = list.filter((student) => student.gender === '女')
  const result: Array<Student | undefined> = new Array(slots.length)

  const used = new Set<number>()
  const groups: Array<[number] | [number, number]> = []
  slots.forEach((slot, i) => {
    if (used.has(i)) return
    const mate = slots.findIndex(
      (other, j) => j !== i && !used.has(j) && isDeskmateSlot(slot, other, settings),
    )
    if (mate >= 0) {
      groups.push([i, mate])
      used.add(i)
      used.add(mate)
    } else {
      groups.push([i])
      used.add(i)
    }
  })

  let mi = 0
  let fi = 0
  let maleTurn = male.length >= female.length
  for (const group of groups) {
    for (const slotIndex of group) {
      let student: Student | undefined
      if (maleTurn && mi < male.length) {
        student = male[mi++]
      } else if (!maleTurn && fi < female.length) {
        student = female[fi++]
      } else if (mi < male.length) {
        student = male[mi++]
      } else if (fi < female.length) {
        student = female[fi++]
      }
      if (student) result[slotIndex] = student
      maleTurn = !maleTurn
    }
  }

  // 兜底：剩余学生填入空位
  const rest = [...male.slice(mi), ...female.slice(fi)]
  let r = 0
  for (let i = 0; i < slots.length && r < rest.length; i++) {
    if (!result[i]) result[i] = rest[r++]!
  }
  return result.filter((student): student is Student => Boolean(student))
}

/** 约束惩罚分：越小越好 */
/** 找出当前布局中互为禁止相邻的同桌（每个禁对只返回一次） */
export function findForbiddenConflicts(
  grid: SeatGrid,
  students: Student[],
  settings: ArrangeSettings,
): Array<{ a: string; b: string }> {
  if (!settings.avoidForbidden) return []
  const byId = buildStudentMap(students)
  const seen = new Set<string>()
  const conflicts: Array<{ a: string; b: string }> = []

  grid.forEach((row, rowIndex) => {
    row.forEach((cell, colIndex) => {
      const student = cell.studentId ? byId.get(cell.studentId) : undefined
      if (!student) return
      for (const neighbor of getDeskmates(grid, { row: rowIndex, col: colIndex }, settings)) {
        const other = neighbor.studentId ? byId.get(neighbor.studentId) : undefined
        if (!other) continue
        if (!student.forbiddenWith?.includes(other.id)) continue
        const ids = [student.id, other.id].sort()
        const key = ids.join('|')
        if (seen.has(key)) continue
        seen.add(key)
        conflicts.push({ a: ids[0]!, b: ids[1]! })
      }
    })
  })
  return conflicts
}

/** 前后桌两排、相邻两列构成一个 4 人物理小组 */
/**
 * 小组判定：以过道分区为基础，同一区内前后两行为一组。
 * 例如一区三行四列时，第 1、2 行为一组，第 3 行单独一组。
 * 过道分区宽度 = aisleEvery（0 表示不设过道，整行为一个区）。
 */
export function physicalGroup(row: number, col: number, settings: ArrangeSettings): number {
  const zoneSize = settings.aisleEvery > 0
    ? Math.max(1, settings.aisleEvery)
    : Math.max(1, settings.colCount)
  const zone = Math.floor(col / zoneSize)
  const groupRows = Math.max(1, Math.min(settings.groupRows || 2, settings.rowCount))
  const rowGroup = Math.floor(row / groupRows)
  const maxRowGroups = Math.max(1, Math.ceil(settings.rowCount / groupRows))
  return zone * maxRowGroups + rowGroup
}

/** 按全班分数排名动态分为四档（前 25%、25%-50%、50%-75%、后 25%），同分同档 */
export function buildScoreTiers(students: Student[]): Map<string, number> {
  const sorted = students.map((student) => student.score).sort((a, b) => a - b)
  const firstRank = new Map<number, number>()
  sorted.forEach((score, index) => {
    if (!firstRank.has(score)) firstRank.set(score, index)
  })

  const tiers = new Map<string, number>()
  students.forEach((student) => {
    const rank = firstRank.get(student.score) ?? 0
    tiers.set(student.id, Math.min(3, Math.floor((rank / Math.max(1, students.length)) * 4)))
  })
  return tiers
}

function constraintPenalty(
  grid: SeatGrid,
  settings: ArrangeSettings,
  tiers: Map<string, number>,
  byId: Map<string, Student>,
): number {
  // 完全随机不遵守任何排座规则
  if (settings.mode === 'random') return 0
  let penalty = 0
  for (let row = 0; row < grid.length; row++) {
    const rowCells = grid[row]!
    for (let col = 0; col < rowCells.length; col++) {
      const student = studentAt(rowCells[col]!, byId)
      if (!student) continue
      for (const neighbor of getDeskmates(grid, { row, col }, settings)) {
        const other = studentAt(neighbor, byId)
        if (!other) continue
        if (settings.avoidForbidden && student.forbiddenWith?.includes(other.id)) {
          penalty += 100
        }
        if (settings.genderRule === 'same' && student.gender !== other.gender) {
          penalty += 8
        }
        if (settings.genderRule === 'mixed' && student.gender === other.gender) {
          penalty += 8
        }
        // 高低结对的同桌应一高一低：同层级（相邻档）则惩罚，避免 refine 破坏配对
        if (settings.mode === 'mutual' && tiers.get(student.id) === tiers.get(other.id)) {
          penalty += 20
        }
      }
    }
  }

  // 小组能力均衡：同一过道分区内、前后两行构成的小组中，层级相同的学生应尽量分散
  if (settings.balancedGroups) {
    const groupTiers = new Map<number, number[]>()
    for (let row = 0; row < grid.length; row++) {
      const rowCells = grid[row]!
      for (let col = 0; col < rowCells.length; col++) {
        const student = studentAt(rowCells[col]!, byId)
        if (!student) continue
        const group = physicalGroup(row, col, settings)
        if (!groupTiers.has(group)) groupTiers.set(group, [])
        groupTiers.get(group)!.push(tiers.get(student.id) ?? 0)
      }
    }
    for (const members of groupTiers.values()) {
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          if (members[i] === members[j]) penalty += 4
        }
      }
    }
  }
  return penalty
}

function totalPenalty(
  grid: SeatGrid,
  settings: ArrangeSettings,
  rank: Map<string, number>,
  slotIndex: Map<string, number>,
  tiers: Map<string, number>,
  highIds: Set<string>,
  byId: Map<string, Student>,
): number {
  let score = constraintPenalty(grid, settings, tiers, byId)
  // 高低结对：同桌必须成对存在且一高一低，强惩罚防止 refine 拆散配对
  if (highIds.size) {
    const aisle = settings.aisleEvery
    const hasAisleAfter = (col: number) => aisle > 0 && (col + 1) % aisle === 0
    for (let row = 0; row < grid.length; row++) {
      const cells = grid[row]!
      for (let col = 0; col < cells.length; col++) {
        const me = studentAt(cells[col]!, byId)
        if (!me) continue
        // 几何同桌位：左/右相邻且无过道
        const mates: Array<{ row: number; col: number }> = []
        if (col > 0 && !hasAisleAfter(col - 1)) mates.push({ row, col: col - 1 })
        if (col < cells.length - 1 && !hasAisleAfter(col)) mates.push({ row, col: col + 1 })
        // 同桌位是空座 → 落单，惩罚（避免 refine 把人从同桌对里拆走）
        if (mates.some((m) => !grid[m.row]![m.col]!.studentId)) score += 1000
        for (const mate of getDeskmates(grid, { row, col }, settings)) {
          const mateStudent = studentAt(mate, byId)
          if (mateStudent && highIds.has(me.id) === highIds.has(mateStudent.id)) {
            score += 1000
          }
        }
      }
    }
  }
  // 高低结对的顺序是刻意的一高一低配对，禁用排位顺序惩罚避免 refine 重排破坏同桌配对；
  // 视力优先时也要保留“靠前”的结果，否则随机模式下的局部交换会把他们换到后排
  if (settings.mode !== 'random' && settings.mode !== 'mutual' || settings.visionFirst) {
    for (let row = 0; row < grid.length; row++) {
      const rowCells = grid[row]!
      for (let col = 0; col < rowCells.length; col++) {
        const student = studentAt(rowCells[col]!, byId)
        if (!student) continue
        const studentRank = rank.get(student.id)
        const seatRank = slotIndex.get(`${row}-${col}`)
        if (studentRank !== undefined && seatRank !== undefined) {
          score += Math.abs(studentRank - seatRank) * 0.5
        }
      }
    }
  }
  return score
}

/** 局部交换优化：在不破坏锁定座位和整体顺序的前提下降低约束冲突 */
function refine(
  grid: SeatGrid,
  settings: ArrangeSettings,
  ordered: Student[],
  slots: Position[],
  rng: () => number,
  tiers: Map<string, number>,
  highIds: Set<string> = new Set(),
  byId: Map<string, Student> = buildStudentMap(ordered),
): void {
  const rank = new Map(ordered.map((student, index) => [student.id, index]))
  const slotIndex = new Map(slots.map((pos, index) => [`${pos.row}-${pos.col}`, index]))
  let current = totalPenalty(grid, settings, rank, slotIndex, tiers, highIds, byId)

  for (let iteration = 0; iteration < 400; iteration++) {
    const a = {
      row: Math.floor(rng() * settings.rowCount),
      col: Math.floor(rng() * settings.colCount),
    }
    const b = {
      row: Math.floor(rng() * settings.rowCount),
      col: Math.floor(rng() * settings.colCount),
    }
    if (a.row === b.row && a.col === b.col) continue

    const cellA = grid[a.row]?.[a.col]
    const cellB = grid[b.row]?.[b.col]
    if (!cellA || !cellB || cellA.locked || cellB.locked) continue
    if (!cellA.studentId && !cellB.studentId) continue

    ;[cellA.studentId, cellB.studentId] = [cellB.studentId, cellA.studentId]
    const next = totalPenalty(grid, settings, rank, slotIndex, tiers, highIds, byId)
    if (next <= current) {
      current = next
    } else {
      ;[cellA.studentId, cellB.studentId] = [cellB.studentId, cellA.studentId]
    }
  }
}

export function arrangeSeats(
  students: Student[],
  settings: ArrangeSettings,
  previousGrid: SeatGrid | null = null,
  seed: number = Date.now(),
): ArrangeResult {
  const grid = createEmptyGrid(settings.rowCount, settings.colCount)
  const rng = createRng(seed)
  const keptIds = new Set<string>()

  // 锁定座位优先保留原位
  if (previousGrid) {
    for (let row = 0; row < settings.rowCount; row++) {
      for (let col = 0; col < settings.colCount; col++) {
        const previous = previousGrid[row]?.[col]
        if (previous?.locked && previous.studentId) {
          grid[row]![col] = { studentId: previous.studentId, locked: true }
          keptIds.add(previous.studentId)
        }
      }
    }
  }

  const available = students.filter((student) => !keptIds.has(student.id))
  const slots = getSlotsInFrontOrder(settings).filter(
    (pos) => !grid[pos.row]![pos.col]!.locked,
  )
  // 高低结对：按同桌判定分组，同桌一高一低；其余模式用常规排序
  const isMutual = settings.mode === 'mutual'
  const mutualOrder = isMutual ? buildMutualOrder(available, slots, settings) : []
  let ordered = isMutual
    ? mutualOrder.filter((student): student is Student => Boolean(student))
    : buildOrderedStudents(available, settings, rng)
  // 性别同桌规则：按真实同桌对结构重新分配，从根源避免 refine 的两两交换无法修复的混搭
  if (settings.genderRule !== 'off' && !isMutual && settings.mode !== 'random') {
    ordered = settings.genderRule === 'mixed'
      ? assignMixedGenderPairs(ordered, slots, settings)
      : assignSameGenderPairs(ordered, slots, settings)
  }

  if (isMutual) {
    mutualOrder.forEach((student, index) => {
      const pos = slots[index]
      if (pos && student) grid[pos.row]![pos.col] = { studentId: student.id, locked: false }
    })
  } else {
    ordered.forEach((student, index) => {
      const pos = slots[index]
      if (pos) grid[pos.row]![pos.col] = { studentId: student.id, locked: false }
    })
  }

  // 高低结对时传入高分学生集合，让 refine 在优化其它约束时保持同桌一高一低
  const highIds = new Set<string>()
  if (isMutual) {
    const sorted = [...available].sort((a, b) => b.score - a.score)
    sorted.forEach((s, i) => { if (i % 2 === 0) highIds.add(s.id) })
  }
  refine(
    grid,
    settings,
    ordered,
    slots,
    rng,
    buildScoreTiers(students),
    highIds,
    buildStudentMap(students),
  )

  const placed = Math.min(students.length, settings.rowCount * settings.colCount)
  return {
    grid,
    placed,
    message: `已安排 ${placed}/${students.length} 名学生`,
  }
}

export function swapSeats(grid: SeatGrid, a: Position, b: Position): SeatGrid {
  const next = grid.map((row) => row.map((cell) => ({ ...cell })))
  const cellA = next[a.row]?.[a.col]
  const cellB = next[b.row]?.[b.col]
  if (!cellA || !cellB || cellA.locked || cellB.locked) return grid
  ;[cellA.studentId, cellB.studentId] = [cellB.studentId, cellA.studentId]
  return next
}

export function toggleSeatLock(grid: SeatGrid, pos: Position): SeatGrid {
  return grid.map((row, rowIndex) =>
    row.map((cell, colIndex) =>
      rowIndex === pos.row && colIndex === pos.col ? { ...cell, locked: !cell.locked } : { ...cell },
    ),
  )
}

/** 整行轮换：left 向左平移一列，right 向右平移一列 */
export function rotateRow(
  grid: SeatGrid,
  row: number,
  direction: 'left' | 'right',
  keepLocked = true,
): SeatGrid {
  if (!grid[row]) return grid
  const next = grid.map((r) => r.map((cell) => ({ ...cell })))
  const cells = next[row]!
  const shift = direction === 'left' ? 1 : -1

  if (!keepLocked) {
    cells.forEach((cell) => {
      cell.locked = false
    })
  }
  // 保持锁定时，锁定座位不动，只轮换其余座位
  const movableIndices = cells.flatMap((cell, index) =>
    keepLocked && cell.locked ? [] : [index],
  )
  if (movableIndices.length < 2) return next
  const movable = movableIndices.map((index) => cells[index]!)
  const rotated = movable.map(
    (_, index) => movable[(index + shift + movable.length) % movable.length]!,
  )
  movableIndices.forEach((index, i) => {
    cells[index] = rotated[i]!
  })
  return next
}

/**
 * 跨排横移：每行整体左移一格，被挤出的首位学生下移到下一排末尾（最后排回到首排末尾），
 * 而非像整行轮换那样回到本行末尾。direction=right 时反向。
 */
export function crossRowShift(
  grid: SeatGrid,
  direction: 'left' | 'right',
  keepLocked = true,
): SeatGrid {
  const next = grid.map((r) => r.map((cell) => ({ ...cell })))
  const rows = next.length
  if (!rows) return next
  const cols = next[0]!.length
  if (!cols) return next

  // 收集可移动坐标：锁定座位保持不动
  const movable: Array<{ row: number; col: number }> = []
  next.forEach((cells, row) =>
    cells.forEach((cell, col) => {
      if (!keepLocked || !cell.locked) movable.push({ row, col })
    }),
  )
  if (movable.length < 2) return next

  // 按行分组，每组内按列排序
  const byRow = new Map<number, number[]>()
  movable.forEach(({ row, col }) => {
    if (!byRow.has(row)) byRow.set(row, [])
    byRow.get(row)!.push(col)
  })
  const rowOrder = [...byRow.keys()].sort((a, b) => a - b)

  // 构造“下一排末尾”：每行左移时首位去下一行最右可移动列，末行回到首行
  const shifted: Array<{ row: number; col: number; cell: SeatCell }> = []
  rowOrder.forEach((row, rowIndex) => {
    const colsInRow = byRow.get(row)!.sort((a, b) => a - b)
    const nextRow = rowOrder[(rowIndex + 1) % rowOrder.length]!
    const nextRowCols = byRow.get(nextRow)!.sort((a, b) => a - b)
    colsInRow.forEach((col, i) => {
      let target: { row: number; col: number }
      if (direction === 'left') {
        // 左移：第 i 个学生去第 i-1 个位置；第 0 个去下一行最右
        target = i === 0
          ? { row: nextRow, col: nextRowCols[nextRowCols.length - 1]! }
          : { row, col: colsInRow[i - 1]! }
      } else {
        // 右移：第 i 个学生去第 i+1 个位置；最后一个去下一行最左
        target = i === colsInRow.length - 1
          ? { row: nextRow, col: nextRowCols[0]! }
          : { row, col: colsInRow[i + 1]! }
      }
      shifted.push({ ...target, cell: next[row]![col]! })
    })
  })
  const originals = movable.map(({ row, col }) => next[row]![col]!)
  shifted.forEach(({ row, col }, i) => {
    next[row]![col] = originals[i]!
  })
  return next
}

/**
 * 蛇形移位：把选中的多行按蛇形路径（首行左→右、次行右→左、交替）串成一维，
 * 整体沿路径前移一格。首位学生移到路径下一站（即下一排），而非回到本行末尾。
 */
export function snakeShift(
  grid: SeatGrid,
  direction: 'forward' | 'backward',
  keepLocked = true,
): SeatGrid {
  const next = grid.map((r) => r.map((cell) => ({ ...cell })))
  const rows = next.length
  if (!rows) return next

  // 蛇形路径：偶数行左→右，奇数行右→左
  const path: Array<{ row: number; col: number }> = []
  next.forEach((cells, row) => {
    const cols = cells.map((_, col) => col)
    const ordered = row % 2 === 0 ? cols : cols.reverse()
    ordered.forEach((col) => path.push({ row, col }))
  })
  const movable = path.filter(({ row, col }) => !keepLocked || !next[row]![col]!.locked)
  if (movable.length < 2) return next

  const step = direction === 'forward' ? 1 : -1
  const values = movable.map(({ row, col }) => next[row]![col]!)
  movable.forEach(({ row, col }, i) => {
    next[row]![col] = values[(i + step + values.length) % values.length]!
  })
  return next
}

/** 整列轮换：forward 向讲台方向，backward 远离讲台 */
export function rotateColumn(
  grid: SeatGrid,
  col: number,
  direction: 'forward' | 'backward',
  settings: ArrangeSettings,
  keepLocked = true,
): SeatGrid {
  const next = grid.map((row) => row.map((cell) => ({ ...cell })))
  const indices = next.flatMap((row, index) => (row[col] ? [index] : []))
  if (!indices.length) return next
  const towardLowerRow = direction === 'forward'
    ? settings.podiumPosition !== '下方'
    : settings.podiumPosition === '下方'
  const shift = towardLowerRow ? 1 : -1

  if (!keepLocked) {
    indices.forEach((rowIndex) => {
      next[rowIndex]![col]!.locked = false
    })
  }
  const movableIndices = keepLocked
    ? indices.flatMap((rowIndex) => (next[rowIndex]![col]!.locked ? [] : [rowIndex]))
    : indices
  if (movableIndices.length < 2) return next
  const movable = movableIndices.map((rowIndex) => next[rowIndex]![col]!)
  const rotated = movable.map(
    (_, index) => movable[(index + shift + movable.length) % movable.length]!,
  )
  movableIndices.forEach((rowIndex, i) => {
    next[rowIndex]![col] = rotated[i]!
  })
  return next
}
