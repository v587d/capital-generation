/**
 * M7-1: the reviewed-module surface is a static whitelist, and the execution surface is exactly
 * `analyze(request, context)`.
 *
 * The registry is the only way a module can run (`src/analysis/registry.ts` never scans for entry
 * points at call time). This file pins the other half: every registered module is a small, pure
 * Python file that imports only the shared primitives, never touches the network, processes, the
 * filesystem or dynamic imports, and never calls a context method outside the five the worker owns.
 * A directory that is not registered is also a failure: it would be "unreviewed code in the package"
 * even if the host never runs it.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { listAnalysisModules } from '../lib/analysis/registry.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MODULES_ROOT = join(ROOT, 'python/analysis/modules')
const LIB_ROOT = join(ROOT, 'python/analysis/lib')
const WORKER = join(ROOT, 'python/worker.py')

/** Standard library a reviewed module may use: arithmetic, JSON, regex and calendar math only. */
const MODULE_STDLIB = new Set(['__future__', 'math', 'json', 're', 'itertools', 'datetime'])
/** Shared primitives are the only in-repo import surface (plus relative imports inside lib). */
const LIB_MODULE = /^(?:lib|lib\.[A-Za-z_][A-Za-z0-9_]*)$/u
/** The worker's context: five methods, three of them capability-gated reads. */
const CONTEXT_METHODS = new Set(['read_dataset', 'read_profile', 'read_evidence', 'write_output', 'log'])
const CAPABILITIES = new Set(['dataset.read', 'profile.read', 'evidence.read'])
/** Module directory contents: reviewed entrypoint + manifest + license (+ test-only fixtures). */
const MODULE_ENTRIES = new Set(['module.py', 'module.json', 'LICENSE', 'fixtures'])

/**
 * Strip comments and string literals before scanning. A rewritten scanner that matches inside a
 * docstring would fail on prose instead of on code; a scanner that keeps strings would let
 * `exec("...")` hide behind concatenation — both are false signals, this split is deliberate.
 */
function codeOf(source) {
  return source
    .replace(/#[^\n]*/gu, '')
    .replace(/'''[\s\S]*?'''/gu, "''")
    .replace(/"""[\s\S]*?"""/gu, '""')
    .replace(/'(?:\\.|[^'\\])*'/gu, "''")
    .replace(/"(?:\\.|[^"\\])*"/gu, '""')
}

/** Imports of one file, as module names (`from a.b import c` → `a.b`). */
function importsOf(source) {
  const names = []
  for (const match of source.matchAll(/^[ \t]*(?:from[ \t]+([A-Za-z_.][\w.]*)[ \t]+import|import[ \t]+([^\n]+))/gmu)) {
    if (match[1] !== undefined) {
      names.push(match[1])
      continue
    }
    for (const part of String(match[2]).split(',')) {
      const name = part.trim().split(/\s+as\s+/u)[0]?.trim()
      if (name) names.push(name)
    }
  }
  return names
}

/**
 * Calls that give a module an execution surface it must not have. `re.compile` is allowed: it
 * compiles a regex, not Python source. `open`/`eval`/`exec`/`compile` (bare), reflection helpers,
 * dynamic import and the builtins object are all blocked.
 */
function dangerousCalls(code) {
  const rules = [
    ['eval(', /(?<![\w.])eval\s*\(/u],
    ['exec(', /(?<![\w.])exec\s*\(/u],
    ['compile(', /(?<![\w.])compile\s*\(/u],
    ['open(', /(?<![\w.])open\s*\(/u],
    ['input(', /(?<![\w.])input\s*\(/u],
    ['breakpoint(', /(?<![\w.])breakpoint\s*\(/u],
    ['__import__', /__import__/u],
    ['__builtins__', /__builtins__/u],
    ['importlib', /(?<![\w.])importlib(?![\w.])/u],
    ['globals(', /(?<![\w.])globals\s*\(/u],
    ['locals(', /(?<![\w.])locals\s*\(/u],
    ['vars(', /(?<![\w.])vars\s*\(/u],
    ['getattr(', /(?<![\w.])getattr\s*\(/u],
    ['setattr(', /(?<![\w.])setattr\s*\(/u],
    ['hasattr(', /(?<![\w.])hasattr\s*\(/u],
  ]
  return rules.filter(([, pattern]) => pattern.test(code)).map(([label]) => label)
}

function moduleDirs() {
  return readdirSync(MODULES_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

function libModules() {
  return readdirSync(LIB_ROOT)
    .filter((name) => name.endsWith('.py'))
    .map((name) => name.slice(0, -3))
    .filter((name) => name !== '__init__')
}

test('静态 registry 是唯一模块来源：目录与登记表一一对应，多一个目录也是未审查代码', () => {
  const registered = listAnalysisModules().map((entry) => entry.manifest.id).sort()
  assert.deepEqual(moduleDirs(), registered,
    'python/analysis/modules/ 下有未登记的模块目录（或登记了却没有目录）：静态白名单之外的东西不能随包发布')
  assert.ok(registered.length >= 13, `登记模块只剩 ${registered.length} 颗，扫描覆盖不完整`)

  for (const id of registered) {
    const entries = readdirSync(join(MODULES_ROOT, id)).sort()
    const extra = entries.filter((name) => !MODULE_ENTRIES.has(name))
    assert.deepEqual(extra, [], `模块 ${id} 的目录出现契约外文件：${extra.join(', ')}（只允许 module.py / module.json / LICENSE / fixtures）`)
    for (const required of ['module.py', 'module.json', 'LICENSE']) {
      assert.equal(statSync(join(MODULES_ROOT, id, required)).isFile(), true, `模块 ${id} 缺少 ${required}`)
    }
  }
})

test('模块源码只导入 stdlib 白名单与共享原语，且没有动态导入 / 反射 / 文件与进程入口', () => {
  const lib = libModules()
  assert.ok(lib.length >= 8, `共享原语只剩 ${lib.length} 个文件，导入白名单会静默放行任意 lib 子模块`)

  for (const entry of listAnalysisModules()) {
    const id = entry.manifest.id
    const source = readFileSync(join(MODULES_ROOT, id, entry.manifest.entrypoint), 'utf8')
    const code = codeOf(source)
    const imports = importsOf(source)

    for (const name of imports) {
      if (name.startsWith('.')) {
        assert.fail(`模块 ${id} 使用了相对导入 ${name}：模块按文件路径加载，只能导入 lib`)
      }
      if (name === 'lib' || name.startsWith('lib.')) {
        const sub = name === 'lib' ? undefined : name.slice('lib.'.length)
        assert.equal(sub === undefined || lib.includes(sub), true,
          `模块 ${id} 导入了不存在的共享原语 ${name}（白名单来自 python/analysis/lib/*.py）`)
        continue
      }
      assert.equal(MODULE_STDLIB.has(name), true,
        `模块 ${id} 导入了白名单外的库 ${name}：模块执行面只允许 ${[...MODULE_STDLIB].join(' / ')} 与 lib.*`)
    }

    assert.deepEqual(dangerousCalls(code), [], `模块 ${id} 出现危险调用：${dangerousCalls(code).join(', ')}`)

    const analyze = /^def analyze\(request: dict, context\) -> dict:$/mu.test(source)
    assert.equal(analyze, true, `模块 ${id} 必须只暴露 analyze(request: dict, context) -> dict`)

    const used = new Set([...code.matchAll(/(?<![\w.])context\.([a-zA-Z_][A-Za-z0-9_]*)/gu)].map((match) => match[1]))
    for (const method of used) {
      assert.equal(CONTEXT_METHODS.has(method), true,
        `模块 ${id} 调用了上下文没有的方法 context.${method}（执行面只有 ${[...CONTEXT_METHODS].join(' / ')}）`)
    }
  }
})

test('共享原语不新增执行入口：只允许算术/时间/正则，不允许进程、网络、文件与动态导入', () => {
  // `zoneinfo` is the host tz database (read-only), not an execution surface.
  const LIB_STDLIB = new Set(['__future__', 'math', 'json', 're', 'bisect', 'datetime', 'zoneinfo', 'collections', 'decimal', 'functools', 'itertools', 'statistics', 'typing'])
  for (const name of libModules()) {
    const source = readFileSync(join(LIB_ROOT, `${name}.py`), 'utf8')
    const code = codeOf(source)
    for (const imported of importsOf(source)) {
      if (imported.startsWith('.')) continue
      assert.equal(LIB_STDLIB.has(imported), true,
        `共享原语 lib/${name}.py 导入了 ${imported}：ctx 之外的东西会污染所有模块的边界`)
    }
    assert.deepEqual(dangerousCalls(code), [], `共享原语 lib/${name}.py 出现危险调用：${dangerousCalls(code).join(', ')}`)
  }
})

test('模块 manifest：capability 闭集、无写能力、入口只能是 module.py、MIT 许可可追溯', () => {
  for (const entry of listAnalysisModules()) {
    const { manifest } = entry
    const id = manifest.id
    assert.equal(manifest.runtime, 'python', `${id} 的 runtime 必须是 python`)
    assert.equal(manifest.entrypoint, 'module.py', `${id} 的入口必须是 module.py（打包与 worker 都按这个文件名）`)
    assert.ok(manifest.roles.includes('senior_analyst'), `${id} 必须声明 senior_analyst 角色`)

    for (const capability of manifest.capabilities) {
      assert.equal(CAPABILITIES.has(capability), true,
        `${id} 声明了闭集外的 capability ${capability}：worker 只实现了 ${[...CAPABILITIES].join(' / ')}`)
    }
    if (manifest.capabilities.includes('evidence.read')) {
      assert.ok(manifest.required_fields.includes('inputs.evidence'),
        `${id} 声明 evidence.read 就必须把 inputs.evidence 列进 required_fields，否则会在没有证据的空快照上运行`)
    }
    assert.notEqual(manifest.capabilities.includes('dataset.write'), true, `${id} 不得声明写能力`)

    assert.equal(manifest.provenance.license, 'MIT', `${id} 的 provenance.license 必须是 MIT`)
    const license = readFileSync(join(MODULES_ROOT, id, 'LICENSE'), 'utf8')
    assert.match(license, /MIT License/u, `${id} 的 LICENSE 不是 MIT 文本：署名义务会断在发布包里`)
    if (manifest.provenance.source_type === 'adapted') {
      assert.ok(manifest.provenance.repository && manifest.provenance.commit,
        `${id} 是改编模块，必须在 provenance 里写清仓库与 commit`)
    }
  }
})

test('worker 执行面：Context 只有五个方法，三个读取各自在打开文件前检查 capability', () => {
  const source = readFileSync(WORKER, 'utf8')
  const start = source.indexOf('    class Context:')
  assert.ok(start > 0, 'python/worker.py 里找不到 worker 的 Context 类')
  const end = source.indexOf('    try:', start)
  assert.ok(end > start, 'Context 类后面找不到 analysis() 的 try 块')
  const body = source.slice(start, end)
  const methods = [...body.matchAll(/^        def ([a-z_]+)\(self[,)]/gmu)].map((match) => match[1]).sort()
  assert.deepEqual(methods, [...CONTEXT_METHODS].sort(),
    `worker 的执行面变了：${methods.join(', ')}（新增方法等于给所有模块多开一个入口）`)

  for (const [capability, method] of [['dataset.read', 'read_dataset'], ['profile.read', 'read_profile'], ['evidence.read', 'read_evidence']]) {
    const check = new RegExp(`def ${method}\\(self[\\s\\S]*?if "${capability.replace('.', '\\.')}" not in capabilities:[\\s\\S]*?raise PermissionError`, 'u')
    assert.match(body, check, `worker 的 ${method} 必须在读取前检查 ${capability}`)
  }

  // Module failures may only carry registered analysis codes; anything else is MODULE_ERROR, so a
  // crashing module cannot impersonate a host validation error.
  assert.match(source, /declared = getattr\(error, "analysis_code", None\)/u)
  assert.match(source, /declared\.startswith\("analysis_"\) else "MODULE_ERROR"/u)
  assert.match(source, /analyze = getattr\(module, "analyze", None\)/u)
  assert.match(source, /module\.py must define analyze\(request, context\)/u)
})
