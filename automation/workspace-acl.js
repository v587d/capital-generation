/**
 * Windows ACL guard for the plugin-owned automation workspace. The Windows `workspace-write`
 * sandbox grant needs WRITE_OWNER on the workspace root; an inherited Modify-only ACL accepts
 * `mkdir` but fails the grant with Win32 error 5. Grant the current user FullControl on this
 * directory only (non-inheritable, so existing descendants are not traversed) and fail open.
 */
import { execFile } from 'node:child_process'

const EXEC_TIMEOUT_MS = 10_000
const EXEC_MAX_BUFFER = 64 * 1024

function runCommand(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, {
      windowsHide: true,
      timeout: EXEC_TIMEOUT_MS,
      maxBuffer: EXEC_MAX_BUFFER,
    }, (error, stdout) => {
      if (error !== null) reject(error)
      else resolve(String(stdout ?? ''))
    })
  })
}

export async function ensureWindowsWorkspaceAcl(directory, options = {}) {
  if ((options.platform ?? process.platform) !== 'win32') return { status: 'skipped' }
  const run = options.run ?? runCommand
  try {
    const whoami = await run('whoami', ['/user', '/fo', 'csv', '/nh'])
    const sid = /S-1-[0-9-]+/.exec(String(whoami))?.[0]
    if (sid === undefined) throw new Error('whoami /user did not report a SID')
    await run('icacls', [directory, '/grant', `*${sid}:F`])
    return { status: 'ensured' }
  } catch (error) {
    options.logger?.warn?.(
      `capital-automation: Windows 工作区 ACL 补全失败（继续运行，由宿主沙箱错误兜底）：${error instanceof Error ? error.message : String(error)}`,
    )
    return { status: 'failed', error }
  }
}
