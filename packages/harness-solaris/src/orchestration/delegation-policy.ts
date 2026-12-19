import type { ResolveSpawn, SpawnResolution, SpawnResolveContext } from 'solaris-agent'
import { WorkError } from '@teloa/contract'

export type DelegationPolicyOptions = Readonly<{
  /** Optional max total child spawns per parent session/run (default 12). */
  maxChildrenPerSession?: number
  /** Optional hook to record subagent lineage (e.g. TaskRunSubagentService). */
  onSpawnAuthorized?: (ctx: SpawnResolveContext, resolution: SpawnResolution) => void | Promise<void>
  /** Optional skill whitelist override for a parent role. */
  allowedSkillsForRole?: (roleId: string | undefined) => readonly string[] | undefined | Promise<readonly string[] | undefined>
}>

/**
 * Native Solaris `ResolveSpawn` policy for Teloa multi-conversation delegation trees.
 * Ensures every spawned sub-conversation inherits trusted host identity (`ownerId`, `runId`,
 * `taskId`, `roleId`, `permissionMode`), marks `isSubagent: true`, intersects requested skills
 * with parent/role skill allowances, and enforces per-session child budgets.
 */
export function createTeloaResolveSpawn(options: DelegationPolicyOptions = {}): ResolveSpawn {
  const spawnCounts = new Map<string, number>()
  const maxPerSession = options.maxChildrenPerSession ?? 12

  return async (ctx: SpawnResolveContext): Promise<SpawnResolution> => {
    const count = spawnCounts.get(ctx.sessionId) ?? 0
    if (count >= maxPerSession) {
      throw new WorkError(
        'teloa/conflict',
        `会话 ${ctx.sessionId} 子协作数量已达上限（${maxPerSession}）。`,
      )
    }

    const parentMeta = ctx.parentMetadata ?? {}
    const roleId = typeof parentMeta.roleId === 'string' ? parentMeta.roleId : undefined
    const roleAllowedSkills = await options.allowedSkillsForRole?.(roleId)

    let resolvedSkills: readonly string[] | undefined
    if (ctx.requestedSkills && ctx.requestedSkills.length > 0) {
      const parentScope =
        roleAllowedSkills !== undefined
          ? new Set(roleAllowedSkills)
          : ctx.parentPinnedSkills.length > 0
            ? new Set(ctx.parentPinnedSkills)
            : null
      resolvedSkills = parentScope
        ? ctx.requestedSkills.filter(skill => parentScope.has(skill))
        : [...ctx.requestedSkills]
    } else if (roleAllowedSkills !== undefined) {
      resolvedSkills = [...roleAllowedSkills]
    }

    const childMetadata: Record<string, unknown> = {
      ...parentMeta,
      isSubagent: true,
      parentConversationId: ctx.parentConversationId,
    }

    const resolution: SpawnResolution = {
      metadata: childMetadata,
      ...(resolvedSkills !== undefined ? { skills: resolvedSkills } : {}),
    }

    spawnCounts.set(ctx.sessionId, count + 1)
    await options.onSpawnAuthorized?.(ctx, resolution)
    return resolution
  }
}
