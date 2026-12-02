/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'presented.retry': '重试',
  'presented.preview': '在侧边栏预览',
  'changes.title': '已编辑 {count} 个文件',
  'changes.singleTitle': '已编辑 {name}',
  'changes.added': '+{count}',
  'changes.deleted': '-{count}',
  'changes.binary': '二进制',
  'changes.openReview': '在侧边栏查看本轮改动',
  'changes.all': '全部 {count} 个文件',
  'changes.expandAria': '展开全部 {count} 个改动文件',
  'changes.collapse': '收起',
  'changes.collapseAria': '收起改动文件列表',
  'changes.oversized': '过大',
  'changes.viewDiff': '查看 {name} 的改动',
  'review.title': '第 {turn} 轮改动',
  'review.selectFile': '选择要查看的文件',
  'review.split': '切换为左右对比',
  'review.unified': '切换为单栏对比',
  'review.splitAria': '左右对比',
  'review.wrap': '开启自动换行',
  'review.nowrap': '关闭自动换行',
  'review.wrapAria': '自动换行',
  'review.openFile': '在侧边栏打开整个文件',
  'review.openFileAria': '在侧边栏打开 {name}',
  'diff.loading': '正在读取改动…',
  'diff.missing': '这轮改动的内容已不可用',
  'diff.error': '无法读取改动',
  'diff.binary': '二进制文件，无法显示改动',
  'diff.oversized': '文件过大，无法显示改动',
  'diff.created': '本轮新建的文件',
  'diff.deleted': '本轮删除的文件',
  'diff.unchanged': '两侧内容相同',
  'diff.coarse': '逐行对比超时，按整个文件替换显示',
  'diff.truncated': '只显示前 {count} 行',
}

/** English dictionary (same key set). */
export const en: Record<ReviewKey, string> = {
  'presented.retry': 'Retry',
  'presented.preview': 'Preview in sidebar',
  'changes.title': 'Edited {count} files',
  'changes.singleTitle': 'Edited {name}',
  'changes.added': '+{count}',
  'changes.deleted': '-{count}',
  'changes.binary': 'binary',
  'changes.openReview': 'Review this turn’s changes in the sidebar',
  'changes.all': 'All {count} files',
  'changes.expandAria': 'Show all {count} changed files',
  'changes.collapse': 'Collapse',
  'changes.collapseAria': 'Collapse changed files',
  'changes.oversized': 'too large',
  'changes.viewDiff': 'View changes to {name}',
  'review.title': 'Review · turn {turn}',
  'review.selectFile': 'Choose the file to review',
  'review.split': 'Switch to split view',
  'review.unified': 'Switch to unified view',
  'review.splitAria': 'Split view',
  'review.wrap': 'Enable line wrap',
  'review.nowrap': 'Disable line wrap',
  'review.wrapAria': 'Line wrap',
  'review.openFile': 'Open the whole file in the sidebar',
  'review.openFileAria': 'Open {name} in sidebar',
  'diff.loading': 'Reading changes…',
  'diff.missing': 'The contents of this turn’s changes are no longer available',
  'diff.error': 'Could not read the changes',
  'diff.binary': 'Binary file; changes cannot be shown',
  'diff.oversized': 'File too large; changes cannot be shown',
  'diff.created': 'Created in this turn',
  'diff.deleted': 'Deleted in this turn',
  'diff.unchanged': 'Both sides hold the same lines',
  'diff.coarse': 'Line comparison timed out; shown as a whole-file replacement',
  'diff.truncated': 'Showing the first {count} lines',
}

/** Union of this namespace's dictionary keys. */
export type ReviewKey = keyof typeof zh

export function turnReviewLabels(locale: string) {
  const chinese = locale.startsWith('zh')
  return chinese
    ? {
        enable: '留存本轮文件差异',
        title: '本轮文件差异',
        unavailable: '本轮文件差异已不可用',
        offline: '原执行环境离线。请重连后重试。',
        empty: '本轮没有可查看的文件差异。',
        scope: 'Git 工作树对照包含本轮期间发生的改动。其他目录记录本轮文件工具的改动。',
        limit: '仅显示部分文件。',
      }
    : {
        enable: 'Keep file changes for this turn',
        title: 'File changes for this turn',
        unavailable: 'This comparison is no longer available',
        offline: 'The original environment is offline. Reconnect and retry.',
        empty: 'No file changes are available for this turn.',
        scope:
          'Shows up to 8 small text files changed by the write or edit tool in the project directory.',
      }
}
