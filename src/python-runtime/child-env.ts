import { delimiter } from 'node:path'

import { minimalSystemPath } from './platform.js'

/**
 * Allow-list for the child interpreter. The analysis modules never need network or credentials, so
 * inheriting the host environment would leak API keys and proxy variables into reviewed code.
 */
const ALWAYS_KEEP = new Set([
  // Windows loader/system dirs (Python and its DLLs need these to start).
  'SystemRoot', 'SYSTEMROOT', 'windir', 'WINDIR', 'SystemDrive', 'SYSTEMDRIVE',
  'COMSPEC', 'PATHEXT',
  // Locale/time facts that change results (PYTHONUTF8 still wins over LANG).
  'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
])

/** Proxy settings only for the data-script path, which may legitimately need network access. */
const PROXY_KEYS = [
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY',
  'http_proxy', 'https_proxy', 'no_proxy', 'all_proxy',
  'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
]

export interface PythonEnvOptions {
  pythonDir: string
  homeDir: string
  tempDir: string
  baseEnv?: Record<string, string | undefined>
  /** Data scripts may fetch from the network behind a proxy; analysis/probe must not inherit it. */
  allowProxyEnv?: boolean
}

/**
 * Minimal environment for the private interpreter. `-I` already ignores PYTHON* variables; the
 * allow-list also keeps the child from reading the user's home, credentials or loader overrides.
 */
export function pythonChildEnv(options: PythonEnvOptions): Record<string, string> {
  const base = options.baseEnv ?? process.env
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue
    if (key === 'PATH' || key === 'Path') continue
    if (ALWAYS_KEEP.has(key) || (options.allowProxyEnv === true && PROXY_KEYS.includes(key))) env[key] = value
  }
  env.PATH = [options.pythonDir, minimalSystemPath(base)].filter((item) => item !== '').join(delimiter)
  env.HOME = options.homeDir
  env.USERPROFILE = options.homeDir
  env.TMPDIR = options.tempDir
  env.TEMP = options.tempDir
  env.TMP = options.tempDir
  env.PYTHONUTF8 = '1'
  env.PYTHONIOENCODING = 'utf-8'
  env.PYTHONNOUSERSITE = '1'
  env.PYTHONDONTWRITEBYTECODE = '1'
  return env
}
