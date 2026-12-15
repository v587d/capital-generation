/**
 * Static analysis-module registry: the whitelist, the version facts and the code hash, nothing else.
 *
 * Modules are never discovered by scanning a directory — a directory scan would turn "drop a file in
 * the package" into "run arbitrary code under the private interpreter". `module.json` is the single
 * manifest source; the entry only adds the resolved directory the worker gets.
 *
 * The code hash is what makes reuse honest: edit a module (or the shared primitives it imports)
 * without bumping its version and the next run's fingerprint changes, so the old result is not reused.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, type DirEntry } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { MODULE_DEFAULT_LIMITS } from './schemas.js'
import { stableStringify } from './snapshot.js'
import type { ModuleLimits, ModuleManifest } from './types.js'

export interface AnalysisModuleEntry {
  readonly manifest: ModuleManifest
  /** Absolute directory handed to the worker; always inside the package (or a test fixture). */
  readonly dir: string
  readonly entrypoint: string
}

/** Provenance of the bytes that produce a result; part of `run_fingerprint`. */
export interface ModuleCodeFacts {
  readonly module_code_hash: string
  readonly entrypoint_sha256: string
  readonly manifest_sha256: string
  /** `python/analysis/lib/**` tree digest; `null` while the shared-primitives package does not exist. */
  readonly lib_digest: string | null
}

const MODULE_ROOT = fileURLToPath(new URL('../../python/analysis/modules/', import.meta.url))
const MODULE_LIB_ROOT = fileURLToPath(new URL('../../python/analysis/lib/', import.meta.url))

/** Registered ids, in listing order. Adding a module means adding its id here. */
const REGISTERED_MODULE_IDS = [
  'hello', 'financial_quality', 'returns_risk', 'scenario_sensitivity',
  'statement_integrity', 'kline_quality', 'valuation_sensitivity',
  'comps_valuation', 'earnings_bridge',
  'technical_indicators', 'simple_backtest', 'portfolio_stress', 'event_study',
  'full_valuation',
] as const

const manifestCache = new Map<string, AnalysisModuleEntry>()
const codeCache = new Map<string, ModuleCodeFacts>()

const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex')

function walkFiles(root: string, current = root): string[] {
  let entries: DirEntry[]
  try {
    entries = readdirSync(current, { withFileTypes: true })
  } catch {
    return []
  }
  const files: string[] = []
  for (const entry of entries) {
    const path = join(current, entry.name)
    if (entry.isDirectory()) files.push(...walkFiles(root, path))
    else if (entry.isFile() && statSync(path).isFile()) files.push(relative(root, path).split('\\').join('/'))
  }
  return files.sort()
}

/** Deterministic digest of the shared-primitive tree; `null` when the package is absent. */
function libTreeDigest(): string | null {
  try {
    if (!statSync(MODULE_LIB_ROOT).isDirectory()) return null
  } catch {
    return null
  }
  const files = walkFiles(MODULE_LIB_ROOT)
  if (files.length === 0) return null
  return sha256(stableStringify(files.map((file) => [file, sha256(readFileSync(join(MODULE_LIB_ROOT, file), 'utf8'))])))
}

/**
 * Hash the module bytes for the run fingerprint. Cached per directory: module code is fixed for the
 * life of the process; `resetAnalysisModuleCache` clears it for fixture rewrites.
 */
export function moduleCodeFacts(entry: Pick<AnalysisModuleEntry, 'dir' | 'entrypoint' | 'manifest'>): ModuleCodeFacts {
  const cached = codeCache.get(entry.dir)
  if (cached !== undefined) return cached
  const entrypoint = readFileSync(join(entry.dir, entry.entrypoint), 'utf8')
  const manifestFile = join(entry.dir, 'module.json')
  const manifestDigest = existsSync(manifestFile)
    ? sha256(readFileSync(manifestFile, 'utf8'))
    // A test fixture may hand a manifest without a file on disk; the normalized object is the contract.
    : sha256(stableStringify(entry.manifest))
  const libDigest = libTreeDigest()
  const facts: ModuleCodeFacts = {
    module_code_hash: sha256(stableStringify({
      entrypoint: sha256(entrypoint),
      manifest: manifestDigest,
      lib: libDigest,
    })),
    entrypoint_sha256: sha256(entrypoint),
    manifest_sha256: manifestDigest,
    lib_digest: libDigest,
  }
  codeCache.set(entry.dir, facts)
  return facts
}

/** `required_fields` entries are request paths, so a manifest cannot ask for an unknown field. */
const REQUIRED_FIELD = /^(?:task_id|as_of|inputs\.(?:datasets|profiles|evidence)|params\.[A-Za-z0-9_]{1,64})$/u

function normalizeLimits(value: unknown, moduleId: string): ModuleLimits {
  const declared = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
  const limits: Record<string, number> = { ...MODULE_DEFAULT_LIMITS }
  for (const [key, raw] of Object.entries(declared)) {
    if (!(key in MODULE_DEFAULT_LIMITS)) {
      throw new Error(`分析模块 ${moduleId} 的 manifest 声明了未知 limits.${key}（只认 ${Object.keys(MODULE_DEFAULT_LIMITS).join(' / ')}）`)
    }
    if (!Number.isSafeInteger(raw) || (raw as number) <= 0) {
      throw new Error(`分析模块 ${moduleId} 的 limits.${key} 必须是正整数`)
    }
    const ceiling = MODULE_DEFAULT_LIMITS[key as keyof ModuleLimits]
    if ((raw as number) > ceiling) {
      throw new Error(`分析模块 ${moduleId} 的 limits.${key}=${String(raw)} 放宽了默认上限 ${ceiling}；limits 只能收紧`)
    }
    limits[key] = raw as number
  }
  return limits as unknown as ModuleLimits
}

function normalizeReuse(value: unknown, moduleId: string): ModuleManifest['reuse'] {
  const raw = value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  for (const key of Object.keys(raw)) {
    if (key !== 'allow_partial' && key !== 'allow_blocked') {
      throw new Error(`分析模块 ${moduleId} 的 manifest 声明了未知 reuse.${key}（只认 allow_partial / allow_blocked）`)
    }
    if (typeof raw[key] !== 'boolean') throw new Error(`分析模块 ${moduleId} 的 reuse.${key} 必须是布尔值`)
  }
  return { allow_partial: raw.allow_partial === true, allow_blocked: raw.allow_blocked === true }
}

export function normalizeManifest(value: unknown, moduleId: string): ModuleManifest {
  const raw = value as Partial<ModuleManifest> | undefined
  if (typeof raw !== 'object' || raw === null || raw.id !== moduleId) {
    throw new Error(`分析模块 ${moduleId} 的 manifest 缺失或 id 不符`)
  }
  if (typeof raw.version !== 'string' || typeof raw.description !== 'string' || typeof raw.entrypoint !== 'string') {
    throw new Error(`分析模块 ${moduleId} 的 manifest 缺少 version / description / entrypoint`)
  }
  if (!Array.isArray(raw.roles) || raw.roles.length === 0) {
    throw new Error(`分析模块 ${moduleId} 的 manifest 必须声明 roles（语义键，如 senior_analyst）`)
  }
  if (!Array.isArray(raw.capabilities)) throw new Error(`分析模块 ${moduleId} 的 manifest 缺少 capabilities`)
  const requiredFields = [...(raw.required_fields ?? [])]
  for (const field of requiredFields) {
    if (typeof field !== 'string' || !REQUIRED_FIELD.test(field)) {
      throw new Error(`分析模块 ${moduleId} 的 required_fields 含非法字段 ${JSON.stringify(field)}（只认 task_id / as_of / inputs.* / params.<key>）`)
    }
  }
  return {
    id: moduleId,
    version: raw.version,
    entrypoint: raw.entrypoint,
    runtime: 'python',
    description: raw.description,
    roles: [...raw.roles],
    capabilities: [...raw.capabilities],
    required_fields: requiredFields,
    input_schema: raw.input_schema ?? {},
    output_schema: raw.output_schema ?? {},
    assumptions: [...(raw.assumptions ?? [])],
    applicability: [...(raw.applicability ?? [])],
    limits: normalizeLimits(raw.limits, moduleId),
    temporal_aware: raw.temporal_aware === true,
    ...(typeof raw.display_name === 'string' && raw.display_name !== '' ? { display_name: raw.display_name } : {}),
    reuse: normalizeReuse(raw.reuse, moduleId),
    provenance: raw.provenance ?? { source_type: 'original', license: 'MIT' },
  }
}

function readManifest(moduleId: string): AnalysisModuleEntry {
  const cached = manifestCache.get(moduleId)
  if (cached !== undefined) return cached
  const dir = join(MODULE_ROOT, moduleId)
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(join(dir, 'module.json'), 'utf8'))
  } catch (error) {
    throw new Error(`分析模块 ${moduleId} 的 module.json 读不到（${error instanceof Error ? error.message : String(error)}）`)
  }
  const manifest = normalizeManifest(parsed, moduleId)
  const entry: AnalysisModuleEntry = { manifest, dir, entrypoint: manifest.entrypoint }
  manifestCache.set(moduleId, entry)
  return entry
}

/** Registered modules, manifest-normalized. Throws when a registered module cannot be read. */
export function listAnalysisModules(): readonly AnalysisModuleEntry[] {
  return REGISTERED_MODULE_IDS.map((moduleId) => readManifest(moduleId))
}

export function analysisModuleById(moduleId: string): AnalysisModuleEntry | undefined {
  if (!(REGISTERED_MODULE_IDS as readonly string[]).includes(moduleId)) return undefined
  return readManifest(moduleId)
}

/** Test-only: drop the manifest and code-hash caches so a fixture rewrite is visible. */
export function resetAnalysisModuleCache(): void {
  manifestCache.clear()
  codeCache.clear()
}
