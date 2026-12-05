import { readdirSync, renameSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const dir = resolve(root, 'src-tauri/target/release/bundle/nsis')

for (const name of readdirSync(dir)) {
  if (name.endsWith('.exe') && name.includes('_x64-setup.exe')) {
    const target = name.replace('_x64-setup.exe', '-安装程序.exe')
    renameSync(resolve(dir, name), resolve(dir, target))
    console.log(`安装包已重命名为 ${target}`)
  }
}
