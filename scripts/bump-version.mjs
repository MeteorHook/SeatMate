import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const files = ['package.json', 'src-tauri/tauri.conf.json']
const current = JSON.parse(readFileSync(resolve(root, files[1]), 'utf8')).version
let [major, minor, patch] = String(current).split('.').map(Number)

// 十进制进位：patch 9 → 0 且 minor +1；minor 9 → 0 且 major +1
patch += 1
if (patch > 9) {
  patch = 0
  minor += 1
  if (minor > 9) {
    minor = 0
    major += 1
  }
}
const next = `${major}.${minor}.${patch}`

for (const file of files) {
  const path = resolve(root, file)
  const text = readFileSync(path, 'utf8')
  writeFileSync(path, text.replace(/("version"\s*:\s*")[^"]+(")/, `$1${next}$2`))
}

console.log(`版本号已更新为 ${next}`)
