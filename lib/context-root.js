/** Cordis 4.2+ moved the root context from the experimental `ctx.root` property to a shared symbol key. */
const ROOT_KEY = Symbol.for('cordis.root');
/** Resolve the process root across Cordis 4.2 symbols, legacy Cordis 4.1 contexts, and test doubles. */
export function rootContextOf(ctx) {
    if (ctx === null || (typeof ctx !== 'object' && typeof ctx !== 'function'))
        return ctx;
    const record = ctx;
    try {
        const current = record[ROOT_KEY];
        if (current !== undefined)
            return current;
    }
    catch {
        // Fall through for contexts that reject unknown symbol reads.
    }
    try {
        const legacy = record.root;
        if (legacy !== undefined)
            return legacy;
    }
    catch {
        // Cordis 4.2 proxies throw on undeclared property reads.
    }
    return ctx;
}
