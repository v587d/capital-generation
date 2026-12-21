import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureWindowsWorkspaceAcl } from '../automation/workspace-acl.js'

test('非 Windows 平台直接跳过，不启动外部命令', async () => {
  const calls = []
  const result = await ensureWindowsWorkspaceAcl('C:\\automation\\web', {
    platform: 'linux',
    run: async (file, args) => { calls.push([file, args]); return '' },
  })
  assert.deepEqual(result, { status: 'skipped' })
  assert.deepEqual(calls, [])
})

test('Windows 用当前用户 SID 对目录授予非继承 FullControl（只改这个目录，不遍历子目录）', async () => {
  const calls = []
  const result = await ensureWindowsWorkspaceAcl('C:\\dsh-home\\CapGen-automation-workspace\\web', {
    platform: 'win32',
    run: async (file, args) => {
      calls.push([file, args])
      if (file === 'whoami') return '"SHAWN\\shawn","S-1-5-21-3377444420-319908729-1653130486-1001"\r\n'
      return ''
    },
  })
  assert.deepEqual(result, { status: 'ensured' })
  assert.deepEqual(calls, [
    ['whoami', ['/user', '/fo', 'csv', '/nh']],
    ['icacls', ['C:\\dsh-home\\CapGen-automation-workspace\\web', '/grant', '*S-1-5-21-3377444420-319908729-1653130486-1001:F']],
  ])
})

test('ACL 补全失败 fail-open：warn 并返回 failed，不向调用方抛错', async () => {
  const warnings = []
  const result = await ensureWindowsWorkspaceAcl('C:\\automation\\web', {
    platform: 'win32',
    logger: { warn: (message) => warnings.push(String(message)) },
    run: async (file) => {
      if (file === 'whoami') return '"SHAWN\\shawn","S-1-5-21-1-2-3-1001"\r\n'
      throw new Error('icacls exit 5')
    },
  })
  assert.equal(result.status, 'failed')
  assert.equal(result.error?.message, 'icacls exit 5')
  assert.ok(warnings.some((message) => message.includes('ACL') && message.includes('icacls exit 5')))
})

test('whoami 输出里没有 SID 也按失败处理，不运行 icacls', async () => {
  const calls = []
  const warnings = []
  const result = await ensureWindowsWorkspaceAcl('C:\\automation\\web', {
    platform: 'win32',
    logger: { warn: (message) => warnings.push(String(message)) },
    run: async (file, args) => { calls.push([file, args]); return 'no sid here' },
  })
  assert.equal(result.status, 'failed')
  assert.deepEqual(calls.map(([file]) => file), ['whoami'])
  assert.ok(warnings.some((message) => message.includes('SID')))
})
