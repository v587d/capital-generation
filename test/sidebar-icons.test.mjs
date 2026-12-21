import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/** The four sidebar glyphs redrawn from the icon study on one 16 px grid. */
const GLYPHS = [
  ['automation', ['M2.5 4h1.5M7 4h6.5', 'M2.5 8h6M11.5 8h2', 'M2.5 12h2.5M8 12h5.5']],
  ['watchlist', ['M2 11.5l3.6-3.7 2.5 2.1L13.5 4.5', 'M10.5 4.5h3v3']],
  ['national-team', ['M2.5 11.5a5.5 5.5 0 0 1 11 0', 'M8 11.5l2.6-3']],
  ['ips', ['M8 2l4.8 1.7v4.1c0 2.7-1.9 4.3-4.8 5.5-2.9-1.2-4.8-2.8-4.8-5.5V3.7L8 2z', 'M6 7.7l1.4 1.4 2.7-2.8']],
]

for (const [name, paths] of GLYPHS) {
  test(`侧栏图标：${name} 使用设计稿的 16 px 图标`, () => {
    const source = readFileSync(new URL(`../${name}/client.src.cjs`, import.meta.url), 'utf8')
    const bundle = readFileSync(new URL(`../${name}/client.js`, import.meta.url), 'utf8')
    for (const path of paths) {
      assert.ok(source.includes(path), `源码缺少图标路径 ${path}`)
      assert.ok(bundle.includes(path), `构建产物缺少图标路径 ${path}（是否忘记运行对应 build 脚本？）`)
    }
    assert.match(source, /viewBox: '0 0 16 16'/)
    assert.match(source, /strokeWidth: 1\.5/)
  })
}
