import {
  contextInspectionVersion,
  conversationActivityVersion,
  contextPluginCapability,
  contextPartBytes,
  contextPayloadLimit,
  type ContextSource,
  type contextPart,
} from '@teloa/protocol/node'
import {
  matchesShellSource,
  type TurnReviewPage,
  type TurnReviewSource,
  type TurnReviewResult,
  privateFileToolName,
  type ShellDetailSource,
  type shellDetailResponse,
} from '@teloa/protocol'
import type { z } from 'zod'
import type { Context } from 'cordis'
import { randomUUID, type KeyObject } from 'node:crypto'
import { WebSocket, WebSocketServer } from 'ws'
import { mountDesktopOpen } from './desktop-open.ts'
import { personalEnrollmentRoutes } from './personal-enrollment.ts'
import { SkillAuthorityChannel } from './skill-authority-channel.ts'
import { LocalMcpCatalogChecks } from './local-mcp-catalogs.ts'
import { ListeningMcpInventories, type SaveInventory } from './listening-mcp-inventories.ts'
import { ListeningCollections, type SaveCollectionPage } from './listening-collections.ts'
import { ownedSkillHostPin } from './skill-host-registration.ts'
import {
  chatCapability,
  conversationAttachmentsCapability,
  reverseFilePartsCapability,
  listenerContextCapability,
  listenerModelCapability,
  listenerAssignedWorkCapability,
  listenerWorkMaterialsCapability,
  listenerTaskToolsCapability,
  listenerApplicationCapability,
  listenerEmployeeDialogueCapability,
  componentReportCapability,
  pluginInventoryCapability,
  employeeDialogueCapability,
  projectMilestoneCapability,
  projectAdjustmentCapability,
  projectRetrospectiveCapability,
  projectRetrospectiveProtocolVersion,
  questionCapability,
  questionModelCapability,
  workspaceCapability,
  workingFileCapability,
  exactFilePathCapability,
  replyWorkingFilesCapability,
  officePdfCapability,
  terminalCapability,
  privateMemoryCapability,
  conversationContextCapability,
  personalModelCapability,
  modelProviderCapability,
  modelDetailsCapability,
  composerCommandCapability,
  assistantCreatorCapability,
  assistantPresetDocumentCapability,
  continuationProtocolVersion,
  manualContinuationProtocolVersion,
  protocolVersion,
  type ContinuationResult,
  modelAttemptsCapability,
  executionTeamCapability,
  collectionCapability,
  listenerCollectionCapability,
  mcpDiscoveryCapability,
  listenerMcpInventoryCapability,
  mcpActionCapability,
  teamWorkCapability,
  assistantReportCapability,
  evidenceWaitCapability,
  handoffFilesCapability,
  listenerHandoffFilesCapability,
  handoffMaterialCapability,
  employeeHandoffCapability,
  recordEntryCapability,
  recordChangesCapability,
  materialToolsCapability,
  taskSkillCapability,
  skillAuthorityCapability,
  employeeLocalMcpProtocolVersion,
  platformProtocolHeader,
  toolActivityProtocolVersion,
  privateCapabilitiesProtocolVersion,
  savedMaterialProtocolVersion,
  projectDialogReceiptProtocolVersion,
  shellDetailProtocolVersion,
  turnReviewProtocolVersion,
  turnReviewCapability,
  desktopHostProtocolVersion,
  desktopHostCapability,
  type DesktopHostOnline,
  privateFileDetailProtocolVersion,
  localMcpCatalogProtocolVersion,
  taskSkillDirectoryCapability,
  stopTeamWorkCapability,
  teamActionCapability,
  operationCapability,
  connectionNonce,
  controlLimit,
  controlPath,
  ControlError,
  encodeControl,
  negotiateProtocolVersion,
  skillHostStatusProtocolVersion,
  makeHostQuery,
  verifyHostStatus,
  matchesHostQuery,
  type SignedHostQuery,
  type SignedHostStatus,
  readControlFrames,
  signHandshake,
  verifyHandshake,
  type ControlFrame,
  type CollectionNotice,
  type Pairing,
  type DirectoryRequest,
} from '@teloa/protocol/node'
import { jsonBody, HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { SpeechRequests } from './speech.ts'
import { speechCapability } from '@teloa/protocol/node'
import type { Executions } from '../executions/index.ts'
import { NodeRegistry } from './registry.ts'
import { PluginInventoryReads } from './plugin-inventory.ts'
import { recordComponents, savePluginInventory } from './components.ts'
export { ownedComponentTargets, ownedPluginReport } from './components.ts'
import { OutgoingNodes } from './outgoing.ts'
import { PairedFileParts } from './reverse-file-parts.ts'
import {
  PrivateInputDeliveries,
  type SignedInputReader,
  type InputResource,
  type OperationInput,
  type CollectionInputReader,
  type MaterialReader,
  type MilestoneReader,
  type TaskToolReader,
} from './private-inputs.ts'
import { WorkingFileReads } from './working-files.ts'
import { TerminalChannels } from './terminal-channels.ts'
import { NodeReadRequests } from './read-requests.ts'
import type {
  AssistantMode,
  EnvironmentDirectory,
  LocalModelPage,
  PresetDocument,
} from '@teloa/protocol'
import { localModelInventoryCapability, type LocalModelQuery } from '@teloa/protocol/node'
import { authorizeOperation, markDisconnectedOperations } from '../orchestration/index.ts'
import type { Database } from '../storage/index.ts'
import type { FileStore } from '../files/index.ts'

export { platformIdentity } from './identity-file.ts'
export { findOwnedSkillHostPin } from './skill-host-registration.ts'
export { registerTeamSkillHost } from './skill-host-registration.ts'

export class NodeGateway {
  readonly localMcpCatalogs: LocalMcpCatalogChecks
  readonly skillAuthority = new SkillAuthorityChannel((socket, request) =>
    this.localMcpCatalogs.recheck(socket, request),
  )
  private readonly skillHostReads = new NodeReadRequests<SignedHostQuery, SignedHostStatus>(
    (id, query) => ({ type: 'skillHostQuery', id, query }),
    {
      unsupported: 'skill_host_status_not_negotiated',
      busy: 'skill_host_status_busy',
      timeout: 'skill_host_status_timed_out',
    },
  )
  async inspectSkillHost(
    owner: { userId: string; workspace: { id: string } },
    team: string,
    expectedNode: string | null = null,
    expectedRevision: string | null = null,
  ) {
    const pin = await ownedSkillHostPin(this.db, owner, team)
    if (
      (expectedNode !== null || expectedRevision !== null) &&
      (expectedNode !== pin.binding.nodeId || expectedRevision !== String(pin.revision))
    )
      throw new HttpError(409, 'skill_host_status_changed')
    const socket = this.socketFor(pin.binding.nodeId)
    const query = makeHostQuery(this.key, randomUUID(), pin)
    const result = await this.skillHostReads.request(socket, query, query.id)
    if (!verifyHostStatus(query, result)) throw new HttpError(502, 'invalid_skill_host_status')
    const current = await ownedSkillHostPin(this.db, owner, team)
    if (!matchesHostQuery(current, query) || this.socketFor(pin.binding.nodeId) !== socket)
      throw new HttpError(409, 'skill_host_status_changed')
    return { observedAt: new Date().toISOString(), observation: result.observation }
  }
  readonly registry: NodeRegistry
  readonly outgoing: OutgoingNodes
  readonly workingFiles: WorkingFileReads
  readonly speech: SpeechRequests
  readonly terminals: TerminalChannels
  private readonly directories = new NodeReadRequests<
    Pick<DirectoryRequest, 'path' | 'after' | 'entries' | 'referenceQuery'>,
    EnvironmentDirectory
  >((id, query) => ({ type: 'directoryRequest', id, ...query }), {
    unsupported: 'node_workspace_capability_required',
    busy: 'directory_busy',
    timeout: 'directory_timed_out',
  })
  private readonly localModelQueries = new NodeReadRequests<
    Pick<LocalModelQuery, 'address' | 'after'>,
    LocalModelPage
  >((id, query) => ({ type: 'localModelQuery', id, ...query }), {
    unsupported: 'node_model_inventory_capability_required',
    busy: 'model_inventory_busy',
    timeout: 'model_inventory_timed_out',
    status: {
      model_service_unavailable: 503,
      model_service_denied: 403,
      invalid_model_inventory: 502,
    },
  })
  private readonly privateMemoryAvailable: () => boolean
  private readonly key: KeyObject
  private readonly executions: Executions
  private readonly db: Database
  private readonly privateInputs: PrivateInputDeliveries
  private readonly reverseParts: PairedFileParts
  private readonly listeningInventories: ListeningMcpInventories
  private readonly listeningCollections: ListeningCollections
  private readonly files: FileStore
  private readonly toolsEnabled = new WeakSet<WebSocket>()
  private readonly desktopSessions = new WeakMap<WebSocket, DesktopHostOnline | null>()
  private readonly componentReports = new WeakMap<WebSocket, string | null>()
  private readonly modelDetails = new WeakSet<WebSocket>()
  private readonly modelProviders = new WeakSet<WebSocket>()
  private readonly personalModels = new WeakSet<WebSocket>()
  private readonly contextPluginSockets = new WeakSet<WebSocket>()
  private readonly composerCommandSockets = new WeakSet<WebSocket>()
  private readonly creatorSockets = new WeakSet<WebSocket>()
  private readonly turnReviews = new NodeReadRequests<
    { source: TurnReviewSource; page: TurnReviewPage },
    { source: TurnReviewSource; page: TurnReviewPage; review: TurnReviewResult }
  >((id, query) => ({ type: 'turnReviewQuery', id, ...query }), {
    busy: 'turn_review_busy',
    unsupported: 'node_turn_review_capability_required',
    timeout: 'turn_review_timeout',
    status: { turn_review_unavailable: 404 },
  })
  private readonly contextReads = new NodeReadRequests<
    { source: ContextSource; ticket: string; offset: number },
    z.infer<typeof contextPart>
  >((id, query) => ({ type: 'contextReadQuery', id, ...query }), {
    busy: 'context_busy',
    unsupported: 'context_unsupported',
    timeout: 'context_timeout',
    status: { context_unavailable: 404, context_too_large: 413 },
  })
  private readonly shellReads = new NodeReadRequests<
    ShellDetailSource,
    z.infer<typeof shellDetailResponse>
  >((id, source) => ({ type: 'shellDetailQuery', id, source }), {
    busy: 'shell_detail_busy',
    unsupported: 'shell_detail_unsupported',
    timeout: 'shell_detail_timeout',
    status: { shell_detail_unavailable: 404 },
  })
  private readonly continuationReads = new NodeReadRequests<
    Pick<ContinuationResult, 'conversationId' | 'executionId'>,
    ContinuationResult
  >((id, source) => ({ type: 'continuationQuery', id, ...source }), {
    busy: 'continuation_busy',
    unsupported: 'continuation_unsupported',
    timeout: 'continuation_timeout',
  })
  private readonly pluginReads = new PluginInventoryReads()
  private readonly presetReads = new NodeReadRequests<AssistantMode, PresetDocument>(
    (id, mode) => ({ type: 'presetDocumentQuery', id, mode }),
    {
      busy: 'preset_document_busy',
      unsupported: 'preset_document_unsupported',
      timeout: 'preset_document_timeout',
    },
  )
  private readonly modelAttempts = new WeakSet<WebSocket>()
  private readonly replyWorkingFiles = new WeakSet<WebSocket>()
  private readonly executionTeams = new WeakSet<WebSocket>()
  private readonly protocolVersions = new WeakMap<WebSocket, number>()
  private readonly collectors = new WeakSet<WebSocket>()
  private readonly mcpDiscoverers = new WeakSet<WebSocket>()
  private readonly mcpActions = new WeakSet<WebSocket>()
  private readonly conversationAttachments = new WeakSet<WebSocket>()
  private readonly employeeDialogues = new WeakSet<WebSocket>()
  private readonly projectMilestones = new WeakSet<WebSocket>()
  private readonly projectAdjustments = new WeakSet<WebSocket>()
  private readonly projectRetrospectives = new WeakSet<WebSocket>()
  private readonly questions = new WeakSet<WebSocket>()
  private readonly questionModels = new WeakSet<WebSocket>()
  private readonly acceptsStops = new WeakSet<WebSocket>()
  private readonly workers = new WeakSet<WebSocket>()
  private readonly assistantReports = new WeakSet<WebSocket>()
  private readonly handoffFiles = new WeakSet<WebSocket>()
  private readonly recordChanges = new WeakSet<WebSocket>()
  private readonly recordEntry = new WeakSet<WebSocket>()
  private readonly materialTools = new WeakSet<WebSocket>()
  private readonly taskSkills = new WeakSet<WebSocket>()
  private readonly taskSkillDirectories = new WeakSet<WebSocket>()
  private readonly employeeHandoffs = new WeakSet<WebSocket>()
  private readonly materialRequests = new WeakSet<WebSocket>()
  private readonly evidenceWait = new WeakSet<WebSocket>()
  private readonly teamActions = new WeakSet<WebSocket>()
  private scanning = false
  private readonly server = new WebSocketServer({
    noServer: true,
    maxPayload: controlLimit,
    perMessageDeflate: false,
  })
  private readonly connected = new Map<string, WebSocket>()
  constructor(ctx: Context, key: KeyObject) {
    this.privateMemoryAvailable = () => Boolean(ctx.get('memories'))
    this.key = key
    this.localMcpCatalogs = new LocalMcpCatalogChecks(ctx, key, (node) => this.socketFor(node))
    this.workingFiles = new WorkingFileReads(key)
    this.speech = new SpeechRequests(key)
    this.terminals = new TerminalChannels(ctx, key)
    this.outgoing = new OutgoingNodes(
      ctx.database,
      (id) => this.online(id),
      (socket, target) => this.accept(socket, target),
    )
    ctx.on('dispose', () => this.outgoing.close())
    this.db = ctx.database
    this.files = ctx.files
    this.reverseParts = new PairedFileParts(this.files, key)
    this.listeningInventories = new ListeningMcpInventories(key)
    this.listeningCollections = new ListeningCollections(key)
    const sendReceipt = (id: string, receipt: Extract<ControlFrame, { type: 'fileReceipt' }>) =>
      this.socketFor(id)?.send(encodeControl(receipt))
    this.files.receipts.on('verified', sendReceipt)
    ctx.on('dispose', () => {
      this.files.receipts.off('verified', sendReceipt)
    })
    this.executions = ctx.executions
    this.privateInputs = new PrivateInputDeliveries(this.executions.personalInputs, key)
    this.registry = new NodeRegistry(ctx.database, key)
    this.server.on('headers', (headers) =>
      headers.push(platformProtocolHeader + ': ' + protocolVersion),
    )
    ctx.http.upgrade(ctx, controlPath, (request, socket, head) => {
      this.server.handleUpgrade(request, socket, head, (ws) => {
        void this.accept(ws)
      })
    })
    const timer = setInterval(() => void this.scanPrepared().catch(() => {}), 500).unref()
    ctx.on('dispose', () => {
      clearInterval(timer)
      this.closeConnections()
      this.server.close()
    })
  }
  registerAssignedInput(
    ctx: Context,
    read: SignedInputReader,
    materials: MaterialReader,
    tools: TaskToolReader,
  ) {
    this.privateInputs.registerReader(ctx, 'assigned-work', read)
    this.privateInputs.registerMaterials(ctx, 'work-material', materials)
    this.privateInputs.registerTaskTools(ctx, tools)
  }
  registerOperationInput(ctx: Context, read: OperationInput) {
    this.privateInputs.registerOperation(ctx, read)
  }
  registerInventoryCheck(ctx: Context, read: SignedInputReader, save: SaveInventory) {
    this.privateInputs.registerReader(ctx, 'mcp-inventory', read)
    this.listeningInventories.register(ctx, save)
  }
  registerCollection(ctx: Context, read: CollectionInputReader, save: SaveCollectionPage) {
    this.privateInputs.registerCollection(ctx, read)
    this.listeningCollections.register(ctx, save)
  }
  registerEmployeeDialogue(
    ctx: Context,
    read: SignedInputReader,
    materials: MaterialReader,
    milestones: MilestoneReader,
  ) {
    this.privateInputs.registerReader(ctx, 'employee-dialogue', read)
    this.privateInputs.registerMaterials(ctx, 'dialogue-material', materials)
    this.privateInputs.registerMilestones(ctx, milestones)
  }
  online(id: string) {
    return this.connected.get(id)?.readyState === WebSocket.OPEN
  }
  transcribe(
    nodeId: string,
    conversationId: string,
    audio: Buffer | undefined,
    signal: AbortSignal,
    authorize: () => Promise<void>,
  ) {
    return this.speech.run(this.socketFor(nodeId), conversationId, audio, signal, authorize)
  }
  supportsConversationAttachments(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.conversationAttachments.has(socket)
  }
  supportsEmployeeDialogue(nodeId: string) {
    const socket = this.socketFor(nodeId)
    return !!socket && this.employeeDialogues.has(socket)
  }
  supportsProjectMilestones(nodeId: string) {
    const socket = this.socketFor(nodeId)
    return !!socket && this.projectMilestones.has(socket)
  }
  supportsProjectAdjustments(nodeId: string) {
    const socket = this.socketFor(nodeId)
    return !!socket && this.projectAdjustments.has(socket)
  }
  supportsProjectRetrospective(nodeId: string) {
    const socket = this.socketFor(nodeId)
    return !!socket && this.projectRetrospectives.has(socket)
  }
  supportsQuestion(nodeId: string, model = false) {
    const socket = this.socketFor(nodeId)
    return !!socket && this.questions.has(socket) && (!model || this.questionModels.has(socket))
  }
  desktopHost(nodeId: string) {
    const socket = this.socketFor(nodeId)
    return socket && this.desktopSessions.get(socket)
  }
  supportsWorkspace(nodeId: string) {
    return this.directories.supported(this.socketFor(nodeId))
  }
  supportsAssistantReports(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.assistantReports.has(socket)
  }
  readWorkingFile(nodeId: string, query: import('@teloa/protocol').WorkingFileQuery) {
    return this.workingFiles.read(this.socketFor(nodeId), query)
  }
  readDirectory(
    nodeId: string,
    query: Pick<DirectoryRequest, 'path' | 'after' | 'entries' | 'referenceQuery'>,
  ) {
    return this.directories.request(this.socketFor(nodeId), query)
  }
  readLocalModels(nodeId: string, query: Pick<LocalModelQuery, 'address' | 'after'>) {
    return this.localModelQueries.request(this.socketFor(nodeId), query)
  }
  supportsPersonalModel(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.personalModels.has(socket)
  }
  supportsComposerCommands(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.composerCommandSockets.has(socket)
  }
  supportsAssistantCreator(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.creatorSockets.has(socket)
  }
  async refreshPluginInventory(id: string) {
    const socket = this.socketFor(id)
    const report = socket && this.componentReports.get(socket)
    if (!socket || !report || !this.pluginReads.supported(socket)) return false
    return this.pluginReads.refresh(socket, async (inventory) => {
      if (this.socketFor(id) !== socket) return false
      return savePluginInventory(this.db, id, report, inventory)
    })
  }
  supportsPresetDocuments(id: string) {
    return this.presetReads.supported(this.socketFor(id))
  }
  supportsTurnReview(nodeId: string) {
    return this.turnReviews.supported(this.socketFor(nodeId))
  }
  async readTurnReview(nodeId: string, source: TurnReviewSource, page: TurnReviewPage) {
    const socket = this.socketFor(nodeId)
    const result = await this.turnReviews.request(socket, { source, page })
    if (socket !== this.socketFor(nodeId)) throw new HttpError(503, 'node_offline')
    if (
      result.source.conversationId !== source.conversationId ||
      result.source.messageId !== source.messageId ||
      result.source.executionId !== source.executionId ||
      result.page.index !== page.index ||
      (page.index === undefined ? result.review.kind !== 'list' : result.review.kind !== 'file')
    )
      throw new HttpError(409, 'turn_review_unavailable')
    return result.review
  }
  async readComposerContext(nodeId: string, source: ContextSource) {
    const socket = this.socketFor(nodeId)
    if (!socket) throw new HttpError(503, 'node_offline')
    const version = this.protocolVersions.get(socket) ?? 0
    if (source.view === 'plugin' && !this.contextPluginSockets.has(socket))
      throw new HttpError(409, 'context_unsupported')
    if (source.view === 'export' && !this.composerCommandSockets.has(socket))
      throw new HttpError(409, 'context_unsupported')
    if (version < conversationActivityVersion && source.view === 'activity')
      throw new HttpError(409, 'context_unsupported')
    const negotiated =
      version < conversationActivityVersion && source.view === 'metrics'
        ? { ...source, view: 'summary' as const }
        : source
    const ticket = randomUUID(),
      parts: Buffer[] = []
    let offset = 0
    for (;;) {
      const part = await this.contextReads.request(socket, { source: negotiated, ticket, offset })
      const bytes = Buffer.from(part.bytes, 'base64')
      if (
        this.socketFor(nodeId) !== socket ||
        part.ticket !== ticket ||
        part.offset !== offset ||
        !bytes.length ||
        bytes.length > contextPartBytes ||
        offset + bytes.length > contextPayloadLimit ||
        (part.next !== null &&
          (part.next !== offset + bytes.length || bytes.length !== contextPartBytes))
      )
        throw new HttpError(409, 'context_unavailable')
      parts.push(bytes)
      if (part.next === null) break
      offset = part.next
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown
  }
  async readShellDetail(nodeId: string, source: ShellDetailSource) {
    const socket = this.socketFor(nodeId)
    if (!socket) throw new HttpError(503, 'node_offline')
    if (
      privateFileToolName.safeParse(source.name).success &&
      (this.protocolVersions.get(socket) ?? 0) < privateFileDetailProtocolVersion
    )
      throw new HttpError(409, 'file_detail_unsupported')
    const result = await this.shellReads.request(socket, source)
    if (this.socketFor(nodeId) !== socket) throw new HttpError(503, 'node_offline')
    if (!matchesShellSource(source, result)) throw new HttpError(409, 'shell_detail_unavailable')
    return result
  }
  async inspectContinuation(nodeId: string, conversationId: string, executionId: string) {
    const socket = this.socketFor(nodeId)
    if (!this.continuationReads.supported(socket)) return null
    const result = await this.continuationReads.request(socket, { conversationId, executionId })
    if (result.conversationId !== conversationId || result.executionId !== executionId)
      throw new HttpError(409, 'continuation_source_changed')
    return result.prefixSha256
  }
  async readPresetDocument(id: string, mode: AssistantMode) {
    const document = await this.presetReads.request(this.socketFor(id), mode)
    if (document.mode !== mode) throw new HttpError(409, 'preset_document_changed')
    return document
  }
  modelCapabilities(id: string) {
    const socket = this.socketFor(id)
    return {
      modelAttempts: !!socket && this.modelAttempts.has(socket),
      modelProviders: !!socket && this.modelProviders.has(socket),
      modelDetails: !!socket && this.modelDetails.has(socket),
    }
  }
  supportsReplyWorkingFiles(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.replyWorkingFiles.has(socket)
  }
  supportsTeamActions(id: string) {
    const socket = this.connected.get(id)
    return !!socket && socket.readyState === WebSocket.OPEN && this.teamActions.has(socket)
  }
  supportsMcpActions(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.mcpActions.has(socket)
  }
  supportsHandoffFiles(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.handoffFiles.has(socket)
  }
  supportsRecordChanges(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.recordChanges.has(socket)
  }
  supportsRecordEntry(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.recordEntry.has(socket)
  }
  supportsMaterialTools(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.materialTools.has(socket)
  }
  supportsTaskSkills(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.taskSkills.has(socket)
  }
  supportsTaskSkillDirectories(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.taskSkillDirectories.has(socket)
  }
  supportsEmployeeHandoffs(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.employeeHandoffs.has(socket)
  }
  supportsMaterialRequests(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.materialRequests.has(socket)
  }
  supportsEvidenceWait(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.evidenceWait.has(socket)
  }
  onlineCollectors() {
    return [...this.connected]
      .filter(([, socket]) => socket.readyState === WebSocket.OPEN && this.collectors.has(socket))
      .map(([id]) => id)
  }
  onlineWorkers() {
    return [...this.connected]
      .filter(
        ([, ws]) =>
          ws.readyState === WebSocket.OPEN &&
          (this.workers.has(ws) || this.assistantReports.has(ws)),
      )
      .map(([id]) => id)
  }
  collect(nodeId: string, frame: CollectionNotice) {
    const socket = this.socketFor(nodeId)
    if (socket && this.collectors.has(socket) && !this.listeningCollections.dispatch(socket, frame))
      socket.send(encodeControl(frame))
  }
  supportsMcpDiscovery(id: string) {
    const socket = this.socketFor(id)
    return !!socket && this.mcpDiscoverers.has(socket)
  }
  discoverMcp(nodeId: string, id: string) {
    const socket = this.socketFor(nodeId)
    if (!socket || socket.readyState !== WebSocket.OPEN || !this.mcpDiscoverers.has(socket))
      return false
    if (this.listeningInventories.supports(socket))
      return this.listeningInventories.start(socket, id)
    socket.send(encodeControl({ type: 'discoverMcp', id }))
    return true
  }
  private async scanPrepared() {
    if (this.scanning || !this.connected.size) return
    this.scanning = true
    try {
      for (const run of await this.executions.dueDialogueStops([...this.connected.keys()]))
        await this.dispatch(run.node_id, run.id)
      const online = [...this.connected]
        .filter(([, ws]) => this.toolsEnabled.has(ws))
        .map(([id]) => id)
      const workers = this.onlineWorkers()
      const stoppable = workers.filter((id) => this.acceptsStops.has(this.connected.get(id)!))
      if (stoppable.length) {
        const requests = await this.db.pool.query<{ id: string; node_id: string }>(
          `WITH picked AS (
          SELECT u.id FROM work_turns u JOIN workspaces w ON w.id=u.workspace_id WHERE u.status='running' AND u.finished_at IS NULL
          AND (w.background_paused OR u.stop_requested_at IS NOT NULL) AND u.node_id=ANY($1::uuid[]) AND (u.stop_check_at IS NULL OR u.stop_check_at<=clock_timestamp())
          ORDER BY u.issued_at,u.id LIMIT 32 FOR UPDATE OF u SKIP LOCKED)
          UPDATE work_turns u SET stop_requested_at=COALESCE(stop_requested_at,clock_timestamp()),stop_check_at=clock_timestamp()+interval '3 seconds' FROM picked p WHERE u.id=p.id RETURNING u.id,u.node_id`,
          [stoppable],
        )
        for (const row of requests.rows)
          this.socketFor(row.node_id)?.send(
            encodeControl({ type: 'stopAssignedWork', executionId: row.id }),
          )
      }
      const teamActions = [...this.connected]
        .filter(([, ws]) => this.teamActions.has(ws))
        .map(([id]) => id)
      const mcpActions = teamActions.filter((id) => this.supportsMcpActions(id))
      if (!online.length && !workers.length && !teamActions.length) return
      const { rows } = await this.db.pool.query<{ id: string; node_id: string }>(
        `WITH check_turns AS (
          UPDATE work_turns SET next_check=clock_timestamp()+interval '5 seconds' WHERE id IN (
            SELECT id FROM work_turns WHERE status='ready' AND NOT EXISTS(SELECT 1 FROM workspaces w WHERE w.id=work_turns.workspace_id AND w.background_paused) AND node_id=ANY($2::uuid[])
            AND (next_check IS NULL OR next_check<=clock_timestamp()) ORDER BY created_at,id LIMIT 32 FOR UPDATE SKIP LOCKED)
          RETURNING id,node_id)
        SELECT id,node_id FROM check_turns UNION ALL
        (SELECT e.id,e.node_id FROM executions e JOIN execution_commands c ON c.execution_id=e.id
        JOIN conversations conv ON conv.id=e.conversation_id JOIN workspaces w ON w.id=conv.workspace_id
        WHERE NOT w.background_paused AND c.payload->'action'->>'kind'='prepareOperation' AND
          ((e.node_id=ANY($1::uuid[]) AND c.payload->'action'->>'route' IS NULL) OR (e.node_id=ANY($3::uuid[]) AND c.payload->'action'->>'route'='team')
           OR (e.node_id=ANY($3::uuid[]) AND c.payload->'action'->>'route'='team-mcp'
             AND (e.node_id=ANY($4::uuid[]) OR e.review_reason IS DISTINCT FROM 'team_mcp_action_node_required')))
        AND e.task_id IS NOT NULL AND e.state='queued' AND c.first_dispatch IS NULL ORDER BY e.id LIMIT 32)`,
        [online, workers, teamActions, mcpActions],
      )
      for (const row of rows) await this.dispatch(row.node_id, row.id)
    } finally {
      this.scanning = false
    }
  }
  disconnect(id: string) {
    this.connected.get(id)?.close(1008, 'node_pairing_revoked')
  }
  closeConnections() {
    for (const socket of this.server.clients) socket.terminate()
    for (const socket of this.connected.values()) socket.terminate()
  }
  private detachConnectionRequests(socket: WebSocket) {
    this.reverseParts.detach(socket)
    this.privateInputs.detach(socket)
    this.localMcpCatalogs.detach(socket)
    this.listeningInventories.detach(socket)
    this.listeningCollections.detach(socket)
    this.skillHostReads.detach(socket)
    this.directories.detach(socket)
    this.localModelQueries.detach(socket)
    this.contextReads.detach(socket)
    this.shellReads.detach(socket)
    this.turnReviews.detach(socket)
    this.continuationReads.detach(socket)
    this.presetReads.detach(socket)
    this.pluginReads.detach(socket)
  }
  private async accept(socket: WebSocket, expected?: { nodeId: string; origin: URL }) {
    const deadline = setTimeout(() => socket.close(1008, 'pairing_timeout'), 10_000).unref()
    let pairing: Pairing | undefined
    const frames = readControlFrames(socket)
    const detach = () => this.detachConnectionRequests(socket)
    socket.once('close', detach)
    try {
      const first = await frames.next()
      if (first.done || first.value.type !== 'hello') throw new ControlError('node_hello_required')
      const hello = first.value
      if (expected && hello.nodeId !== expected.nodeId)
        throw new ControlError('unexpected_node_identity')
      pairing = await this.registry.active(hello.nodeId)
      if (!pairing) throw new ControlError('unknown_node_pairing')
      const version = negotiateProtocolVersion(hello.versions)
      if (!version || !hello.capabilities.includes(chatCapability))
        throw new ControlError('incompatible_node')
      const listenerWork = Boolean(
        expected &&
        this.privateInputs.offers('assigned-work') &&
        hello.capabilities.includes(listenerAssignedWorkCapability) &&
        !hello.capabilities.includes(teamWorkCapability) &&
        !hello.capabilities.includes(assistantReportCapability) &&
        (pairing.binding.teamId || hello.capabilities.includes(workspaceCapability)),
      )
      const listenerApplication = Boolean(
        expected &&
        pairing.binding.teamId &&
        this.privateInputs.offersOperations &&
        hello.capabilities.includes(listenerApplicationCapability) &&
        !hello.capabilities.includes(teamActionCapability),
      )
      const listenerInventory = Boolean(
        expected &&
        pairing.binding.teamId &&
        this.privateInputs.offers('mcp-inventory') &&
        hello.capabilities.includes(listenerMcpInventoryCapability) &&
        !hello.capabilities.includes(mcpDiscoveryCapability),
      )
      const listenerDialogue = Boolean(
        expected &&
        pairing.binding.teamId &&
        this.privateInputs.offers('employee-dialogue') &&
        hello.capabilities.includes(listenerEmployeeDialogueCapability) &&
        !hello.capabilities.includes(employeeDialogueCapability),
      )
      const projectMilestones = Boolean(
        pairing.binding.teamId &&
        (listenerDialogue || hello.capabilities.includes(employeeDialogueCapability)) &&
        this.privateInputs.offersMilestones &&
        hello.capabilities.includes(projectMilestoneCapability),
      )
      const listenerWorkMaterials = Boolean(
        listenerWork &&
        pairing.binding.teamId &&
        hello.capabilities.includes(listenerWorkMaterialsCapability) &&
        !hello.capabilities.includes(materialToolsCapability),
      )
      const listenerTaskTools = Boolean(
        listenerWork &&
        pairing.binding.teamId &&
        hello.capabilities.includes(listenerTaskToolsCapability),
      )
      const listenerHandoffFiles = Boolean(
        listenerWork &&
        pairing.binding.teamId &&
        hello.capabilities.includes(reverseFilePartsCapability) &&
        hello.capabilities.includes(listenerHandoffFilesCapability),
      )
      const listenerCollection = Boolean(
        expected &&
        pairing.binding.teamId &&
        this.privateInputs.offersCollection &&
        hello.capabilities.includes(listenerCollectionCapability) &&
        !hello.capabilities.includes(collectionCapability),
      )
      const negotiated = {
        binding: pairing.binding,
        nonce: connectionNonce(),
        version,
        capabilities: [
          chatCapability,
          ...(listenerWork
            ? [
                listenerAssignedWorkCapability,
                ...(hello.capabilities.includes(stopTeamWorkCapability)
                  ? [stopTeamWorkCapability]
                  : []),
                ...(pairing.binding.teamId && hello.capabilities.includes(evidenceWaitCapability)
                  ? [evidenceWaitCapability]
                  : []),
              ]
            : []),
          ...(expected &&
          hello.capabilities.includes(listenerModelCapability) &&
          this.executions.personalInputs.available('model') &&
          (!pairing.binding.teamId || hello.capabilities.includes(questionCapability))
            ? [listenerModelCapability]
            : []),
          ...(expected &&
          !pairing.binding.teamId &&
          hello.capabilities.includes(listenerContextCapability) &&
          this.executions.personalInputs.available('private-memory') &&
          this.executions.personalInputs.available('conversation-context')
            ? [listenerContextCapability]
            : []),
          ...(expected && hello.capabilities.includes(reverseFilePartsCapability)
            ? [reverseFilePartsCapability]
            : []),
          ...(hello.capabilities.includes(conversationAttachmentsCapability)
            ? [conversationAttachmentsCapability]
            : []),
          ...(hello.capabilities.includes(localModelInventoryCapability)
            ? [localModelInventoryCapability]
            : []),
          ...(hello.capabilities.includes(componentReportCapability) &&
          hello.capabilities.includes(pluginInventoryCapability)
            ? [pluginInventoryCapability]
            : []),
          ...(hello.capabilities.includes(componentReportCapability)
            ? [componentReportCapability]
            : []),
          ...(!pairing.binding.teamId && hello.capabilities.includes(speechCapability)
            ? [speechCapability]
            : []),
          ...(pairing.binding.teamId && hello.capabilities.includes(employeeDialogueCapability)
            ? [employeeDialogueCapability]
            : []),
          ...(listenerDialogue ? [listenerEmployeeDialogueCapability] : []),
          ...(projectMilestones ? [projectMilestoneCapability] : []),
          ...(projectMilestones && hello.capabilities.includes(projectAdjustmentCapability)
            ? [projectAdjustmentCapability]
            : []),
          ...(version >= projectRetrospectiveProtocolVersion &&
          projectMilestones &&
          hello.capabilities.includes(projectRetrospectiveCapability)
            ? [projectRetrospectiveCapability]
            : []),
          ...(listenerWorkMaterials ? [listenerWorkMaterialsCapability] : []),
          ...(listenerTaskTools ? [listenerTaskToolsCapability] : []),
          ...(listenerHandoffFiles ? [listenerHandoffFilesCapability] : []),
          ...(listenerWork && pairing.binding.teamId
            ? hello.capabilities.filter(
                (cap) => cap === handoffMaterialCapability || cap === employeeHandoffCapability,
              )
            : []),
          ...(listenerCollection ? [listenerCollectionCapability] : []),
          ...(hello.capabilities.includes(questionCapability)
            ? [
                questionCapability,
                ...(hello.capabilities.includes(questionModelCapability)
                  ? [questionModelCapability]
                  : []),
              ]
            : []),
          ...(hello.capabilities.includes(workingFileCapability)
            ? [
                workingFileCapability,
                ...(hello.capabilities.includes(officePdfCapability) ? [officePdfCapability] : []),
                ...(hello.capabilities.includes(exactFilePathCapability)
                  ? [exactFilePathCapability]
                  : []),
                ...(hello.capabilities.includes(workspaceCapability) &&
                hello.capabilities.includes(exactFilePathCapability) &&
                hello.capabilities.includes(replyWorkingFilesCapability)
                  ? [replyWorkingFilesCapability]
                  : []),
              ]
            : []),
          ...(!pairing.binding.teamId &&
          version >= turnReviewProtocolVersion &&
          hello.capabilities.includes(turnReviewCapability) &&
          hello.capabilities.includes(workspaceCapability)
            ? [turnReviewCapability]
            : []),
          ...(!pairing.binding.teamId &&
          version >= desktopHostProtocolVersion &&
          hello.capabilities.includes(desktopHostCapability) &&
          hello.capabilities.includes(workspaceCapability)
            ? [desktopHostCapability]
            : []),
          ...(hello.capabilities.includes(workspaceCapability) ? [workspaceCapability] : []),
          ...(hello.capabilities.includes(executionTeamCapability)
            ? [executionTeamCapability]
            : []),
          ...(hello.capabilities.includes(terminalCapability) &&
          hello.capabilities.includes(workspaceCapability)
            ? [terminalCapability]
            : []),
          ...(hello.capabilities.includes(modelDetailsCapability) &&
          hello.capabilities.includes(modelProviderCapability)
            ? [modelDetailsCapability]
            : []),
          ...(hello.capabilities.includes(modelProviderCapability)
            ? [modelProviderCapability]
            : []),
          ...(hello.capabilities.includes(modelAttemptsCapability)
            ? [modelAttemptsCapability]
            : []),
          ...(!pairing.binding.teamId && hello.capabilities.includes(personalModelCapability)
            ? [personalModelCapability]
            : []),
          ...(!pairing.binding.teamId &&
          version >= contextInspectionVersion &&
          hello.capabilities.includes(contextPluginCapability)
            ? [contextPluginCapability]
            : []),
          ...(!pairing.binding.teamId &&
          hello.capabilities.includes(composerCommandCapability) &&
          hello.capabilities.includes(workspaceCapability)
            ? [composerCommandCapability]
            : []),
          ...(!pairing.binding.teamId &&
          hello.capabilities.includes(assistantCreatorCapability) &&
          hello.capabilities.includes(workspaceCapability)
            ? [assistantCreatorCapability]
            : []),
          ...(!pairing.binding.teamId &&
          hello.capabilities.includes(workspaceCapability) &&
          hello.capabilities.includes(assistantPresetDocumentCapability)
            ? [assistantPresetDocumentCapability]
            : []),
          ...(!pairing.binding.teamId &&
          hello.capabilities.includes(workspaceCapability) &&
          hello.capabilities.includes(assistantReportCapability)
            ? [
                assistantReportCapability,
                ...(hello.capabilities.includes(stopTeamWorkCapability)
                  ? [stopTeamWorkCapability]
                  : []),
              ]
            : []),
          ...(!pairing.binding.teamId &&
          this.privateMemoryAvailable() &&
          hello.capabilities.includes(privateMemoryCapability)
            ? [privateMemoryCapability]
            : []),
          ...(!pairing.binding.teamId &&
          this.privateMemoryAvailable() &&
          hello.capabilities.includes(conversationContextCapability)
            ? [conversationContextCapability]
            : []),
          ...(hello.capabilities.includes(operationCapability) ? [operationCapability] : []),
          ...(this.skillAuthority.available &&
          pairing.binding.teamId &&
          (listenerWork || hello.capabilities.includes(teamWorkCapability)) &&
          hello.capabilities.includes(skillAuthorityCapability)
            ? [skillAuthorityCapability]
            : []),
          ...(listenerApplication ? [listenerApplicationCapability] : []),
          ...(pairing.binding.teamId && hello.capabilities.includes(teamActionCapability)
            ? [teamActionCapability]
            : []),
          ...(pairing.binding.teamId &&
          hello.capabilities.includes(teamWorkCapability) &&
          hello.capabilities.includes(stopTeamWorkCapability)
            ? [stopTeamWorkCapability]
            : []),
          ...(pairing.binding.teamId && hello.capabilities.includes(teamWorkCapability)
            ? [
                teamWorkCapability,
                ...hello.capabilities.filter(
                  (c) =>
                    c === evidenceWaitCapability ||
                    c === handoffFilesCapability ||
                    c === handoffMaterialCapability ||
                    c === employeeHandoffCapability ||
                    c === materialToolsCapability ||
                    c === recordEntryCapability ||
                    c === recordChangesCapability ||
                    c === taskSkillCapability ||
                    (c === taskSkillDirectoryCapability &&
                      hello.capabilities.includes(taskSkillCapability)),
                ),
              ]
            : []),
          ...(pairing.binding.teamId && hello.capabilities.includes(collectionCapability)
            ? [collectionCapability]
            : []),
          ...(pairing.binding.teamId && hello.capabilities.includes(mcpDiscoveryCapability)
            ? [mcpDiscoveryCapability]
            : []),
          ...(listenerInventory ? [listenerMcpInventoryCapability] : []),
          ...(pairing.binding.teamId &&
          (listenerApplication || hello.capabilities.includes(teamActionCapability)) &&
          hello.capabilities.includes(mcpActionCapability)
            ? [mcpActionCapability]
            : []),
        ],
      } as const
      const challenge = { ...negotiated, capabilities: [...negotiated.capabilities] }
      socket.send(
        encodeControl({
          type: 'ready',
          step: 'challenge',
          ...challenge,
          signature: signHandshake(this.key, 'platform', hello, challenge),
        }),
      )
      const second = await frames.next()
      if (second.done || second.value.type !== 'ready' || second.value.step !== 'proof')
        throw new ControlError('node_proof_required')
      verifyHandshake(pairing.nodeKey, 'node', hello, challenge, second.value.signature)
      if (!(await this.registry.active(hello.nodeId)))
        throw new ControlError('node_pairing_revoked')
      if (socket.readyState !== WebSocket.OPEN) return
      const previous = this.connected.get(hello.nodeId)
      this.protocolVersions.set(socket, version)
      if (negotiated.capabilities.includes(desktopHostCapability))
        this.desktopSessions.set(socket, null)
      if (negotiated.capabilities.includes(turnReviewCapability)) this.turnReviews.enable(socket)
      if (version >= contextInspectionVersion && !pairing.binding.teamId)
        this.contextReads.enable(socket)
      if (version >= shellDetailProtocolVersion && !pairing.binding.teamId)
        this.shellReads.enable(socket)
      if (version >= continuationProtocolVersion && !pairing.binding.teamId)
        this.continuationReads.enable(socket)
      if (negotiated.capabilities.includes(skillAuthorityCapability)) {
        this.skillAuthority.enable(socket, version, version >= employeeLocalMcpProtocolVersion)
        if (version >= skillHostStatusProtocolVersion) this.skillHostReads.enable(socket)
      }
      if (negotiated.capabilities.includes(pluginInventoryCapability))
        this.pluginReads.enable(socket)
      if (negotiated.capabilities.includes(componentReportCapability))
        this.componentReports.set(socket, null)
      if (negotiated.capabilities.includes(speechCapability))
        this.speech.enable(socket, pairing, expected?.origin)
      if (listenerDialogue || negotiated.capabilities.includes(employeeDialogueCapability))
        this.employeeDialogues.add(socket)
      if (negotiated.capabilities.includes(projectMilestoneCapability))
        this.projectMilestones.add(socket)
      if (negotiated.capabilities.includes(projectAdjustmentCapability))
        this.projectAdjustments.add(socket)
      if (negotiated.capabilities.includes(projectRetrospectiveCapability))
        this.projectRetrospectives.add(socket)
      if (negotiated.capabilities.includes(questionCapability)) this.questions.add(socket)
      const listenerModel = negotiated.capabilities.includes(listenerModelCapability)
      const listenerContext = negotiated.capabilities.includes(listenerContextCapability)
      if (
        expected &&
        (listenerModel ||
          listenerContext ||
          listenerWork ||
          listenerApplication ||
          listenerInventory ||
          listenerCollection ||
          listenerDialogue)
      ) {
        const allowed: InputResource[] = []
        if (listenerCollection) {
          allowed.push('source-collection')
          this.listeningCollections.enable(socket, pairing, expected.origin)
        }
        if (listenerInventory) {
          allowed.push('mcp-inventory')
          this.listeningInventories.enable(socket, pairing, expected.origin)
        }
        if (listenerApplication) allowed.push('application-operation')
        if (listenerDialogue) allowed.push('employee-dialogue', 'dialogue-material')
        if (listenerDialogue && projectMilestones) allowed.push('dialogue-milestone')
        if (listenerWorkMaterials) allowed.push('work-material')
        if (listenerTaskTools) allowed.push('task-tool')
        if (listenerWork) allowed.push('assigned-work')
        if (listenerModel) allowed.push('model')
        if (listenerContext) allowed.push('private-memory', 'conversation-context')
        this.privateInputs.enable(socket, pairing, expected.origin, allowed)
      }
      if (
        negotiated.capabilities.includes(questionModelCapability) ||
        (listenerModel && this.questions.has(socket))
      )
        this.questionModels.add(socket)
      if (negotiated.capabilities.includes(workingFileCapability))
        this.workingFiles.enable(
          socket,
          pairing,
          negotiated.capabilities.includes(exactFilePathCapability),
          negotiated.capabilities.includes(officePdfCapability),
          expected?.origin,
        )
      if (negotiated.capabilities.includes(localModelInventoryCapability))
        this.localModelQueries.enable(socket)
      if (negotiated.capabilities.includes(workspaceCapability)) this.directories.enable(socket)
      if (negotiated.capabilities.includes(terminalCapability))
        this.terminals.enable(socket, pairing, expected?.origin)
      if (negotiated.capabilities.includes(modelDetailsCapability)) this.modelDetails.add(socket)
      if (negotiated.capabilities.includes(modelProviderCapability)) this.modelProviders.add(socket)
      if (negotiated.capabilities.includes(modelAttemptsCapability)) this.modelAttempts.add(socket)
      if (negotiated.capabilities.includes(executionTeamCapability)) this.executionTeams.add(socket)
      if (negotiated.capabilities.includes(replyWorkingFilesCapability))
        this.replyWorkingFiles.add(socket)
      if (
        negotiated.capabilities.includes(personalModelCapability) ||
        (listenerModel && !pairing.binding.teamId)
      )
        this.personalModels.add(socket)
      if (negotiated.capabilities.includes(contextPluginCapability))
        this.contextPluginSockets.add(socket)
      if (negotiated.capabilities.includes(composerCommandCapability))
        this.composerCommandSockets.add(socket)
      if (negotiated.capabilities.includes(assistantCreatorCapability))
        this.creatorSockets.add(socket)
      if (negotiated.capabilities.includes(assistantPresetDocumentCapability))
        this.presetReads.enable(socket)
      if (negotiated.capabilities.includes(operationCapability)) this.toolsEnabled.add(socket)
      if (listenerApplication || negotiated.capabilities.includes(teamActionCapability))
        this.teamActions.add(socket)
      if (negotiated.capabilities.includes(stopTeamWorkCapability)) this.acceptsStops.add(socket)
      if (
        negotiated.capabilities.includes(teamWorkCapability) ||
        (listenerWork && pairing.binding.teamId)
      )
        this.workers.add(socket)
      if (
        negotiated.capabilities.includes(assistantReportCapability) ||
        (listenerWork && !pairing.binding.teamId)
      )
        this.assistantReports.add(socket)
      const reverseFiles = negotiated.capabilities.includes(reverseFilePartsCapability)
      if (reverseFiles && expected)
        this.reverseParts.enable(socket, pairing.binding, expected.origin)
      if (reverseFiles || negotiated.capabilities.includes(conversationAttachmentsCapability))
        this.conversationAttachments.add(socket)
      if (listenerHandoffFiles || negotiated.capabilities.includes(handoffFilesCapability))
        this.handoffFiles.add(socket)
      if (listenerTaskTools || negotiated.capabilities.includes(recordChangesCapability))
        this.recordChanges.add(socket)
      if (listenerTaskTools || negotiated.capabilities.includes(recordEntryCapability))
        this.recordEntry.add(socket)
      if (listenerWorkMaterials || negotiated.capabilities.includes(materialToolsCapability))
        this.materialTools.add(socket)
      if (listenerTaskTools || negotiated.capabilities.includes(taskSkillCapability))
        this.taskSkills.add(socket)
      if (listenerTaskTools || negotiated.capabilities.includes(taskSkillDirectoryCapability))
        this.taskSkillDirectories.add(socket)
      if (negotiated.capabilities.includes(employeeHandoffCapability))
        this.employeeHandoffs.add(socket)
      if (negotiated.capabilities.includes(handoffMaterialCapability))
        this.materialRequests.add(socket)
      if (negotiated.capabilities.includes(evidenceWaitCapability)) this.evidenceWait.add(socket)
      if (listenerCollection || negotiated.capabilities.includes(collectionCapability))
        this.collectors.add(socket)
      if (listenerInventory || negotiated.capabilities.includes(mcpDiscoveryCapability))
        this.mcpDiscoverers.add(socket)
      if (negotiated.capabilities.includes(mcpActionCapability)) this.mcpActions.add(socket)
      if (
        version >= localMcpCatalogProtocolVersion &&
        challenge.capabilities.includes(skillAuthorityCapability)
      )
        this.localMcpCatalogs.enable(socket, pairing, expected?.origin)
      this.connected.set(hello.nodeId, socket)
      if (previous) this.detachConnectionRequests(previous)
      previous?.close(1000, 'node_reconnected')
      clearTimeout(deadline)
      socket.send(encodeControl({ type: 'ready', step: 'accepted' }))
      await this.notifyAvailability(pairing)
      for (const run of await this.executions.live(pairing.binding))
        await this.deliver(pairing, run.id)
      for await (const frame of frames) {
        if (
          this.connected.get(hello.nodeId) !== socket ||
          !(await this.registry.active(hello.nodeId))
        )
          throw new ControlError('stale_node_connection')
        await this.incoming(pairing, frame, socket)
      }
    } catch (error) {
      if (socket.readyState === WebSocket.OPEN)
        socket.close(
          error instanceof ControlError ? error.closeCode : 1011,
          error instanceof ControlError ? error.message : 'node_connection_failed',
        )
    } finally {
      clearTimeout(deadline)
      socket.off('close', detach)
      detach()
      await frames.return(undefined)
      if (pairing && this.connected.get(pairing.binding.nodeId) === socket) {
        this.connected.delete(pairing.binding.nodeId)
        await markDisconnectedOperations(this.db, pairing.binding.nodeId).catch(() => {})
        await this.notifyAvailability(pairing).catch(() => {})
      }
    }
  }
  private notifyAvailability(pairing: Pairing) {
    return this.db.transaction((c) =>
      appendWorkbenchChange(c, pairing.binding.workspaceId, { kind: 'nodeAvailabilityChanged' }),
    )
  }
  async dispatch(nodeId: string, id: string) {
    const pairing = await this.registry.active(nodeId)
    if (pairing) await this.deliver(pairing, id)
  }
  private socketFor(id: string) {
    const socket = this.connected.get(id)
    return socket?.readyState === WebSocket.OPEN ? socket : undefined
  }
  currentComponentReport(id: string, observation: string) {
    const socket = this.socketFor(id)
    return !!socket && this.componentReports.get(socket) === observation
  }
  private async deliver(pairing: Pairing, id: string, known = false) {
    const socket = this.socketFor(pairing.binding.nodeId)
    if (!socket) return
    const frame = await this.executions.dispatch(pairing.binding, id, known, {
      continuation:
        !pairing.binding.teamId &&
        (this.protocolVersions.get(socket) ?? 0) >= manualContinuationProtocolVersion,
      operations: this.toolsEnabled.has(socket),
      teamWork: this.workers.has(socket),
      assistantReports: this.assistantReports.has(socket),
      teamActions: this.teamActions.has(socket),
      mcpActions: this.mcpActions.has(socket),
      personalModels: this.personalModels.has(socket),
      composerCommands: this.composerCommandSockets.has(socket),
      assistantCreator: this.creatorSockets.has(socket),
      ...this.modelCapabilities(pairing.binding.nodeId),
      executionTeam: this.executionTeams.has(socket),
      toolActivity: (this.protocolVersions.get(socket) ?? 0) >= toolActivityProtocolVersion,
      savedMaterial: (this.protocolVersions.get(socket) ?? 0) >= savedMaterialProtocolVersion,
      projectReceipts:
        (this.protocolVersions.get(socket) ?? 0) >= projectDialogReceiptProtocolVersion,
      privateCapabilities:
        (this.protocolVersions.get(socket) ?? 0) >= privateCapabilitiesProtocolVersion,
      replyWorkingFiles: this.replyWorkingFiles.has(socket),
      turnReview: this.turnReviews.supported(socket),
      workspace: this.directories.supported(socket),
      questions: this.questions.has(socket),
      questionModels: this.questionModels.has(socket),
      employeeDialogues: this.employeeDialogues.has(socket),
      conversationAttachments: this.conversationAttachments.has(socket),
    })
    if (frame && socket === this.socketFor(pairing.binding.nodeId))
      socket.send(encodeControl(frame))
  }
  private async incoming(pairing: Pairing, frame: ControlFrame, socket: WebSocket) {
    const b = pairing.binding
    if (frame.type === 'desktopHostOnline') {
      if (b.teamId || this.desktopSessions.get(socket) !== null)
        throw new ControlError('desktop_not_negotiated')
      this.desktopSessions.set(socket, frame)
      return
    }
    if (frame.type === 'catalogProgress') {
      void this.localMcpCatalogs.progress(socket, frame)
      return
    }
    if (frame.type === 'skillAuthorityQuery') {
      void this.skillAuthority
        .receive(socket, b, frame, () => socket === this.socketFor(b.nodeId))
        .catch(() => socket.close(1008, 'skill_authority_unavailable'))
      return
    }
    if (frame.type === 'mcpInventoryReady') {
      // A partial or stale report leaves the last complete catalog intact. The check expires in the business store.
      void this.listeningInventories.receive(socket, frame).catch(() => {})
      return
    }
    if (frame.type === 'collectionResultReady') {
      void this.listeningCollections.receive(socket, frame).catch(() => {})
      return
    }
    if (
      (frame.type === 'mcpCheckInputRequest' &&
        !this.listeningInventories.expects(socket, frame.checkId)) ||
      (frame.type === 'collectionInputRequest' &&
        !this.listeningCollections.expects(socket, frame.jobId, frame.token))
    ) {
      socket.send(encodeControl({ type: 'privateInputUnavailable', ticket: frame.ticket }))
      return
    }
    if (
      frame.type === 'privateInputRequest' ||
      frame.type === 'operationInputRequest' ||
      frame.type === 'dialogueMaterialRequest' ||
      frame.type === 'dialogueMilestoneRequest' ||
      frame.type === 'workMaterialRequest' ||
      frame.type === 'taskToolRequest' ||
      frame.type === 'collectionInputRequest' ||
      frame.type === 'mcpCheckInputRequest'
    ) {
      void this.privateInputs
        .receive(socket, frame)
        .catch(() => socket.close(1008, 'private_input_not_negotiated'))
      return
    }
    if (frame.type === 'filePartRequest') {
      void this.reverseParts
        .receive(socket, frame)
        .catch(() => socket.close(1008, 'file_parts_not_negotiated'))
      return
    }
    if (frame.type === 'turnReviewReply') {
      if (!this.turnReviews.supported(socket)) throw new ControlError('turn_review_not_negotiated')
      this.turnReviews.receive(socket, frame)
      return
    }
    if (frame.type === 'contextReadReply') {
      if (!this.contextReads.supported(socket)) throw new ControlError('context_not_negotiated')
      this.contextReads.receive(socket, frame)
      return
    }
    if (frame.type === 'shellDetailReply') {
      if (!this.shellReads.supported(socket)) throw new ControlError('shell_detail_not_negotiated')
      this.shellReads.receive(socket, frame)
      return
    }
    if (frame.type === 'continuationResponse') {
      if (!this.continuationReads.supported(socket))
        throw new ControlError('continuation_not_negotiated')
      this.continuationReads.receive(socket, frame)
      return
    }
    if (frame.type === 'pluginInventoryReply') {
      if (!this.pluginReads.supported(socket))
        throw new ControlError('plugin_inventory_not_negotiated')
      this.pluginReads.receive(socket, frame)
      return
    }
    if (frame.type === 'presetDocumentResponse') {
      if (!this.presetReads.supported(socket))
        throw new ControlError('preset_document_not_negotiated')
      this.presetReads.receive(socket, frame)
      return
    }
    if (frame.type === 'localModelResponse') {
      if (!this.localModelQueries.supported(socket))
        throw new ControlError('model_inventory_not_negotiated')
      this.localModelQueries.receive(socket, frame)
      return
    }
    if (frame.type === 'skillHostStatus') {
      if (!this.skillHostReads.supported(socket))
        throw new ControlError('skill_host_status_not_negotiated')
      this.skillHostReads.receive(socket, frame)
      return
    }
    if (frame.type === 'componentReport') {
      if (!this.componentReports.has(socket)) throw new ControlError('components_not_negotiated')
      if (this.componentReports.get(socket)) throw new ControlError('components_already_reported')
      const observation = randomUUID()
      this.componentReports.set(socket, observation)
      await recordComponents(
        this.db,
        b,
        observation,
        frame.components,
        () => this.socketFor(b.nodeId) === socket,
      )
      return
    }
    if (frame.type === 'speechReply') {
      void this.speech.receive(socket, frame)
      return
    }
    if (frame.type === 'terminalListening') {
      this.terminals.listening(socket, frame.ticket)
      return
    }
    if (frame.type === 'terminalQuoteResult') {
      this.terminals.quoted(socket, frame)
      return
    }
    if (frame.type === 'workingFileStatus') {
      void this.workingFiles.status(socket, frame)
      return
    }
    if (frame.type === 'workspaceOnline' || frame.type === 'directoryResult') {
      if (!this.directories.supported(socket)) throw new ControlError('workspace_not_negotiated')
      if (frame.type === 'directoryResult') this.directories.receive(socket, frame)
      else
        await this.db.transaction(async (client) => {
          const changed = await client.query(
            'UPDATE node_bindings SET profile=$2 WHERE node_id=$1 AND revoked_at IS NULL AND profile IS DISTINCT FROM $2::jsonb',
            [b.nodeId, frame.profile],
          )
          if (changed.rowCount)
            await appendWorkbenchChange(client, b.workspaceId, { kind: 'nodeAvailabilityChanged' })
        })
    } else if (frame.type === 'fileProblem') {
      await this.executions.transferProblem(b, frame)
    } else if (frame.type === 'fileOffer' || frame.type === 'fileRead') {
      try {
        const grant =
          frame.type === 'fileOffer'
            ? await this.files.offer(b, frame)
            : await this.files.readGrant(b, frame.executionId, frame.file)
        this.socketFor(b.nodeId)?.send(encodeControl(grant))
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        const problem = {
          type: 'fileProblem' as const,
          executionId: frame.executionId,
          fileId: frame.file.id,
          reason: error.status === 429 ? ('file_quota' as const) : ('file_rejected' as const),
        }
        this.socketFor(b.nodeId)?.send(encodeControl(problem))
        await this.executions.transferProblem(b, problem)
      }
    } else if (frame.type === 'operationCheck') {
      const socket = this.socketFor(b.nodeId)
      if (!socket) throw new ControlError('tool_capability_required')
      const permit = await authorizeOperation(this.db, this.files, b, frame, {
        direct: this.toolsEnabled.has(socket),
        team: this.teamActions.has(socket),
        mcp: this.mcpActions.has(socket),
      })
      if (socket === this.socketFor(b.nodeId)) socket.send(encodeControl(permit))
    } else if (frame.type === 'event') {
      try {
        const through = await this.executions.record(
          b,
          frame,
          this.protocolVersions.get(socket) ?? 0,
        )
        this.socketFor(b.nodeId)?.send(
          encodeControl({ type: 'received', executionId: frame.executionId, through }),
        )
      } catch (error) {
        if (
          !(error instanceof HttpError) ||
          (frame.data.kind !== 'fileRef' && frame.data.kind !== 'outputCommitted')
        )
          throw error
        const problem = {
          type: 'fileProblem' as const,
          executionId: frame.executionId,
          fileId: frame.data.file.id,
          reason: 'file_unavailable' as const,
        }
        this.socketFor(b.nodeId)?.send(encodeControl(problem))
        await this.executions.transferProblem(b, problem)
      }
    } else if (frame.type === 'messageDelta') await this.executions.delta(b, frame)
    else if (frame.type === 'ack') await this.executions.ack(b, frame)
    else if (frame.type === 'snapshot') {
      if (await this.executions.snapshot(b, frame))
        await this.deliver(pairing, frame.executionId, true)
    } else throw new ControlError('unexpected_node_message')
  }
}
declare module 'cordis' {
  interface Context {
    nodes: NodeGateway
  }
}
export const nodesPlugin = {
  inject: ['database', 'identity', 'http', 'executions', 'files'],
  apply(ctx: Context, options: { key: KeyObject }) {
    const nodes = new NodeGateway(ctx, options.key)
    ctx.set('nodes', nodes)
    ctx.on('team-purged', (ids) => {
      for (const id of ids) nodes.disconnect(id)
    })
    personalEnrollmentRoutes(ctx, nodes.registry)
    mountDesktopOpen(ctx, nodes, options.key)
    ctx.http.route(
      ctx,
      'GET',
      '/api/teams/:team/skill-host/status',
      async ({ request, params, url, response }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'workspace_owner_required')
        response.setHeader('cache-control', 'no-store')
        return nodes.inspectSkillHost(
          owner,
          params.team!,
          url.searchParams.get('node'),
          url.searchParams.get('revision'),
        )
      },
    )
    ctx.http.route(ctx, 'GET', '/node/voice/:id', ({ request, response, params }) =>
      nodes.speech.download(params.id!, request, response),
    )
    ctx.http.route(ctx, 'PUT', '/api/nodes/:id/connection', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        body = await jsonBody(request)
      if (
        Object.keys(body).length !== 1 ||
        !(typeof body.endpoint === 'string' || body.endpoint === null)
      )
        throw new HttpError(422, 'invalid_node_endpoint')
      return nodes.outgoing.set(owner, params.id!, body.endpoint)
    })
    ctx.http.route(ctx, 'PUT', '/node/working-files/:id', async ({ request, params }) => {
      await nodes.workingFiles.upload(params.id!, request)
      return { received: true }
    })
    ctx.http.route(ctx, 'POST', '/api/nodes', async ({ request }) =>
      nodes.registry.register(await ctx.identity.require(request), await jsonBody(request)),
    )
    ctx.http.route(ctx, 'GET', '/api/nodes', async ({ request }) => ({
      nodes: (await nodes.registry.list(await ctx.identity.require(request))).map((row) => ({
        ...row,
        online: nodes.online(row.nodeId),
      })),
    }))
    ctx.http.route(ctx, 'DELETE', '/api/nodes/:id', async ({ request, params }) => {
      await nodes.registry.revoke(await ctx.identity.require(request), params.id!)
      nodes.disconnect(params.id!)
      return { revoked: true }
    })
    ctx.http.route(ctx, 'GET', '/executions/:id', async ({ request, params }) => {
      const run = await ctx.executions.get(await ctx.identity.require(request), params.id!)
      return { ...run, online: nodes.online(run.nodeId) }
    })
  },
}
export { publishDefaultPairing } from './deployment-enrollment.ts'
