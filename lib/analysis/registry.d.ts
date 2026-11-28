import type { ModuleManifest } from './types.js';
export interface AnalysisModuleEntry {
    readonly manifest: ModuleManifest;
    /** Absolute directory handed to the worker; always inside the package (or a test fixture). */
    readonly dir: string;
    readonly entrypoint: string;
}
/** Provenance of the bytes that produce a result; part of `run_fingerprint`. */
export interface ModuleCodeFacts {
    readonly module_code_hash: string;
    readonly entrypoint_sha256: string;
    readonly manifest_sha256: string;
    /** `python/analysis/lib/**` tree digest; `null` while the shared-primitives package does not exist. */
    readonly lib_digest: string | null;
}
/**
 * Hash the module bytes for the run fingerprint. Cached per directory: module code is fixed for the
 * life of the process; `resetAnalysisModuleCache` clears it for fixture rewrites.
 */
export declare function moduleCodeFacts(entry: Pick<AnalysisModuleEntry, 'dir' | 'entrypoint' | 'manifest'>): ModuleCodeFacts;
export declare function normalizeManifest(value: unknown, moduleId: string): ModuleManifest;
/** Registered modules, manifest-normalized. Throws when a registered module cannot be read. */
export declare function listAnalysisModules(): readonly AnalysisModuleEntry[];
export declare function analysisModuleById(moduleId: string): AnalysisModuleEntry | undefined;
/** Test-only: drop the manifest and code-hash caches so a fixture rewrite is visible. */
export declare function resetAnalysisModuleCache(): void;
