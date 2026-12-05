/** 座位表配色方案：male/female 为座位底色，highlight 为高亮描边色 */
export interface ThemePalette {
  male: string
  female: string
  /** 与主题同色系但更深，保证描边在座位底色上清晰可见 */
  highlight: string
}

export const themePalettes: ThemePalette[] = [
  { male: '#10b981', female: '#f472b6', highlight: '#047857' },
  { male: '#6366f1', female: '#fb7185', highlight: '#4338ca' },
  { male: '#3b82f6', female: '#f59e0b', highlight: '#1d4ed8' },
]

export function highlightColorOf(theme: number): string {
  return themePalettes[theme]?.highlight ?? themePalettes[0]!.highlight
}
