import {applicationManagementToolNames} from '@teloa/contract'
import {businessBuilderToolNames} from './business-builder-tools.ts'
import {businessDefinitionToolNames} from './business-definition-tools.ts'
import {businessResourceDraftToolNames} from './business-resource-draft-tools.ts'
import {teamConfigurationChatToolName} from './team-configuration-chat.ts'
import {businessResponsibilityToolNames} from './business-responsibility-tools.ts'
import {capabilityDraftToolNames,customMcpToolNames} from './capability-draft-tools.ts'
import {capabilityManagementToolNames} from './capability-management-tools.ts'
import {employeeToolNames} from './employee-tools.ts'
import {employeeKnowledgeManagementToolNames} from './employee-knowledge-tools.ts'
import {groupToolNames} from './group-tools.ts'
import {groupWorkLinkToolNames} from './group-work-link-tools.ts'
import {industryPlanToolNames} from './industry-plan-tools.ts'
import {knowledgeToolNames} from './knowledge-tools.ts'
import {libraryToolNames} from './library-tools.ts'
import {marketSessionToolNames} from './market-session-tools.ts'
import {marketReviewToolNames} from './market-review-tools.ts'
import {methodReuseToolNames} from './method-reuse-tools.ts'
import {pageCreateToolNames} from './page-create-tools.ts'
import {planToolNames} from './plan-tools.ts'
import {projectToolNames} from './project-tools.ts'
import {skillEditToolNames} from './skill-edit-tools.ts'
import {skillInstallToolNames} from './skill-install-tools.ts'
import {taskConfigurationToolNames} from './task-configuration-tools.ts'
import {taskMaterialToolNames} from './task-material-tools.ts'

/**
 * 平台维护入口。沿各工具族的正式名称登记，新增同族工具自动受约束。
 * 业务记录、成果、已绑定知识／项目资料及运行上下文不属于这里，仍由实际执行主体授权。
 * 个人任务／项目与业务搭建保留各自范围规则，本表不授予任何具体资源权限。
 */
export const platformConfigurationToolNames:readonly string[]=Object.freeze([...new Set([
 ...businessBuilderToolNames,...businessDefinitionToolNames,...businessResourceDraftToolNames,teamConfigurationChatToolName,...businessResponsibilityToolNames,
 ...capabilityDraftToolNames,...customMcpToolNames,...capabilityManagementToolNames,...applicationManagementToolNames,
 ...employeeToolNames,...employeeKnowledgeManagementToolNames,...groupToolNames,...groupWorkLinkToolNames,
 ...industryPlanToolNames,...knowledgeToolNames,...libraryToolNames,...marketSessionToolNames,...marketReviewToolNames,
 ...methodReuseToolNames,...pageCreateToolNames,...planToolNames,...projectToolNames,
 ...skillEditToolNames,...skillInstallToolNames,...taskConfigurationToolNames,...taskMaterialToolNames,
])])
