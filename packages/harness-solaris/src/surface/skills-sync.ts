import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { WorkError } from '@teloa/contract'
import type { SolarisRuntime } from '../runtime/solaris-runtime.ts'

export type MaterializedSkillFile = Readonly<{
  path: string
  content: string | Uint8Array
}>

export type ManagedSkillBundle = Readonly<{
  id: string
  name: string
  description: string
  /** Optional raw SKILL.md bytes/text; if omitted, generated from name/description/instructions. */
  skillMarkdown?: string
  instructions?: string
  files?: readonly MaterializedSkillFile[]
  expectedTreeSha256?: string
}>

export type SkillSyncResult = Readonly<{
  synced: readonly string[]
  removed: readonly string[]
  digests: Readonly<Record<string, string>>
}>

const SKILL_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

export function computeBundleTreeSha256(files: readonly { path: string; bytes: Uint8Array }[]): string {
  const hash = createHash('sha256')
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  for (const file of sorted) {
    hash.update(file.path)
    hash.update('\0')
    hash.update(sha256Hex(file.bytes))
    hash.update('\n')
  }
  return hash.digest('hex')
}

function renderDefaultSkillMarkdown(bundle: ManagedSkillBundle): string {
  if (bundle.skillMarkdown !== undefined) return bundle.skillMarkdown
  const desc = bundle.description.replace(/\r?\n/g, ' ').trim()
  const body = (bundle.instructions ?? '').trim()
  return ['---', `name: ${bundle.name}`, `description: ${desc}`, '---', '', body, ''].join('\n')
}

function normalizeBundleFiles(bundle: ManagedSkillBundle): Array<{ path: string; bytes: Uint8Array }> {
  const map = new Map<string, Uint8Array>()
  for (const file of bundle.files ?? []) {
    const clean = file.path.replace(/^\/+/, '').replace(/\\/g, '/')
    if (!clean || clean.includes('..') || clean.includes('\0')) {
      throw new WorkError('teloa/invalid-input', `技能文件路径不合法：${file.path}`)
    }
    const bytes =
      typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : Buffer.from(file.content)
    map.set(clean, bytes)
  }
  if (!map.has('SKILL.md')) {
    map.set('SKILL.md', Buffer.from(renderDefaultSkillMarkdown(bundle), 'utf8'))
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, bytes]) => ({ path, bytes }))
}

async function listRelativeFiles(root: string, base = root): Promise<string[]> {
  const out: string[] = []
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const full = join(root, entry.name)
    if (entry.isDirectory()) {
      out.push(...(await listRelativeFiles(full, base)))
    } else if (entry.isFile()) {
      out.push(relative(base, full).split(sep).join('/'))
    }
  }
  return out.sort()
}

async function materializeSkillDir(
  dir: string,
  files: readonly { path: string; bytes: Uint8Array }[],
): Promise<void> {
  const expected = new Map(files.map(f => [f.path, sha256Hex(f.bytes)]))
  const existing = await listRelativeFiles(dir)
  if (existing.length === expected.size) {
    let identical = true
    for (const rel of existing) {
      const want = expected.get(rel)
      if (!want) {
        identical = false
        break
      }
      const actual = await readFile(join(dir, rel)).catch(() => undefined)
      if (!actual || sha256Hex(actual) !== want) {
        identical = false
        break
      }
    }
    if (identical) return
  }

  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true, mode: 0o700 })
  for (const file of files) {
    const target = resolve(dir, file.path)
    if (!target.startsWith(resolve(dir) + sep)) {
      throw new WorkError('teloa/forbidden', `技能文件越界：${file.path}`)
    }
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    await writeFile(target, file.bytes, { mode: 0o600 })
  }
}

export class SolarisSkillSync {
  readonly skillsRoot: string
  private readonly runtime: SolarisRuntime
  private readonly digests = new Map<string, string>()

  constructor(options: { runtime: SolarisRuntime; skillsRoot?: string }) {
    this.runtime = options.runtime
    this.skillsRoot = resolve(options.skillsRoot ?? join(dirname(options.runtime.dataDir), 'skills'))
  }

  getDigest(skillId: string): string | undefined {
    return this.digests.get(skillId)
  }

  /** Verify a materialized skill matches a frozen SHA-256 tree digest (used for controlled TaskRuns). */
  async verifyFrozenDigest(skillId: string, expectedSha256: string): Promise<string> {
    if (!SKILL_ID_RE.test(skillId)) {
      throw new WorkError('teloa/invalid-input', `技能 ID 不合法：${skillId}`)
    }
    const dir = join(this.skillsRoot, skillId)
    const rels = await listRelativeFiles(dir)
    if (!rels.includes('SKILL.md')) {
      throw new WorkError('teloa/not-found', `技能 ${skillId} 未物化。`)
    }
    const files = await Promise.all(
      rels.map(async rel => ({
        path: rel,
        bytes: await readFile(join(dir, rel)),
      })),
    )
    const actual = computeBundleTreeSha256(files)
    if (actual !== expectedSha256) {
      throw new WorkError(
        'teloa/conflict',
        `技能 ${skillId} 冻结快照摘要不一致（期望 ${expectedSha256.slice(0, 12)}，实际 ${actual.slice(0, 12)}）。`,
      )
    }
    return readFile(join(dir, 'SKILL.md'), 'utf8')
  }

  /** Materialize built-in + installed skill bundles to disk and reload Solaris's live SkillLoader. */
  async sync(bundles: readonly ManagedSkillBundle[], options: { pruneUnlisted?: boolean } = {}): Promise<SkillSyncResult> {
    await mkdir(this.skillsRoot, { recursive: true, mode: 0o700 })
    const synced: string[] = []
    const removed: string[] = []
    const activeIds = new Set<string>()
    const digests: Record<string, string> = {}

    for (const bundle of bundles) {
      if (!SKILL_ID_RE.test(bundle.id)) {
        throw new WorkError('teloa/invalid-input', `技能 ID 不合法：${bundle.id}`)
      }
      const files = normalizeBundleFiles(bundle)
      const digest = computeBundleTreeSha256(files)
      if (bundle.expectedTreeSha256 && bundle.expectedTreeSha256 !== digest) {
        throw new WorkError('teloa/conflict', `技能 ${bundle.id} 内容摘要与预期不符。`)
      }
      const targetDir = join(this.skillsRoot, bundle.id)
      await materializeSkillDir(targetDir, files)
      activeIds.add(bundle.id)
      this.digests.set(bundle.id, digest)
      digests[bundle.id] = digest
      synced.push(bundle.id)
    }

    if (options.pruneUnlisted) {
      const entries = await readdir(this.skillsRoot, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        if (!activeIds.has(entry.name)) {
          await rm(join(this.skillsRoot, entry.name), { recursive: true, force: true })
          this.digests.delete(entry.name)
          removed.push(entry.name)
        }
      }
    }

    await this.runtime.reloadSkills()
    return { synced, removed, digests }
  }
}

export const TELOA_BUILTIN_SKILLS: readonly ManagedSkillBundle[] = [
  {
    id: 'teloa-skill-creator',
    name: 'teloa-skill-creator',
    description:
      'Create, validate, and revise reusable Teloa Agent Skills using structured Markdown drafts.',
    instructions: [
      '# Teloa Skill Creator',
      '',
      'When drafting a reusable skill:',
      '1. Separate per-execution business inputs from provenance examples.',
      '2. Author plain Markdown files (`SKILL.md` with YAML frontmatter `name` and `description`) directly via `teloa_create_draft`.',
      '3. Verify the draft with `teloa_create_preview` before reporting completion. Saving a draft does not install or enable it.',
    ].join('\n'),
  },
  {
    id: 'teloa-dashboard-designer',
    name: 'teloa-dashboard-designer',
    description:
      'Design guarded Business Studio dashboards, SQL warehouse widgets, and KPI layouts in Teloa.',
    instructions: [
      '# Teloa Business Dashboard Designer',
      '',
      'When designing a business dashboard:',
      '1. Inspect available spaces and object schemas via `teloa_business_spaces` and `teloa_business_query`.',
      '2. Validate read-only SQL widgets via `teloa_business_sql_read` before saving layout definitions.',
      '3. Present clear KPI summaries and source attribution without fabricating missing metrics.',
    ].join('\n'),
  },
]
