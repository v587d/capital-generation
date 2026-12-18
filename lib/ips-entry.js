import { registerIpsTools } from './ips/tools.js';
export const name = 'capital-ips-tools';
export const inject = ['tools'];
export function apply(ctx) {
    registerIpsTools(ctx);
}
