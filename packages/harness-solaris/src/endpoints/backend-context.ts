import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  ArtifactAvailabilityService,
  ArtifactFeedbackService,
  ArtifactRevisionRequestService,
  ArtifactService,
  BusinessChangeSetService,
  BusinessConfigurationDraftService,
  BusinessConfigurationPageService,
  BusinessConfigurationPreviewService,
  BusinessConfigurationService,
  BusinessConfigurationStore,
  BusinessConversationBindingService,
  BusinessDashboardResourceService,
  BusinessDashboardService,
  BusinessDataService,
  BusinessDefinitionPreviewService,
  BusinessDefinitionSourceReader,
  BusinessLedgerService,
  BusinessLocalDefinitionService,
  BusinessObjectWorkLinkService,
  BusinessRecordService,
  BusinessResponsibilityService,
  BusinessRuntimeService,
  BusinessScopeService,
  BusinessSnapshotReferenceService,
  BusinessSpaceService,
  BusinessSyncRuleService,
  BusinessTaskService,
  BusinessWarehouseService,
  BusinessWidgetService,
  CollaborationService,
  ConversationBudgetSettingsService,
  ConversationService,
  ConversationWorkService,
  CopyService,
  EmployeeKnowledgeService,
  FileConversationRepository,
  FileCopyRepository,
  GroupAgentGrantService,
  GroupReactionService,
  GroupRoutingDecisionService,
  GroupRoutingStatusService,
  GroupTaskService,
  GroupWorkLinkService,
  HandoffService,
  IndustryDataSourceService,
  IndustryDataSourceSource,
  IndustryExecutionToolService,
  IndustryExecutionToolSource,
  IndustryKnowledgeService,
  IndustryLoadService,
  IndustryMcpConnectionService,
  IndustryMcpConnectionSource,
  IndustryPlanService,
  IndustryPlanSource,
  IndustryRoleService,
  IndustryRoleSource,
  IndustryTaskService,
  IndustryWorkSource,
  KnowledgeCopyService,
  LocalKnowledgeCopyService,
  MarketContentStore,
  ObjectConversationService,
  OfficialCatalogService,
  PageCreateDraftService,
  PendingRequestService,
  PlanOccurrenceService,
  PlanService,
  ProjectContextService,
  ProjectPersonalMemoryService,
  ProjectService,
  RoleDailyLogService,
  RoleDelegationService,
  RoleLifecycleService,
  RoleMemoryService,
  RoleService,
  RoleToolGrantService,
  SkillSelectionService,
  TaskAttentionService,
  TaskMaterialService,
  TaskRunFlowService,
  TaskRunInteractionService,
  TaskRunService,
  TaskRunSubagentService,
  TaskService,
  TaskTransitions,
  TwinExecutionConsentService,
  WebAccessPolicyService,
  WorkAttentionService,
  WorkBudgetService,
  WorkControlService,
  WorkProgressService,
  createIndustryLoadSource,
  initializeTeloaDatabase,
  openResourceDatabase,
  taskArtifactSessions,
  taskArtifactSource,
} from '@teloa/backend'
import { WorkError } from '@teloa/contract'

export type BackendResourceDatabase = Awaited<ReturnType<typeof openResourceDatabase>>
export type BackendPool = BackendResourceDatabase['pool']

export type BackendIdentityClock = Readonly<{
  id: () => string
  now: () => string
}>

export type TeloaBackendContext = Readonly<{
  ownerId: string
  runtimeRoot: string
  pool: BackendPool
  dispatchLocks: BackendPool
  identity: BackendIdentityClock
  resources: BackendResourceDatabase
  pendingRequests: PendingRequestService
  roles: RoleService
  roleLifecycle: RoleLifecycleService
  roleMemory: RoleMemoryService
  roleDailyLogs: RoleDailyLogService
  roleDelegations: RoleDelegationService
  roleToolGrants: RoleToolGrantService
  employeeKnowledge: EmployeeKnowledgeService
  twinConsents: TwinExecutionConsentService
  tasks: TaskService
  taskTransitions: TaskTransitions
  taskMaterials: TaskMaterialService
  taskRuns: TaskRunService
  taskRunFlows: TaskRunFlowService
  taskRunSubagents: TaskRunSubagentService
  taskRunInteractions: TaskRunInteractionService
  taskAttention: TaskAttentionService
  workAttention: WorkAttentionService
  workControls: WorkControlService
  workProgress: WorkProgressService
  workBudgets: WorkBudgetService
  handoffs: HandoffService
  objectConversations: ObjectConversationService
  artifacts: ArtifactService
  artifactFeedback: ArtifactFeedbackService
  artifactRevisions: ArtifactRevisionRequestService
  artifactAvailability: ArtifactAvailabilityService
  plans: PlanService
  planOccurrences: PlanOccurrenceService
  groups: CollaborationService
  groupWorkLinks: GroupWorkLinkService
  groupReactions: GroupReactionService
  groupAgentGrants: GroupAgentGrantService
  groupTasks: GroupTaskService
  groupRoutingDecisions: GroupRoutingDecisionService
  groupRoutingStatus: GroupRoutingStatusService
  projects: ProjectService
  projectContext: ProjectContextService
  projectMemory: ProjectPersonalMemoryService
  knowledgeCopies: KnowledgeCopyService
  localKnowledgeCopies: LocalKnowledgeCopyService
  market: MarketContentStore
  officialCatalog: OfficialCatalogService
  industryLoads: IndustryLoadService
  industryKnowledge: IndustryKnowledgeService
  industryRoles: IndustryRoleService
  industryTasks: IndustryTaskService
  industryPlans: IndustryPlanService
  industryDataSources: IndustryDataSourceService
  industryExecutionTools: IndustryExecutionToolService
  industryMcpConnections: IndustryMcpConnectionService
  skillSelections: SkillSelectionService
  businessSpaces: BusinessSpaceService
  businessScopes: BusinessScopeService
  businessConfigurations: BusinessConfigurationStore
  businessDrafts: BusinessConfigurationDraftService
  businessDefinitions: BusinessDefinitionSourceReader
  businessPreview: BusinessConfigurationPreviewService
  businessRuntime: BusinessRuntimeService
  businessConfigService: BusinessConfigurationService
  businessPages: BusinessConfigurationPageService
  businessWarehouse: BusinessWarehouseService
  businessSnapshotRefs: BusinessSnapshotReferenceService
  businessRecords: BusinessRecordService
  businessDashboardResources: BusinessDashboardResourceService
  businessLocalDefinitions: BusinessLocalDefinitionService
  businessDefinitionPreview: BusinessDefinitionPreviewService
  businessLedger: BusinessLedgerService
  businessWidgets: BusinessWidgetService
  businessDashboards: BusinessDashboardService
  businessData: BusinessDataService
  businessSyncRules: BusinessSyncRuleService
  businessTasks: BusinessTaskService
  businessWorkLinks: BusinessObjectWorkLinkService
  businessChanges: BusinessChangeSetService
  businessResponsibilities: BusinessResponsibilityService
  businessConversations: BusinessConversationBindingService
  pageCreateDrafts: PageCreateDraftService
  webAccess: WebAccessPolicyService
  conversations: ConversationService
  conversationWork: ConversationWorkService
  conversationBudgets: ConversationBudgetSettingsService
  copies: CopyService
  listBusinessScopeIds(owner?: string): Promise<string[]>
  close(): Promise<void>
}>

export type OpenBackendContextOptions = Readonly<{
  databaseConfigPath: string
  runtimeRoot: string
  ownerId?: string
  deployment?: string
  businessSqlSecretPath?: string
  ensureSolarisSession?: (sessionId: string) => Promise<string>
  inspectSolarisSession?: (sessionId: string) => Promise<void>
  forkSolarisSession?: (sourceSessionId: string, newSessionId?: string) => Promise<string>
}>

export async function openTeloaBackendContext(
  options: OpenBackendContextOptions,
): Promise<TeloaBackendContext> {
  const ownerId = options.ownerId ?? 'local:teloa-owner'
  const identity: BackendIdentityClock = {
    id: () => randomUUID(),
    now: () => new Date().toISOString(),
  }

  const resources = await openResourceDatabase(options.databaseConfigPath, identity, {
    deployment: options.deployment ?? process.env.TELOA_DEPLOYMENT,
  })
  const { pool, dispatchLocks } = resources

  try {
    await initializeTeloaDatabase(pool, {
      ...(options.businessSqlSecretPath !== undefined
        ? { businessSqlSecretPath: options.businessSqlSecretPath }
        : {}),
    })
  } catch (error) {
    await resources.close()
    throw error
  }

  const pendingRequests = new PendingRequestService(pool)
  const market = new MarketContentStore(pool, identity)
  const industryLoadSource = createIndustryLoadSource(market)
  const industryLoads = new IndustryLoadService(pool, identity, industryLoadSource)
  const plans = new PlanService(pool, identity, market)
  const roles = new RoleService(pool, identity, { plans })
  await roles.ensurePersonalTwin(ownerId).catch(() => {})

  const conversations = new ConversationService(
    new FileConversationRepository(join(options.runtimeRoot, 'conversations.json')),
    {
      create: async sessionId =>
        options.ensureSolarisSession ? options.ensureSolarisSession(sessionId) : sessionId,
      inspect: async sessionId => {
        if (options.inspectSolarisSession) await options.inspectSolarisSession(sessionId)
      },
    },
    { id: identity.id, now: identity.now },
  )

  const copies = new CopyService(
    new FileCopyRepository(join(options.runtimeRoot, 'copies.json')),
    {
      inspect: async (sessionId: string) => {
        if (options.inspectSolarisSession) await options.inspectSolarisSession(sessionId)
      },
      fork: async (sourceSessionId: string) => {
        const nextId = options.forkSolarisSession
          ? await options.forkSolarisSession(sourceSessionId)
          : randomUUID()
        return { sessionId: nextId }
      },
    } as any,
    { now: identity.now },
    async () => {},
  )

  const conversationWork = new ConversationWorkService(
    pool,
    identity.now,
    async (actor, sessionId) => {
      const conv = await conversations.bySession(actor, sessionId)
      return {
        ownerId: conv.ownerId,
        sessionId: conv.sessionId,
        status: conv.status,
        submitted: false,
      }
    },
  )
  const conversationBudgets = new ConversationBudgetSettingsService(
    pool,
    identity.now,
    async () => {},
  )

  const roleLifecycle = new RoleLifecycleService(pool, identity)
  const roleMemory = new RoleMemoryService(pool, identity)
  const roleDailyLogs = new RoleDailyLogService(pool, identity, roleMemory)
  const roleDelegations = new RoleDelegationService(pool, identity)
  const roleToolGrants = new RoleToolGrantService(pool, identity.now, async () => {})
  const employeeKnowledge = new EmployeeKnowledgeService(
    pool,
    resources.knowledge,
    resources.service,
    identity,
  )
  const twinConsents = new TwinExecutionConsentService(pool, identity)

  const tasks = new TaskService(pool, identity)
  const taskTransitions = new TaskTransitions(pool, identity)
  const taskMaterials = new TaskMaterialService(pool, identity)
  const taskRuns = new TaskRunService(pool, identity, (actor, sessionId) =>
    conversations.snapshotBySession(actor, sessionId),
  )
  const taskRunFlows = new TaskRunFlowService(pool, identity)
  const taskRunSubagents = new TaskRunSubagentService(pool, identity)
  const taskRunInteractions = new TaskRunInteractionService(taskRuns, async () => {})
  const taskAttention = new TaskAttentionService(pool)

  const workControls = new WorkControlService(pool, identity, {})
  const workProgress = new WorkProgressService(pool, identity)
  const workBudgets = new WorkBudgetService(pool, identity)
  const handoffs = new HandoffService(pool, identity)
  const objectConversations = new ObjectConversationService(
    pool,
    async (actor, sessionId) => conversations.bySession(actor, sessionId),
    identity.now,
  )

  const artifacts = new ArtifactService(pool, identity, async (who, expected, db) => ({
    source: await taskArtifactSource(db, who, expected.id, true),
    sessionIds: await taskArtifactSessions(db, who, expected.id, true),
  }))
  const artifactFeedback = new ArtifactFeedbackService(pool, identity)
  const artifactRevisions = new ArtifactRevisionRequestService(pool, identity.now)
  const artifactAvailability = new ArtifactAvailabilityService(pool, identity.now)

  const planOccurrences = new PlanOccurrenceService(pool, identity)
  const groups = new CollaborationService(pool, identity)
  const groupWorkLinks = new GroupWorkLinkService(pool, identity)
  const groupReactions = new GroupReactionService(pool, identity)
  const groupAgentGrants = new GroupAgentGrantService(pool, identity.now)
  const groupTasks = new GroupTaskService(pool, identity, tasks)
  const groupRoutingDecisions = new GroupRoutingDecisionService(pool, identity)
  const groupRoutingStatus = new GroupRoutingStatusService(pool)

  const projects = new ProjectService(pool, identity)
  const projectContext = new ProjectContextService(pool, identity)
  const projectMemory = new ProjectPersonalMemoryService(pool, identity)

  const knowledgeCopies = new KnowledgeCopyService(
    pool,
    resources.knowledge,
    resources.service,
    resources.sources as any,
  )
  const localKnowledgeCopies = new LocalKnowledgeCopyService(
    pool,
    resources.knowledge,
    resources.service,
    resources.sources,
  )

  const officialCatalog = new OfficialCatalogService(market)

  // ---- Industry Services ----
  const industryKnowledge = new IndustryKnowledgeService(
    pool,
    identity,
    industryLoads,
    resources.sources,
    resources.service,
  )
  const industryRoles = new IndustryRoleService(
    pool,
    identity,
    industryLoads,
    new IndustryRoleSource(market, industryLoads),
    industryKnowledge,
    roles,
  )
  const industryWorkSource = new IndustryWorkSource(market, industryLoads)
  const industryTasks = new IndustryTaskService(
    pool,
    identity,
    industryWorkSource,
    tasks,
  )
  const industryPlans = new IndustryPlanService(
    pool,
    identity,
    new IndustryPlanSource(market, industryLoads, industryWorkSource),
    plans,
  )
  const industryDataSources = new IndustryDataSourceService(
    pool,
    identity,
    industryLoads,
    new IndustryDataSourceSource(market, industryLoads),
    { probe: async () => ({ ready: true }) } as any,
  )
  const industryExecutionTools = new IndustryExecutionToolService(
    pool,
    identity,
    industryLoads,
    new IndustryExecutionToolSource(market, industryLoads),
    { probe: async () => ({ ready: true }) } as any,
  )
  const industryMcpConnections = new IndustryMcpConnectionService(
    pool,
    identity,
    industryLoads,
    new IndustryMcpConnectionSource(market, industryLoads),
    { probe: async () => ({ ready: true }) } as any,
  )

  const skillSelections = new SkillSelectionService(pool, identity)

  // ---- Business Studio Services ----
  const businessSpaces = new BusinessSpaceService(pool, identity, plans)
  const businessScopes = new BusinessScopeService(pool)
  const businessConfigurations = new BusinessConfigurationStore(pool)
  const businessDrafts = new BusinessConfigurationDraftService(pool, identity)
  const businessLocalDefinitions = new BusinessLocalDefinitionService(pool, identity)
  const businessDefinitions = new BusinessDefinitionSourceReader(
    market,
    industryLoads,
    { activeSourceIds: async () => [] } as any,
    businessLocalDefinitions,
    businessConfigurations,
  )
  const businessPreview = new BusinessConfigurationPreviewService(
    pool,
    businessDrafts,
    businessDefinitions,
    identity,
  )
  const businessRuntime = new BusinessRuntimeService(pool, identity)
  const businessConfigService = new BusinessConfigurationService(pool, identity, {
    drafts: businessDrafts,
    store: businessConfigurations,
    definitions: businessDefinitions,
    runtime: businessRuntime,
    spaces: businessSpaces,
  })
  const sqlUnavailable = async () => {
    throw new WorkError('teloa/unavailable', '业务 SQL 只读执行器尚未初始化。')
  }
  const businessPages = new BusinessConfigurationPageService(pool, identity, {
    drafts: businessDrafts,
    store: businessConfigurations,
    definitions: businessDefinitions,
    executor: { schema: 'public', execute: sqlUnavailable },
  })
  const businessWarehouse = new BusinessWarehouseService(pool, identity)
  const businessSnapshotRefs = new BusinessSnapshotReferenceService(pool, identity)
  const businessRecords = new BusinessRecordService(pool, identity, {
    definitions: businessDefinitions,
    warehouse: businessWarehouse,
    references: businessSnapshotRefs,
  })
  const businessDashboardResources = new BusinessDashboardResourceService(pool, {
    market,
    configuration: businessConfigService,
    preview: businessPreview,
    pages: businessPages,
    drafts: businessDrafts,
  })
  const businessLedger = new BusinessLedgerService(pool, identity, businessDefinitions)
  const businessDefinitionPreview = new BusinessDefinitionPreviewService(
    pool,
    identity,
    businessLocalDefinitions,
    businessDefinitions,
    businessLedger,
  )
  const businessWidgets = new BusinessWidgetService(
    pool,
    identity,
    { schema: 'public', execute: sqlUnavailable },
    businessLedger,
  )
  const businessDashboards = new BusinessDashboardService(
    pool,
    identity,
    businessDefinitions,
    businessWidgets,
  )
  const businessData = new BusinessDataService(pool, {
    id: 'solaris-business-source',
    scopes: ['solaris-default'],
    query: async () => ({ items: [], nextCursor: null }),
  } as any)
  const businessSyncRules = new BusinessSyncRuleService(pool, identity, async () => {
    throw new WorkError('teloa/not-found', '未找到同步映射配置。')
  })
  const businessTasks = new BusinessTaskService(pool, identity, tasks)
  const businessWorkLinks = new BusinessObjectWorkLinkService(pool, identity, {
    authorizeSession: async () => {},
  })
  const businessChanges = new BusinessChangeSetService(pool, identity, businessRecords)
  const businessResponsibilities = new BusinessResponsibilityService(pool)
  const businessConversations = new BusinessConversationBindingService(pool, identity, {
    drafts: businessDrafts,
    conversations,
    contexts: conversationWork,
  })
  const pageCreateDrafts = new PageCreateDraftService(pool, identity, {})

  const listBusinessScopeIds = async (who = ownerId): Promise<string[]> => {
    const labels = await businessScopes.list(who)
    return labels.map(row => row.scope).filter(scope => scope !== 'general')
  }

  const workAttention = new WorkAttentionService({
    scopes: async (who, input) => {
      const all = await listBusinessScopeIds(who)
      const filtered = input.scope ? all.filter(s => s === input.scope) : all
      return { scopeIds: filtered, truncated: false }
    },
    tasks: {
      list: (who, input) => taskAttention.list(who, input),
    },
    changeSets: {
      listPage: (actor, input) => businessChanges.listPage(actor, input),
    },
    sync: {
      status: async () => [],
    },
    drafts: {
      pendingForAttention: actor => pageCreateDrafts.pendingForAttention(actor),
    },
  })

  const webAccess = new WebAccessPolicyService(pool, identity.now)

  return {
    ownerId,
    runtimeRoot: options.runtimeRoot,
    pool,
    dispatchLocks,
    identity,
    resources,
    pendingRequests,
    roles,
    roleLifecycle,
    roleMemory,
    roleDailyLogs,
    roleDelegations,
    roleToolGrants,
    employeeKnowledge,
    twinConsents,
    tasks,
    taskTransitions,
    taskMaterials,
    taskRuns,
    taskRunFlows,
    taskRunSubagents,
    taskRunInteractions,
    taskAttention,
    workAttention,
    workControls,
    workProgress,
    workBudgets,
    handoffs,
    objectConversations,
    artifacts,
    artifactFeedback,
    artifactRevisions,
    artifactAvailability,
    plans,
    planOccurrences,
    groups,
    groupWorkLinks,
    groupReactions,
    groupAgentGrants,
    groupTasks,
    groupRoutingDecisions,
    groupRoutingStatus,
    projects,
    projectContext,
    projectMemory,
    knowledgeCopies,
    localKnowledgeCopies,
    market,
    officialCatalog,
    industryLoads,
    industryKnowledge,
    industryRoles,
    industryTasks,
    industryPlans,
    industryDataSources,
    industryExecutionTools,
    industryMcpConnections,
    skillSelections,
    businessSpaces,
    businessScopes,
    businessConfigurations,
    businessDrafts,
    businessDefinitions,
    businessPreview,
    businessRuntime,
    businessConfigService,
    businessPages,
    businessWarehouse,
    businessSnapshotRefs,
    businessRecords,
    businessDashboardResources,
    businessLocalDefinitions,
    businessDefinitionPreview,
    businessLedger,
    businessWidgets,
    businessDashboards,
    businessData,
    businessSyncRules,
    businessTasks,
    businessWorkLinks,
    businessChanges,
    businessResponsibilities,
    businessConversations,
    pageCreateDrafts,
    webAccess,
    conversations,
    conversationWork,
    conversationBudgets,
    copies,
    listBusinessScopeIds,
    close: () => resources.close(),
  }
}
