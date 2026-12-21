/**
 * Host-plane Capital policy row: call-level gates that preset composition cannot express.
 * Root host-global deny, role host-global allow-list (family rows own scoped tools), per-name
 * sibling deny, call-level guards for the `ocr` url form, role `interrupt_agent`, host CUA,
 * shell and fs. Identity must be read per call: the host creates the Agent before selecting a
 * preset. Also hides delegation-only roles from the remote roster. Listens on the application
 * root context; one registration per process.
 */
import type { Context } from '@deepseek-ai/cordis'

import { registerBashGuard } from './agents/bash-guard.js'
import { registerSendMessageGuard } from './agents/messaging-policy.js'
import { registerPresetRosterFilter } from './agents/preset-roster.js'
import { registerFsWriteGuard, registerHostCuaGuard, registerRootOcrGuard, registerRootToolPolicy, type PolicyContext } from './agents/root-tool-policy.js'
import { registerRoleSiblingGuard, registerRoleToolPolicy } from './agents/role-tool-policy.js'

export const name = 'capital-policy'

/**
 * `tools` is a hard dependency: without `inject`, boot resolves it to undefined without
 * throwing and every identity guard silently skips installation. Waiting for the fiber
 * to provide it closes that boot-time race.
 */
export const inject = ['tools']

export function apply(ctx: Context): void {
  const policy = ctx as unknown as PolicyContext
  // Preset rows now own visibility; the host keeps only call-level gates.
  registerRootToolPolicy(policy)
  registerRootOcrGuard(policy)
  registerHostCuaGuard(policy)
  registerRoleToolPolicy(policy)
  registerRoleSiblingGuard(policy)
  registerSendMessageGuard(policy)
  registerBashGuard(policy)
  registerFsWriteGuard(policy)
  registerPresetRosterFilter(ctx)
}
