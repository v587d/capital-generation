/**
 * CI sentinel: when `CG_REQUIRE_PYTHON=1`, the private runtime must be ready. Without this a
 * missing base pack lets every analysis test skip and the job still looks green.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

import { PythonRuntimeManager } from '../lib/python-runtime/manager.js'
import { readManifest } from '../lib/python-runtime/manifest.js'
import { detectPlatform } from '../lib/python-runtime/platform.js'
import { resolveDshHome } from '../lib/python-runtime/paths.js'

test('CI 要求私有 Python runtime 真实可用（CG_REQUIRE_PYTHON=1）', async (t) => {
  if (process.env.CG_REQUIRE_PYTHON !== '1') {
    t.skip('本地未要求私有 Python runtime；CI 用 CG_REQUIRE_PYTHON=1 把 skip 变成失败')
    return
  }
  const manager = new PythonRuntimeManager({
    manifest: readManifest(fileURLToPath(new URL('../runtime/manifest.json', import.meta.url))),
    dshHome: resolveDshHome(),
    workerPath: fileURLToPath(new URL('../python/worker.py', import.meta.url)),
    target: detectPlatform(),
  })
  const status = await manager.status()
  assert.equal(status.base?.state, 'ready', 'CG_REQUIRE_PYTHON=1 但 base pack 不可用：CI 不得把 Python golden 静默 skip')
})
