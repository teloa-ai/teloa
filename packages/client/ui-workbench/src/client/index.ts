import {applicationTargetSource} from './application-target-source.js'
import {createApplicationAdoptionApi} from './application-adoption-api.js'
import {createKnowledgeAdoptionApi} from './knowledge-adoption-api.js'
import {createTeamConfigurationRestoreApi} from './team-configuration-restore-api.js'
import {createTeamWorkResumeApi} from './team-work-resume-api.js'
import {createTeamPurgeImpactApi} from './team-purge-impact-api.js'
import {createTeamConfigurationApi} from './team-configuration-api.js'
import {ApplicationAccessProvider} from './ApplicationAccessPanel.js'
import {createApplicationAccessApi} from './application-access-api.js'
import './browser-crypto-compat.js'
import {createMarketModuleCatalogApi} from './market-module-catalog-api.js'
import {MarketModuleCatalogProvider} from './market-module-catalog-context.js'
import {installDesktopAppVisibility} from './desktop-app-visibility.js'
import {BusinessBuilderPreviewMessage} from './BusinessBuilderPreviewMessage.js'
import {employeeMentionSource,employeeMentionCandidates} from './employee-mention-source.js'
import {employeeMentionTextRule} from './employee-mention-text.js'
import {EmployeeMentionReference} from './EmployeeMentionReference.js'
import {createSessionDiagnosticDownloader} from './session-diagnostic-download.js'
import {createAssistantCompanionActivity} from './assistant-companion-activity.js'
import {createAssistantMiniChat} from './assistant-mini-chat.js'
import {createConversationPlanDirectory} from './conversation-plans.js'
import {ConversationPlanCard,ConversationPlanTurnCards} from './ConversationPlanCard.js'
import {ConversationObjectToolCard,ConversationObjectTurnCards} from './ConversationObjectCard.js'
import {conversationObjectToolNames} from './conversation-object-receipts.js'
import {createEmployeeVoiceApi} from './employee-voice-api.js'
import {createWorkControlApi} from './work-control-api.js'
import {MiniMaxVoiceSettings} from './MiniMaxVoiceSettings.js'
import {createVoiceServiceApi} from './voice-service-api.js'
import {createHardwareDevicesApi} from './hardware-devices-api.js'
import {HardwareDevicesSettings} from './HardwareDevicesSettings.js'
import {hardwareDevicesCopy} from './hardware-devices-copy.js'
import {personalProfile} from './personal-profile.js'
import {voiceServiceCopy} from './voice-service-copy.js'
import {createDashboardMarketJournal} from './business-dashboard-market-journal.js'
import {createBusinessDashboardResourceApi} from './business-dashboard-resource-api.js'
import {insertBusinessRecordInput} from './business-record-input.js'
import {businessRecordReferenceSource} from './business-record-reference-source.js'
import type {BusinessObjectReference} from '@teloa/contract'
import {BusinessBuilderController,readBuilderSwitchSnapshot,watchBusinessBuilderRevisions} from './business-builder-controller.js'
import {retainNativeInputs} from './native-input-retention.js'
import {createDraftAttachmentStore} from './draft-attachment-store.js'
import {DraftAttachmentReview} from './DraftAttachmentReview.js'
import {persistNativeDraftAttachments,createDraftAttachmentReviews} from './native-draft-attachments.js'
import {createSessionContinuation} from './session-continuation.js'
import {SessionContinuationButton} from './SessionContinuationButton.js'
import {draftContinuityCopy} from './draft-continuity-copy.js'
import {createBusinessBuilderApi} from './business-builder-api.js'
import {createBusinessResponsibilityApi} from './business-responsibility-api.js'
import {createBusinessTaskListApi} from './business-task-list-api.js'
import {createBusinessSetupReader,createGenerationGuardedCall} from './business-setup-navigation.js'
import {createManagedMcpConnectionApi} from './mcp-connections-api.js'
import {createBusinessRecordApi} from './business-record-api.js'
import {checkBusinessBuilderSwitch,switchDecision} from './business-builder-flow.js'
import {createBusinessImportFlowFactory} from './business-import-integration.js'
import {createLocalRetrievalApi} from './local-retrieval-api.js'
import {RetrievalCitationTab,RetrievalSourceLinks,retrievalCitationTabDefinition} from './RetrievalCitation.js'
import {readRetrievalSourceAddress,resolveRetrievalCitation,retrievalCitationTabId,type RetrievalCitationPort} from './retrieval-citations.js'
import {createLocalModelsApi,createLocalModelsFocus} from './local-models-api.js'
import {HomeWorkRequestCard} from './HomeWorkRequestCard.js'
import {HomeWorkRequestsDock} from './HomeWorkRequestsDock.js'
import {HomeSubmissionJournal,isDeterministicPromptRejection,type HomeSubmissionMonitor} from './home-native-submission.js'
import {HomeSubmissionNotice} from './HomeSubmissionNotice.js'
import {TaskCreationNotice} from './TaskCreationNotice.js'
import {taskCreationEventSource} from './task-creation-receipt.js'
import {homeNativeCopy} from './home-native-copy.js'
import type {AssistantVoiceDraft} from './AssistantVoiceMessage.js'
import {insertHomeCapabilities,insertAssistantVoiceDraft} from './home-native-capabilities.js'
import type {CapabilitySelection} from './Capabilities.js'
import {HomeNativeConversation} from './HomeNativeConversation.js'
import {HomeComposerContext} from './HomeComposerContext.js'
import {NativeComposerMenuViewport} from './NativeComposerMenuViewport.js'
import {HomeNativeController,createHomeContextApi,homeNativeAdoptionRequestId} from './home-native-controller.js'
import {readHomeNativeBlank} from './home-native-readiness.js'
import {createInitialNativeSessionCoordinator} from './initial-native-session.js'
import {SessionBrowserStopNotice} from './SessionBrowserStopNotice.js'
import {createSessionBrowserStopReader,sessionBrowserStopBindingReady} from './session-browser-stop.js'
import {createRuntimeSettingsSurface} from './runtime-settings-surface.js'
import {createSettingsNavigation} from './settings-navigation.js'
import {createWorkbenchLayout} from './workbench-layout.js'
import {createRuntimeExtensionReader} from './runtime-extensions.js'
import {createPendingReceiptRpc} from './pending-receipt-rpc.js'
import {createSecurityActionApi,securityActionCommands} from './security-action-api.js'
import {createSkillUpgradeApi} from './skill-upgrade-api.js'
import {createSkillProgramPermissionApi} from './skill-program-permission-api.js'
import {createExecutionNodeApi} from './execution-node-api.js'
import {createSkillAvailabilityApi} from './skill-availability-api.js'
import {createPlanApi} from './plan-api.js'
import {createMarketContentApi} from './market-content-api.js'
import {createGithubSourceApi} from './github-source-api.js'
import {createMarketCatalogApi} from './market-catalog-api.js'
import {createMarketCategoryApi} from './market-category-api.js'
import {createMarketLibraryApi} from './market-library-api.js'
import {MarketLibraryProvider} from './MarketLibraryInstall.js'
import {MarketCategoryProvider} from './market-category-context.js'
import {MarketCategorySettings,marketCategorySettingsTitle} from './MarketCategorySettings.js'
import type {MarketCatalogApi} from './market-catalog-api.js'
import {createMarketReviewsApi} from './market-reviews-api.js'
import {createIndustryLoadApi} from './industry-load-api.js'
import {createIndustryKnowledgeApi} from './industry-knowledge-api.js'
import {createIndustryDataSourceApi} from './industry-data-source-api.js'
import {createIndustryExecutionToolApi} from './industry-execution-tool-api.js'
import {createIndustryMcpConnectionApi} from './industry-mcp-connection-api.js'
import {createIndustryPluginApi} from './industry-plugin-api.js'
import {createIndustryRoleApi} from './industry-role-api.js'
import {createIndustryTaskApi} from './industry-task-api.js'
import {createIndustryPlanApi} from './industry-plan-api.js'
import {createSkillInstallApi} from './skill-install-api.js'
import {createSkillSelectionApi} from './skill-selection-api.js'
import {createSkillAdoptionApi} from './skill-adoption-api.js'
import {createMarketPluginInstallApi} from './market-plugin-install-api.js'
import {readSavedPlan} from './plan-api.js'
import {createRoleToolGrantApi} from './role-tool-grant-api.js'
import {createRoleDelegationApi} from './role-delegation-api.js'
import {createRoleWorkDirectory} from './role-work-directory.js'
import {homeWorkAssigneeOptions} from './home-work-assignee.js'
import {createWebAccessApi} from './web-access-api.js'
import {createTaskRunApi} from './task-run-api.js'
import {TaskRunChatPresentationDirectory,readTaskRunSelectedBinding} from './task-run-chat-presentation.js'
import {TaskRunConversationTitle,TaskRunUserMessageView} from './TaskRunChatPresentation.js'
import {DeliveryReviewContextView} from './DeliveryReviewContextView.js'
import {registerNativeProcessOutcomes} from './NativeProcessOutcomeFlow.js'
import {BudgetTurnErrorView} from './BudgetTurnErrorView.js'
import {createTaskMaterialApi} from './task-material-api.js'
import {createObjectConversationApi} from './object-conversation-api.js'
import {createHandoffApi} from './handoff-api.js'
import {createRoleLifecycleApi} from './role-lifecycle-api.js'
import {createRoleMemoryApi} from './role-memory-api.js'
import {createTwinDraftApi} from './twin-drafts-api.js'
import {createRoleDailyLogApi} from './role-daily-log-api.js'
import {createTaskTransitionApi} from './task-transition-api.js'
import {createPendingRequestApi} from './pending-request-api.js'
import {createTaskApi} from './task-api.js'
import {createWorkAttentionApi} from './work-attention-api.js'
import {createBusinessWorkResultsApi} from './business-work-results-api.js'
import {createProjectApi} from './project-api.js'
import {createProjectCreationDrafts} from './project-creation-drafts.js'
import { nativePreparedInput } from './native-prepared-input.js'
import { RoleConversationIdentity } from './RoleConversationIdentity.js'
import {readSessionRoleIdentity} from './session-role-identity.js'
import { isCopyAttempt } from './copy-recovery.js'
import { SettingsBrand } from './SettingsBrand.js'
import brandMark from '../brand/teloa-mark.svg'
import { installSettingsShell } from './settings-integration.js'
import {createEmployeeIntegrationApi} from './employee-integration-api.js'
import { AboutSettings } from './AboutSettings.js'
import { installTeloaFeedback } from './TeloaFeedbackIntegration.js'
import { PersonalProfileSettings } from './PersonalProfileSettings.js'
import {CredentialStoreSettings} from './CredentialStoreSettings.js'
import {createCredentialStoreApi} from './credential-store-api.js'
import {createSkillSecretsApi} from './skill-secrets-api.js'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { installConversationBrand } from './conversation-brand.js'
import {installStandardPresetPresentation} from './StandardPresetPresentation.js'
import { ConversationBrand } from './ConversationBrand.js'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import {mainSessionSource,isNativeChildSession,observeMainSessionBinding} from './main-session.js'
import {readNativeSessionForOpening} from './native-session-opening.js'
import {createNativeResourceMessageApi} from './native-resource-message.js'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type { UiConversation,ConversationController,DraftAttachmentId } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { isConversation, isCapabilitySnapshot, isSkillCatalog } from '@teloa/contract'
import { BindingClient } from './binding-client.js'
import {readConversationDirectoryPage} from './conversation-directory-page.js'
import { ConversationManagement, ForkRejectedError, managementAvailability } from './conversation-management.js'
import {followConversationDirectory} from './conversation-directory-follow.js'
import { ConversationSearch } from './conversation-search.js'
import type { IWorkspaces, WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { BindingStatus, CapabilitiesToolCard } from './Capabilities.js'
import { WorkbenchFrame, WorkbenchSidebar } from './WorkbenchFrame.js'
import {AutoDreamSettingsPage,createAutoDreamSettingApi} from './AutoDreamSettingsPage.js'
import {createAutoDreamRecentApi} from './auto-dream-recent-api.js'
import { createJournalStorage } from './journal-storage.js'
import {createArtifactSaveJournal,createArtifactPublicationJournal,createArtifactPublicationRuleJournal} from './artifact-save-journal.ts'
import { createWorkbenchStore, type WorkbenchActions } from './store.js'
import { ThemePresenter } from './theme-presenter.js'
import { createRoleApi } from './role-api.js'
import { createRoleRuntimeConfigApi } from './role-runtime-config.js'
import { createGroupApi } from './group-api.js'
import {createGroupWorkLinkApi} from './group-work-links-api.js'
import {createImChannelsApi} from './im-channels-api.js'
import {createBundledExtensionsApi} from './bundled-extensions-api.js'
import { createGroupAttachmentApi } from './group-attachment-api.js'
import { createGroupReactionApi } from './group-reaction-api.js'
import { createGroupRoutingApi } from './group-routing-api.js'
import { createBusinessLedgerApi } from './business-ledger-api.js'
import { createBusinessDashboardApi } from './business-dashboard-api.js'
import { createBusinessCustomizationApi,readBusinessDefinitionPreview } from './business-customization-api.js'
import { createConnectorProbeApi } from './connector-probe-api.js'
import { createBusinessSpaceApi } from './business-space-api.js'
import { createBusinessScopeApi } from './business-scope-api.js'
import { configureEdition, createEditionApi } from './edition.js'
import {applicationPresentation} from './application-presentation.js'
import {resolveHomeNativeWorkspace} from './conversation-workspace-resolution.js'
import {createSessionCapabilityPresentation,type SessionCapabilityPresentation} from './session-capability-presentation.js'
import {SessionCapabilityNotice} from './SessionCapabilityNotice.js'
import {createBusinessTaskApi} from './business-task-api.js'
import {createPageCreateApi} from './page-create-api.js'
import {createPlanDraftApi} from './plan-draft-api.js'
import {readPageCreateAtomicSkillBody} from './page-create-skill-content.js'
import { createResourceApiFromRpc } from './resource-api.js'
import {PromptRejectionToast} from './PromptRejectionToast.js'
import { resourceSource } from './resource-source.js'
import {KnowledgeSaveReceiptCard} from './KnowledgeSaveReceiptCard.js'
import { ResourceRecovery } from './ResourceRecovery.js'
import { PromptPreparation } from './prompt-preparation.js'
import { PreparedPromptCard } from './PreparedPromptCard.js'
import { ComposerSuggestionDock } from './ComposerSuggestionDock.js'
import { ComposerSuggestionSetting } from './ComposerSuggestionSetting.js'
const IDLE_INPUT_STATE=(()=>{const snapshot={draft:'',focused:true};return {getSnapshot:()=>snapshot,subscribe:()=>()=>{}}})()
import { readSuggestionEnabled } from './composer-suggestion.js'
import { createShareAcceptance, readPublicCatalogSkill } from './template-share-accept.js'
import { isSharePackageV2 } from './share-package-plan.js'
import { findIndustryTeam } from './industry-team.js'
import { createNativeArtifactApi } from './native-artifact-api.js'
import {createArtifactApi} from './artifact-api.js'
import {createSnapshotStore} from '@deepseek-ai/dsh-client-store'
import {ConversationOverviewTab,ConversationOverviewTitle,ConversationOverviewEntry,CONVERSATION_OVERVIEW_KIND,CONVERSATION_OVERVIEW_TAB_ID} from './ConversationOverviewTab.js'
import {isToolResourceUseSnapshot,readExternalHarnessWorkView} from '@teloa/contract'
import { createArtifactFileApi } from './artifact-files.js'
import { unwrapWorkRpcResult,createRejectedWorkRpcCall } from './work-rpc-result.js'
import {ProducedFileCards} from './ProducedFileCards.js'
import {previewProducedFileNatively} from './produced-file-preview.js'
import type { InputTriggerServiceContract } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import {WORK_CONTEXT_INJECT,requireSidebarRight} from './sidebar-right-service.js'
import {TELOA_RAIL_KINDS,TELOA_TAB_IDS,teloaTabDefinition,type TeloaRailKind,type TeloaTabSecondaryView} from './sidebar-right-tabs.js'
import {teloaTabHost} from './sidebar-right-tab-host.js'
import {SidebarRightTabBody} from './SidebarRightTabBody.js'
import {SidebarRightTabTitle} from './SidebarRightTabTitle.js'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import {createElement, type ComponentProps} from 'react'
import {installTeloaI18n, type TeloaI18n} from './i18n/index.js'
import {I18nProvider} from './i18n/provider.js'
import {attachWorkbenchNavigationPersistence,loadWorkbenchNavigationState,writeDirectoryFilterCategory} from './workbench-navigation-state.js'
import {initialWorkbenchObjectNavigation} from './workbench-object-url.js'
import {createWorkbenchNavigationStorage} from './workbench-navigation-storage.js'

/** 已迁入原生右栏的页类型各自的页签标题词条。 */
const RAIL_TAB_TITLE_KEYS:Readonly<Record<TeloaRailKind,'sidebarRight.tab.task'|'sidebarRight.tab.role'|'sidebarRight.tab.business'>>=
  {'teloa.task':'sidebarRight.tab.task','teloa.role':'sidebarRight.tab.role','teloa.business':'sidebarRight.tab.business'}

declare module '@deepseek-ai/dsh-client-ui-slots'{interface SlotMap{'teloa.workbench.toolbar':{kind:'list';scope:'root'}}}

export const name = 'teloa-ui-workbench'
export const inject = ['slots','theme','connection','locale','remote','remote.pluginManager','remote.agentPresets','uiSession']

export async function apply(ctx: Context): Promise<void> {
  installDesktopAppVisibility(ctx)
  const releasePresentation=await applicationPresentation.configure(window.teloaApplication)
  ctx.effect(()=>releasePresentation)
  const navigationStorage=createWorkbenchNavigationStorage(applicationPresentation.getNavigationStorageScope(),window)
  ctx.effect(()=>{
    const original=Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'))
    const snapshots=original.map(link=>({link,href:link.getAttribute('href'),type:link.getAttribute('type'),sizes:link.getAttribute('sizes')}))
    const icons=original.length?original:[document.head.appendChild(document.createElement('link'))]
    for(const icon of icons){icon.rel='icon';icon.href=brandMark;icon.type='image/svg+xml';icon.setAttribute('sizes','any')}
    return ()=>{
      if(!original.length){icons[0]?.remove();return}
      for(const {link,...attributes} of snapshots)for(const [key,value] of Object.entries(attributes)){
        if(value===null)link.removeAttribute(key);else link.setAttribute(key,value)
      }
    }
  },'teloa: 浏览器品牌图标')
  let i18n: TeloaI18n|undefined
  ctx.effect(()=>{
    const installed=installTeloaI18n(ctx.locale)
    i18n=installed.runtime
    return ()=>{i18n=undefined;installed.dispose()}
  },'teloa: 产品语言与词典')
  const requireI18n=()=>{
    if(!i18n)throw Error('Teloa 语言底座尚未挂载。')
    return i18n
  }
  const runtimeSettings=createRuntimeSettingsSurface()
  const settingsNavigation=createSettingsNavigation()
  installTeloaFeedback(ctx,requireI18n)
  const runtimeExtensions=createRuntimeExtensionReader(async()=>{
    const [bundles,plugins]=await Promise.all([ctx.remote.pluginManager.listBundles(),ctx.remote.pluginManager.listPlugins()])
    if(!bundles.ok||!plugins.ok)throw Error('运行扩展清单暂时不可用。')
    return {bundles:bundles.value,plugins:plugins.value}
  })
  ctx.effect(()=>{
    const refresh=()=>{if(runtimeExtensions.getSnapshot().status!=='idle')void runtimeExtensions.refresh()}
    const offChanged=ctx.remote.$on('plugin-manager/changed',refresh),offReset=ctx.on('connection/reset',refresh)
    return ()=>{offChanged();offReset();runtimeExtensions.dispose()}
  },'teloa: 运行扩展只读投影')
  let actions: WorkbenchActions|undefined
  const requireActions = () => {
    if (!actions) throw Error('Teloa 外壳尚未挂载，无法操作面板。')
    return actions
  }
  ctx.effect(()=>installConversationBrand(ctx.locale),'teloa: 欢迎文案适配')
  const brandTheme={subscribe:(notify:()=>void)=>ctx.on('theme/change',notify),getSnapshot:()=>ctx.theme.getTheme().active.colorScheme}
  ctx.slots.inject('settings.header',()=>ctx.slots.register({name:'settings.header',priority:-100,inject:()=>({theme:brandTheme})},SettingsBrand))
  ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'teloa-about',order:100,label:()=>requireI18n().t('settings.about'),inject:()=>({theme:brandTheme})},AboutSettings))
  ctx.slots.inject('settings.general.item',()=>ctx.slots.register({name:'settings.general.item',id:'teloa-personal-profile',order:-100},PersonalProfileSettings))
  // 输入框「下一条建议」开关：默认开，只影响灰字提示本身。
  ctx.slots.inject('settings.general.item',()=>ctx.slots.register({name:'settings.general.item',id:'teloa-composer-suggestion',order:-90},ComposerSuggestionSetting))
  ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'teloa-auto-dream',order:7,label:()=>requireI18n().t('autoDream.name'),inject:()=>({api:autoDreamSettingApi,recent:autoDreamRecentApi,openRole:(id:string)=>requireActions().openRole(id)})},AutoDreamSettingsPage))
  ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'teloa-credential-store',order:8,label:()=>requireI18n().t('credentialStore.title'),inject:()=>({api:credentialStoreApi})},CredentialStoreSettings))
  ctx.inject(['pluginNavigation'],child=>{
    child.slots.inject('settings.section',()=>child.slots.register({name:'settings.section',id:'teloa-voice-service',order:9,label:()=>voiceServiceCopy(requireI18n().getSnapshot().locale,'title'),inject:()=>({api:voiceServiceApi,openLocalRecognition:()=>child.pluginNavigation.openBundle('@deepseek-ai/dsh-experimental-voice-input-bundle')})},MiniMaxVoiceSettings))
  })
  ctx.slots.inject('sidebar',()=>ctx.slots.register({
    name:'sidebar',
    children:{
      'sidebar.settings':{kind:'single',scope:'root'},
      // 工作区选择器依赖此公开声明链，会话目录仍由 Teloa 呈现。
      'sidebar.workspaces':{kind:'single',scope:'root'},
      'sidebar.panellist':{kind:'list',scope:'root'},
    },
  },WorkbenchSidebar))
  let workContext:Context|undefined
  const requireWorkContext=()=>{if(!workContext)throw Error('原生会话服务正在连接，请稍后重试。');return workContext}
  const nativeResourceMessages=createNativeResourceMessageApi(()=>requireWorkContext().sessions,(...args)=>resourceApi.history(...args))
  const initialSessionLifetime=new AbortController()
  let resolveInitialContext!:()=>void,rejectInitialContext!:(error:unknown)=>void
  const initialContext=new Promise<void>((resolve,reject)=>{resolveInitialContext=resolve;rejectInitialContext=reject})
  void initialContext.catch(()=>{})
  ctx.effect(()=>()=>{initialSessionLifetime.abort();rejectInitialContext(initialSessionLifetime.signal.reason)},'teloa: 初始原生会话归属')
  // 每次用都重新取右栏控制面，并接受它会抛：右栏插件可能未装、未就绪，或在开页时拒绝。
  const sidebarRightFace=()=>requireSidebarRight(workContext)
  const mainSession=mainSessionSource(ctx.uiSession)
  const assistantActivity=createAssistantCompanionActivity()
  // 小窗只承接已核验的原助手会话身份；读取与发送均走原生会话宿主。
  const assistantChat=createAssistantMiniChat(assistantActivity)
  // 未决请求日志统一走同源共享存储：关掉标签页不再丢记录，多个标签页读到同一个 requestId
  // （规格 §八 G4，键名逐字沿用不新开）。普通 Web 导航仍属于当前标签页；
  // 原生宿主提供本人/安装范围后，导航及首页待用身份可跨窗口恢复。
  const journal=(key:string)=>createJournalStorage(key,localStorage)
  // 根类型检查同时看到 host/client 同名服务；浏览器运行域只取其公开 RPC 调用面。
  const connection=Reflect.get(ctx,'connection') as unknown as ConnectionHandle
  const sessionDiagnostics=createSessionDiagnosticDownloader(connection)
  let receiptChanged=()=>{}
  let marketAdoptionsChanged=()=>{}
  const adoptionResults=new Set([
    'business-configuration/apply','business-configuration/receipt','business-dashboard-resources/apply','business-dashboard-resources/adoption',
    'application-adoptions/change','application-adoptions/receipt','team-configuration/restore/confirm',
    'industry-loads/create','industry-loads/upgrade','industry-loads/unload','business-setup-plan/prepare',
    'industry-knowledge/instantiate','knowledge-adoptions/change','resources/withdraw',
    'business-definitions/apply','business-definitions/revert',
  ])
  const callWithReceipt=createPendingReceiptRpc(async(endpoint,payload,signal)=>{
    const result=await connection.rpc.call('/teloa',endpoint,payload,signal)
    if(result.ok&&result.value&&(adoptionResults.has(endpoint)||endpoint.startsWith('team-work/purge/')&&typeof result.value==='object'&&'state' in result.value&&result.value.state==='completed'))marketAdoptionsChanged()
    return result
  },()=>receiptChanged())
  const call=async(endpoint:string,payload:unknown,signal?:AbortSignal)=>{
    return unwrapWorkRpcResult(await callWithReceipt(endpoint,payload,signal))
  }
  ctx.effect(()=>{
    const dispose=personalProfile.connect(call)
    const refresh=()=>{if(connection.state.getSnapshot()==='connected')void personalProfile.ready().catch(()=>{})}
    const off=connection.state.subscribe(refresh)
    return ()=>{off();dispose()}
  },'teloa: 本人显示资料与原宿主同步')
  const securityActionApi=createSecurityActionApi(async(endpoint,payload,signal)=>{const result=await callWithReceipt(endpoint,payload,signal);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},Object.fromEntries(securityActionCommands.map(command=>{const key='teloa.security-action.'+command+'/v1';return [command,journal(key)]})),'local:teloa-owner')
  const taskRunApi=createTaskRunApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.task-run-prepare/v1'),journal('teloa.flow-command/v1'),journal('teloa.employee-work-continuation/v1'),journal('teloa.source-followup/v1'),journal('teloa.source-followup-drafts/v1'))
  const taskRunChat=new TaskRunChatPresentationDirectory(taskRunApi.chatPresentation)
  ctx.effect(()=>{
    const off=[connection.state.subscribe(taskRunChat.invalidate),connection.generation.subscribe(taskRunChat.invalidate)]
    return()=>{for(const dispose of off)dispose();taskRunChat.invalidate()}
  },'teloa: 运行会话只读呈现与连接世代隔离')
  const taskMaterialApi=createTaskMaterialApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.task-material-add/v1'))
  // 群命令的结果不明时必须保留原 requestId；服务端未显式声明无副作用，客户端不擅自释放恢复记录。
  const groupApi=createGroupApi(async(endpoint,payload)=>{if(endpoint==='groups/messages/send'){try{await personalProfile.ready()}catch{/* 显示资料不授予权限，也不能阻断原群发言。 */}}const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.group-command/v1'),undefined,'local:teloa-owner',journal('teloa.group-delivery-recovery/v1'))
  // 群附件四个端点都自带 requestId（上传/撤回由调用方给定并在重试时原样重用），幂等靠后端回执，因此不接恢复记录三件套。
  const groupAttachmentApi=createGroupAttachmentApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},undefined,'local:teloa-owner')
  // 表情 toggle 自带 requestId 幂等重放（同 web-access-api 先例），接恢复记录三件套；路由决策纯只读，不接。
  const groupWorkLinks=createGroupWorkLinkApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.group-work-links/v1'))
  const groupReactionApi=createGroupReactionApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.group-reaction/v1'))
  const groupRoutingApi=createGroupRoutingApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},{
  // GRP-05：群消息行的停止入口复用既有 taskRunApi.stop（先按原 taskId 读回真实 Run，不再从群状态猜执行身份）。
  stop:async({taskId,runId})=>{const run=(await taskRunApi.list(taskId)).find(item=>item.id===runId);if(!run)throw Error('原执行已变化，请刷新后重新核对。');await taskRunApi.stop(run)},
 })
  // 台账只读：没有请求体要留底，因此不接恢复记录三件套。
  const businessLedgerApi=createBusinessLedgerApi(call)
  // 看板与同步：读侧只读；刷新与立即同步自带 requestId、宿主按它幂等，同样不接恢复记录三件套。
  const businessDashboardApi=createBusinessDashboardApi(call)
  const businessCustomizationApi=createBusinessCustomizationApi(async(endpoint,payload,signal)=>{const result=await callWithReceipt(endpoint,payload,signal);if(!result.ok)throw Object.assign(Error(result.error.message),{code:result.error.code,details:result.error.details});return result.value})
  // 连接器「测试连接」：只读探针，没有待核对的请求体要留底，因此与台账读取同样不接 RecoveryGate 三件套。
  const connectorProbeApi=createConnectorProbeApi(call)
  // 改名自带 requestId，宿主侧幂等；读取空间与范围标签都是只读，不留恢复记录。
  const businessSpaceApi=createBusinessSpaceApi(call)
  const businessScopeApi=createBusinessScopeApi(call)
  const teamConfigurationApi=createTeamConfigurationApi(call,'local:teloa-owner')
  const applicationAdoptionApi=createApplicationAdoptionApi(call,'local:teloa-owner',journal('teloa.application-adoption/v1'))
  const knowledgeAdoptionApi=createKnowledgeAdoptionApi(call,'local:teloa-owner',journal('teloa.knowledge-adoption/v1'))
  const teamConfigurationRestoreApi=createTeamConfigurationRestoreApi(call,'local:teloa-owner',journal('teloa.team-configuration-restore/v1'))
  const teamWorkResumeApi=createTeamWorkResumeApi(call,'local:teloa-owner',journal('teloa.team-work-resume/v1'))
  const teamPurgeImpactApi=createTeamPurgeImpactApi(call,'local:teloa-owner',journal('teloa.team-purge/v1'))
  // 版本在装配时读一次；读不到按个人版处理，不阻塞界面。
  void configureEdition(createEditionApi(call))
  const businessTaskApi=createBusinessTaskApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.business-task/v1'),'local:teloa-owner')
  const pageCreateApi=createPageCreateApi(async(endpoint,payload,signal)=>{const result=await callWithReceipt(endpoint,payload,signal);if(!result.ok)throw Object.assign(Error(result.error.message),{code:result.error.code});return result.value},{businessPreview:readBusinessDefinitionPreview,skill:readPageCreateAtomicSkillBody})
  const homeContextApi=createHomeContextApi(call,localStorage)
  const isHomeAssistantContext=async(id:string,signal?:AbortSignal)=>{const value=await call('work-context/eligibility',{sessionId:id},signal);if(!value||typeof value!=='object'||!('sessionId'in value)||value.sessionId!==id||!('eligible'in value)||typeof value.eligible!=='boolean')throw Error('会话身份核对失败。');return value.eligible}
  const localRetrievalApi=createLocalRetrievalApi(call)
  const resourceApi=createResourceApiFromRpc(callWithReceipt,journal('teloa.local-material-command/v1'),applicationPresentation.getNavigationStorageScope()===undefined?localStorage:navigationStorage)
  const artifactChanges=createSnapshotStore(0)
  const artifactApi=createArtifactApi(async(method,payload)=>{
    const value=await call(method,payload)
    if(['artifacts/create','artifacts/revise'].includes(method))artifactChanges.set(artifactChanges.getSnapshot()+1)
    return value
  },createArtifactSaveJournal(localStorage,navigator.locks),createArtifactPublicationJournal(localStorage,navigator.locks),createArtifactPublicationRuleJournal(localStorage,navigator.locks))
  const taskTransitions=createTaskTransitionApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.task-transition/v1'))
  const pendingRequestApi=createPendingRequestApi(async(endpoint,payload,signal)=>{const result=await callWithReceipt(endpoint,payload,signal);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value})
  receiptChanged=pendingRequestApi.notify
  const roleLifecycle=createRoleLifecycleApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.role-lifecycle/v1'))
  const memoryApi=createRoleMemoryApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.role-memory-command/v1'),()=>crypto.randomUUID(),createJournalStorage('teloa.role-memory-edit-drafts/v1',navigationStorage))
  const workControlApi=createWorkControlApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.work-control-command/v1'),undefined,journal('teloa.work-budget-command/v1'))
  const planDraftApi=createPlanDraftApi(async(endpoint,payload,signal)=>{const result=await callWithReceipt(endpoint,payload,signal);if(!result.ok)throw Object.assign(Error(result.error.message),{code:result.error.code});return result.value})
  const planApi=createPlanApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.plan-command/v1'),()=>crypto.randomUUID(),journal('teloa.plan-catchup-command/v1'))
  const dailyLogApi=createRoleDailyLogApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.role-daily-log-command/v1'))
  // Auto Dream 默认启用；生成时刻复用 system-digest 计划的既有读取和更新契约。
  const conversationPlans=createConversationPlanDirectory(planApi)
  ctx.effect(()=>{const refresh=()=>{if(connection.state.getSnapshot()==='connected')void conversationPlans.refresh().catch(()=>{})};const off=connection.state.subscribe(refresh);refresh();return off},'teloa: 连接恢复后读取会话计划')
  const autoDreamSettingApi=createAutoDreamSettingApi(planApi)
  // 凭据存储状态与历史明文副本：删除必须由本人在设置页确认；不留恢复记录（删除按清单 id 幂等，结果不明时重读状态即可）。
  const credentialStoreApi=createCredentialStoreApi((endpoint,payload)=>call(endpoint,payload))
  const voiceServiceApi=createVoiceServiceApi(call)
  const hardwareDevicesApi=createHardwareDevicesApi(call)
  ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'teloa-hardware-devices',order:10,label:()=>hardwareDevicesCopy(requireI18n().getSnapshot().locale,'title'),inject:()=>({api:hardwareDevicesApi})},HardwareDevicesSettings))
  const employeeVoiceApi=createEmployeeVoiceApi(call)
  const marketContentApi=createMarketContentApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.market-content-import/v1'),()=>crypto.randomUUID(),journal('teloa.market-import-github/v1'))
  const marketCatalogCall=createRejectedWorkRpcCall(callWithReceipt)
  const marketCatalogApi:MarketCatalogApi={...createMarketCatalogApi(marketCatalogCall),reviews:createMarketReviewsApi(marketCatalogCall)}
  const marketCategoryApi=createMarketCategoryApi(marketCatalogCall,journal('teloa.market-categories/v1'))
  const marketLibraryApi=createMarketLibraryApi(marketCatalogCall,journal('teloa.market-library/v1'),undefined,
   journal('teloa.market-knowledge-preparation/v1'),journal('teloa.market-employee-adoption/v1'),journal('teloa.market-team-resource-adoption/v1'))
  marketAdoptionsChanged=marketLibraryApi.invalidateAdoptions
  const marketModuleCatalogApi=createMarketModuleCatalogApi(marketCatalogCall)
  ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'teloa-market-categories',order:12,label:()=>marketCategorySettingsTitle(requireI18n().getSnapshot().locale),inject:()=>({api:marketCategoryApi})},MarketCategorySettings))
  ctx.effect(()=>{const refresh=()=>{if(connection.state.getSnapshot()==='connected')void marketCategoryApi.refresh().catch(()=>{})};const off=connection.state.subscribe(refresh);refresh();return off},'teloa: 读取工作空间分类配置')
  const skillSecretsApi=createSkillSecretsApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value})
  const githubSourceApi=createGithubSourceApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.github-source/v1'))
  // 卸载被在途执行阻断时，宿主的结构化阻塞项随错误一起回传，界面据此列出先要收尾的执行。
  const industryLoadApi=createIndustryLoadApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.industry-load-create/v1'),journal('teloa.industry-load-unload/v1'),journal('teloa.industry-load-upgrade/v1'),journal('teloa.industry-load-cancel-unload/v1'))
  const industryKnowledgeApi=createIndustryKnowledgeApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.industry-knowledge/v1'))
  const industryDataSourceApi=createIndustryDataSourceApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.industry-data-source-authorize/v1'))
  const industryExecutionToolApi=createIndustryExecutionToolApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.industry-execution-tool-authorize/v1'))
  const industryMcpConnectionApi=createIndustryMcpConnectionApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.industry-mcp-connect/v1'))
  const industryPluginApi=createIndustryPluginApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.industry-plugin-install/v1'))
  const industryRoleApi=createIndustryRoleApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.industry-role/v1'))
  const industryTaskApi=createIndustryTaskApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.industry-task/v1'))
  const industryPlanApi=createIndustryPlanApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.industry-plan/v1'),readSavedPlan)
  const skillInstallCall=createRejectedWorkRpcCall(callWithReceipt)
  const skillInstallApi=createSkillInstallApi(skillInstallCall,journal('teloa.skill-install/v1'),createSkillSelectionApi(skillInstallCall,journal('teloa.skill-selection/v1')),createSkillAdoptionApi(skillInstallCall,journal('teloa.skill-adoption/v1')))
  const marketPluginInstallApi=createMarketPluginInstallApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.market-plugin-install/v1'))
  const skillUpgradeApi=createSkillUpgradeApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.skill-upgrade/v1'))
  const executionNodeApi=createExecutionNodeApi(skillInstallCall)
  ctx.effect(()=>{const off=[connection.state.subscribe(executionNodeApi.invalidate),connection.generation.subscribe(executionNodeApi.invalidate)];return()=>{for(const stop of off)stop();executionNodeApi.invalidate()}},'teloa: 运行节点状态随连接失效')
  const skillProgramPermissionApi=createSkillProgramPermissionApi(skillInstallCall,'local:teloa-owner',journal('teloa.skill-program-permission/v1'),executionNodeApi)
  const skillAvailabilityApi=createSkillAvailabilityApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.skill-availability/v1'))
  const roleToolGrantApi=createRoleToolGrantApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.role-tools/v1'))
  const roleDelegationApi=createRoleDelegationApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.role-delegation/v1'))
  const webAccessApi=createWebAccessApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.web-access/v1'))
  // 凭据保存（im/channels/save）不进恢复记录；其余写命令按 requestId 登记待核对，恢复记录只含标识字段。
  const imChannelsApi=createImChannelsApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.im-channels/v1'))
  const bundledExtensionsApi=createBundledExtensionsApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value})
  // 运行环境中的网页策略要用这份单例：installSettingsShell 调用因此下移到这里，callWithReceipt/journal
  // 都已就绪；ctx.inject 系依赖解析，不受调用先后影响，与它之前紧跟着的其余 slot 注册没有次序依赖。
  const localModelsApi=createLocalModelsApi(call),localModelsFocus=createLocalModelsFocus()
  const openLocalModels=(entryId:string)=>{localModelsFocus.set(entryId);settingsNavigation.select('teloa-local-models');requireActions().openDirectory()}
  installSettingsShell(ctx,{open:()=>requireActions().openDirectory(),close:()=>requireActions().closeSettings(),selection:settingsNavigation},(key,params)=>requireI18n().t(key,params),webAccessApi,runtimeSettings,{api:imChannelsApi,roles:async()=>(await roleApi.list()).map(role=>({id:role.id,name:role.name})),groups:async()=>(await groupApi.list()).items.map(group=>({id:group.id,name:group.name})),extension:{read:async()=>(await bundledExtensionsApi.list()).find(row=>row.id==='im-gateway')}},{api:localModelsApi,focus:localModelsFocus,retrieval:{api:localRetrievalApi,activation:bundledExtensionsApi}},createEmployeeIntegrationApi(call))
  const handoffApi=createHandoffApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.handoff/v1'),journal('teloa.handoff-change/v1'))
  const objectConversationApi=createObjectConversationApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code});return result.value},journal('teloa.object-conversation/v1'))
  const taskApi=createTaskApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.task-create/v1'),journal('teloa.task-application-targets/v1'))
  const attentionCall=(endpoint:string,payload:unknown,signal?:AbortSignal)=>createGenerationGuardedCall(()=>connection.state.getSnapshot()==='connected'?connection.generation.getSnapshot():undefined,(method,input)=>call(method,input,signal))(endpoint,payload)
  const workAttentionApi=createWorkAttentionApi(attentionCall)
  const attentionBusinessApi=createBusinessWorkResultsApi(attentionCall,{
    resume:async sessionId=>{await work.openSession(sessionId);requireActions().openMessages('native')},
    send:async(sessionId,text)=>{if(mainSession.getSnapshot()!==sessionId)throw Error('原工作会话尚未打开。');sendConversationMessage(sessionId,text)},
  })
  const projectApi=createProjectApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.project-create/v1'),journal('teloa.project-context/v1'),journal('teloa.project-runtime/v1'),createProjectCreationDrafts({storage:navigationStorage,identity:async()=>(await businessSpaceApi.current()).id,generation:()=>connection.state.getSnapshot()==='connected'?connection.generation.getSnapshot():undefined}),journal('teloa.project-employees/v1'),journal('teloa.project-application-targets/v1'))
  const roleApi=createRoleApi(async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal('teloa.role-create/v1'))
  const applicationAccessApi=createApplicationAccessApi(marketCatalogCall,roleApi,roleToolGrantApi,()=>crypto.randomUUID(),{owner:'local:teloa-owner',journal:journal('teloa.application-selections/v1')},executionNodeApi)
  const roleWorkDirectory=createRoleWorkDirectory(roleApi,roleDelegationApi)
  const autoDreamRecentApi=createAutoDreamRecentApi({roles:()=>roleApi.list(),dailyLogs:id=>dailyLogApi.list(id)})
  const runtimeConfigApi=createRoleRuntimeConfigApi(async()=>{
    const result=await ctx.remote.agentPresets.list()
    if(!result.ok)throw Error(result.error.message)
    return result.value
  },()=>call('model-options/list',{}))
  const preparation=new PromptPreparation()
  const bindingBlocks=new Map<string,string>(),contextBlocks=new Map<string,string>(),submissionBlocks=new Map<string,string>(),businessBlocks=new Map<string,string>(),capabilityBlocks=new Map<string,string>()
  const sessionCapabilities=createSessionCapabilityPresentation((sessionId,signal)=>call('session-capabilities/read',{sessionId},signal))
  ctx.effect(()=>()=>sessionCapabilities.dispose(),'teloa: 会话能力投影释放')
  // 原生输入与小窗共用同一能力阻断文案；小窗的原助手会话可能不在主视图，另起一份同源分类投影。
  const capabilityBlockReason=(state:SessionCapabilityPresentation)=>{const copy=state.status==='checking'?'application.capability.checking':state.status==='unavailable'?'application.capability.unavailable':state.deniedCapability?'application.capability.'+(applicationPresentation.getCapabilitySnapshot().reason??'unavailable'):undefined;return copy?requireI18n().t(copy):undefined}
  const assistantChatCapabilities=createSessionCapabilityPresentation((sessionId,signal)=>call('session-capabilities/read',{sessionId},signal))
  ctx.effect(()=>()=>assistantChatCapabilities.dispose(),'teloa: 小窗会话能力投影释放')
  const syncComposerBlock=(sessionId:string)=>{
    const reason=businessBlocks.get(sessionId)??bindingBlocks.get(sessionId)??contextBlocks.get(sessionId)??submissionBlocks.get(sessionId)??capabilityBlocks.get(sessionId)
    const blocks=requireWorkContext().conversation.blocks,id=brandString<SessionId>(sessionId)
    if(blocks.storeFor(id).getSnapshot()?.reason!==reason)blocks.set(id,reason?{reason}:undefined)
  }
  const homeContextBlock=(sessionId:string,reason:string|undefined)=>{if(reason)contextBlocks.set(sessionId,reason);else contextBlocks.delete(sessionId);syncComposerBlock(sessionId)}
  const readConversation=async(sessionId:string)=>{
    const value=await call('conversations/read',{sessionId})
    if(!isConversation(value)||value.sessionId!==sessionId)throw Error('工作服务返回的会话格式不正确。')
    if(sessionCapabilities.getSnapshot().sessionId===sessionId)void sessionCapabilities.refresh()
    return value
  }
  const ensureConversation=async(sessionId:string)=>{
    const value=await call('conversations/ensure',{sessionId})
    if(!isConversation(value))throw Error('工作服务返回的绑定格式不正确。')
    if(sessionCapabilities.getSnapshot().sessionId===sessionId)void sessionCapabilities.refresh()
    return value
  }
  const work=new BindingClient({
    listPage:async(input,signal)=>readConversationDirectoryPage(await call('conversations/page',input,signal)),
    list:async signal=>{
      const value=await call('conversations/list',{},signal)
      if(!Array.isArray(value)||!value.every(isConversation))throw Error('工作服务返回的目录格式不正确。')
      return value
    },
    readById:async(conversationId,signal)=>{
      const value=await call('conversations/read',{conversationId},signal)
      if(!isConversation(value)||value.id!==conversationId||value.status!=='ready')throw Error('工作服务返回的会话读取目标不一致。')
      return value
    },
    read:sessionId=>readTaskRunSelectedBinding(taskRunChat,sessionId,()=>readConversation(sessionId)),
    ensure:ensureConversation,
    selectBinding:sessionId=>readTaskRunSelectedBinding(taskRunChat,sessionId,()=>ensureConversation(sessionId)),
    readRunSession:sessionId=>readNativeSessionForOpening(requireWorkContext().sessions,sessionId),
    readRunInteraction:async sessionId=>{const value=await call('task-runs/interaction',{sessionId});if(!value||typeof value!=='object'||!('sessionId'in value)||value.sessionId!==sessionId||!('available'in value)||typeof value.available!=='boolean')throw Error('任务续聊状态无法核对。');return value.available},
    isNativeChild:sessionId=>isNativeChildSession(requireWorkContext().sessions,brandString<SessionId>(sessionId)),
    homeSkills:async signal=>{const value=await call('capabilities/home-skills',{},signal);if(!isSkillCatalog(value))throw Error('首页技能目录格式不正确。');return value},
    catalog:async(sessionId)=>{
      const value=await call('capabilities/read',{sessionId})
      if(!isCapabilitySnapshot(value))throw Error('工作服务返回的能力目录格式不正确。')
      return value
    },
    block:(sessionId,reason)=>{if(reason)bindingBlocks.set(sessionId,reason);else bindingBlocks.delete(sessionId);syncComposerBlock(sessionId)},
    create:async({requestId,title,workspaceId,roleId})=>{
      const value=await call('conversations/create',{requestId,title:title??'新工作会话',...(workspaceId===undefined?{}:{workspaceId}),...(roleId===undefined?{}:{roleId})})
      if(!isConversation(value))throw Error('工作服务返回的创建结果格式不正确。')
      return value
    },
    assistant:async input=>{
      const value=await call('conversations/assistant',input)
      if(!isConversation(value)||value.purpose!=='assistant'||value.status!=='ready')throw Error('工作服务返回的助手身份不正确。')
      return value
    },
    adopt:sessionId=>readNativeSessionForOpening(requireWorkContext().sessions,sessionId),
    open:sessionId=>requireWorkContext().uiWorkspace.openSession(brandString<SessionId>(sessionId)),
    current:mainSession.getSnapshot,
  })
  ctx.effect(()=>followConversationDirectory({
    state:connection.state,generation:connection.generation,
    watch:(revision,signal)=>call('conversations/watch',revision===undefined?{}:{revision},signal),
    refresh:async signal=>(await work.refreshDirectory(signal))!==undefined,
  }),'teloa: 会话目录失效订阅')
  // 输入恢复 dock 和业务切换共用同一 monitor；只核对原生回执，不重发正文。
  const homeSubmissionMonitors=new Map<string,{monitor:HomeSubmissionMonitor;update:()=>void}>()
  const homeSubmissionMonitor=(sessionId:SessionId):HomeSubmissionMonitor=>{
    const cached=homeSubmissionMonitors.get(sessionId)
    if(cached){cached.update();return cached.monitor}
    const child=requireWorkContext()
    const journal=new HomeSubmissionJournal(localStorage,sessionId)
        const update=()=>{
          const binding=child.sessions.binding(sessionId)
          if(!binding)return
          const snapshot=binding.session.getSnapshot(),input=child.conversation.input.for(binding.ctx).state.getSnapshot()
          const receipts=binding.eventSource.getSnapshot().entries.flatMap(entry=>{
            const event=entry.event
            if(event.type!=='user/message'||event.surfaceOp!=='append'||event.data.source.kind!=='user'||!('rpcId' in event.data.source))return []
            return [event.data.source.rpcId]
          })
          for(const item of input.queue)if(item.source.kind==='user'&&'rpcId' in item.source)receipts.push(item.source.rpcId)
          const failure=snapshot.promptError?.op==='send'?snapshot.promptError.error:undefined
          const rejected=failure!==undefined&&isDeterministicPromptRejection(failure.code,failure.details)
          journal.observe(snapshot.pendingSubmissions.map(row=>row.requestId),receipts,!rejected&&(failure!==undefined||connectionState.getSnapshot()!=='connected'),rejected)
          if(journal.getSnapshot())submissionBlocks.set(sessionId,homeNativeCopy(requireI18n().getSnapshot().locale,'unknown'));else submissionBlocks.delete(sessionId)
          syncComposerBlock(sessionId)
        }
        const connectionState=(Reflect.get(child,'connection') as unknown as ConnectionHandle).state
        const monitor:HomeSubmissionMonitor={
          getSnapshot:journal.getSnapshot,subscribe:journal.subscribe,
          attach:()=>{
            const binding=child.sessions.binding(sessionId)
            if(!binding)return ()=>{}
            const off=[binding.session.subscribe(update),binding.eventSource.subscribe(update),child.conversation.input.for(binding.ctx).state.subscribe(update),connectionState.subscribe(update)]
            const onStorage=(event:StorageEvent)=>{if(event.key==='teloa.home-submission/'+sessionId)update()}
            window.addEventListener('storage',onStorage)
            update();return()=>{window.removeEventListener('storage',onStorage);for(const dispose of off)dispose()}
          },
          check:async()=>{await Promise.all([child.sessions.refresh(),child.sessions.refreshProjections(sessionId)]);update()},
        }
    homeSubmissionMonitors.set(sessionId,{monitor,update});update();return monitor
  }
  const businessBuilderApi=createBusinessBuilderApi(async(endpoint,payload,signal)=>{
    const result=await callWithReceipt(endpoint,payload,signal)
    if(!result.ok)throw Object.assign(Error(result.error.message),{code:result.error.code,details:result.error.details})
    return result.value
  })
  const businessNativeListeners=new Set<()=>void>()
  const businessBuilder=new BusinessBuilderController({
    api:businessBuilderApi,work,storage:localStorage,id:()=>crypto.randomUUID(),
    identity:async()=>(await businessSpaceApi.current()).id,
    subscribeNative:listener=>{businessNativeListeners.add(listener);return()=>businessNativeListeners.delete(listener)},
    contextCall:async(endpoint,payload)=>{const result=await callWithReceipt(endpoint,payload);if(!result.ok)throw Object.assign(Error(result.error.message),{code:result.error.code,details:result.error.details});return result.value},
    switching:{read:()=>{
      const child=workContext,sessionId=mainSession.getSnapshot(),selected=work.getSnapshot()
      const native=sessionId?child?.sessions.binding(sessionId):undefined
      return readBuilderSwitchSnapshot({connected:connection.state.getSnapshot()==='connected',generationReady:connection.generation.getSnapshot()!==undefined,selectionReady:child?.sessions.list.getSnapshot().phase==='ready',mainSessionId:sessionId,bindingSessionId:selected.sessionId,bindingReady:selected.status==='ready'&&selected.conversation?.sessionId===sessionId,input:native?child!.conversation.input.for(native.ctx).state.getSnapshot():undefined,pendingSubmissions:native?.session.getSnapshot().pendingSubmissions??[],monitor:native?homeSubmissionMonitor(sessionId!):undefined})
    }},
    block:(sessionId,reason)=>{if(reason)businessBlocks.set(sessionId,requireI18n().t(reason==='daily-pending'?'business.daily.bindingPending':reason==='builder-pending'?'business.builder.bindingPending':'business.builder.bindingChecking'));else businessBlocks.delete(sessionId);if(workContext)syncComposerBlock(sessionId)},
    watch:(id,changed)=>{
      const binding=requireWorkContext().sessions.binding(brandString<SessionId>(id))
      if(!binding)return ()=>{}
      return watchBusinessBuilderRevisions(binding.eventSource,changed)
    },
  })
  const createBusinessResponsibility=(namespace:string,token:typeof businessBuilderApi)=>{
    const prefix='teloa.business-builder/v1/personal-space/'
    if(!namespace.startsWith(prefix))throw Error('本人业务空间身份尚未确认。')
    return createBusinessResponsibilityApi(async(endpoint,payload)=>{
      const result=await callWithReceipt(endpoint,payload)
      if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code})
      return result.value
    },{storage:localStorage,personalSpaceId:namespace.slice(prefix.length),isCurrent:()=>{const current=businessBuilder.getSnapshot();return current.status==='ready'&&current.namespace===namespace&&current.api===token}})
  }
  const createBusinessTaskList=(namespace:string,token:typeof businessBuilderApi)=>createBusinessTaskListApi(async(endpoint,payload,signal)=>{
    const current=businessBuilder.getSnapshot()
    if(current.status!=='ready'||current.namespace!==namespace||current.api!==token)throw Error('业务连接已变化。')
    const result=await callWithReceipt(endpoint,payload,signal)
    const latest=businessBuilder.getSnapshot()
    if(latest.status!=='ready'||latest.namespace!==namespace||latest.api!==token)throw Error('业务连接已变化。')
    if(!result.ok)throw Object.assign(Error(result.error.message),{code:result.error.code})
    return result.value
  },'local:teloa-owner')
  const createBusinessDashboardResources=(namespace:string,token:typeof businessBuilderApi)=>createBusinessDashboardResourceApi(createGenerationGuardedCall(()=>connection.state.getSnapshot()==='connected'?connection.generation.getSnapshot():undefined,marketCatalogCall,()=>{const current=businessBuilder.getSnapshot();return current.status==='ready'&&current.namespace===namespace&&current.api===token}),createDashboardMarketJournal(localStorage,namespace))
  const createBusinessMcpConnection=(namespace:string,token:typeof businessBuilderApi)=>createManagedMcpConnectionApi(createGenerationGuardedCall(()=>connection.state.getSnapshot()==='connected'?connection.generation.getSnapshot():undefined,marketCatalogCall,()=>{const current=businessBuilder.getSnapshot();return current.status==='ready'&&current.namespace===namespace&&current.api===token}))
  // 市场「连接应用」与原连接页的全局受管连接：每次调用前后核验同一连接代次，断线或重连后旧调用不能继续；
  // 不携带业务身份，业务配置仍走上面的 createBusinessMcpConnection（本人与业务代次核验不变）。
  const managedMcpConnectionApi=createManagedMcpConnectionApi((endpoint,payload)=>createGenerationGuardedCall(()=>connection.state.getSnapshot()==='connected'?connection.generation.getSnapshot():undefined,marketCatalogCall)(endpoint,payload))
  const createTwinDrafts=(namespace:string,token:typeof businessBuilderApi)=>createTwinDraftApi(async(endpoint,payload)=>{
    const result=await callWithReceipt(endpoint,payload)
    if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code})
    return result.value
  },{ownerId:'local:teloa-owner',namespace,storage:localStorage,generation:()=>connection.state.getSnapshot()==='connected'?connection.generation.getSnapshot():undefined,isCurrent:()=>{const current=businessBuilder.getSnapshot();return current.status==='ready'&&current.namespace===namespace&&current.api===token}})
  const createBusinessSetup=(namespace:string,token:typeof businessBuilderApi)=>createBusinessSetupReader({namespace,token,identity:businessBuilder.getSnapshot,generation:()=>connection.state.getSnapshot()==='connected'?connection.generation.getSnapshot():undefined,ports:{responsibility:createBusinessResponsibility(namespace,token),roles:roleApi,resources:resourceApi,skills:signal=>work.readHomeSkills(signal),connections:createBusinessMcpConnection(namespace,token)}})
  const insertBusinessRecord=async(reference:BusinessObjectReference,sessionId:string,token:typeof businessBuilderApi,mayInsert:()=>boolean)=>{
    const identity=businessBuilder.getSnapshot(),child=requireWorkContext(),id=brandString<SessionId>(sessionId),binding=child.sessions.binding(id)
    if(!binding||identity.status!=='ready'||identity.api!==token||identity.sessionKind!=='daily'||identity.checkedSessionId!==sessionId)throw Error('当前业务会话尚未就绪。')
    const input=child.conversation.input.for(binding.ctx)
    const isCurrent=()=>{const now=businessBuilder.getSnapshot();return mayInsert()&&now.status==='ready'&&now.api===token&&now.namespace===identity.namespace&&now.sessionKind==='daily'&&now.checkedSessionId===sessionId&&mainSession.getSnapshot()===sessionId&&child.sessions.binding(id)===binding}
    const api=createBusinessRecordApi(async(endpoint,payload,signal)=>{if(!isCurrent())throw Error('业务会话已变化。');const result=await callWithReceipt(endpoint,payload,signal);if(!isCurrent())throw Error('业务会话已变化。');if(!result.ok)throw Object.assign(Error(result.error.message),{code:result.error.code});return result.value})
    await insertBusinessRecordInput(reference,sessionId,{switching:businessBuilder.ports.switching,isCurrent,state:input.state,
      verify:async()=>{const daily=await token.bySession({sessionId});if(!isCurrent()||daily?.kind!=='daily'||daily.sessionId!==sessionId||daily.scope!==reference.scope)throw Error('记录与当前业务会话不一致。');return api.get({scope:reference.scope,type:reference.type,id:reference.id,version:reference.version})},
      insert:request=>binding.ctx.bail(binding.ctx,'slash/input-insert-reference',request),
    });if(isCurrent())input.focus()
  }
  const createBusinessRecordFlow=()=>{
    const generation=connection.generation.getSnapshot()
    const api=createBusinessRecordApi(async(endpoint,payload,signal)=>{
      if(!generation||connection.generation.getSnapshot()!==generation)throw Error('业务连接已变化。')
      const result=await callWithReceipt(endpoint,payload,signal)
      if(connection.generation.getSnapshot()!==generation)throw Error('业务连接已变化。')
      if(!result.ok)throw Object.assign(Error(result.error.message),{code:result.error.code,details:result.error.details})
      return result.value
    },{
      namespace:businessBuilder.getSnapshot().namespace??undefined,storage:localStorage,
      start:async(reference,title)=>{const binding=await businessBuilder.openDaily({scope:reference.scope,title,newConversation:true});if(!binding.sessionId)throw Error('原生工作会话尚未就绪。');return binding.sessionId},
      resume:async(sessionId)=>{const decision=await checkBusinessBuilderSwitch(businessBuilder.ports.switching,false);if(decision!=='ready')throw Error('请先处理原输入，草稿没有被覆盖。');await businessBuilder.ports.work.openSession(sessionId,undefined,()=>switchDecision(businessBuilder.ports.switching.read(),false)==='ready')},
      send:async(sessionId,text)=>{if(mainSession.getSnapshot()!==sessionId)throw Error('原工作会话尚未打开。');sendConversationMessage(sessionId,text)},
    })
    return businessBuilder.createRecordFlow(api)
  }
  // 与宿主配置服务的固定 owner 一致；空间身份来自已核定的 current Personal Space。
  const businessImports=createBusinessImportFlowFactory({ownerId:'local:teloa-owner',identity:businessBuilder.getSnapshot,generation:()=>connection.state.getSnapshot()==='connected'?connection.generation.getSnapshot():undefined,storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key)},call:callWithReceipt})
  const createBusinessImportFlow=businessImports.forTarget
  ctx.effect(()=>{
    const off=[businessBuilder.subscribe(businessImports.invalidate),connection.generation.subscribe(businessImports.invalidate),connection.state.subscribe(businessImports.invalidate)]
    return()=>{for(const dispose of off)dispose();businessImports.dispose()}
  },'teloa: 业务导入本人空间与连接生命周期')

  /**
   * 岗位会话身份引导语的自动发送口（规格 §7.3 支 A，裁定 H9）。
   * 核实结论：原生输入门面 `SessionInput` 本身就公开了 `setDraft` 与 `submit` 两个动作
   *（dsh-client-ui-conversation `contract/input.d.ts` 的 `SessionInput`；`conversation.input`
   * 是 `SessionInputResolver`，见 `service.d.ts:27`），因此不需要在 `prompt-preparation.ts`
   * 上补可选 `submit`。只有在目标会话的输入框确实是一份空白草稿时才写入并提交——
   * 本人已经打上的字、已挂的附件、正在提交的那一刻，一律不覆盖，宁可不发。
   */
  const sendConversationMessage=(sessionId:string,text:string):void=>{
    const child=requireWorkContext()
    const scope=child.sessions.scope(brandString<SessionId>(sessionId))
    if(!scope)throw Error('目标会话作用域不可用。')
    const input=child.conversation.input.for(scope)
    const before=input.state.getSnapshot()
    if(before.phase!=='plain'||before.draft||before.attachmentIds.length)throw Error('原生输入已有内容，未自动发送。')
    input.setDraft(text)
    if(input.state.getSnapshot().draft!==text)throw Error('原生输入未接受这条消息，未自动发送。')
    input.submit()
  }
  // 「更换执行位置」只经官方公开输入门面读写草稿，不触碰编辑器或浏览器存储。
  const conversationDraftInput=(sessionId:string)=>{
    const child=requireWorkContext(),scope=child.sessions.scope(brandString<SessionId>(sessionId))
    return scope?child.conversation.input.for(scope):undefined
  }
  const insertAssistantVoiceText=async(draft:AssistantVoiceDraft)=>{
    const child=requireWorkContext(),scope=child.sessions.scope(brandString<SessionId>(draft.sessionId))
    const current=()=>!draft.signal.aborted&&mainSession.getSnapshot()===draft.sessionId&&work.getSnapshot().sessionId===draft.sessionId
    if(!scope||!current())throw Error('会话已切换，留言未加入其他草稿。')
    const input=child.conversation.input.for(scope)
    await insertAssistantVoiceDraft(draft.text,{
      state:input.state,
      verify:async()=>{const context=await homeContextApi.read(draft.sessionId);if(!current()||!context||context.scopeId!=='general'||context.roleId!==null||context.version!==draft.contextVersion)throw Error('助手会话上下文已变化，留言未加入其他草稿。')},
      text:request=>current()?scope.bail(scope,'slash/input-insert-text',request):undefined,
    })
    if(current())input.focus()
  }
  const capabilityInsertions=new Set<string>()
  const insertConversationCapabilities=(selection:CapabilitySelection)=>{
    const child=requireWorkContext(),scope=child.sessions.scope(brandString<SessionId>(selection.sessionId))
    if(!scope||mainSession.getSnapshot()!==selection.sessionId)throw Error('会话已切换，请回到来源输入后选择。')
    if(capabilityInsertions.has(selection.sessionId))throw Error('正在添加引用，请稍候。')
    const input=child.conversation.input.for(scope)
    capabilityInsertions.add(selection.sessionId)
    void insertHomeCapabilities(selection,{
      state:input.state,
      verify:async()=>{
        const [resources]=await Promise.all([resourceApi.candidates(selection.sessionId,new AbortController().signal),work.readCatalog()])
        const binding=work.getSnapshot()
        if(mainSession.getSnapshot()!==selection.sessionId||binding.sessionId!==selection.sessionId||binding.status!=='ready'||binding.catalogStatus!=='ready'||!binding.capabilities)throw Error('目标会话或能力目录已变化，请重新选择。')
        for(const resource of selection.resources)if(!resources.some(row=>row.id===resource.id&&row.version===resource.version))throw Error(resource.title+'：资料版本或读取权限已变化。')
        for(const skill of selection.skills){const candidates=binding.capabilities.skills.filter(row=>row.name===skill.name);if(candidates.length!==1||!candidates[0]!.userInvocable||candidates[0]!.source!==skill.source||candidates[0]!.provider!==skill.provider)throw Error(skill.name+'：技能来源或使用权限已变化。')}
      },
      text:request=>scope.bail(scope,'slash/input-insert-text',request),
      reference:request=>scope.bail(scope,'slash/input-insert-reference',request),
    }).then(()=>input.focus(),error=>input.notify('error',error instanceof Error?error.message:'无法添加引用。')).finally(()=>capabilityInsertions.delete(selection.sessionId))
  }
  const management=new ConversationManagement(()=>work.getDirectorySnapshot().rows)
  const homeSession=new HomeNativeController({
    storage:navigationStorage,identity:()=>crypto.randomUUID(),
    isEligible:async(id,afterAdopt=false)=>{
      // 原生空历史不代表普通工作：助手主聊和任务执行会话仍保留自己的固定身份。
      const selected=work.getSnapshot().conversation
      if(selected?.sessionId===id&&selected.purpose!==undefined||work.getDirectorySnapshot().rows.some(row=>row.sessionId===id&&row.purpose!==undefined))return false
      const state=businessBuilder.getSnapshot()
      if(!afterAdopt&&state.status==='ready'&&state.checkedSessionId===id&&(!state.error||state.sessionKind!==null))return state.sessionKind===null
      try{return await businessBuilderApi.bySession({sessionId:id})===null}
      catch(error){
        // 新建原生会话尚无工作绑定；adopt 会校验可接入性，接入后再复核业务归属。
        if(!afterAdopt&&error&&typeof error==='object'&&'code'in error&&error.code==='teloa/not-bound')return true
        throw error
      }
    },
    canClaimPrepared:async(id,explicit)=>{
      if(explicit)return true
      const rows=await work.refreshDirectory()
      if(!rows)throw Error('工作目录尚未核对，请重试。')
      const bound=rows.find(row=>row.sessionId===id)
      return !bound||bound.requestId===navigationStorage.getItem('teloa.home-native-adoption/'+id)
    },
    refresh:()=>requireWorkContext().sessions.refresh(),
    isBlank:id=>{const child=requireWorkContext();return readHomeNativeBlank(child.sessions,brandString<SessionId>(id),binding=>child.conversation.input.for(binding.ctx).state.getSnapshot().queue.some(item=>item.source.kind==='user'&&'rpcId'in item.source))},
    create:async id=>{
      const child=requireWorkContext(),sessionId=brandString<SessionId>(id)
      if(!child.sessions.list.getSnapshot().byId[sessionId]){
        const available=management.getSnapshot().workspaces
        const selected=mainSession.getSnapshot()
        const previous=available.find(row=>selected&&row.sessionIds.includes(selected))
        const key='teloa.home-native-workspace/'+id
        const workspaceId=resolveHomeNativeWorkspace({remembered:navigationStorage.getItem(key),currentWorkspaceId:previous?.workspaceId,workspaces:available})
        if(workspaceId)navigationStorage.setItem(key,workspaceId)
        const created=await child.sessions.create({sessionId,...(workspaceId?{workspaceId:brandString<WorkspaceId>(workspaceId)}:{})})
        if(created!==sessionId)throw Error('待用会话身份不一致。')
      }
      return id
    },
    adopt:async id=>{
      const child=requireWorkContext()
      const binding=await call('conversations/adopt',{sessionId:id,requestId:homeNativeAdoptionRequestId(navigationStorage,id),title:child.sessions.list.getSnapshot().byId[brandString<SessionId>(id)]?.title||'通用工作会话'})
      if(!isConversation(binding)||binding.sessionId!==id)throw Error('待用会话绑定未确认。')
      // 冷恢复时目录可能尚未读到专用身份；以本次宿主回执收口，不能把助手主聊交给首页。
      if(binding.purpose!==undefined)throw Object.assign(Error('专用会话不能作为首页工作草稿。'),{code:'teloa/session-not-adoptable'})
      await work.refreshDirectory()
    },
  })
  let initialSessionPrepared=false
  const initialSession=createInitialNativeSessionCoordinator(async()=>{
    await initialContext
    return {current:mainSession,sessions:()=>requireWorkContext().sessions,isBlank:async(id:SessionId)=>{const child=requireWorkContext();return readHomeNativeBlank(child.sessions,id,binding=>child.conversation.input.for(binding.ctx).state.getSnapshot().queue.some(item=>item.source.kind==='user'&&'rpcId'in item.source))}}
  },initialSessionLifetime.signal)
  ctx.on('teloa/initial-native-session/register',initialSession.register)
  const prepareHomeSession=async(signal:AbortSignal)=>{
    const lifetime=AbortSignal.any([signal,initialSessionLifetime.signal])
    // 尚未装配的原生 binding 先由公开 using 路径只读水合，不能等待依赖该 binding 的归属核对才开始。
    const proof=await initialSession.prepare(lifetime)
    lifetime.throwIfAborted()
    if(businessBuilder.getSnapshot().checkedSessionId!==(mainSession.getSnapshot()??null))await businessBuilder.followSession(mainSession.getSnapshot())
    lifetime.throwIfAborted()
    proof?.assertCurrent()
    const checked=businessBuilder.getSnapshot()
    if(checked.status!=='ready'||!checked.nativeReady||checked.checkedSessionId!==(mainSession.getSnapshot()??null)||checked.error&&checked.sessionKind===null)throw Error('当前会话业务归属尚未核对，请重试。')
    if(!initialSessionPrepared){
      const businessSession=proof&&checked.checkedSessionId===proof.sessionId&&checked.sessionKind!==null
      if(proof&&!businessSession&&await homeSession.claimPrepared(proof.sessionId,proof.assertCurrent,proof.explicit)){initialSessionPrepared=true;return proof.sessionId}
      initialSessionPrepared=true
    }
    const id=await homeSession.prepare()
    if(signal.aborted)return
    requireWorkContext().uiWorkspace.openSession(brandString<SessionId>(id))
    requireActions().navigate('home')
    return id
  }

  const conversationSearch=new ConversationSearch(async(query,signal)=>{
    const result=await call('conversations/search',{query},signal)
    if(!result||typeof result!=='object'||Array.isArray(result)||!Array.isArray((result as {items?:unknown}).items)||typeof (result as {hasMore?:unknown}).hasMore!=='boolean')throw Error('正文检索返回格式不正确。')
    const value=result as {items:unknown[];hasMore:boolean}
    if(value.items.length>50||value.items.some(item=>!item||typeof item!=='object'||typeof (item as {sessionId?:unknown}).sessionId!=='string'||typeof (item as {snippet?:unknown}).snippet!=='string'))throw Error('正文检索返回格式不正确。')
    return value as {items:{sessionId:string;snippet:string}[];hasMore:boolean}
  },()=>work.getDirectorySnapshot().rows.filter(row=>row.status==='ready').map(row=>row.sessionId))
  ctx.effect(()=>()=>conversationSearch.clear(),'teloa: 会话搜索清理')
  ctx.inject(['sessions','workspaces','connection'],child=>{
    const sessions=child.sessions,workspaces=child.workspaces as unknown as IWorkspaces
    const nativeConnection=Reflect.get(child,'connection') as unknown as ConnectionHandle
    return management.attach({
      state:()=>({...managementAvailability(nativeConnection.state.getSnapshot(),sessions.list.getSnapshot().phase,workspaces.list.getSnapshot()),archived:workspaces.list.getSnapshot().archivedSessionIds,workspaces:workspaces.list.getSnapshot().items}),
      subscribe:listener=>{const offSessions=sessions.list.subscribe(listener),offWorkspaces=workspaces.list.subscribe(listener),offConnection=nativeConnection.state.subscribe(listener);return ()=>{offSessions();offWorkspaces();offConnection()}},
      summary:id=>{const state=sessions.list.getSnapshot(),sessionId=brandString<SessionId>(id);return state.ids.includes(sessionId)?state.byId[sessionId]:undefined},
      rename:async(id,title)=>sessions.using(brandString<SessionId>(id),{source:'workspaceOperation'},async reference=>{const result=await reference.binding.session.rename(title);if(!result.ok)throw Error(result.error.message)}),
      move:async(workspaceId,id,before)=>{await workspaces.insertSessionBefore(brandString<WorkspaceId>(workspaceId),brandString<SessionId>(id),before===undefined?undefined:brandString<SessionId>(before))},
      archive:id=>workspaces.archiveSession(brandString<SessionId>(id)),
      restore:id=>workspaces.unarchiveSession(brandString<SessionId>(id)),
      // 宿主在调用 DSH 前落盘；断线后的重试不能重新调用非幂等 fork。
      fork:async id=>{const value=await call('copies/create',{sourceSessionId:id,requestId:crypto.randomUUID()});if(!isCopyAttempt(value))throw Error('副本创建记录格式错误。');if(value.state==='rejected')throw new ForkRejectedError('来源会话暂不支持创建副本，未创建。');if(value.state!=='ready'||!value.childSessionId)throw Error('副本结果仍待核对。');return value.childSessionId},
      copyHistory:async()=>{const value=await call('copies/list',{});if(!Array.isArray(value)||!value.every(isCopyAttempt))throw Error('副本历史返回格式错误。');return value},
      releaseCopy:async requestId=>{const value=await call('copies/release',{requestId,acceptPossibleDuplicate:true});if(!isCopyAttempt(value))throw Error('副本记录返回格式错误。');return value},
      resolveCopy:async(requestId,childSessionId)=>{const value=await call('copies/resolve',{requestId,childSessionId});if(!isCopyAttempt(value))throw Error('副本恢复记录格式错误。');return value},
      adopt:async(sessionId,requestId,title)=>{const value=await call('conversations/adopt',{sessionId,requestId,title});if(!isConversation(value))throw Error('会话接入返回格式错误。');await work.refreshDirectory();return value},
      ensure:async id=>{const summary=sessions.list.getSnapshot().byId[brandString<SessionId>(id)];const title=('副本 · '+(summary?.title?.trim()||summary?.displayTitle?.trim()||'工作会话')).slice(0,200);const value=await call('conversations/adopt',{sessionId:id,requestId:crypto.randomUUID(),title});if(!isConversation(value))throw Error('副本绑定返回格式错误。');await work.refreshDirectory();return value},
    })
  })
  const nativeArtifacts=createNativeArtifactApi({
    ready:sessionId=>requireWorkContext().sessions.using(brandString<SessionId>(sessionId),{source:'controllerOperation'},async reference=>{await reference.ready}),
    binding:sessionId=>{
      const child=requireWorkContext(),snapshot=work.getSnapshot()
      if(snapshot.status!=='ready'||snapshot.sessionId!==sessionId||snapshot.conversation?.sessionId!==sessionId||mainSession.getSnapshot()!==sessionId)throw Error('会话已切换或工作绑定不可用，请回到来源会话后重试。')
      const binding=child.sessions.binding(brandString<SessionId>(sessionId))
      if(!binding)throw Error('原生会话绑定不可用。')
      return binding
    },
    imageUrl:(sessionId,image)=>{
      type NativeRef=Parameters<UiConversation['imageUrl']>[1]
      return requireWorkContext().uiConversation.imageUrl(brandString<SessionId>(sessionId),{...image.attachment,attachmentId:brandString<NativeRef['attachmentId']>(image.attachment.attachmentId)})
    },
  })
  const artifactFileApi=createArtifactFileApi(call,sessionId=>{
    const snapshot=work.getSnapshot()
    if(snapshot.status!=='ready'||snapshot.sessionId!==sessionId||snapshot.conversation?.sessionId!==sessionId||mainSession.getSnapshot()!==sessionId)throw Error('会话已切换或绑定不可用，请回到来源会话后读取文件。')
  })
  ctx.effect(()=>{
    const handle=createWorkbenchStore(ctx.theme.getTheme().active.colorScheme,initialWorkbenchObjectNavigation(loadWorkbenchNavigationState(navigationStorage),window.location.hash))
    const instance=handle.create()
    const disposeNavigationPersistence=attachWorkbenchNavigationPersistence(instance,navigationStorage)
    const store={...handle,create:()=>instance}
    const panelInfo={getSnapshot:()=>instance.getSnapshot().panelInfo,subscribe:(listener:()=>void)=>instance.subscribe(listener)}
    const layout=createWorkbenchLayout(instance.actions,id=>ctx.slots.entries('main').some(entry=>entry.options.key===id),settingsNavigation,panelInfo)
    const retainMainPanels=()=>instance.actions.retainMainPanels(ctx.slots.entries('main').flatMap(entry=>entry.options.key===undefined?[]:[entry.options.key]))
    const disposePanelInfo=ctx.slots.provideRoot({hooks:{panelInfo:layout.panelInfo}})
    const disposeService=ctx.reflect.provide('layout',layout)
    const runtime=requireI18n()
    const LocalizedWorkbenchFrame=(props:ComponentProps<typeof WorkbenchFrame>)=>createElement(I18nProvider,{runtime},createElement(MarketCategoryProvider,{api:marketCategoryApi,openSettings:()=>{settingsNavigation.select('teloa-market-categories');requireActions().openDirectory()}},createElement(ApplicationAccessProvider,{api:applicationAccessApi},createElement(MarketLibraryProvider,{api:marketLibraryApi},createElement(MarketModuleCatalogProvider,{api:marketModuleCatalogApi},createElement(WorkbenchFrame,props))))))
    const disposeRoot=ctx.slots.register({
      name:'root',
      children:{
        sidebar:{kind:'single',scope:'root'},
        main:{kind:'keyed',scope:'root'},
        rightbar:{kind:'single',scope:'root'},
        'shell.overlay':{kind:'list',scope:'root'},
        'teloa.workbench.toolbar':{kind:'list',scope:'root'},
        'teloa.conversation':{kind:'single',scope:'session-maybe'},
      },
      store,
      inject:(bound: WorkbenchActions)=>{actions=bound;return {assistantActivity,assistantChat,sessionDiagnostics,employeeVoiceApi,groupChannels:{api:imChannelsApi,openSettings:()=>{settingsNavigation.select('teloa-im-channels');requireActions().openDirectory()}},navigationStorage,openLocalModels,runtimeSettings,runtimeExtensions,resolveExtensionText:ctx.locale.resolveText.bind(ctx.locale),setTheme:(value:'light'|'dark')=>ctx.theme.setTheme(value),sidebarRightFace,mainSession,beginNativeNavigation:()=>layout.beginNavigation(),deferNativeConversationNavigation:layout.deferNativeConversationNavigation,leaseSidebarToggle:layout.leaseSidebarToggle,openNativePanel:(id:string)=>layout.selectPanel(brandString<MainPanelId>(id)),work,management,conversationSearch,planApi,conversationPlans,workControlApi,marketContentApi,marketCatalogApi,createBusinessDashboardResources,createBusinessMcpConnection,managedMcpConnectionApi,skillSecretsApi,githubSourceApi,industryLoadApi,industryKnowledgeApi,industryDataSourceApi,industryExecutionToolApi,industryMcpConnectionApi,industryPluginApi,industryRoleApi,industryTaskApi,industryPlanApi,skillInstallApi,marketPluginInstallApi,bundledExtensionsApi,skillAvailabilityApi,skillProgramPermissionApi,skillUpgradeApi,localRetrievalApi,resourceApi,nativeResourceMessages,roleApi,roleWorkDirectory,memoryApi,dailyLogApi,runtimeConfigApi,taskApi,workAttentionApi,attentionBusinessApi,workAttentionConnection:connection.generation,projectApi,taskRunApi,taskRunChat,securityActionApi,taskMaterialApi,taskTransitions,pendingRequestApi,roleLifecycle,roleToolGrantApi,roleDelegationApi,handoffApi,objectConversationApi,groupApi,groupWorkLinks,groupAttachmentApi,groupReactionApi,groupRoutingApi,businessLedgerApi,businessDashboardApi,businessCustomizationApi,connectorProbeApi,businessTaskApi,businessSpaceApi,businessScopeApi,applicationAdoptionApi,knowledgeAdoptionApi,teamConfigurationRestoreApi,teamWorkResumeApi,teamPurgeImpactApi,teamConfigurationApi,businessBuilder,createBusinessRecordFlow,createBusinessImportFlow,createBusinessResponsibility,createBusinessTaskList,createBusinessSetup,createTwinDrafts,insertBusinessRecord,pageCreateApi,planDraftApi,preparation,sendConversationMessage,conversationDraftInput,prepareHomeSession,homeContextApi,insertAssistantVoiceText,insertConversationCapabilities,nativeArtifacts,artifactFileApi,artifactApi}},
    },LocalizedWorkbenchFrame)
    const disposePanels=ctx.slots.subscribe('main',retainMainPanels)
    retainMainPanels()
    return ()=>{disposeNavigationPersistence();layout.dispose();disposePanels();disposeRoot();disposePanelInfo();disposeService();actions=undefined}
  },'teloa: layout 服务与原生子 slot')
  ctx.effect(()=>{
    const presenter=new ThemePresenter()
    presenter.apply(ctx.theme.getTheme())
    const off=ctx.on('theme/change',snapshot=>{presenter.apply(snapshot);actions?.setColorScheme(snapshot.active.colorScheme)})
    return ()=>{off();presenter.dispose()}
  },'teloa: DSH 主题投影')
  // root 必须先提供 layout，再等待依赖 layout 的原生 conversation；避免硬注入成环。
  ctx.inject([...WORK_CONTEXT_INJECT],child=>{
    child.slots.inject('conversation.chat.flow',()=>registerNativeProcessOutcomes(child.slots))
    // 引用仅借用当前原生会话的可信工具回执，不把 sourceId 或虚拟导航地址交给文件读取口。
    const citationPorts=new Map<string,{binding:ReturnType<typeof child.sessions.binding>;port:RetrievalCitationPort}>(),emptyCitations={entries:[]}
    const citationPort=(sessionId:string):RetrievalCitationPort=>{
      const binding=child.sessions.binding(brandString<SessionId>(sessionId)),cached=citationPorts.get(sessionId)
      if(cached&&cached.binding===binding)return cached.port
      const current=()=>binding!==undefined&&child.sessions.binding(brandString<SessionId>(sessionId))===binding&&child.sidebarRight.mounted.getSnapshot()===sessionId
      let previous:unknown,previousCurrent:boolean|undefined,snapshot:{entries:readonly {event:{type:string;seq:number;data:unknown}}[]}=emptyCitations
      const port:RetrievalCitationPort={sessionId,current,events:{
        subscribe:listener=>{const off=[binding?.eventSource.subscribe(listener),child.sessions.list.subscribe(listener),child.sidebarRight.mounted.subscribe(listener)];return()=>{for(const dispose of off)dispose?.()}},
        getSnapshot:()=>{const events=binding?.eventSource.getSnapshot()??emptyCitations,active=current();if(events!==previous||active!==previousCurrent){previous=events;previousCurrent=active;snapshot={entries:active?events.entries:[]}}return snapshot},
      },available:async(id,version,sourceVersion)=>(await resourceApi.directory()).resources.some(resource=>resource.id===id&&resource.status==='active'&&(version===undefined||resource.version===version)&&(sourceVersion===undefined||resource.sourceVersion===sourceVersion)),taskSource:(input,signal)=>call('task-reference/source',input,signal),projectSource:(input,signal)=>call('project-runtime/source',input,signal),openResource:address=>{if(current())child.sidebarRight.openResource(address)}}
      citationPorts.set(sessionId,{binding,port});return port
    }
    const LocalizedRetrievalSources=(props:ComponentProps<typeof RetrievalSourceLinks>)=>createElement(I18nProvider,{runtime:requireI18n()},createElement(RetrievalSourceLinks,props))
    child.slots.inject('conversation.chat.turnTail',()=>child.slots.register({name:'conversation.chat.turnTail',id:'teloa-retrieval-sources',order:59,inject:sessionId=>({port:citationPort(sessionId)})},LocalizedRetrievalSources))
    child.slots.inject('conversation.session.header.title',()=>child.slots.register({name:'conversation.session.header.title',inject:()=>({directory:taskRunChat})},TaskRunConversationTitle))
    child.slots.inject('conversation.chat.node',()=>child.slots.register({name:'conversation.chat.node',key:'user',priority:-100,locale:'chat',inject:sessionId=>({source:taskRunChat.forSession(sessionId),renderer:{subscribe:(listener:()=>void)=>child.slots.subscribe('conversation.chat.node',listener),getSnapshot:()=>child.slots.entries('conversation.chat.node'),isLive:(entry:import('@deepseek-ai/dsh-client-ui-slots').StoredEntry)=>child.slots.entries('conversation.chat.node').includes(entry)}})},TaskRunUserMessageView))
    const LocalizedBuilderPreview=(props:ComponentProps<typeof BusinessBuilderPreviewMessage>)=>createElement(I18nProvider,{runtime:requireI18n()},createElement(BusinessBuilderPreviewMessage,props))
    const LocalizedEmployeeReference=(props:ComponentProps<typeof EmployeeMentionReference>)=>createElement(I18nProvider,{runtime:requireI18n()},createElement(EmployeeMentionReference,props))
    child.slots.inject('conversation.user.text.node',()=>child.slots.register({name:'conversation.user.text.node',key:'teloa-employee',inject:(sessionId:string)=>({source:{events:child.sessions.binding(brandString<SessionId>(sessionId))?.eventSource,roles:()=>roleApi.list()}})},LocalizedEmployeeReference))
    child.effect(()=>child.uiConversation.userText.register(employeeMentionTextRule),'teloa: 员工引用原生inline呈现')
    // 原生答案拥有推理和图片子插槽；宿主补充使用公开尾部入口，避免重复声明或借用另一条目的渲染授权。
    child.slots.inject('conversation.chat.turnTail',()=>child.slots.register({name:'conversation.chat.turnTail',id:'teloa-assistant-context',order:-110,inject:(sessionId:string)=>({source:{sessionId,events:child.sessions.binding(brandString<SessionId>(sessionId))?.eventSource}})},LocalizedBuilderPreview))
    // 宿主交付复核的「复核后交付」以可读、可复制的交付卡呈现并标明宿主来源；其余上下文行仍交给原生 context renderer。
    child.slots.inject('conversation.chat.node',()=>child.slots.register({name:'conversation.chat.node',key:'context',priority:-100,locale:'chat',inject:()=>({renderer:{subscribe:(listener:()=>void)=>child.slots.subscribe('conversation.chat.node',listener),getSnapshot:()=>child.slots.entries('conversation.chat.node'),isLive:(entry:import('@deepseek-ai/dsh-client-ui-slots').StoredEntry)=>child.slots.entries('conversation.chat.node').includes(entry)}})},DeliveryReviewContextView))
    // 本轮因工作额度停止时按原因与范围本地化说明下一步，不显示服务端原文与内部 code；其他本轮失败仍交给原生 renderer。
    const LocalizedBudgetTurnError=(props:ComponentProps<typeof BudgetTurnErrorView>)=>createElement(I18nProvider,{runtime:requireI18n()},createElement(BudgetTurnErrorView,props))
    const LocalizedPromptRejection=(props:ComponentProps<typeof PromptRejectionToast>)=>createElement(I18nProvider,{runtime:requireI18n()},createElement(PromptRejectionToast,props))
    const LocalizedSessionContinuation=(props:ComponentProps<typeof SessionContinuationButton>)=>createElement(I18nProvider,{runtime:requireI18n()},createElement(SessionContinuationButton,props))
    child.slots.inject('conversation.input.right',()=>child.slots.register({name:'conversation.input.right',id:'teloa-session-continuation',order:50,inject:sessionId=>{
      const binding=child.sessions.binding(sessionId),monitor=homeSubmissionMonitor(sessionId)
      let previousOwner:string|null|undefined,identity={}
      const port=createSessionContinuation({sessionId,
        facts:()=>{const session=binding?.session.getSnapshot(),selected=work.getSnapshot(),owner=businessBuilder.getSnapshot().namespace;if(owner!==previousOwner){previousOwner=owner;identity={}}return {identity,current:!!binding&&child.sessions.binding(sessionId)===binding&&mainSession.getSnapshot()===sessionId&&selected.sessionId===sessionId&&!!owner,ready:connection.state.getSnapshot()==='connected'&&selected.status==='ready'&&!session?.removed&&!session?.subagent,running:session?.running??false,pending:!!session?.pendingSubmissions.length||monitor.getSnapshot(),blocked:!!child.conversation.blocks.storeFor(sessionId).getSnapshot()}},
        subscribe:listener=>{const off=[binding?.session.subscribe(listener),binding?.eventSource.subscribe(listener),mainSession.subscribe(listener),work.subscribe(listener),businessBuilder.subscribe(listener),connection.state.subscribe(listener),monitor.subscribe(listener),child.conversation.blocks.storeFor(sessionId).subscribe(listener)];return()=>{for(const stop of off)stop?.()}},
        inspect:async()=>{const value=await call('session-continuations/inspect',{sessionId});if(!value||typeof value!=='object'||!('sessionId'in value)||!('available'in value))throw Error('原会话恢复状态不可用');return value as {sessionId:string;available:boolean;prefixSha256?:string}},
        resume:async prefixSha256=>{const value=await call('session-continuations/resume',{sessionId,prefixSha256});if(!value||typeof value!=='object'||!('sessionId'in value)||value.sessionId!==sessionId||!('accepted'in value)||value.accepted!==true)throw Error('原会话恢复尚未确认');return value},
      })
      return {port}
    }},LocalizedSessionContinuation))
    child.slots.inject('conversation.input.rejection',()=>child.slots.register({name:'conversation.input.rejection'},LocalizedPromptRejection))
    child.slots.inject('conversation.chat.node',()=>child.slots.register({name:'conversation.chat.node',key:'turn-error',priority:-100,locale:'chat',inject:sessionId=>{
      return {renderer:{subscribe:(listener:()=>void)=>child.slots.subscribe('conversation.chat.node',listener),getSnapshot:()=>child.slots.entries('conversation.chat.node'),isLive:(entry:import('@deepseek-ai/dsh-client-ui-slots').StoredEntry)=>child.slots.entries('conversation.chat.node').includes(entry)}}
    }},LocalizedBudgetTurnError))
    child.slots.inject('conversation.chat.turnTail',()=>child.slots.register({
      name:'conversation.chat.turnTail',id:'teloa-produced-files',order:-100,
      inject:sessionId=>{
        const binding=child.sessions.binding(sessionId)
        return {preview:(path:string)=>previewProducedFileNatively({
          // 主会话和侧栏子会话可同时保留；动作必须仍属于注入时的同一原生实例。
          sessionAvailable:()=>binding!==undefined&&child.sessions.binding(sessionId)===binding,
          workspaceCwd:()=>child.sessions.list.getSnapshot().byId[sessionId]?.cwd,
          openResource:address=>child.sidebarRight.openResource(address),
        },sessionId,path)}
      },
    },ProducedFileCards))
    // 会话页的第三栏承载交给原生右栏：Teloa 只负责内容与关闭前的收尾，
    // 布局、页签条、分栏、浮动、全屏全部白拿。目录页的页内三栏不迁（无会话即无 surface）。
    child.inject(['sidebarRightTabs'],rail=>{
      // type-import 只证明类型存在，不证明服务在场；运行期再复证一次结构，装不上就整体跳过，
      // 会话页仍退回 Teloa 自己的页内第三栏。
      const registry=rail.sidebarRightTabs as {register?:unknown}|undefined
      const controller=rail.sidebarRight as {registerCloseHandler?:unknown;openTab?:unknown}|undefined
      if(typeof registry?.register!=='function'||typeof controller?.registerCloseHandler!=='function'||typeof controller?.openTab!=='function')return
      const runtime=requireI18n()
      rail.effect(()=>rail.sidebarRightTabs.register(retrievalCitationTabDefinition(address=>{const route=readRetrievalSourceAddress(address),port=route?citationPort(route.sessionId):undefined,reference=route&&port?resolveRetrievalCitation(port.events.getSnapshot().entries,route.sessionId,route.path):undefined;return reference?reference.title+' · v'+reference.resourceVersion:runtime.t('retrieval.citation.sources')})),'teloa: 固定资料来源页签')
      const LocalizedRetrievalCitation=(props:ComponentProps<typeof RetrievalCitationTab>)=>createElement(I18nProvider,{runtime},createElement(RetrievalCitationTab,props))
      rail.effect(()=>rail.slots.inject('sidebar.right.pane.tab',()=>rail.slots.register({name:'sidebar.right.pane.tab',key:retrievalCitationTabId,inject:sessionId=>({port:citationPort(sessionId)})},LocalizedRetrievalCitation)),'teloa: 固定资料来源片段')
      const LocalizedTabBody=(props:ComponentProps<typeof SidebarRightTabBody>)=>createElement(I18nProvider,{runtime},createElement(SidebarRightTabBody,props))
      for(const kind of TELOA_RAIL_KINDS){
        rail.effect(()=>{
          try{return rail.sidebarRightTabs.register(teloaTabDefinition(kind,()=>requireI18n().t(RAIL_TAB_TITLE_KEYS[kind])))}
          catch{return ()=>{}}
        },'teloa: 右栏页类型')
        rail.effect(()=>rail.slots.inject('sidebar.right.pane.tab',()=>rail.slots.register({
          name:'sidebar.right.pane.tab',
          key:TELOA_TAB_IDS[kind],
          inject:()=>({
            kind,
            render:(view:TeloaTabSecondaryView,params:unknown)=>teloaTabHost()?.render(kind,view,params)??null,
            hasEvidence:(params:unknown)=>teloaTabHost()?.hasEvidence(kind,params)??false,
          }),
        },LocalizedTabBody)),'teloa: 右栏对象正文')
        rail.effect(()=>rail.slots.inject('sidebar.right.pane.tab.title',()=>rail.slots.register({
          name:'sidebar.right.pane.tab.title',
          key:TELOA_TAB_IDS[kind],
          inject:()=>({label:(params:unknown)=>teloaTabHost()?.label(kind,params)}),
        },SidebarRightTabTitle)),'teloa: 右栏对象标题')
        // 关闭钩子同步执行，抛错即保留页签。按（会话, 页签身份）收尾：replaceTab 时 DSH 先跑这里、再提交新页签，
        // 不比对身份就会把刚写好的详情抹掉；钩子按 kind 全局注册，会话得靠 DSH 传进来的这一个参数分辨。
        rail.effect(()=>rail.sidebarRight.registerCloseHandler(kind,(sessionId,tab)=>{if(tab.kind===kind)teloaTabHost()?.releaseTab(sessionId,kind)}),'teloa: 右栏对象关闭钩子')
      }
      rail.inject(['jobs'],overview=>{
        const runtime=requireI18n()
        const Body=(props:ComponentProps<typeof ConversationOverviewTab>)=>createElement(I18nProvider,{runtime},createElement(ConversationOverviewTab,props))
        const Title=()=>createElement(I18nProvider,{runtime},createElement(ConversationOverviewTitle))
        const Entry=(props:ComponentProps<typeof ConversationOverviewEntry>)=>createElement(I18nProvider,{runtime},createElement(ConversationOverviewEntry,props))
        overview.effect(()=>overview.sidebarRightTabs.register({id:CONVERSATION_OVERVIEW_TAB_ID,kind:CONVERSATION_OVERVIEW_KIND,keepMounted:true,title:()=>runtime.t('overview.title')}),'teloa: 会话工作概览页类型')
        overview.effect(()=>overview.slots.inject('sidebar.right.pane.tab',()=>overview.slots.register({
          name:'sidebar.right.pane.tab',key:CONVERSATION_OVERVIEW_TAB_ID,
          inject:sessionId=>{
            const binding=child.sessions.binding(sessionId)
            const status=ctx.uiSession.sessionStatus
            return {sessions:child.sessions,jobs:overview.jobs,connection:{getSnapshot:()=>connection.state.getSnapshot()??'disconnected',subscribe:connection.state.subscribe},artifacts:artifactApi,artifactChanges,resourceHistory:resourceApi,
              readResourceUses:async(id:string,signal:AbortSignal)=>{
                if(id!==sessionId||binding===undefined||child.sessions.binding(sessionId)!==binding)throw Object.assign(Error(),{code:'teloa/source-unavailable'})
                const rows=await call('resource-use/list',{sessionId:id},signal)
                if(!Array.isArray(rows)||rows.length>2048||!rows.every(isToolResourceUseSnapshot))throw Object.assign(Error(),{code:'teloa/source-unavailable'})
                return rows
              },
              readExternalWork:async(id:string,signal:AbortSignal)=>{
                if(id!==sessionId||binding===undefined||child.sessions.binding(sessionId)!==binding)throw Object.assign(Error(),{code:'teloa/source-unavailable'})
                const rows=await call('external-harness/list',{sessionId:id},signal)
                if(!Array.isArray(rows))throw Object.assign(Error(),{code:'teloa/source-unavailable'})
                return rows.map(readExternalHarnessWorkView)
              },
              stopExternalWork:async(id:string,activationId:string,signal:AbortSignal)=>{
                if(id!==sessionId||binding===undefined||child.sessions.binding(sessionId)!==binding)throw Object.assign(Error(),{code:'teloa/source-unavailable'})
                const receipt=await call('external-harness/stop',{sessionId:id,activationId},signal)
                if(!receipt||typeof receipt!=='object'||!('accepted' in receipt)||receipt.accepted!==true)throw Object.assign(Error(),{code:'teloa/source-unavailable'})
              },
              pendingInteraction:{getSnapshot:()=>status.getSnapshot().get(sessionId)?.pendingInteraction!==undefined,subscribe:status.subscribe},
              files:createArtifactFileApi(call,id=>{if(id!==sessionId||binding===undefined||child.sessions.binding(sessionId)!==binding)throw Object.assign(Error(),{code:'teloa/source-unavailable'})}),
            }
          },
        },Body)),'teloa: 原生会话工作概览正文')
        overview.effect(()=>overview.slots.inject('sidebar.right.pane.tab.title',()=>overview.slots.register({name:'sidebar.right.pane.tab.title',key:CONVERSATION_OVERVIEW_TAB_ID},Title)),'teloa: 工作概览活标题')
        overview.effect(()=>overview.slots.inject('conversation.session.header.utilities',()=>overview.slots.register({name:'conversation.session.header.utilities',id:'teloa-work-overview',order:90,inject:()=>({open:(id:string)=>overview.sidebarRight.openTabIn(brandString<SessionId>(id),CONVERSATION_OVERVIEW_KIND)})},Entry)),'teloa: 手动打开工作概览')
      })
    })
    installStandardPresetPresentation(child,ctx.locale)
    child.slots.inject('conversation.hero.brand.mark',()=>child.slots.register({name:'conversation.hero.brand.mark',inject:()=>({theme:brandTheme})},props=>createElement(I18nProvider,{runtime:requireI18n()},createElement(ConversationBrand,props))))
    // 服务必须从声明了依赖的子上下文捕获；外层布局上下文无权读取它们。
    workContext=child
    child.effect(()=>assistantActivity.attach({sessions:child.sessions,connection:{getSnapshot:()=>connection.state.getSnapshot()??'disconnected',subscribe:connection.state.subscribe}}),'teloa: 原助手会话姿态')
    child.effect(()=>assistantChat.attach({sessions:child.sessions,connection:{getSnapshot:()=>connection.state.getSnapshot()??'disconnected',subscribe:connection.state.subscribe},input:child.conversation.input,blocks:child.conversation.blocks,status:ctx.uiSession.sessionStatus,
      capability:{select:id=>assistantChatCapabilities.select(id),getSnapshot:()=>{const state=assistantChatCapabilities.getSnapshot();return {sessionId:state.sessionId,status:state.status,reason:capabilityBlockReason(state)}},subscribe:listener=>{const off=[assistantChatCapabilities.subscribe(listener),requireI18n().subscribe(listener)];return()=>{for(const dispose of off)dispose()}}}}),'teloa: 小松鼠小窗原主聊')
    resolveInitialContext()
    child.effect(()=>{
      let previous:string|undefined
      const syncCapabilityBlock=()=>{
        const state=sessionCapabilities.getSnapshot(),current=mainSession.getSnapshot()
        if(previous&&previous!==state.sessionId){capabilityBlocks.delete(previous);syncComposerBlock(previous)}
        previous=state.sessionId
        if(!current||state.sessionId!==current)return
        const reason=capabilityBlockReason(state)
        if(reason)capabilityBlocks.set(current,reason);else capabilityBlocks.delete(current)
        syncComposerBlock(current)
      }
      const selected=()=>sessionCapabilities.select(mainSession.getSnapshot())
      const off=[sessionCapabilities.subscribe(syncCapabilityBlock),mainSession.subscribe(selected),connection.state.subscribe(()=>{void applicationPresentation.refresh();void sessionCapabilities.refresh()}),requireI18n().subscribe(syncCapabilityBlock)]
      selected()
      return()=>{for(const dispose of off)dispose();sessionCapabilities.select(undefined);capabilityBlocks.clear();if(previous&&workContext)syncComposerBlock(previous)}
    },'teloa: 同源会话能力与输入只读投影')
    const draftAttachmentReviews=createDraftAttachmentReviews()
    child.effect(()=>{const store=createDraftAttachmentStore();return retainNativeInputs({
      sessions:child.sessions,current:mainSession,
      owner:{getSnapshot:()=>businessBuilder.getSnapshot().namespace,subscribe:businessBuilder.subscribe},
      input:binding=>child.conversation.input.for(binding.ctx).state,
      monitor:binding=>homeSubmissionMonitor(binding.sessionId),
      attachments:(binding,namespace)=>{
        const input=child.conversation.input.for(binding.ctx)
        // 公开 ConversationController 的附件 API；每次通过服务对象调用，保留 Cordis receiver。
        const native=child.conversation as typeof child.conversation&Pick<ConversationController,'createDrafts'|'resolveDraftAttachments'|'releaseDraftAttachments'>
        if(!['createDrafts','resolveDraftAttachments','releaseDraftAttachments'].every(key=>typeof Reflect.get(native,key)==='function')){input.notify('error',draftContinuityCopy(requireI18n().getSnapshot().locale,'unavailable'));return()=>{}}
        const retained=persistNativeDraftAttachments({namespace,sessionId:binding.sessionId,store,reviewCurrent:()=>mainSession.getSnapshot()===binding.sessionId,identity:{getSnapshot:businessBuilder.getSnapshot,subscribe:businessBuilder.subscribe},history:binding.eventSource,current:()=>businessBuilder.getSnapshot().namespace===namespace&&child.sessions.binding(binding.sessionId)===binding,input:input.state,session:binding.session,unknown:homeSubmissionMonitor(binding.sessionId),resolve:ids=>native.resolveDraftAttachments(ids.map(id=>brandString<DraftAttachmentId>(id))),create:files=>native.createDrafts(binding.sessionId,files),add:ids=>input.addAttachments(ids.map(id=>brandString<DraftAttachmentId>(id))),release:rows=>native.releaseDraftAttachments(rows),notice:reason=>input.notify('error',draftContinuityCopy(requireI18n().getSnapshot().locale,reason))})
        const remove=draftAttachmentReviews.register(namespace,binding.sessionId,retained.review)
        return()=>{remove();retained.dispose()}
      },
    })},'teloa: 保留原生待发送输入作用域与本人附件草稿')
    // 身份读取可能先于原生上下文装配；已有检查阻止在真实 blocks 服务出现后立即重放。
    for(const sessionId of businessBlocks.keys())syncComposerBlock(sessionId)
    child.effect(()=>{
      const refresh=()=>void businessBuilder.connect(connection.generation.getSnapshot())
      let active:ReturnType<typeof child.sessions.binding>,offInput:Array<()=>void>=[]
      const notify=()=>{for(const listener of businessNativeListeners)listener()}
      const native=()=>{
        const id=mainSession.getSnapshot(),binding=id?child.sessions.binding(id):undefined
        if(binding!==active){for(const dispose of offInput)dispose();offInput=[];active=binding
          if(binding){const input=child.conversation.input.for(binding.ctx);offInput=[binding.session.subscribe(notify),input.state.subscribe(notify),homeSubmissionMonitor(id!).subscribe(notify)]}
        }
        notify()
      }
      const selected=()=>{void businessBuilder.followSession(mainSession.getSnapshot());native()}
      const off=[connection.generation.subscribe(()=>{refresh();native()}),connection.state.subscribe(native),mainSession.subscribe(selected),child.sessions.list.subscribe(native),work.subscribe(native),()=>{for(const dispose of offInput)dispose()}];refresh();native()
      return()=>{for(const dispose of off)dispose();businessBuilder.dispose();homeSubmissionMonitors.clear()}
    },'teloa: 业务搭建本人空间与连接生命周期')
    child.inject(['inputTriggers'],native=>{
      native.slots.inject('conversation.input.overlay',()=>native.slots.register({name:'conversation.input.overlay',id:'teloa-native-menu-viewport',order:-100,inject:sessionId=>{
        const scope=child.sessions.scope(sessionId),binding=child.sessions.binding(sessionId)
        return {dismissCommandMenu:()=>{
          if(!scope||!binding||child.sessions.scope(sessionId)!==scope||child.sessions.binding(sessionId)!==binding)return false
          const controller=native.inputTriggers.sessionOf(scope)
          const menu=controller.menu.getSnapshot()
          if(!menu.open||menu.hit?.trigger!=='/'||menu.groups.length!==1||menu.groups[0]?.source!=='command')return false
          controller.dismiss()
          return !controller.menu.getSnapshot().open
        }}
      }},NativeComposerMenuViewport))
    })
    child.slots.inject('conversation.input.dock',()=>child.slots.register({
      name:'conversation.input.dock',id:'teloa-submission-recovery',order:-110,
      inject:sessionId=>{
        return {monitor:homeSubmissionMonitor(sessionId)}
      },
    },HomeSubmissionNotice))

    child.slots.inject('teloa.conversation',()=>child.slots.register({
      name:'teloa.conversation',
      inject:sessionId=>{
        const binding=sessionId?child.sessions.binding(sessionId):undefined
        const input=binding?child.conversation.input.for(binding.ctx).state:undefined
        return {taskCreation:(openForm:(goal:string,scope:string)=>void)=>sessionId&&binding?createElement(TaskCreationNotice,{sessionId,storage:navigationStorage,events:taskCreationEventSource(binding.eventSource),openForm}):null,isHomeDraft:()=>!!sessionId&&homeSession.owns(sessionId),accept:()=>{if(sessionId)homeSession.accept(sessionId)},acceptance:{
          getSnapshot:()=>!!binding&&(binding.eventSource.getSnapshot().entries.some(entry=>entry.event.type==='user/message'&&entry.event.surfaceOp==='append'&&entry.event.data.source.kind==='user')||!!input?.getSnapshot().queue.some(item=>item.source.kind==='user'&&'rpcId'in item.source)),
          subscribe:(listener:()=>void)=>{const off=[binding?.eventSource.subscribe(listener),input?.subscribe(listener)];return()=>{for(const dispose of off)dispose?.()}},
        }}
      },
    },HomeNativeConversation))
    child.slots.inject('conversation.input.left',()=>child.slots.register({name:'conversation.input.left',id:'teloa-draft-file-review',order:85,inject:()=>({reviews:draftAttachmentReviews,owner:{getSnapshot:()=>businessBuilder.getSnapshot().namespace,subscribe:businessBuilder.subscribe}})},DraftAttachmentReview))
    child.slots.inject('conversation.input.left',()=>child.slots.register({
      name:'conversation.input.left',id:'teloa-work-context',order:80,
      inject:()=>({api:homeContextApi,work,taskRunChat,isNativeChild:(id:string)=>isNativeChildSession(child.sessions,brandString<SessionId>(id)),isAssistantContext:isHomeAssistantContext,block:homeContextBlock,roles:async()=>homeWorkAssigneeOptions((await roleWorkDirectory.list()).map(role=>({...role,storage:'persistent' as const})))}),
    },HomeComposerContext))
    child.slots.inject('conversation.input.dock',()=>child.slots.register({
      name:'conversation.input.dock',id:'teloa-work-requests',order:-105,
      inject:sessionId=>({work,call,isAssistantContext:isHomeAssistantContext,openTask:(id:string)=>requireActions().openTask(id),subscribeActivity:(listener:()=>void)=>child.sessions.binding(sessionId)?.eventSource.subscribe(listener)??(()=>{})}),
    },HomeWorkRequestsDock))

    child.effect(()=>{const off=observeMainSessionBinding(mainSession,child.sessions,work);return ()=>{off();workContext=undefined}},'teloa: 原生会话绑定同步')
    // 技能走原生 /，资料走原生 @（resourceSource）；不再叠加第二套选择器。
    child.slots.inject('conversation.input.dock',()=>child.slots.register({name:'conversation.input.dock',id:'teloa-binding',order:-100,inject:()=>({work,i18n:requireI18n()})},BindingStatus))
    child.slots.inject('conversation.input.dock',()=>child.slots.register({name:'conversation.input.dock',id:'teloa-session-capability',order:-98,inject:()=>({reader:sessionCapabilities,i18n:requireI18n()})},SessionCapabilityNotice))
    child.slots.inject('conversation.input.dock',()=>child.slots.register({
      name:'conversation.input.dock',id:'teloa-browser-stop',order:-95,
      inject:sessionId=>({i18n:requireI18n(),reader:createSessionBrowserStopReader(
        ()=>call('session-browser/status',{sessionId}),
        listener=>{
          const binding=child.sessions.binding(sessionId)
          const connectionState=(Reflect.get(child,'connection') as unknown as ConnectionHandle).state
          const off=[binding?.eventSource.subscribe(listener),binding?.session.subscribe(listener),connectionState.subscribe(listener),work.subscribe(listener),child.sessions.list.subscribe(listener)]
          return()=>{for(const dispose of off)dispose?.()}
        },
        ()=>sessionBrowserStopBindingReady(sessionId,work.getSnapshot(),child.sessions.list.getSnapshot().byId[sessionId]!==undefined,isNativeChildSession(child.sessions,sessionId)),
      )}),
    },SessionBrowserStopNotice))
    child.slots.inject('conversation.input.dock',()=>child.slots.register({name:'conversation.input.dock',id:'teloa-market-preparation',order:-80,inject:(sessionId)=>({work,preparation,resourceApi,resourceInput:nativePreparedInput(()=>{
      const snapshot=work.getSnapshot()
      if(snapshot.status!=='ready'||snapshot.sessionId!==sessionId||mainSession.getSnapshot()!==sessionId)throw Error('目标会话已切换或尚未就绪。')
      const scope=child.sessions.scope(sessionId)
      if(!scope)throw Error('目标会话作用域不可用。')
      return {state:child.conversation.input.for(scope).state,running:child.sessions.list.getSnapshot().byId[sessionId]?.running??true,text:request=>scope.bail(scope,'slash/input-insert-text',request),reference:request=>scope.bail(scope,'slash/input-insert-reference',request)}
    }),validateTask:async(row:import('./prompt-preparation.js').PreparedPrompt)=>{const current=await objectConversationApi.taskContext(row.sourceId,row.sessionId,row.sourceVersion);if(JSON.stringify(current)!==row.taskSnapshot){preparation.invalidate(row.sourceId);throw Error('任务、负责员工或会话关联已变化，请返回任务重新准备。')}},openSource:(id:string,kind?:'home'|'task')=>kind==='task'?requireActions().openTask(id):kind==='home'?requireActions().navigate('home'):requireActions().openMarket(undefined,id)})},PreparedPromptCard))
    child.slots.inject('conversation.input.dock',()=>child.slots.register({name:'conversation.input.dock',id:'teloa-resource-recovery',order:-90,inject:()=>({api:resourceApi,work})},ResourceRecovery))
    // 输入框「下一条建议」（对齐 Codex Composer predictions）：框内灰字，Tab 才放进草稿、绝不发送。
    // 只有开始输入、Tab 采纳或 Escape 才结束；点消息区或点进输入框但未输入时保持显示。
    child.slots.inject('conversation.input.dock',()=>child.slots.register({name:'conversation.input.dock',id:'teloa-composer-suggestion',order:-70,inject:(sessionId)=>{
      try{
        const scope=child.sessions.scope(sessionId)
        return {
          input:scope?child.conversation.input.for(scope).state:IDLE_INPUT_STATE,
          running:child.sessions.list.getSnapshot().byId[sessionId]?.running??false,
          events:child.sessions.binding(sessionId)?.eventSource,
          // 模型候选：宿主走本人 BYOK；关闭或切换会话时取消，失败不显示。
          suggest:async(signal?:AbortSignal,options?:{cacheOnly:true})=>{
            try{
              const response=await call('composer-suggestion/read',{sessionId,...(options?.cacheOnly===true?{cacheOnly:true}:{})},signal) as {text?:string|null}|null
              return typeof response?.text==='string'?response.text:null
            }catch{return null}
          },
          insertText:(text:string)=>{
            if(mainSession.getSnapshot()!==sessionId)throw Error('目标会话已切换。')
            const live=child.sessions.scope(sessionId)
            if(!live)throw Error('目标会话作用域不可用。')
            const current=child.conversation.input.for(live).state.getSnapshot()
            live.bail(live,'slash/input-insert-text',{text,span:{start:0,end:current.draft.length,draftRev:current.draftRev}})
          },
        }
      }catch{return {input:IDLE_INPUT_STATE,running:false,insertText:()=>{}}}
    }},ComposerSuggestionDock))
    child.slots.inject('conversation.session.header.utilities',()=>child.slots.register({name:'conversation.session.header.utilities',id:'teloa-role-identity',order:70,inject:()=>({readIdentity:(sessionId:string)=>readSessionRoleIdentity(sessionId,{links:id=>objectConversationApi.bySession(id),roles:()=>roleApi.list()})})},RoleConversationIdentity))
    for(const key of ['teloa_work_dispatch','teloa_work_collect_reports','teloa_work_status','teloa_work_stop','teloa_work_resume'])child.slots.inject('tool.call.toolview',()=>child.slots.register({name:'tool.call.toolview',key,inject:()=>({call,openTask:(id:string)=>requireActions().openTask(id)})},HomeWorkRequestCard))
    for(const key of ['teloa_plans_create','teloa_plans_change','teloa_plans_update'])child.slots.inject('tool.call.toolview',()=>child.slots.register({name:'tool.call.toolview',key,inject:()=>({directory:conversationPlans,api:planApi,roleName:async(id:string)=>(await roleApi.list()).find(role=>role.id===id)?.name??''})},ConversationPlanCard))
    child.slots.inject('conversation.chat.turnTail',()=>child.slots.register({name:'conversation.chat.turnTail',id:'teloa-scheduled-plans',order:60,inject:sessionId=>{
      const events=child.sessions.binding(sessionId)?.eventSource,empty={entries:[]}
      return {directory:conversationPlans,api:planApi,roleName:async(id:string)=>(await roleApi.list()).find(role=>role.id===id)?.name??'',events:{subscribe:(listener:()=>void)=>events?.subscribe(listener)??(()=>{}),getSnapshot:()=>events?.getSnapshot()??empty}}
    }},ConversationPlanTurnCards))
    // BIZ-008：会话卡片的分享草案应用复用真实 template-share acceptance（同一份 v2 接收链路），不 New 假接口。
    let objectShareAcceptance: ReturnType<typeof createShareAcceptance> | undefined
    const shareAcceptanceForObjectCards = () => objectShareAcceptance ??= createShareAcceptance(navigationStorage, {
      createRole: async (fields, requestId) => (await roleApi.create(fields, requestId)).id,
      industry: {
        publicSkill: input => readPublicCatalogSkill(marketCatalogApi, marketContentApi, input),
        target: async () => { const space = await businessSpaceApi.current(); return { kind: 'existing', spaceId: space.id, expectedVersion: space.version } },
        importContent: (item, requestId) => marketContentApi.importIndustry(item, requestId),
        load: request => industryLoadApi.create(request),
        getLoad: loadId => industryLoadApi.get(loadId),
        installSkill: async (source, requestId) => {
          const pending = skillInstallApi.pending()
          if (pending && pending.requestId !== requestId) return { state: 'pending' as const }
          const input = { kind: 'industry' as const, ...source }
          const saved = pending ? await skillInstallApi.recover() : await (async () => { const preview = await skillInstallApi.preview(input); return skillInstallApi.install({ requestId, source: input, expectedBundleHash: preview.bundleHash, ...(preview.trustHash ? { expectedTrustHash: preview.trustHash } : {}) }) })()
          return saved.state === 'installed' ? { state: 'installed' as const, installationId: saved.id, nativeName: saved.native.name } : { state: 'pending' as const }
        },
        readiness: loadId => industryLoadApi.readiness(loadId),
        prepare: async loadId => { const readiness = await industryLoadApi.readiness(loadId); if (!readiness.counts.auto) return readiness; const receipt = await industryLoadApi.prepare(loadId, readiness.digest, { activate: false }); return receipt.readiness ?? industryLoadApi.readiness(loadId) },
        roles: async loadId => (await industryRoleApi.list()).map(row => ({ loadId: row.loadId, itemInstanceId: row.itemInstanceId, state: row.state, ...(row.role ? { roleId: row.role.id } : {}) })),
        team: async seed => { const saved = await findIndustryTeam(groupApi, seed); return saved ? { groupId: saved.group.id } : undefined },
      },
    })
    const objectCardPorts={readProject:async(id:string)=>(await projectApi.get(id)).project,readTask:async(id:string)=>(await taskApi.list()).find(task=>task.id===id),openProject:(project:import('@teloa/contract').WorkProject)=>requireActions().openBusiness({scope:project.scope,section:'projects',id:project.id}),openTask:(id:string)=>requireActions().openTask(id),readCapability:async(receipt:import('./conversation-object-receipts.js').ConversationObjectReceipt)=>{
      if(receipt.kind==='extension'){
       const locale=requireI18n().getSnapshot().locale,copy=(cn:string,tw:string,en:string)=>locale.startsWith('zh')?(/zh-(TW|HK|Hant)/.test(locale)?tw:cn):en
       const extension=(await bundledExtensionsApi.list()).find(row=>row.id===receipt.id)
       if(!extension)throw Error('扩展已不可用。')
       return {id:extension.id,ownerId:'local:teloa-owner',title:extension.id==='local-embedding'?copy('本地检索','本機檢索','Local retrieval'):copy('IM 通道','IM 通道','IM channels'),version:extension.version,state:extension.state,description:extension.id==='local-embedding'?copy('本人资料的本地检索','本人資料的本機檢索','Local retrieval of your resources'):copy('会话消息通道','會話訊息通道','Conversation messaging channels')}
      }
      if(receipt.kind!=='connector'||!receipt.connectorKind)throw Error('能力身份不正确。')
      const instance=await(receipt.connectorKind==='data-source'?industryDataSourceApi:receipt.connectorKind==='execution-tool'?industryExecutionToolApi:industryMcpConnectionApi).get(receipt.id)
      if(instance.ownerId!=='local:teloa-owner')throw Error('连接能力不属于当前本人。')
      const load=await industryLoadApi.get(instance.loadId),item=load.items.find(row=>row.instanceId===instance.itemInstanceId)
      if(load.ownerId!==instance.ownerId||!item)throw Error('连接能力来源已不可用。')
      return {id:instance.id,ownerId:instance.ownerId,title:item.title,version:instance.revision,state:instance.state,description:load.templateTitle+' · '+instance.scope}
     },resources:resourceApi,readSkill:async(installationId:string,scope?:string)=>{
      if(scope)return callWithReceipt('business-skill-edits/get',{installationId,scope})
      const installation=await skillInstallApi.get(installationId)
      if(installation.ownerId!=='local:teloa-owner')throw Error('技能安装不属于当前本人。')
      if(installation.source.kind!=='atomic'){
       const [load,availability,selected]=await Promise.all([industryLoadApi.get(installation.source.loadId),skillAvailabilityApi.get(installationId),callWithReceipt('skill-selections/get',{nativeName:installation.native.name})])
       if(!selected.ok)throw Object.assign(Error(selected.error.message),{code:selected.error.code})
       return {kind:'industry',installation,load,availability,selection:selected.value}
      }
      const result=await callWithReceipt('skill-edits/get',{installationId});if(!result.ok)throw Object.assign(Error(result.error.message),{code:result.error.code});return result.value
     },openIndustrySkill:(target:{loadId:string;itemInstanceId:string;scope:string})=>requireActions().openIndustryResources(target),openResource:(id:string)=>requireActions().openResource(id),openResources:(draftId?:string)=>requireActions().openResources(draftId),readRole:async(id:string)=>(await roleApi.list()).find(role=>role.id===id),readGroup:async(id:string)=>(await groupApi.get(id)).group,drafts:pageCreateApi,openPlanDraft:planDraftApi.openDraft,openRoleDraft:planDraftApi.openDraft,mcp:createManagedMcpConnectionApi(marketCatalogCall),openRole:(id:string)=>requireActions().previewRole(id),openGroup:(id:string)=>requireActions().openGroupTopic(id,''),openCapabilities:()=>requireActions().openCapabilityCatalog(),settleShareDraft:async(draft:import('@teloa/contract').PageCreateDraft)=>{await pageCreateApi.settle({requestId:crypto.randomUUID(),draftId:draft.id,expectedBodyHash:draft.bodyHash,outcome:'discarded'})},acceptShareDraft:async(pkg:import('./share-package-plan.js').SharePackage,choice:{scope:string;skills:readonly string[]})=>{if(!isSharePackageV2(pkg))throw Error('当前只支持 v2 分享包的应用；请从接收模板入口打开。');const result=await shareAcceptanceForObjectCards().accept(pkg,{scope:choice.scope,skills:[...choice.skills]});return {roleIds:result.roleIds,...(result.loadId?{loadId:result.loadId}:{}),...(result.groupId?{groupId:result.groupId}:{}),...(result.coordinatorRoleId?{coordinatorRoleId:result.coordinatorRoleId}:{})}}}
    for(const key of conversationObjectToolNames)child.slots.inject('tool.call.toolview',()=>child.slots.register({name:'tool.call.toolview',key,inject:sessionId=>{
      const events=child.sessions.binding(sessionId)?.eventSource,empty={entries:[]}
      return {...objectCardPorts,sessionId,events:{subscribe:(listener:()=>void)=>events?.subscribe(listener)??(()=>{}),getSnapshot:()=>events?.getSnapshot()??empty}}
    }},ConversationObjectToolCard))
    child.slots.inject('conversation.chat.turnTail',()=>child.slots.register({name:'conversation.chat.turnTail',id:'teloa-object-receipts',order:61,inject:sessionId=>{
      const events=child.sessions.binding(sessionId)?.eventSource,empty={entries:[]}
      return {...objectCardPorts,sessionId,events:{subscribe:(listener:()=>void)=>events?.subscribe(listener)??(()=>{}),getSnapshot:()=>events?.getSnapshot()??empty}}
    }},ConversationObjectTurnCards))
    child.slots.inject('tool.call.toolview',()=>child.slots.register({name:'tool.call.toolview',key:'teloa_capabilities',inject:()=>({work,i18n:requireI18n()})},CapabilitiesToolCard))
    child.slots.inject('tool.call.toolview',()=>child.slots.register({name:'tool.call.toolview',key:'teloa_knowledge_save_message',inject:()=>({openResources:(resourceId?:string)=>resourceId?requireActions().openResource(resourceId):requireActions().openResources()})},KnowledgeSaveReceiptCard))
  })
  ctx.inject(['inputTriggers'],child=>{
    const triggers=Reflect.get(child,'inputTriggers') as InputTriggerServiceContract
    const employeeSelection=async(sessionId:string,signal:AbortSignal)=>{
      const native=requireWorkContext(),id=brandString<SessionId>(sessionId),binding=native.sessions.binding(id)
      const assertInput=()=>{signal.throwIfAborted();const selected=work.getSnapshot();if(mainSession.getSnapshot()!==id||native.sessions.binding(id)!==binding||!binding||selected.status!=='ready'||selected.sessionId!==id||selected.conversation?.sessionId!==id)throw Error('会话已切换，请回到原输入后重新选择员工。')}
      assertInput()
      const eligibility=await call('work-context/eligibility',{sessionId},signal) as {sessionId?:unknown;eligible?:unknown}
      if(eligibility.sessionId!==sessionId||eligibility.eligible!==true)throw Error('请在工作台普通会话中选择员工；任务及员工专属会话保留原归属。')
      const [context,roles,scopes]=await Promise.all([homeContextApi.read(sessionId),roleApi.list(),businessScopeApi.list(signal)])
      assertInput()
      const scopeId=context?.scopeId??'general',scopeTitle=scopeId==='general'?'':scopes.find(scope=>scope.scope===scopeId)?.title
      if(scopeTitle===undefined)throw Error('当前业务已变化，请重新核对。')
      return {context,rows:employeeMentionCandidates(roles.filter(role=>role.scopes.some(scope=>scope==='general'||scopes.some(available=>available.scope===scope))),scopeId,scopeTitle).map(row=>({...row,scopeTitle:scopeId==='general'?roles.find(role=>role.id===row.roleId)!.scopes.map(scope=>scopes.find(available=>available.scope===scope)?.title??(scope==='general'?(requireI18n().getSnapshot().locale.startsWith('zh')?'通用工作':'General work'):scope)).join(' · '):scopeTitle})),assertInput}
    }
    child.effect(()=>triggers.registerSource(employeeMentionSource({
      locale:()=>requireI18n().getSnapshot().locale,
      candidates:async(sessionId,signal)=>(await employeeSelection(sessionId,signal)).rows,
      verify:async(sessionId,reference,signal)=>{
        const selected=await employeeSelection(sessionId,signal),role=selected.rows.find(row=>row.roleId===reference.roleId&&row.roleVersion===reference.roleVersion)
        if(!role||role.state==='retired')throw Error('所选员工或版本已变化，原文已保留，请重新选择。')
        const context=await homeContextApi.read(sessionId);selected.assertInput()
        if(JSON.stringify(context)!==JSON.stringify(selected.context))throw Error('当前业务已变化，原文已保留，请重新选择员工。')
      },
    })),'teloa: 原生员工引用来源')
    child.effect(()=>triggers.registerSource(resourceSource(resourceApi)),'teloa: 原生知识库引用来源')
    child.effect(()=>triggers.registerSource(applicationTargetSource({call,currentSession:()=>mainSession.getSnapshot(),generation:()=>String(connection.generation.getSnapshot())+':'+connection.state.getSnapshot(),draft:sessionId=>{
      const input=conversationDraftInput(sessionId)
      if(!input)throw Error('原消息输入尚未准备，请重新选择应用目标。')
      return input.state.getSnapshot().draft
    }})),'teloa: 本条消息的应用目标')
    child.effect(()=>triggers.registerSource(businessRecordReferenceSource()),'teloa: 原生业务记录引用来源')
  })
}
