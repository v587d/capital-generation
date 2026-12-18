/**
 * `tools/ips` row: investment policy statement tools. Root preset only; the host-plane
 * `capitalIps` service is resolved per call so a late-arriving row still works.
 */
import type { Context } from '@deepseek-ai/cordis'

import { registerIpsTools } from './ips/tools.js'

export const name = 'capital-ips-tools'
export const inject = ['tools']

export function apply(ctx: Context): void {
  registerIpsTools(ctx)
}
