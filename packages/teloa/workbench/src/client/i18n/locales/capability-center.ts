const rows = [
  ['title', '能力中心', '能力中心', 'Capability center'],
  [
    'description',
    '管理已有能力，发现能帮你完成工作的技能和连接器。',
    '管理現有能力，探索能協助你完成工作的技能與連接器。',
    'Manage your capabilities and discover skills and connectors for your work.',
  ],
  ['mode', '浏览与管理', '瀏覽與管理', 'Browse and manage'],
  ['mine', '我的', '我的', 'Mine'],
  ['discover', '发现', '探索', 'Discover'],
  ['createOrImport', '创建或导入', '建立或匯入', 'Create or import'],
  ['connectors', '连接器', '連接器', 'Connectors'],
  [
    'searchDiscover',
    '搜索员工、团队和资源',
    '搜尋員工、團隊及資源',
    'Search employees, teams, and resources',
  ],
  ['search', '搜索我的资源', '搜尋我的資源', 'Search my resources'],
  ['noMatch', '没有找到匹配的资源', '找不到符合條件的資源', 'No matching resources'],
  ['clear', '清空搜索', '清除搜尋', 'Clear search'],
  ['closeDetail', '关闭详情', '關閉詳情', 'Close details'],
  ['tools', '已发现 {count} 项工具', '已探索到 {count} 項工具', '{count} tools discovered'],
  ['all', '全部', '全部', 'All'],
  ['skill.loading', '正在核对安装状态', '正在核對安裝狀態', 'Checking installation'],
  ['skill.unverified', '安装状态未核验', '安裝狀態未核驗', 'Installation not verified'],
  ['skill.not-installed', '尚未安装', '尚未安裝', 'Not installed'],
  ['skill.preparing', '安装待核对', '安裝待核對', 'Installation pending review'],
  ['skill.installed', '已安装并可用', '已安裝並可用', 'Installed and available'],
  [
    'skill.unlinked',
    '已安装，未关联此业务',
    '已安裝，未關聯此業務',
    'Installed, not linked to this business',
  ],
  [
    'skill.installed-unverified',
    '已安装，可用性未核验',
    '已安裝，可用性未核驗',
    'Installed, availability not verified',
  ],
  ['skill.disabled', '已停用', '已停用', 'Disabled'],
  ['skill.missing', '已安装，但未找到', '已安裝，但未找到', 'Installed, but not found'],
  [
    'skill.shadowed',
    '已安装，被同名技能遮蔽',
    '已安裝，被同名技能遮蔽',
    'Installed, shadowed by another skill',
  ],
  ['skill.mismatch', '需核对安装版本', '需核對安裝版本', 'Review installed version'],
  [
    'skill.next.installed',
    '查看当前业务的技能配置。',
    '查看目前業務的技能設定。',
    'View this business’s skill configuration.',
  ],
  [
    'skill.next.unlinked',
    '关联到当前业务后使用。',
    '關聯至目前業務後使用。',
    'Link the skill to this business to use it.',
  ],
  ['myResources', '我的资源', '我的資源', 'My resources'],
  [
    'myResourcesHint',
    '已在本机可用的技能、连接、任务模板与扩展；按分组查看，详情在右侧展开。',
    '本機已可使用的技能、連線、任務範本與擴充；按分組查看，詳情在右側展開。',
    'Skills, connections, task templates and extensions available on this Mac, grouped on demand with details on the right.',
  ],
  ['myApps', '我的应用', '我的應用程式', 'My apps'],
  [
    'myAppsHint',
    '已添加或已连接的应用与技能库。',
    '已新增或已連線的應用程式與技能庫。',
    'Apps and skill libraries you have added or connected.',
  ],
  ['groupsAria', '我的资源分组', '我的資源分組', 'My resource groups'],
  ['create', '新建', '新增', 'Create'],
  ['pendingDrafts', '待确认 {count}', '待確認 {count}', '{count} to confirm'],
  ['localTemplates', '本机创建的任务模板', '本機建立的任務範本', 'Task templates created here'],
  [
    'templatesHint',
    '已有模板仍可查看并用作计划；重复的工作直接从原任务再做一次。',
    '既有範本仍可查看並用作計劃；重複的工作直接從原任務再做一次。',
    'Existing templates can still be viewed and used for plans. For repeated work, run it again from the original task.',
  ],
] as const
export type CapabilityCenterMessageKey = `capabilityCenter.${(typeof rows)[number][0]}`
export const CAPABILITY_CENTER_MESSAGE_KEYS = rows.map(
  (row) => `capabilityCenter.${row[0]}` as CapabilityCenterMessageKey,
)
const column = (i: 1 | 2 | 3) =>
  Object.fromEntries(rows.map((row) => [`capabilityCenter.${row[0]}`, row[i]])) as Readonly<
    Record<CapabilityCenterMessageKey, string>
  >
export const capabilityCenterMessages = { 'zh-CN': column(1), 'zh-Hant': column(2), en: column(3) }
export const capabilityCenterHongKongMessages = {
  ...column(2),
  'capabilityCenter.description': '管理現有能力，探索能幫你完成工作的技能及連接器。',
  'capabilityCenter.myApps': '我的應用程式',
  'capabilityCenter.myAppsHint': '已新增或已連線的應用程式及技能庫。',
  'capabilityCenter.myResourcesHint':
    '本機已可使用的技能、連線、任務範本及擴充；按分組查看，詳情在右側展開。',
}
