/**
 * Adapt a cordis ctx into ChartEventContext.
 * Never spread ctx (`{ ...ctx }`): get/on/effect live on the prototype, so spreading drops them
 * and delivery silently disappears. Forward each method with the original ctx as receiver.
 * One assembly path serves both the monolith plugin and the tools/chart entry.
 */
import { rootContextOf } from '../context-root.js';
export function chartEventContextOf(ctx) {
    const raw = ctx;
    const context = {
        get: (name) => raw.get(name),
        // Failed registration returns undefined so events.ts can fall back to turn/start.
        on: (event, listener) => {
            if (typeof raw.on !== 'function')
                return undefined;
            return raw.on.call(ctx, event, (...args) => { listener(...args); });
        },
        onTurnStopping: (listener) => {
            if (typeof raw.on !== 'function')
                return undefined;
            try {
                return raw.on.call(ctx, 'agent/turn-stopping', (...args) => { listener(...args); });
            }
            catch {
                return undefined;
            }
        },
    };
    // Resolve through the 0.3 root symbol; events.ts falls back to self when absent.
    const root = rootContextOf(raw);
    if (root !== raw) {
        Object.defineProperty(context, 'root', { get: () => root, enumerable: true });
    }
    try {
        if (typeof raw.effect === 'function') {
            Object.defineProperty(context, 'effect', {
                value: (callback, label) => raw.effect.call(ctx, callback, label),
                enumerable: true,
            });
        }
    }
    catch { /* no disposer support */ }
    return context;
}
