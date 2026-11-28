import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PythonRuntimeError, isPythonRuntimeError, messageOf } from './errors.js';
import { withInstallLock } from './lock.js';
import { normalizePackNames, packTarget } from './manifest.js';
import { availableBytes, directoryBytes, exists, isInside, lockRoot, packRoot, readJson, readyFileShape, readyPath, removeStaleStaging, resolveDshHome, runtimeRoot, safeRelative, stagingRoot, storeRoot, writeJsonAtomic, } from './paths.js';
import { findPnpmCli, pythonFlags } from './platform.js';
import { classifyPnpmFailure, installArgs, runPnpm, writeInstallProject } from './pnpm.js';
import { probePython, runWorkerProcess } from './probe.js';
import { pythonChildEnv } from './child-env.js';
const PACK_ORDER = ['base', 'parquet'];
/** Fixed data scripts live in the repo (never model-supplied code); ids map 1:1 to `python/scripts/<id>.py`. */
const DATA_SCRIPT_DIR = fileURLToPath(new URL('../../python/scripts', import.meta.url));
/** Pure-Python packages for those scripts; absolute so the child never depends on cwd. */
const PYTHON_VENDOR_DIR = fileURLToPath(new URL('../../python/vendor', import.meta.url));
const DATA_SCRIPT_ID = /^[a-z0-9_]+$/u;
const DATA_RUN_DIR = 'data-runs';
const DIAGNOSTIC_TAIL_CHARS = 2_000;
const ANALYSIS_ENTRYPOINT = /^[A-Za-z0-9_.-]{1,64}$/u;
function recordOf(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;
}
function diagnosticTail(...values) {
    const text = values.map((value) => value?.trim() ?? '').filter((value) => value !== '').join('\n');
    if (text === '')
        return undefined;
    return text.length <= DIAGNOSTIC_TAIL_CHARS ? text : `…${text.slice(-DIAGNOSTIC_TAIL_CHARS)}`;
}
/** Scripts print one concise stderr line; it beats the worker's generic "analysis.py exited with N". */
function lastStderrLine(value) {
    const line = (value ?? '').split(/\r?\n/u).map((item) => item.trim()).filter((item) => item !== '').at(-1);
    if (line === undefined)
        return undefined;
    return line.length <= 500 ? line : `…${line.slice(-500)}`;
}
function failureDiagnostics(worker, failure) {
    const traceback = typeof failure?.traceback === 'string' ? failure.traceback : undefined;
    return diagnosticTail(worker.stderr, worker.stdout, traceback);
}
function nowIso(now) {
    return now().toISOString();
}
function copyJob(job) {
    return {
        ...job,
        packs: [...job.packs],
        ...(job.error === undefined ? {} : { error: { ...job.error } }),
    };
}
function targetParts(target) {
    const index = target.lastIndexOf('-');
    return { platform: target.slice(0, index), arch: target.slice(index + 1) };
}
function normalizeMachine(value) {
    const machine = value.toLowerCase();
    if (machine === 'amd64' || machine === 'x86_64' || machine === 'x64')
        return 'x64';
    if (machine === 'aarch64' || machine === 'arm64')
        return 'arm64';
    return machine;
}
function packagesMatch(actual, expected) {
    return Object.entries(expected).every(([name, version]) => actual[name] === version);
}
export class PythonRuntimeManager {
    manifest;
    dshHome;
    cacheRoot;
    workerPath;
    target;
    profileDir;
    packageManager;
    packSources;
    registry;
    logger;
    now;
    runPnpm;
    probePython;
    runWorker;
    jobs = new Map();
    activeJobId;
    pnpmInvocation;
    constructor(options) {
        this.manifest = options.manifest;
        this.dshHome = resolveDshHome(options.dshHome);
        this.cacheRoot = runtimeRoot(this.dshHome, options.manifest.cacheRoot);
        this.workerPath = options.workerPath;
        this.target = options.target;
        this.profileDir = options.profileDir;
        this.packageManager = options.packageManager;
        this.packSources = options.packSources ?? {};
        this.registry = options.registry;
        this.logger = options.logger;
        this.now = options.now ?? (() => new Date());
        this.runPnpm = options.runPnpm ?? runPnpm;
        this.probePython = options.probePython ?? probePython;
        this.runWorker = options.runWorkerProcess ?? runWorkerProcess;
    }
    targetId() {
        if (this.target.target === null || !this.target.supported) {
            throw new PythonRuntimeError('unsupported-platform', this.target.reason);
        }
        return this.target.target;
    }
    async readReady(pack, version, target) {
        const root = packRoot(this.cacheRoot, pack, version, target);
        const value = await readJson(readyPath(root));
        return readyFileShape(value) ? value : undefined;
    }
    async packStatus(pack) {
        const target = this.target.target;
        const spec = target === null ? undefined : this.manifest.packs[pack].targets[target];
        const version = spec?.version ?? '';
        const packageName = spec?.package ?? '';
        const base = {
            name: pack,
            state: 'not-installed',
            kind: this.manifest.packs[pack].kind,
            version,
            package: packageName,
            target,
            pythonVersion: this.manifest.python,
            packages: { ...this.manifest.packs[pack].packages },
            bytes: 0,
            path: target === null ? '' : packRoot(this.cacheRoot, pack, version, target),
        };
        if (target === null || spec === undefined)
            return base;
        const root = packRoot(this.cacheRoot, pack, version, target);
        if (!await exists(root))
            return base;
        const ready = await this.readReady(pack, version, target);
        if (ready === undefined) {
            return { ...base, state: 'broken', error: 'ready.json 缺失或不可读。' };
        }
        if (ready.pack !== pack
            || ready.packVersion !== version
            || ready.target !== target
            || ready.package !== packageName
            || ready.pythonVersion !== this.manifest.python
            || !packagesMatch(ready.packages, this.manifest.packs[pack].packages)) {
            return { ...base, state: 'broken', error: 'ready.json 与当前 manifest 不一致。' };
        }
        try {
            if (pack === 'base' && ready.python === null) {
                return { ...base, state: 'broken', error: 'base ready.json 缺少 Python 可执行文件。' };
            }
            if (ready.python !== null)
                await stat(safeRelative(root, ready.python));
            for (const item of ready.sitePackages)
                await stat(safeRelative(root, item));
        }
        catch (error) {
            return { ...base, state: 'broken', error: `运行时文件缺失：${messageOf(error)}` };
        }
        return {
            ...base,
            state: 'ready',
            installedAt: ready.installedAt,
            bytes: ready.bytes ?? await directoryBytes(root),
        };
    }
    async status() {
        const base = await this.packStatus('base');
        const parquet = await this.packStatus('parquet');
        const active = this.activeJobId === undefined ? undefined : this.jobs.get(this.activeJobId)?.job;
        return {
            supported: this.target.supported,
            ...(this.target.reason === undefined ? {} : { reason: this.target.reason }),
            target: this.target.target,
            platform: this.target.platform,
            arch: this.target.arch,
            python: this.manifest.python,
            cacheRoot: this.cacheRoot,
            base,
            parquet,
            ready: base.state === 'ready',
            ...(active === undefined ? {} : { activeJob: copyJob(active) }),
        };
    }
    prepare(packs = ['base']) {
        const names = normalizePackNames(packs);
        const target = this.targetId();
        for (const name of names)
            packTarget(this.manifest, name, target);
        if (this.activeJobId !== undefined) {
            const active = this.jobs.get(this.activeJobId);
            if (active !== undefined && active.job.state === 'running') {
                if (active.job.packs.length === names.length && active.job.packs.every((name, index) => name === names[index])) {
                    return copyJob(active.job);
                }
                throw new PythonRuntimeError('busy', '已有另一个运行时准备任务在进行。');
            }
        }
        const id = randomUUID();
        const job = {
            id,
            packs: names,
            state: 'running',
            stage: 'checking',
            message: '检查平台与缓存…',
            startedAt: nowIso(this.now),
        };
        const controller = new AbortController();
        const active = { job, controller, promise: Promise.resolve() };
        this.jobs.set(id, active);
        this.activeJobId = id;
        active.promise = this.runJob(active).catch((error) => {
            this.logger?.error?.(`python-runtime prepare failed: ${messageOf(error)}`);
        }).finally(() => {
            if (this.activeJobId === id)
                this.activeJobId = undefined;
        });
        return copyJob(job);
    }
    getJob(id) {
        const active = this.jobs.get(id);
        return active === undefined ? undefined : copyJob(active.job);
    }
    async waitForJob(id) {
        const active = this.jobs.get(id);
        if (active === undefined)
            throw new PythonRuntimeError('invalid-request', `没有这个运行时任务：${id}`);
        await active.promise;
        return copyJob(active.job);
    }
    cancel(id) {
        const active = this.jobs.get(id);
        if (active === undefined || active.job.state !== 'running')
            return false;
        active.controller.abort();
        active.job.message = '正在取消…';
        return true;
    }
    async runJob(active) {
        const { job, controller } = active;
        try {
            await mkdir(this.cacheRoot, { recursive: true, mode: 0o700 });
            await removeStaleStaging(stagingRoot(this.cacheRoot));
            for (const pack of job.packs) {
                if (controller.signal.aborted)
                    throw new PythonRuntimeError('cancelled');
                job.current = pack;
                job.stage = 'checking';
                job.message = `检查 ${pack}…`;
                const status = await this.packStatus(pack);
                if (status.state === 'ready')
                    continue;
                job.stage = 'installing';
                job.message = `安装 ${pack}…`;
                await this.ensurePack(active, pack);
            }
            job.stage = 'done';
            job.state = 'done';
            job.message = '分析环境已就绪。';
            job.endedAt = nowIso(this.now);
            delete job.current;
        }
        catch (error) {
            const runtimeError = isPythonRuntimeError(error)
                ? error
                : new PythonRuntimeError('unknown', messageOf(error));
            job.state = runtimeError.code === 'cancelled' ? 'cancelled' : 'failed';
            job.stage = 'done';
            job.message = runtimeError.message;
            job.error = { code: runtimeError.code, message: runtimeError.message };
            job.endedAt = nowIso(this.now);
            this.logger?.error?.(`python-runtime: ${runtimeError.code}: ${runtimeError.message}`);
            if (runtimeError.diagnostics !== undefined)
                this.logger?.warn?.(runtimeError.diagnostics);
        }
    }
    getPnpm() {
        if (this.pnpmInvocation !== undefined)
            return this.pnpmInvocation;
        this.pnpmInvocation = this.packageManager ?? findPnpmCli();
        return this.pnpmInvocation;
    }
    async ensurePack(active, pack) {
        const target = this.targetId();
        const spec = packTarget(this.manifest, pack, target);
        const root = packRoot(this.cacheRoot, pack, spec.version, target);
        const lock = join(lockRoot(this.cacheRoot), `${pack}-${spec.version}-${target}`);
        const { job, controller } = active;
        await mkdir(lockRoot(this.cacheRoot), { recursive: true, mode: 0o700 });
        await withInstallLock(lock, async () => {
            const current = await this.packStatus(pack);
            if (current.state === 'ready')
                return;
            job.stage = 'checking';
            job.message = `检查磁盘空间…`;
            const free = await availableBytes(this.cacheRoot);
            if (free !== undefined && free < this.manifest.limits.minFreeBytes) {
                throw new PythonRuntimeError('disk-space', `磁盘空间不足：需要约 ${Math.ceil(this.manifest.limits.minFreeBytes / 1048576)} MB，当前约 ${Math.floor(free / 1048576)} MB。`);
            }
            const staging = join(stagingRoot(this.cacheRoot), `${pack}-${spec.version}-${target}-${randomUUID()}`);
            const installDir = join(staging, 'install');
            const payload = join(staging, 'payload');
            const probeHome = join(staging, 'probe-home');
            const probeTemp = join(staging, 'probe-tmp');
            try {
                await mkdir(staging, { recursive: true, mode: 0o700 });
                const source = this.packSources[pack];
                // A package.json dependency value is a range or a file URL, never `name@version`:
                // pnpm treats the latter as a relative directory and installs nothing.
                const dependency = source === undefined ? spec.version : pathToFileURL(resolve(source)).href;
                await writeInstallProject(installDir, spec.package, dependency, this.registry);
                job.stage = 'installing';
                job.message = source === undefined ? `下载并安装 ${pack}（约 ${Math.ceil(spec.bytes / 1048576)} MB）…` : `安装本地 ${pack} 包…`;
                const result = await this.runPnpm(this.getPnpm(), installArgs(installDir, storeRoot(this.cacheRoot), this.registry), {
                    cwd: this.profileDir ?? staging,
                    timeoutMs: this.manifest.limits.installTimeoutMs,
                    signal: controller.signal,
                });
                if (result.code !== 0 || result.timedOut || result.aborted)
                    throw classifyPnpmFailure(result);
                const installed = join(installDir, 'node_modules', ...spec.package.split('/'));
                if (!await exists(installed)) {
                    throw new PythonRuntimeError('pack-invalid', `pnpm 安装完成但找不到 ${spec.package}。`);
                }
                await rename(installed, payload);
                await rm(installDir, { recursive: true, force: true });
                const metadata = await this.readPackMetadata(payload, pack, target);
                const executable = metadata.executable === null ? undefined : safeRelative(payload, metadata.executable);
                if (metadata.kind === 'base') {
                    if (executable === undefined)
                        throw new PythonRuntimeError('pack-invalid', 'base pack 缺少 executable。');
                    if (this.target.platform !== 'win32')
                        await chmod(executable, 0o755);
                }
                const sitePackages = metadata.sitePackages.map((item) => safeRelative(payload, item));
                const baseReady = pack === 'base' ? undefined : await this.readReady('base', this.manifest.packs.base.targets[target]?.version ?? '', target);
                const baseRoot = pack === 'base' ? undefined : packRoot(this.cacheRoot, 'base', this.manifest.packs.base.targets[target]?.version ?? '', target);
                const python = pack === 'base'
                    ? executable
                    : (baseReady?.python === null || baseReady?.python === undefined || baseRoot === undefined ? undefined : safeRelative(baseRoot, baseReady.python));
                if (python === undefined)
                    throw new PythonRuntimeError('pack-invalid', `${pack} pack 找不到可用的 Python 解释器；请先安装 base。`);
                const probeSites = pack === 'base'
                    ? sitePackages
                    : [
                        ...(baseReady?.sitePackages ?? []).map((item) => safeRelative(baseRoot, item)),
                        ...sitePackages,
                    ];
                job.stage = 'verifying';
                job.message = `自检 ${pack}…`;
                const report = await this.probePython({
                    python,
                    workerPath: this.workerPath,
                    sitePackages: probeSites,
                    homeDir: probeHome,
                    tempDir: probeTemp,
                    timeoutMs: this.manifest.limits.probeTimeoutMs,
                    signal: controller.signal,
                });
                this.validateProbe(report, pack, target, python, probeSites, payload, baseRoot);
                const ready = {
                    schemaVersion: 1,
                    pack,
                    packVersion: spec.version,
                    target,
                    package: spec.package,
                    pythonVersion: this.manifest.python,
                    packages: { ...this.manifest.packs[pack].packages },
                    python: metadata.executable === null ? null : `payload/${metadata.executable}`,
                    sitePackages: metadata.sitePackages.map((item) => `payload/${item}`),
                    installedAt: nowIso(this.now),
                    probe: { ok: true, at: nowIso(this.now) },
                    bytes: await directoryBytes(payload),
                };
                await writeJsonAtomic(readyPath(staging), ready);
                await mkdir(join(root, '..'), { recursive: true });
                if (await exists(root)) {
                    const previous = `${root}.broken-${Date.now()}`;
                    await rename(root, previous);
                    await rm(previous, { recursive: true, force: true }).catch(() => undefined);
                }
                await rename(staging, root);
            }
            finally {
                await rm(staging, { recursive: true, force: true }).catch(() => undefined);
            }
        }, { timeoutMs: 30_000, staleMs: 120_000 });
    }
    async readPackMetadata(payload, pack, target) {
        const value = await readJson(join(payload, 'runtime-pack.json'));
        if (value === undefined)
            throw new PythonRuntimeError('pack-invalid', '运行时包缺少 runtime-pack.json。');
        const parts = targetParts(target);
        const expected = this.manifest.packs[pack];
        if (value.schemaVersion !== 1
            || value.kind !== expected.kind
            || value.platform !== parts.platform
            || value.arch !== parts.arch
            || value.pythonVersion !== this.manifest.python
            || value.packages === null
            || typeof value.packages !== 'object'
            || Array.isArray(value.packages)) {
            throw new PythonRuntimeError('pack-invalid', 'runtime-pack.json 与 manifest/当前平台不一致。');
        }
        if (!packagesMatch(value.packages, expected.packages)) {
            throw new PythonRuntimeError('pack-invalid', 'runtime-pack.json 的三方库版本与 manifest 不一致。');
        }
        if (value.executable !== null && typeof value.executable !== 'string') {
            throw new PythonRuntimeError('pack-invalid', 'runtime-pack.json.executable 必须是字符串或 null。');
        }
        if (!Array.isArray(value.sitePackages) || value.sitePackages.length === 0 || value.sitePackages.some((item) => typeof item !== 'string')) {
            throw new PythonRuntimeError('pack-invalid', 'runtime-pack.json.sitePackages 必须是非空字符串数组。');
        }
        const metadata = value;
        for (const item of metadata.sitePackages) {
            const path = safeRelative(payload, item);
            if (!await exists(path))
                throw new PythonRuntimeError('pack-invalid', `site-packages 不存在：${item}`);
        }
        if (metadata.executable !== null) {
            const path = safeRelative(payload, metadata.executable);
            if (!await exists(path))
                throw new PythonRuntimeError('pack-invalid', `Python 可执行文件不存在：${metadata.executable}`);
        }
        return metadata;
    }
    validateProbe(report, pack, target, python, sitePackages, payload, baseRoot) {
        const parts = targetParts(target);
        if (report.pythonVersion !== this.manifest.python) {
            throw new PythonRuntimeError('probe-failed', `Python 版本不匹配：期望 ${this.manifest.python}，实际 ${report.pythonVersion}。`);
        }
        if (report.platform !== parts.platform) {
            throw new PythonRuntimeError('probe-failed', `Python 平台不匹配：期望 ${parts.platform}，实际 ${report.platform}。`);
        }
        if (normalizeMachine(report.arch) !== parts.arch) {
            throw new PythonRuntimeError('probe-failed', `Python 架构不匹配：期望 ${parts.arch}，实际 ${report.arch}。`);
        }
        if (!packagesMatch(report.packages, this.manifest.packs[pack].packages)) {
            throw new PythonRuntimeError('probe-failed', `Python 三方库版本不匹配：${JSON.stringify(report.packages)}。`);
        }
        const reportPython = resolve(report.executable);
        const expectedPython = resolve(python);
        const root = pack === 'base' ? payload : baseRoot;
        if (root === undefined || reportPython !== expectedPython || !isInside(root, reportPython)) {
            throw new PythonRuntimeError('probe-failed', 'probe 使用了 payload 之外的解释器。');
        }
        for (const item of report.sitePackages) {
            const allowed = sitePackages.some((candidate) => resolve(candidate) === resolve(item))
                || (baseRoot !== undefined && isInside(baseRoot, item));
            if (!allowed)
                throw new PythonRuntimeError('probe-failed', `probe 使用了未授权的 site-packages：${item}`);
        }
    }
    /** Re-run the self-check against the installed packs; `parquet` also verifies pyarrow. */
    async verify(packs = ['base']) {
        const names = normalizePackNames(packs);
        const handle = await this.resolve(names);
        const target = this.targetId();
        const baseSpec = packTarget(this.manifest, 'base', target);
        const baseRoot = packRoot(this.cacheRoot, 'base', baseSpec.version, target);
        const probeHome = join(this.cacheRoot, 'verify-home');
        const probeTemp = join(this.cacheRoot, 'verify-tmp');
        const report = await this.probePython({
            python: handle.python,
            workerPath: this.workerPath,
            sitePackages: handle.sitePackages,
            homeDir: probeHome,
            tempDir: probeTemp,
            timeoutMs: this.manifest.limits.probeTimeoutMs,
        });
        const parts = targetParts(target);
        if (report.pythonVersion !== this.manifest.python
            || report.platform !== parts.platform
            || normalizeMachine(report.arch) !== parts.arch) {
            throw new PythonRuntimeError('probe-failed', `Python 运行时与当前平台不一致：${report.pythonVersion}/${report.platform}/${report.arch}。`);
        }
        if (!packagesMatch(report.packages, handle.packages)) {
            throw new PythonRuntimeError('probe-failed', `Python 三方库版本不匹配：${JSON.stringify(report.packages)}。`);
        }
        const reportPython = resolve(report.executable);
        if (reportPython !== resolve(handle.python) || !isInside(baseRoot, reportPython)) {
            throw new PythonRuntimeError('probe-failed', 'probe 使用了 payload 之外的解释器。');
        }
        for (const item of report.sitePackages) {
            const allowed = handle.sitePackages.some((candidate) => resolve(candidate) === resolve(item))
                || isInside(baseRoot, item);
            if (!allowed)
                throw new PythonRuntimeError('probe-failed', `probe 使用了未授权的 site-packages：${item}`);
        }
        return report;
    }
    /** Base pack must be installed and intact; a missing runtime is a call-time failure, never a boot gate. */
    async resolveDataRuntime() {
        try {
            return await this.resolve(['base']);
        }
        catch (error) {
            if (isPythonRuntimeError(error) && (error.code === 'runtime-not-ready' || error.code === 'pack-invalid' || error.code === 'unsupported-platform')) {
                throw new PythonRuntimeError('data-runtime-not-ready', undefined, error.message);
            }
            throw error;
        }
    }
    /**
     * Interpreter identity for the analysis run fingerprint. Resolving here is deliberate: a run that
     * reused a result computed under another pack would otherwise hide the pack change.
     */
    async analysisRuntimeIdentity() {
        const handle = await this.resolveDataRuntime();
        return { python_version: handle.pythonVersion, packs: { ...handle.packs } };
    }
    /** Quote a JSON value for a script's `input.json`: no `undefined`, no non-finite numbers. */
    static serializeParams(params) {
        return JSON.stringify(params ?? {});
    }
    /**
     * Run one fixed repo data script in an isolated run directory and return the rows it wrote.
     *
     * The child only ever sees a copied repo script and `input.json`; its whole working set lives under
     * `<cacheRoot>/data-runs/<script>-<uuid>/` and is removed afterwards. `python/vendor` rides along as
     * an extra `--site-packages` entry so no pip/venv/pack is involved.
     */
    async runDataScript(options) {
        const script = typeof options?.script === 'string' ? options.script : '';
        if (!DATA_SCRIPT_ID.test(script)) {
            throw new PythonRuntimeError('invalid-request', `固定数据脚本名不合法：${JSON.stringify(script)}`);
        }
        const scriptFile = `${script}.py`;
        let source;
        try {
            source = await readFile(join(DATA_SCRIPT_DIR, scriptFile), 'utf8');
        }
        catch (error) {
            throw new PythonRuntimeError('pack-invalid', `固定数据脚本缺失：${scriptFile}（${messageOf(error)}）`);
        }
        const timeoutMs = options?.timeoutMs ?? this.manifest.limits.probeTimeoutMs;
        if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
            throw new PythonRuntimeError('invalid-request', 'timeoutMs 必须是正整数。');
        }
        const signal = options?.signal;
        const handle = await this.resolveDataRuntime();
        const runRoot = join(this.cacheRoot, DATA_RUN_DIR);
        const runDir = join(runRoot, `${script}-${randomUUID()}`);
        const homeDir = join(runDir, 'home');
        const tempDir = join(runDir, 'tmp');
        try {
            await mkdir(runRoot, { recursive: true, mode: 0o700 });
            await removeStaleStaging(runRoot);
            await mkdir(runDir, { recursive: true, mode: 0o700 });
            await mkdir(homeDir, { recursive: true, mode: 0o700 });
            await mkdir(tempDir, { recursive: true, mode: 0o700 });
            await writeFile(join(runDir, scriptFile), source, { encoding: 'utf8', mode: 0o600 });
            await writeFile(join(runDir, 'request.json'), JSON.stringify({ script: scriptFile, args: [] }), 'utf8');
            await writeFile(join(runDir, 'input.json'), PythonRuntimeManager.serializeParams(options?.params), 'utf8');
            const sitePackages = [...handle.sitePackages];
            if (await exists(PYTHON_VENDOR_DIR))
                sitePackages.push(PYTHON_VENDOR_DIR);
            const env = pythonChildEnv({ pythonDir: dirname(handle.python), homeDir, tempDir, baseEnv: process.env, allowProxyEnv: true });
            const args = [
                ...pythonFlags,
                this.workerPath,
                'run',
                ...sitePackages.flatMap((item) => ['--site-packages', item]),
                '--run-dir',
                runDir,
            ];
            const worker = await this.runWorker({
                python: handle.python,
                args,
                cwd: runDir,
                env,
                timeoutMs,
                ...(signal === undefined ? {} : { signal }),
            });
            if (worker.spawnError !== undefined) {
                throw new PythonRuntimeError('script-failed', `启动 Python 失败：${worker.spawnError}`, diagnosticTail(worker.stderr));
            }
            if (worker.timedOut)
                throw new PythonRuntimeError('timeout', `Python 数据脚本超时（${scriptFile}）。`, diagnosticTail(worker.stderr));
            if (worker.aborted)
                throw new PythonRuntimeError('cancelled', undefined, diagnosticTail(worker.stderr));
            const executed = recordOf(await readJson(join(runDir, 'result.json')));
            if (executed === undefined) {
                throw new PythonRuntimeError('script-failed', `数据脚本没有写出 result.json（退出码 ${String(worker.code)}）。`, diagnosticTail(worker.stderr || worker.stdout));
            }
            const failure = recordOf(executed.error);
            if (executed.ok !== true) {
                const workerMessage = typeof failure?.message === 'string' && failure.message.trim() !== '' ? failure.message.trim() : undefined;
                const message = lastStderrLine(worker.stderr) ?? workerMessage ?? `数据脚本退出码 ${String(worker.code)}。`;
                throw new PythonRuntimeError('script-failed', message, failureDiagnostics(worker, failure));
            }
            const output = recordOf(await readJson(join(runDir, 'out.json')));
            if (output === undefined || !Array.isArray(output.rows)) {
                throw new PythonRuntimeError('script-failed', `数据脚本没有写出 out.json（{"rows":[...]}）。`, diagnosticTail(worker.stderr));
            }
            return {
                rows: output.rows,
                pythonVersion: typeof executed.python === 'string' ? executed.python : handle.pythonVersion,
                durationMs: typeof executed.durationMs === 'number' && Number.isFinite(executed.durationMs) ? executed.durationMs : 0,
            };
        }
        finally {
            await rm(runDir, { recursive: true, force: true }).catch(() => undefined);
        }
    }
    /**
     * Run one reviewed analysis module and return the object it wrote.
     *
     * The child gets a run directory inside the workspace: `request.json` is already there (the store
     * wrote it), and the module's `outputs/` and `logs/` land beside it. The run directory is not
     * deleted here — it is the audit trail; retention is the analysis layer's decision.
     */
    async runAnalysisModule(options) {
        const entrypoint = typeof options?.entrypoint === 'string' ? options.entrypoint : '';
        if (!ANALYSIS_ENTRYPOINT.test(entrypoint) || entrypoint.includes('..')) {
            throw new PythonRuntimeError('invalid-request', `分析模块入口名不合法：${JSON.stringify(entrypoint)}`);
        }
        if (typeof options?.runDir !== 'string' || typeof options?.inputsDir !== 'string'
            || typeof options?.moduleDir !== 'string') {
            throw new PythonRuntimeError('invalid-request', '分析模块运行需要绝对 runDir / inputsDir / moduleDir');
        }
        const timeoutMs = options.timeoutMs;
        if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
            throw new PythonRuntimeError('invalid-request', 'timeoutMs 必须是正整数。');
        }
        const signal = options.signal;
        const handle = await this.resolveDataRuntime();
        const sitePackages = [...handle.sitePackages];
        if (await exists(PYTHON_VENDOR_DIR))
            sitePackages.push(PYTHON_VENDOR_DIR);
        // The cache root can be mounted read-only for the running process; the child only needs a
        // writable HOME/TMPDIR, and the run directory itself already lives in the workspace. One
        // sandbox per run: a shared HOME would let one module read another run's temp files.
        const sandboxDir = join(tmpdir(), `cg-analysis-run-${randomUUID()}`);
        const homeDir = join(sandboxDir, 'home');
        const tempDir = join(sandboxDir, 'tmp');
        const env = pythonChildEnv({ pythonDir: dirname(handle.python), homeDir, tempDir, baseEnv: process.env });
        const args = [
            ...pythonFlags,
            this.workerPath,
            'analysis',
            ...sitePackages.flatMap((item) => ['--site-packages', item]),
            '--run-dir',
            options.runDir,
            '--module-dir',
            options.moduleDir,
            '--inputs-dir',
            options.inputsDir,
            '--entrypoint',
            entrypoint,
            '--capabilities',
            options.capabilities.join(','),
            '--limits',
            JSON.stringify({
                max_input_rows: options.limits.max_input_rows,
                max_output_bytes: options.limits.max_output_bytes,
                max_log_bytes: options.limits.max_log_bytes,
            }),
        ];
        let worker;
        try {
            await mkdir(homeDir, { recursive: true, mode: 0o700 });
            await mkdir(tempDir, { recursive: true, mode: 0o700 });
            worker = await this.runWorker({
                python: handle.python,
                args,
                cwd: options.runDir,
                env,
                timeoutMs,
                ...(signal === undefined ? {} : { signal }),
            });
        }
        finally {
            await rm(sandboxDir, { recursive: true, force: true });
        }
        if (worker.spawnError !== undefined) {
            throw new PythonRuntimeError('script-failed', `启动 Python 失败：${worker.spawnError}`, diagnosticTail(worker.stderr));
        }
        if (worker.timedOut)
            throw new PythonRuntimeError('timeout', `分析模块超时（${timeoutMs}ms）。`, diagnosticTail(worker.stderr));
        if (worker.aborted)
            throw new PythonRuntimeError('cancelled', undefined, diagnosticTail(worker.stderr));
        const executed = recordOf(await readJson(join(options.runDir, 'result.json')));
        if (executed === undefined) {
            throw new PythonRuntimeError('script-failed', `分析模块没有写出 result.json（退出码 ${String(worker.code)}）。`, diagnosticTail(worker.stderr || worker.stdout));
        }
        const failure = recordOf(executed.error);
        if (executed.ok !== true) {
            const workerMessage = typeof failure?.message === 'string' && failure.message.trim() !== '' ? failure.message.trim() : undefined;
            const message = lastStderrLine(worker.stderr) ?? workerMessage ?? `分析模块退出码 ${String(worker.code)}。`;
            const analysisCode = typeof failure?.code === 'string' && failure.code.startsWith('analysis_') ? failure.code : undefined;
            throw new PythonRuntimeError('script-failed', message, failureDiagnostics(worker, failure), analysisCode);
        }
        return {
            result: executed.result,
            pythonVersion: typeof executed.python === 'string' ? executed.python : handle.pythonVersion,
            durationMs: typeof executed.durationMs === 'number' && Number.isFinite(executed.durationMs) ? executed.durationMs : 0,
        };
    }
    async resolve(packs = ['base']) {
        const names = normalizePackNames(packs);
        const target = this.targetId();
        const baseSpec = packTarget(this.manifest, 'base', target);
        const base = await this.packStatus('base');
        if (base.state !== 'ready')
            throw new PythonRuntimeError('runtime-not-ready');
        const baseRoot = packRoot(this.cacheRoot, 'base', baseSpec.version, target);
        const baseReady = await this.readReady('base', baseSpec.version, target);
        if (baseReady === undefined || baseReady.python === null)
            throw new PythonRuntimeError('runtime-not-ready');
        const sitePackages = baseReady.sitePackages.map((item) => safeRelative(baseRoot, item));
        const packages = { ...baseReady.packages };
        const packVersions = { base: baseSpec.version };
        for (const pack of names.filter((name) => name !== 'base')) {
            const spec = packTarget(this.manifest, pack, target);
            const status = await this.packStatus(pack);
            if (status.state !== 'ready')
                throw new PythonRuntimeError('runtime-not-ready', `${pack} 运行时尚未准备。`);
            const requires = this.manifest.packs[pack].requires?.base;
            if (requires !== undefined && requires !== baseReady.packVersion) {
                throw new PythonRuntimeError('pack-invalid', `${pack} 需要 base ${requires}，当前是 ${baseReady.packVersion}。`);
            }
            const root = packRoot(this.cacheRoot, pack, spec.version, target);
            const ready = await this.readReady(pack, spec.version, target);
            if (ready === undefined)
                throw new PythonRuntimeError('runtime-not-ready', `${pack} 运行时尚未准备。`);
            sitePackages.push(...ready.sitePackages.map((item) => safeRelative(root, item)));
            Object.assign(packages, ready.packages);
            packVersions[pack] = spec.version;
        }
        return {
            python: safeRelative(baseRoot, baseReady.python),
            pythonVersion: this.manifest.python,
            sitePackages,
            packages,
            packs: packVersions,
        };
    }
    async remove(pack) {
        if (this.activeJobId !== undefined)
            throw new PythonRuntimeError('busy', '运行时任务进行中，不能移除。');
        if (!PACK_ORDER.includes(pack))
            throw new PythonRuntimeError('invalid-request', `未知 pack：${String(pack)}`);
        if (pack === 'base' && (await this.packStatus('parquet')).state === 'ready') {
            throw new PythonRuntimeError('busy', '请先移除 parquet 运行时，再移除 base。');
        }
        await rm(join(this.cacheRoot, pack), { recursive: true, force: true });
    }
    async dispose() {
        for (const active of this.jobs.values()) {
            if (active.job.state === 'running')
                active.controller.abort();
        }
        await Promise.allSettled([...this.jobs.values()].map((active) => active.promise));
        this.jobs.clear();
        this.activeJobId = undefined;
    }
}
