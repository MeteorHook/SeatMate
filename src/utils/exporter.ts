import type { WorkBook } from 'xlsx-js-style'
import {
  buildStudentMap,
  rotateLayout,
  studentAt,
  type ArrangeSettings,
  type SeatGrid,
  type Student,
} from './seating'

function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_')
}

/** 导出高清 JPG：直接截取当前座位表 DOM，因此会应用当前主题和隐藏信息设置 */
export async function exportSeatImage(element: HTMLElement, className: string): Promise<void> {
  const { default: html2canvas } = await import('html2canvas')
  const canvas = await html2canvas(element, {
    scale: 2,
    backgroundColor: '#ffffff',
    useCORS: true,
    logging: false,
  })
  const link = document.createElement('a')
  link.href = canvas.toDataURL('image/jpeg', 0.95)
  link.download = `${safeFileName(className)}座位表.jpg`
  link.click()
}

/** 导出 Excel：座位表 + 学生名单两个工作表 */
export async function buildSeatWorkbook(
  grid: SeatGrid,
  settings: ArrangeSettings,
  className: string,
  students: Student[],
): Promise<WorkBook> {
  // 用支持样式的分支，实现标题/讲台合并居中、座位带边框、过道留空
  const XLSX = await import('xlsx-js-style')

  const exportGrid = rotateLayout(grid, settings.podiumPosition)
  const byId = buildStudentMap(students)
  const seatCols = settings.colCount
  const aisleEvery = Math.max(1, settings.aisleEvery)
  const hasAisle = settings.aisleEvery > 0
  // 计算插入过道后的总列数（过道列留空，不写“过道”二字）；0 表示不设过道
  const isAisle = (colIndex: number) =>
    hasAisle && (colIndex + 1) % aisleEvery === 0 && colIndex < seatCols - 1
  const aisleCount = Array.from({ length: seatCols }, (_, i) => (isAisle(i) ? 1 : 0)).reduce<number>((a, b) => a + b, 0)
  const totalCols = seatCols + aisleCount

  const title = `${className}座位表`
  const podium = `讲台（${settings.podiumPosition}）`
  // 表头独占一行，空两行，讲台一行，再加一行无竖线的空白行，最后接座位
  const seatRows: (string | number)[][] = [
    [title, ...Array.from({ length: totalCols - 1 }, () => '')],
    [],
    [],
    [podium, ...Array.from({ length: totalCols - 1 }, () => '')],
    [], // 讲台与首排之间的空白行（不画垂直框线）
  ]
  exportGrid.forEach((row) => {
    const cells: string[] = []
    row.forEach((cell, colIndex) => {
      cells.push(studentAt(cell, byId)?.name ?? '空位')
      if (isAisle(colIndex)) cells.push('过道')
    })
    seatRows.push(cells)
  })

  const rosterRows: (string | number)[][] = [
    ['学号', '姓名', '性别', '身高(cm)', '分数', '职务', '小组', '视力'],
    ...students.map((student) => [
      student.no,
      student.name,
      student.gender,
      student.height,
      student.score,
      student.role ?? '',
      student.group ?? '',
      student.vision ? '是' : '否',
    ]),
  ]

  const workbook = XLSX.utils.book_new()
  const seatSheet = XLSX.utils.aoa_to_sheet(seatRows)

  const thin = { style: 'thin' as const, color: { rgb: 'FF000000' } }
  const border = { top: thin, bottom: thin, left: thin, right: thin }
  // 讲台与首排之间的空白行：只有上下边框，没有垂直（竖）线
  const horizontalOnlyBorder = { top: thin, bottom: thin }
  const center = { horizontal: 'center' as const, vertical: 'center' as const }

  const lastCol = totalCols - 1
  const firstSeatRowIndex = 5
  const lastSeatRowIndex = seatRows.length - 1
  const aisleCols: number[] = []
  const firstSeatRow = seatRows[firstSeatRowIndex] ?? []

  // 标题行、讲台行整行合并居中；过道列跨所有座位行合并
  const merges: Array<{ s: { r: number; c: number }; e: { r: number; c: number } }> = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: lastCol } },
    { s: { r: 4, c: 0 }, e: { r: 4, c: lastCol } },
  ]
  firstSeatRow.forEach((value, colIndex) => {
    if (value === '过道') {
      aisleCols.push(colIndex)
      merges.push({
        s: { r: firstSeatRowIndex, c: colIndex },
        e: { r: lastSeatRowIndex, c: colIndex },
      })
    }
  })
  seatSheet['!merges'] = merges

  seatRows.forEach((row, rowIndex) => {
    row.forEach((_, colIndex) => {
      const addr = XLSX.utils.encode_cell({ r: rowIndex, c: colIndex })
      const cell = seatSheet[addr]
      if (!cell) return
      if (rowIndex === 0) {
        // 标题不画框线
        cell.s = { font: { bold: true, sz: 14 }, alignment: center }
      } else if (rowIndex === 3) {
        cell.s = { font: { bold: true }, alignment: center, border }
      } else if (rowIndex === 4) {
        // 讲台与首排之间的空白行：去掉垂直框线
        cell.s = { alignment: center, border: horizontalOnlyBorder }
      } else if (aisleCols.includes(colIndex)) {
        // 过道：中文竖排（字面朝上，从上到下）、居中、浅灰底
        cell.s = {
          font: { bold: true, color: { rgb: 'FF94A3B8' } },
          alignment: { horizontal: 'center', vertical: 'center', textRotation: 255 },
          fill: { fgColor: { rgb: 'FFF8FAFC' } },
          border,
        }
      } else {
        cell.s = { alignment: center, border }
      }
    })
  })
  seatSheet['!cols'] = Array.from({ length: totalCols }, (_, index) => ({
    wch: aisleCols.includes(index) ? 6 : 12,
  }))
  XLSX.utils.book_append_sheet(workbook, seatSheet, '座位表')

  const rosterSheet = XLSX.utils.aoa_to_sheet(rosterRows)
  rosterSheet['!cols'] = [8, 12, 8, 10, 8, 12, 8, 8].map((wch) => ({ wch }))
  XLSX.utils.book_append_sheet(workbook, rosterSheet, '学生名单')

  return workbook
}

export async function exportSeatExcel(
  grid: SeatGrid,
  settings: ArrangeSettings,
  className: string,
  students: Student[],
): Promise<void> {
  // 必须用支持样式的库写出，否则合并居中、边框、竖排过道等样式会丢失
  const XLSX = await import('xlsx-js-style')
  const workbook = await buildSeatWorkbook(grid, settings, className, students)
  const data = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })
  const url = URL.createObjectURL(
    new Blob([data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = `${safeFileName(className)}座位表.xlsx`
  link.click()
  URL.revokeObjectURL(url)
}

/** A4 横向打印：直接在当前窗口打印，打印样式见 main.css 的 @media print */
export function printSeatTable(): void {
  window.print()
}
