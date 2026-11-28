export interface PythonEnvOptions {
    pythonDir: string;
    homeDir: string;
    tempDir: string;
    baseEnv?: Record<string, string | undefined>;
    /** Data scripts may fetch from the network behind a proxy; analysis/probe must not inherit it. */
    allowProxyEnv?: boolean;
}
/**
 * Minimal environment for the private interpreter. `-I` already ignores PYTHON* variables; the
 * allow-list also keeps the child from reading the user's home, credentials or loader overrides.
 */
export declare function pythonChildEnv(options: PythonEnvOptions): Record<string, string>;
