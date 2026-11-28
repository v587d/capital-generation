/** Child interpreter environment: allow-list only, no credentials, per-run HOME/TMP. */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { pythonChildEnv } from '../lib/python-runtime/child-env.js'

const BASE = {
  PATH: '/usr/bin:/bin',
  SystemRoot: 'C:\\Windows',
  LANG: 'C.UTF-8',
  TZ: 'Asia/Shanghai',
  DEEPSEEK_API_KEY: 'sk-secret',
  OPENAI_API_KEY: 'sk-other',
  HTTP_PROXY: 'http://proxy.internal:8080',
  HTTPS_PROXY: 'http://proxy.internal:8080',
  PYTHONPATH: '/evil',
  PYTHONHOME: '/evil/home',
  LD_PRELOAD: '/evil/preload.so',
  NODE_OPTIONS: '--require=/evil/hook.js',
  FOO_UNRELATED: 'bar',
}

test('analysis/probe 环境只保留 allow-list：凭据、代理、loader 覆盖都不进子进程', () => {
  const env = pythonChildEnv({ pythonDir: '/opt/py', homeDir: '/run/home', tempDir: '/run/tmp', baseEnv: BASE })
  assert.equal(env.DEEPSEEK_API_KEY, undefined)
  assert.equal(env.OPENAI_API_KEY, undefined)
  assert.equal(env.HTTP_PROXY, undefined)
  assert.equal(env.HTTPS_PROXY, undefined)
  assert.equal(env.PYTHONPATH, undefined)
  assert.equal(env.PYTHONHOME, undefined)
  assert.equal(env.LD_PRELOAD, undefined)
  assert.equal(env.NODE_OPTIONS, undefined)
  assert.equal(env.FOO_UNRELATED, undefined)

  assert.equal(env.SystemRoot, 'C:\\Windows')
  assert.equal(env.LANG, 'C.UTF-8')
  assert.equal(env.TZ, 'Asia/Shanghai')
  assert.match(env.PATH, /^\/opt\/py/u)
  assert.equal(env.HOME, '/run/home')
  assert.equal(env.USERPROFILE, '/run/home')
  assert.equal(env.TMPDIR, '/run/tmp')
  assert.equal(env.TEMP, '/run/tmp')
  assert.equal(env.PYTHONUTF8, '1')
  assert.equal(env.PYTHONNOUSERSITE, '1')
  assert.equal(env.PYTHONDONTWRITEBYTECODE, '1')
})

test('data 脚本可显式保留代理变量，但仍不继承凭据与 PYTHON* 覆盖', () => {
  const env = pythonChildEnv({ pythonDir: '/opt/py', homeDir: '/run/home', tempDir: '/run/tmp', baseEnv: BASE, allowProxyEnv: true })
  assert.equal(env.HTTP_PROXY, 'http://proxy.internal:8080')
  assert.equal(env.HTTPS_PROXY, 'http://proxy.internal:8080')
  assert.equal(env.DEEPSEEK_API_KEY, undefined)
  assert.equal(env.PYTHONPATH, undefined)
  assert.equal(env.NODE_OPTIONS, undefined)
})
