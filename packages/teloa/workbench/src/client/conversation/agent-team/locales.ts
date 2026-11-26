/** Agent Teams Web dictionaries. */

/** Simplified Chinese dictionary and key source. */
export const zh = {
  trigger: '智能体团队',
  loading: '正在加载团队…',
  unavailable: 'Team 暂不可用',
  failure: '团队持久记录无效：{message}',
  empty: '暂无共享任务，可以通过对话创建',
  roster: '成员',
  tasks: '共享任务',
  model: '模型',
  open: '打开成员会话',
  openFailed: '未能打开成员详情',
  current: '当前会话',
  owner: 'Owner',
  unowned: '未分配',
  blockedBy: '依赖',
  writeScopes: '写入范围',
  ready: '可开始',
  blocked: '被依赖阻塞',
  'task.expand': '展开',
  'task.collapse': '收起',
  'memberStatus.running': '运行中',
  'memberStatus.inactive': '未运行',
  'memberStatus.provisioning': '准备中',
  'memberStatus.failed': '失败',
  'status.pending': '待处理',
  'status.in_progress': '进行中',
  'status.completed': '已完成',
} satisfies Record<string, string>

/** Agent Teams locale key union. */
export type TeamKey = keyof typeof zh

/** English dictionary checked against the Chinese key set. */
export const en = {
  trigger: 'Agent Team',
  loading: 'Loading Team…',
  unavailable: 'Team is unavailable',
  failure: 'Invalid persisted Team record: {message}',
  empty: 'No shared tasks yet. Create them through the conversation.',
  roster: 'Members',
  tasks: 'Shared tasks',
  model: 'Model',
  open: 'Open member conversation',
  openFailed: 'Could not open member details',
  current: 'Current chat',
  owner: 'Owner',
  unowned: 'Unowned',
  blockedBy: 'Blocked by',
  writeScopes: 'Write scopes',
  ready: 'Ready',
  blocked: 'Blocked by dependencies',
  'task.expand': 'Show more',
  'task.collapse': 'Show less',
  'memberStatus.running': 'Running',
  'memberStatus.inactive': 'Inactive',
  'memberStatus.provisioning': 'Provisioning',
  'memberStatus.failed': 'Failed',
  'status.pending': 'Pending',
  'status.in_progress': 'In progress',
  'status.completed': 'Completed',
} satisfies Record<TeamKey, string>

export type TeamTranslate = (key: TeamKey, values?: Record<string, string>) => string

export function teamTranslation(locale: string): TeamTranslate {
  const messages = locale.toLowerCase().startsWith('zh') ? zh : en
  return (key, values) =>
    messages[key].replace(/\{(\w+)\}/g, (match, name) => values?.[name] ?? match)
}

/** Teloa's original conversation labels, with the product's current checklist terminology. */
const product: Partial<Record<TeamKey, [string, string]>> = {
  trigger: ['执行小组', 'Task team'],
  loading: ['正在加载执行小组…', 'Loading task team…'],
  unavailable: ['执行小组暂不可用', 'Task team is unavailable'],
  roster: ['负责人和执行助手', 'Lead and task assistants'],
  tasks: ['分工清单', 'Task checklist'],
  empty: ['尚未建立分工清单。', 'No task checklist yet.'],
  owner: ['由谁承担', 'Assignee'],
  current: ['负责人', 'Lead'],
  'memberStatus.inactive': ['空闲', 'Idle'],
}
export function productTeamTranslation(locale: string): TeamTranslate {
  const base = teamTranslation(locale)
  const index = locale.toLowerCase().startsWith('zh') ? 0 : 1
  return (key, values) => product[key]?.[index] ?? base(key, values)
}
