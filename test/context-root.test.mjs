import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rootContextOf } from '../lib/context-root.js'
import { chartEventContextOf } from '../lib/chart/event-context.js'

test('Cordis 4.2 根上下文读 symbol，不读会抛错的 root 属性', () => {
  const root = { marker: 'root' }
  const ctx = new Proxy({ marker: 'child' }, {
    get(target, prop) {
      if (prop === Symbol.for('cordis.root')) return root
      if (prop === 'root') throw new Error('cannot get property "root" without inject')
      return target[prop]
    },
  })
  assert.equal(rootContextOf(ctx), root)
})

test('旧 Cordis 与测试假 ctx 的 root 属性兜底仍可用', () => {
  const root = { marker: 'legacy' }
  assert.equal(rootContextOf({ root }), root)
  const plain = { marker: 'plain' }
  assert.equal(rootContextOf(plain), plain)
})

test('chartEventContextOf 把根 symbol 转成适配器的 root，子 scope 不会只听自己', () => {
  const root = {
    get: () => undefined,
    on: () => () => {},
    onTurnStopping: () => () => {},
    effect: () => () => {},
  }
  const child = new Proxy({
    get: () => undefined,
    on: () => () => {},
    effect: () => () => {},
  }, {
    get(target, prop) {
      if (prop === Symbol.for('cordis.root')) return root
      if (prop === 'root') throw new Error('cannot get property "root" without inject')
      return target[prop]
    },
  })
  const adapted = chartEventContextOf(child)
  assert.equal(adapted.root, root)
})
