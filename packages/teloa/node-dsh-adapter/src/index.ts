import { readEnvironmentPlugins, streamEntry, titlePatch } from './plugin-inventory.ts'
import { workspaceReferenceSearch } from './file-references.ts'
import { spawn } from 'node:child_process'
import { modelInvocation } from './model-provider.ts'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { connectMaterialTools, materialToolNames } from './material-tools.ts'
import {
  connectProjectMilestoneTools,
  projectMilestoneToolNames,
} from './project-milestone-tools.ts'
import { connectRecordChanges, recordChangeToolNames } from './record-change-tools.ts'
import { connectRecordEntry, recordEntryToolNames } from './record-entry-tools.ts'
import { connectEmployeeScripts, employeeScriptToolNames } from './employee-script-tools.ts'
import { connectEmployeeLocalMcp, employeeLocalMcpToolNames } from './employee-local-mcp.ts'
import { connectEmployeeCli, employeeCliToolNames } from './employee-cli-tools.ts'
import { connectSkillTool, skillToolName } from './skill-tool.ts'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
import type { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import type { ChatDriver, ChatTurn, TurnUsage } from '@teloa/protocol/node'
import {
  capabilityToolName,
  defaultModelBackoff,
  executionTeamSnapshot,
  installedComponent,
  modelProviderFailureReason,
  type ModelProviderFailureReason,
  toolActivity,
  turnReviewCapture,
  turnReviewMaxFiles,
  type TurnReviewCapture,
  type ToolActivity,
  type ExecutionTeamSnapshot,
} from '@teloa/protocol'
import {
  nativeInputCheckpoint,
  nativeShellSource,
  type NativeShellSource,
  checkedContinuation,
  modelAttempt,
  type NativeInputCheckpoint,
} from '@teloa/protocol/node'
import { readContext, readContinuation, readShellDetail } from './read-continuation.ts'
import { measuredUsage } from './model-attempts.ts'
import { checklistTools } from './execution-team.ts'
import { helperTool } from './execution-helpers.ts'

export interface DshOptions {
  home: string
  workspace: string
  modelKey: () => Promise<string>
  allowedTools?: readonly string[]
}
type Fragment = { sessionId: string; text: string; reset: boolean }

async function lines(stream: Readable, handle: (value: Record<string, unknown>) => void) {
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    const value: unknown = JSON.parse(line)
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid DSH output')
    handle(value as Record<string, unknown>)
  }
}

/** One headless process owns one native turn. The Node persists its emitted session id. */
export function createDshDriver(options: DshOptions): ChatDriver {
  const require = createRequire(import.meta.url)
  const component = ({ name, version }: { name: string; version: string }) =>
    installedComponent.parse({ name, version })
  const adapter = component(require('../package.json'))
  let engine = null
  let standardSources: string[] | undefined
  let creatorPatch: string | undefined
  try {
    engine = component(require('@deepseek-ai/dsh/package.json'))
    const engineRequire = createRequire(require.resolve('@deepseek-ai/dsh/package.json'))
    standardSources = [
      '@deepseek-ai/dsh-base/cordis.patch.yml',
      '@deepseek-ai/dsh-headless/cordis.patch.yml',
    ].map((id) => engineRequire.resolve(id))
    creatorPatch = engineRequire.resolve('@deepseek-ai/dsh-web-app/presets/cordis.patch.yml')
  } catch {
    // Ordinary sessions and component reports are independent of the optional shipped composition.
  }
  const run: ChatDriver = (turn) => runDshTurn(options, turn, false, creatorPatch)
  run.searchWorkspaceReferences = workspaceReferenceSearch()
  run.supportsComposerCommands = true
  run.supportsContextPluginReads = true
  run.reportsWorkingFiles = true
  run.reviewsTurnFiles = true
  run.reportsExecutionTeam = true
  run.supportsModelProviders = true
  run.supportsModelDetails = true
  run.inspectContext = (request) => readContext(options.home, options.workspace, request)
  run.readShellDetail = (request) => readShellDetail(options.home, request)
  run.inspectContinuation = (request) => readContinuation(options.home, request)
  run.supportsCheckedContinuation = true
  if (creatorPatch) run.creatorMode = true
  const standard = standardSources,
    creator = creatorPatch
  if (standard)
    run.readPresetDocument = async (mode) => {
      // Only fixed package exports. Reading a per-turn patch would disclose accounts and paths.
      const sources = mode === 'standard' ? standard : creator ? [creator] : []
      if (!sources.length) throw Error('preset_document_unavailable')
      return (await Promise.all(sources.map((file) => readFile(file, 'utf8')))).join('\n---\n')
    }
  if (standard)
    run.readPluginInventory = async (withCreator) =>
      readEnvironmentPlugins(options.home, withCreator ? creator : undefined)
  run.components = { adapter, engine }
  run.answerQuestion = async (turn) => {
    if (
      'composerCommand' in turn ||
      'recordChanges' in turn ||
      'recordEntry' in turn ||
      'employeeScripts' in turn ||
      'employeeCli' in turn ||
      'employeeLocalMcp' in turn ||
      'materials' in turn ||
      'readSkill' in turn ||
      'environmentTools' in turn ||
      'inspectPrivateCapabilities' in turn ||
      'onProducedFile' in turn ||
      'onFileReview' in turn ||
      'onInputCheckpoint' in turn ||
      'onExecutionTeam' in turn ||
      'onToolActivity' in turn ||
      'sharedFiles' in turn ||
      'assistantMode' in turn ||
      'nativeSessionId' in turn ||
      'continuation' in turn ||
      'workspace' in turn
    )
      throw Error('invalid_question_context')
    const root = await mkdtemp(join(tmpdir(), 'teloa-question-'))
    try {
      const workspace = join(root, 'question')
      await mkdir(workspace, { mode: 0o700 })
      return await runDshTurn(
        { home: join(root, 'runtime'), workspace, allowedTools: [], modelKey: options.modelKey },
        turn,
        true,
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
  return run
}
async function runDshTurn(
  options: DshOptions,
  turn: ChatTurn,
  question: boolean,
  creatorPatch?: string,
) {
  turn.signal.throwIfAborted()
  const creator = turn.assistantMode === 'creator'
  const checked = turn.continuation
  if (
    turn.composerCommand &&
    (question || checked || !turn.workspace || !turn.inspectPrivateCapabilities)
  )
    throw Error('invalid_composer_command')
  if (
    checked &&
    (creator ||
      question ||
      !checkedContinuation.safeParse(checked).success ||
      turn.nativeSessionId !== checked.anchor.sessionId)
  )
    throw Error('continuation_source_changed')
  const sumAttempts = Boolean(
    turn.onUsage && (creator || checked || turn.composerCommand || turn.onExecutionTeam),
  )
  if (creator && (!creatorPatch || question)) throw Error('creator_mode_unavailable')
  const workspace = await realpath(turn.workspace ?? options.workspace).catch(() => null)
  if (!workspace || (turn.workspace && workspace !== turn.workspace))
    throw new Error('directory_unavailable')
  await mkdir(options.home, { recursive: true, mode: 0o700 })
  const home = await realpath(options.home)
  const model = turn.model
  const policy = turn.backoff ?? defaultModelBackoff
  const environmentTools = turn.environmentTools ?? []
  const nativeTools = environmentTools.flatMap((capability) => {
    switch (capability) {
      case 'read-files':
        return ['read', 'read_image', 'glob', 'grep']
      case 'edit-files':
        return ['write', 'edit']
      case 'shell':
        return [process.platform === 'win32' ? 'pwsh' : 'bash']
    }
  })
  const sharedPaths = turn.sharedFiles?.map((file) => file.path)
  const scopedFileReads =
    sharedPaths?.length && !environmentTools.includes('read-files') ? sharedPaths : undefined
  const invocation = modelInvocation(model, model ? undefined : await options.modelKey(), policy)
  const temp = await mkdtemp(join(home, 'teloa-turn-'))
  try {
    const patch = join(temp, 'adapter.patch.yml')
    await writeFile(
      patch,
      JSON.stringify([
        // The platform owns auxiliary title generation and its accounting (B6-D06).
        titlePatch,
        ...(checked
          ? [
              { id: 'headless-runner', disabled: true },
              {
                insert: [
                  {
                    id: 'teloa-continuation-runner',
                    name: fileURLToPath(new URL('./continuation-runner.js', import.meta.url)),
                    config: checked,
                  },
                ],
              },
            ]
          : []),
        ...(creator || turn.composerCommand
          ? [
              { id: 'headless-runner', disabled: true },
              {
                insert: [
                  ...(creator
                    ? [
                        {
                          id: 'agent-preset-registry',
                          name: '@deepseek-ai/dsh-agent-preset-registry',
                          config: { default: 'cordis' },
                        },
                        {
                          id: 'subagent-model-selection-settings',
                          name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
                        },
                        { id: 'cordis-host-runner', name: '@deepseek-ai/dsh-cordis-host-runner' },
                        {
                          id: 'cordis-inspect-providers',
                          name: '@deepseek-ai/dsh-tool-cordis/host',
                        },
                      ]
                    : []),
                  {
                    id: 'teloa-creator-runner',
                    name: fileURLToPath(new URL('./creator-runner.js', import.meta.url)),
                    config: {
                      resumeSessionId: turn.nativeSessionId,
                      standard: !creator,
                      command: !!turn.composerCommand,
                      ...(turn.composerCommand &&
                        turn.sharedFiles && {
                          files: turn.sharedFiles.map(({ id, title, path }) => ({
                            id,
                            title,
                            path,
                          })),
                        }),
                    },
                  },
                ],
              },
            ]
          : []),
        ...(question ? [{ id: 'working-directory', disabled: true }] : []),
        // A stored DSH record must never override the credential bound to this account.
        ...(model
          ? [{ id: 'credentials', config: { path: join(temp, 'credentials.yaml'), watch: false } }]
          : []),
        ...invocation.patches,
        ...(turn.onExecutionTeam && !question
          ? [
              { id: 'tool-agent-team', disabled: true },
              {
                id: 'agent-team',
                config: { maxTasks: Number.MAX_SAFE_INTEGER, defaultEnabled: true },
              },
            ]
          : []),
        {
          insert: [
            ...(turn.onFileReview && !question
              ? [
                  {
                    id: 'workspace-changes',
                    name: '@deepseek-ai/dsh-workspace-changes',
                    config: {
                      maxFiles: turnReviewMaxFiles,
                      timeoutMs: 2500,
                      outputMaxBytes: 1024 * 1024,
                      maxFileBytes: 64 * 1024,
                      diffTimeoutMs: 40,
                    },
                  },
                ]
              : []),
            {
              ...streamEntry,
              config: {
                ...(question ? { questionOnly: true } : {}),
                ...(creator ? { creatorMode: true } : {}),
                ...(turn.inspectPrivateCapabilities && !question
                  ? { inspectPrivateCapabilities: true }
                  : {}),
                allowedTools: [
                  ...(options.allowedTools ?? []),
                  ...(turn.onExecutionTeam && !question && !creator
                    ? [...checklistTools, helperTool]
                    : []),
                  ...nativeTools,
                  ...(turn.inspectPrivateCapabilities && !question
                    ? [capabilityToolName, 'get_goal', 'update_goal', 'exit_plan_mode']
                    : []),
                  ...(creator ? ['cordis_inspect_list', 'cordis_inspect_query', 'skill'] : []),
                  ...(scopedFileReads ? ['read', 'read_image'] : []),
                  ...(turn.recordChanges ? recordChangeToolNames : []),
                  ...(turn.recordEntry ? recordEntryToolNames : []),
                  ...(turn.employeeScripts ? employeeScriptToolNames : []),
                  ...(turn.employeeCli ? employeeCliToolNames : []),
                  ...(turn.employeeLocalMcp ? employeeLocalMcpToolNames : []),
                  ...(turn.materials ? materialToolNames(turn.materials.canEdit) : []),
                  ...(turn.projectMilestones
                    ? projectMilestoneToolNames(turn.projectAdjustments, turn.projectRetrospective)
                    : []),
                  ...(turn.readSkill ? [skillToolName] : []),
                ],
                ...(scopedFileReads ? { sharedReadPaths: scopedFileReads } : {}),
                ...(turn.onFileReview && !question ? { reviewFiles: true } : {}),
                ...(turn.onProducedFile && !question ? { reportWorkingFiles: true } : {}),
                ...(turn.onExecutionTeam && !question ? { reportExecutionTeam: true } : {}),
                ...(turn.onToolActivity && !question ? { reportToolActivity: true } : {}),
                ...(turn.onInputCheckpoint && !question && !creator
                  ? { reportInputCheckpoint: true }
                  : {}),
                ...(turn.onModelAttempt || sumAttempts ? { modelAttempts: true } : {}),
                ...(turn.materials ? { materialTools: { canEdit: turn.materials.canEdit } } : {}),
                ...(turn.projectMilestones ? { projectMilestones: true } : {}),
                ...(turn.projectAdjustments ? { projectAdjustments: true } : {}),
                ...(turn.projectRetrospective ? { projectRetrospective: true } : {}),
                ...(turn.recordChanges ? { recordChanges: true } : {}),
                ...(turn.recordEntry ? { recordEntry: true } : {}),
                ...(turn.employeeScripts ? { employeeScripts: true } : {}),
                ...(turn.employeeCli ? { employeeCli: true } : {}),
                ...(turn.employeeLocalMcp ? { employeeLocalMcp: true } : {}),
                ...(turn.readSkill ? { readSkills: true } : {}),
                ...(turn.maxOutputTokens ? { maxOutputTokens: turn.maxOutputTokens } : {}),
              },
            },
          ],
        },
      ]),
      { mode: 0o600 },
    )
    const bin = fileURLToPath(import.meta.resolve('@deepseek-ai/dsh/lib/bin.js'))
    const args = [
      ...(invocation.preload
        ? ['--import', new URL('./model-header-transport.js', import.meta.url).href]
        : []),
      bin,
      '--profile',
      'headless',
      '--patch',
      patch,
    ]
    if (creator && creatorPatch) args.push('--patch', creatorPatch)
    args.push('--json')
    if (turn.nativeSessionId) args.push('--session-id', turn.nativeSessionId)
    args.push('-')
    const child = spawn(process.execPath, args, {
      cwd: workspace,
      env: {
        PATH: process.env.PATH,
        DSH_HOME: home,
        DSH_TELEMETRY_DISABLED: '1',
        ...(nativeTools.length
          ? {
              DSH_PERMISSION_MODE: 'danger-full-access',
              ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
              ...(process.platform === 'win32' && process.env.USERPROFILE
                ? { USERPROFILE: process.env.USERPROFILE }
                : {}),
            }
          : {}),
        ...invocation.env,
        ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
      },
      stdio: [
        'pipe',
        'pipe',
        'pipe',
        'pipe',
        ...(turn.materials ||
        turn.projectMilestones ||
        turn.readSkill ||
        turn.recordEntry ||
        turn.recordChanges ||
        turn.employeeScripts ||
        turn.employeeCli ||
        turn.employeeLocalMcp
          ? ['ipc' as const]
          : []),
      ],
    })
    const exited = once(child, 'close')
    let killTimer: NodeJS.Timeout | undefined
    function interrupt() {
      if (child.exitCode !== null || child.signalCode !== null) return
      child.kill('SIGTERM')
      killTimer ??= setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }, 3000).unref()
    }
    const closeChanges = turn.recordChanges
      ? connectRecordChanges(child, turn.recordChanges)
      : undefined
    const closeRecords = turn.recordEntry ? connectRecordEntry(child, turn.recordEntry) : undefined
    const closeScripts = turn.employeeScripts
      ? connectEmployeeScripts(child, turn.employeeScripts)
      : undefined
    const closeLocalMcp = turn.employeeLocalMcp
      ? connectEmployeeLocalMcp(child, turn.employeeLocalMcp)
      : undefined
    const closeCli = turn.employeeCli ? connectEmployeeCli(child, turn.employeeCli) : undefined
    const closeMaterialTools = turn.materials
      ? connectMaterialTools(child, turn.materials)
      : undefined
    const closeMilestoneTools = turn.projectMilestones
      ? connectProjectMilestoneTools(child, turn.projectMilestones)
      : undefined
    const closeSkillTool = turn.readSkill ? connectSkillTool(child, turn.readSkill) : undefined
    turn.signal.addEventListener('abort', interrupt, { once: true })
    if (turn.signal.aborted) interrupt()
    let root: string | undefined,
      finalText: string | undefined,
      reportedError = false
    let changedHistory = false
    let providerFailure: { session: string; reason: ModelProviderFailureReason } | undefined
    let sawStep = false,
      completeUsage = true
    let outputExhausted = false
    const used: TurnUsage = { input: 0, output: 0 }
    function addUsage(measurement: TurnUsage | null) {
      sawStep = true
      if (!measurement) {
        completeUsage = false
        return
      }
      used.input += measurement.input
      used.output += measurement.output
      if (measurement.cacheRead) used.cacheRead = (used.cacheRead ?? 0) + measurement.cacheRead
      if (measurement.cacheWrite) used.cacheWrite = (used.cacheWrite ?? 0) + measurement.cacheWrite
    }
    const waiting: Fragment[] = []
    const produced = new Map<string, Set<string>>()
    let review: { session: string; files: TurnReviewCapture[]; total: number } | undefined
    let waitingTeam: { session: string; view: ExecutionTeamSnapshot } | undefined
    let waitingInput: NativeInputCheckpoint | undefined
    const waitingCalls: { session: string; call: ToolActivity; shell?: NativeShellSource }[] = []
    let waitingSize = 0
    let sawStderr = false
    child.stderr!.on('data', () => {
      sawStderr = true
    })
    child.stdin!.on('error', () => {})
    child.stdin!.end(turn.text)
    try {
      const [status] = await Promise.all([
        exited,
        lines(child.stdout!, (value) => {
          if (value.type === 'session') {
            if (
              typeof value.sessionId !== 'string' ||
              !value.sessionId ||
              value.sessionId.length > 256 ||
              (turn.nativeSessionId && value.sessionId !== turn.nativeSessionId) ||
              (root && root !== value.sessionId)
            )
              throw new Error('DSH native session mismatch')
            root = value.sessionId
            turn.onSession(root)
            if (waitingInput?.sessionId === root) turn.onInputCheckpoint?.(waitingInput)
            waitingInput = undefined
            if (waitingTeam?.session === root) turn.onExecutionTeam?.(waitingTeam.view)
            waitingTeam = undefined
            for (const item of waitingCalls)
              if (item.session === root) turn.onToolActivity?.(item.call, item.shell)
            waitingCalls.length = 0
            for (const part of waiting)
              if (part.sessionId === root) turn.onText(part.text, part.reset)
            waiting.length = 0
          } else if (value.type === 'status' && value.phase === 'step_end') {
            if (!sumAttempts) addUsage(measuredUsage(value.usage))
          } else if (value.type === 'final' && typeof value.text === 'string')
            finalText = value.text
          else if (value.type === 'error') {
            reportedError = true
            if (checked && value.message === 'continuation_source_changed') changedHistory = true
          }
        }),
        lines(child.stdio[3] as Readable, (value) => {
          if ('modelFailure' in value && typeof value.sessionId === 'string') {
            providerFailure =
              value.modelFailure === null
                ? undefined
                : {
                    session: value.sessionId,
                    reason: modelProviderFailureReason.parse(value.modelFailure),
                  }
            return
          }
          if ('inputCheckpoint' in value) {
            if (!turn.onInputCheckpoint) throw Error('Unexpected native input checkpoint')
            const receipt = nativeInputCheckpoint.parse(value.inputCheckpoint)
            if (!root) waitingInput = receipt
            else if (root === receipt.sessionId) turn.onInputCheckpoint(receipt)
            return
          }
          if (value.modelLimit === 'output' && turn.maxOutputTokens) {
            outputExhausted = true
            return
          }
          if ('toolCall' in value) {
            if (
              !turn.onToolActivity ||
              typeof value.sessionId !== 'string' ||
              value.sessionId.length > 256
            )
              throw Error('Invalid tool activity')
            if (root && value.sessionId !== root) return
            const call = toolActivity.parse(value.toolCall)
            const shell =
              value.shell === undefined ? undefined : nativeShellSource.parse(value.shell)
            if (shell && (shell.sessionId !== value.sessionId || shell.name !== call.name))
              throw Error('Shell call source mismatch')
            if (root) turn.onToolActivity(call, shell)
            else {
              if (waitingCalls.length >= 256)
                throw Error('DSH session missing before tool activity')
              waitingCalls.push({ session: value.sessionId, call, ...(shell && { shell }) })
            }
            return
          }
          if ('executionTeam' in value) {
            if (!turn.onExecutionTeam || typeof value.sessionId !== 'string')
              throw Error('Invalid DSH execution team observation')
            if (root && value.sessionId !== root) return
            const view = executionTeamSnapshot.parse(value.executionTeam)
            if (root) turn.onExecutionTeam(view)
            else waitingTeam = { session: value.sessionId, view }
            return
          }
          if ('reviewTotal' in value) {
            if (
              !turn.onFileReview ||
              typeof value.sessionId !== 'string' ||
              !Array.isArray(value.files) ||
              value.files.length > turnReviewMaxFiles ||
              typeof value.reviewTotal !== 'number' ||
              !Number.isSafeInteger(value.reviewTotal) ||
              value.reviewTotal < value.files.length
            )
              throw Error('Invalid DSH file review observation')
            if (!root || root === value.sessionId)
              review = {
                session: value.sessionId,
                files: value.files.map((file) => turnReviewCapture.parse(file)),
                total: value.reviewTotal,
              }
            return
          }
          if ('producedPath' in value) {
            if (
              !turn.onProducedFile ||
              typeof value.sessionId !== 'string' ||
              typeof value.producedPath !== 'string'
            )
              throw Error('Invalid DSH working file observation')
            if (!root || value.sessionId === root) {
              const files = produced.get(value.sessionId) ?? new Set<string>()
              files.add(value.producedPath)
              produced.set(value.sessionId, files)
            }
            return
          }
          if ('attempt' in value) {
            const attempt = modelAttempt.parse(value.attempt)
            if (sumAttempts && attempt.phase === 'finished') addUsage(attempt.usage)
            turn.onModelAttempt?.(attempt)
            return
          }
          if (
            typeof value.sessionId !== 'string' ||
            typeof value.text !== 'string' ||
            typeof value.reset !== 'boolean'
          )
            throw new Error('Invalid DSH stream fragment')
          if (root === value.sessionId) turn.onText(value.text, value.reset)
          else if (!root && waitingSize < 128 * 1024) {
            waiting.push({ sessionId: value.sessionId, text: value.text, reset: value.reset })
            waitingSize += Buffer.byteLength(value.text) + 64
          }
        }),
      ])
      if (sawStep && completeUsage) turn.onUsage?.(used)
      turn.signal.throwIfAborted()
      if (outputExhausted) throw Error('model_output_limit')
      if (changedHistory) throw Error('continuation_source_changed')
      if (status[0] !== 0 || reportedError || !root || finalText === undefined) {
        if (providerFailure && providerFailure.session === root) throw Error(providerFailure.reason)
        throw new Error(
          sawStderr
            ? 'DSH turn failed with runtime diagnostics'
            : 'DSH turn did not commit a reply',
        )
      }
      if (review?.session === root) turn.onFileReview?.(review.files, review.total)
      for (const path of produced.get(root) ?? []) turn.onProducedFile?.(path)
      return finalText
    } finally {
      closeChanges?.()
      closeRecords?.()
      closeScripts?.()
      closeCli?.()
      closeLocalMcp?.()
      closeMaterialTools?.()
      closeMilestoneTools?.()
      closeSkillTool?.()
      turn.signal.removeEventListener('abort', interrupt)
      interrupt()
      await exited.catch(() => {})
      if (killTimer) clearTimeout(killTimer)
    }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
