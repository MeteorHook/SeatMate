import type { Gender, Student } from './seating'

/** 导入文件中携带的座位布局：每个位置是学生姓名或空 */
export interface ImportedSeatLayout {
  rowCount: number
  colCount: number
  /** seats[r][c] = 学生姓名，null 表示空位 */
  seats: Array<Array<string | null>>
}

export interface RosterParseResult {
  students: Student[]
  errors: string[]
  /** 来源是否为只有一张名单工作表（无座位表），用于自动生成座位但不排位 */
  singleSheet: boolean
  /** 导出文件「座位表」工作表携带的座位位置信息 */
  seatLayout?: ImportedSeatLayout
}

/** 同一学生判定：姓名、身高、学号、性别均相同 */
export function isSamePerson(a: Student, b: Student): boolean {
  return a.name === b.name && a.height === b.height && a.no === b.no && a.gender === b.gender
}

/** 统计导入名单中与现有名单重复的人数（同批次内也做去重） */
export function countDuplicateStudents(imported: Student[], existing: Student[]): number {
  const accepted: Student[] = []
  let duplicates = 0
  for (const student of imported) {
    if ([...existing, ...accepted].some((old) => isSamePerson(student, old))) {
      duplicates += 1
    } else {
      accepted.push(student)
    }
  }
  return duplicates
}

type FieldKey = 'no' | 'name' | 'gender' | 'height' | 'score' | 'role' | 'group' | 'vision'

const HEADER_ALIASES: Record<FieldKey, string[]> = {
  no: ['学号', '编号', '序号', 'no', 'number', 'id'],
  name: ['姓名', '名字', '学生姓名', '学生', 'name', 'student'],
  gender: ['性别', 'gender', 'sex'],
  height: ['身高', '身高cm', '身高cm', 'height'],
  score: ['分数', '成绩', '得分', 'score'],
  role: ['职务', '职位', 'role'],
  group: ['小组', '组别', 'group'],
  vision: ['视力', '视力差', 'vision'],
}

// no 放在末尾：无表头时仍按姓名、性别…的顺序解析，学号列不存在时回退为行号
const FIELD_ORDER: FieldKey[] = ['name', 'gender', 'height', 'score', 'role', 'group', 'vision', 'no']

function normalizeHeader(value: string): FieldKey | null {
  const text = value.replace(/[\s（）()]/g, '').toLowerCase()
  for (const key of FIELD_ORDER) {
    if (HEADER_ALIASES[key].some((alias) => alias.toLowerCase() === text)) return key
  }
  return null
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += char
      }
      continue
    }
    if (char === '"') {
      inQuotes = true
    } else if (char === delimiter) {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (char !== '\r') {
      field += char
    }
  }
  if (field.length || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

function detectDelimiter(text: string): string {
  const firstLine = text.split('\n')[0] ?? ''
  const candidates = ['\t', ',', '，', ';', '；']
  let best = ','
  let bestCount = 0
  for (const candidate of candidates) {
    const count = firstLine.split(candidate).length - 1
    if (count > bestCount) {
      best = candidate
      bestCount = count
    }
  }
  return bestCount > 0 ? best : ','
}

function toNumber(value: string): number {
  const matched = value.replace(/[^\d.-]/g, '')
  const parsed = Number(matched)
  return Number.isFinite(parsed) ? parsed : 0
}

function toGender(value: string): Gender {
  const text = value.trim().toLowerCase()
  return ['男', 'm', 'male', '男生', 'boy'].includes(text) ? '男' : '女'
}

function toVision(value: string): boolean {
  const text = value.trim().toLowerCase()
  return ['是', '1', 'true', 'y', 'yes', '视力差', '需照顾'].includes(text)
}

function buildStudents(rows: string[][], singleSheet = true): RosterParseResult {
  const errors: string[] = []
  const cleaned = rows
    .map((row) => row.map((cell) => String(cell ?? '').replace(/^\uFEFF/, '').trim()))
    .filter((row) => row.some((cell) => cell.length))

  if (!cleaned.length) return { students: [], errors, singleSheet }

  const firstRow = cleaned[0]!
  const headerMap: Partial<Record<FieldKey, number>> = {}
  firstRow.forEach((cell, index) => {
    const key = normalizeHeader(cell)
    if (key && headerMap[key] === undefined) headerMap[key] = index
  })
  const hasHeader = headerMap.name !== undefined
  const dataRows = hasHeader ? cleaned.slice(1) : cleaned

  const students = dataRows
    .map((row, index) => {
      const get = (key: FieldKey): string => {
        const column = hasHeader && headerMap[key] !== undefined ? headerMap[key]! : FIELD_ORDER.indexOf(key)
        return row[column] ?? ''
      }
      const name = get('name')
      if (!name) {
        errors.push(`第 ${index + 1} 行缺少姓名，已跳过`)
        return null
      }
      const student: Student = {
        // 带行号保证同名学生 id 不冲突（后续合并时会复用旧 id）
        id: `stu-${name}-${index}`,
        // 自带学号列则以其为准，否则按行号补全 1..n
        no: toNumber(get('no')) || index + 1,
        name,
        gender: toGender(get('gender')),
        height: toNumber(get('height')),
        score: toNumber(get('score')),
        role: get('role'),
        group: toNumber(get('group')) || ((index % 4) + 1),
        vision: toVision(get('vision')),
        locked: false,
        forbiddenWith: [],
      }
      return student
    })
    .filter((student): student is Student => student !== null)

  return { students, errors, singleSheet }
}

/** 解析粘贴文本或 CSV 内容 */
export function parseRosterText(text: string): RosterParseResult {
  return buildStudents(parseDelimited(text.trim(), detectDelimiter(text)))
}

/** 从导出的「座位表」工作表解析座位布局（前 5 行为标题/讲台/空行，第 6 行起为座位） */
function parseSeatLayout(rows: string[][]): ImportedSeatLayout | undefined {
  const seatStart = 5
  if (rows.length <= seatStart) return undefined
  const aisleCols = new Set<number>()
  rows[seatStart]!.forEach((value, index) => {
    if (value === '过道') aisleCols.add(index)
  })
  const seats = rows
    .slice(seatStart)
    .filter((row) => row.some((value) => value && value !== '过道'))
    .map((row) =>
      row
        .filter((_, index) => !aisleCols.has(index))
        .map((value) => (value && value !== '空位' ? value : null)),
    )
  if (!seats.length || !seats[0]?.length) return undefined
  const colCount = Math.max(...seats.map((row) => row.length))
  return { rowCount: seats.length, colCount, seats }
}

/** 解析上传的 xlsx / xls / csv / txt 文件 */
export async function parseRosterFile(file: File): Promise<RosterParseResult> {
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension === 'csv' || extension === 'txt') {
    return parseRosterText(await file.text())
  }
  // 按需加载表格解析库，避免拖慢首屏
  const XLSX = await import('xlsx')
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  // 导出的座位表 Excel 含「座位表」「学生名单」两个工作表，名单应取后者；
  // 用户自己的名单文件没有该工作表时仍回退到第一个
  const sheetName = workbook.SheetNames.includes('学生名单')
    ? '学生名单'
    : workbook.SheetNames[0]
  if (!sheetName) return { students: [], errors: ['文件中没有工作表'], singleSheet: false }
  // 只有一张工作表说明是纯名单文件，导入时自动生成座位但不排位学生
  const singleSheet = workbook.SheetNames.length === 1
  // 若含「座位表」工作表，解析其中的座位位置信息
  let seatLayout: ImportedSeatLayout | undefined
  if (workbook.SheetNames.includes('座位表')) {
    const seatRows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets['座位表']!, {
      header: 1,
      defval: '',
    })
    seatLayout = parseSeatLayout(seatRows)
  }
  const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[sheetName]!, {
    header: 1,
    defval: '',
  })
  return { ...buildStudents(rows, singleSheet), seatLayout }
}

/** 下载 Excel 名单模板，所有列居中 */
export async function downloadTemplate(): Promise<void> {
  const XLSX = await import('xlsx-js-style')
  // 预置 200 行空白行并统一设置居中，保证用户在模板里新输入的数据也是居中的
  const extraRows = 200
  const colCount = 7
  const rows: string[][] = [
    ['姓名', '性别', '身高', '分数', '职务', '小组', '视力'],
    ['张三', '男', '165', '85', '班长', '1', '否'],
    ['李四', '女', '158', '92', '', '2', '是'],
    ...Array.from({ length: extraRows }, () => Array.from({ length: colCount }, () => '')),
  ]
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  // aoa_to_sheet 会跳过空字符串，这里补出带居中样式的空单元格
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < colCount; c += 1) {
      const addr = XLSX.utils.encode_cell({ r, c })
      if (!sheet[addr]) sheet[addr] = { t: 's', v: '' }
      sheet[addr].s = { alignment: { horizontal: 'center', vertical: 'center' } }
    }
  }
  sheet['!ref'] = `A1:G${rows.length}`
  sheet['!cols'] = [
    { wch: 10 },
    { wch: 8 },
    { wch: 8 },
    { wch: 8 },
    { wch: 10 },
    { wch: 8 },
    { wch: 8 },
  ]
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, '学生名单')
  const data = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })
  const url = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }))
  const link = document.createElement('a')
  link.href = url
  link.download = '学生名单模板.xlsx'
  link.click()
  URL.revokeObjectURL(url)
}
