import { dashboardShareLimits, type DashboardShareSnapshot } from '@teloa/protocol'
const fail = (code: string) => Object.assign(Error(code), { code })
/** RFC 4180 转义；文字中的表格公式前缀加单引号，不让来源内容在表格软件里执行。 */
function cell(value: unknown): string {
  let text = value === null ? '' : String(value)
  if (/^[\s]*[=+@-]/.test(text) && !/^\s*-?\d+(?:\.\d+)?\s*$/.test(text)) text = "'" + text
  return '"' + text.replace(/"/g, '""') + '"'
}

export function dashboardShareEdition(board: DashboardShareSnapshot['board']) {
  return (
    'v' + board.version + (board.presentationRevision ? ' · r' + board.presentationRevision : '')
  )
}

export function dashboardShareCsv(snapshot: DashboardShareSnapshot): Blob {
  if (snapshot.raw.state !== 'ready') throw fail('teloa/dashboard-share-no-raw')
  const sections = snapshot.raw.sections,
    keys = [...new Set(sections.flatMap((s) => s.columns))]
  const fields = [
    'dashboard.scope',
    'dashboard.id',
    'dashboard.version',
    'dashboard.version_id',
    'dashboard.presentation_revision',
    'dashboard.time_range',
    'dashboard.captured_at',
    'dashboard.snapshot_sha256',
    'widget.id',
    'view.id',
    'object_type.id',
    'record.id',
    'record.version',
    'record.fact',
  ]
  const lines = [fields.concat(keys).map(cell).join(',')]
  const encoder = new TextEncoder()
  let bytes = encoder.encode(lines[0]).byteLength + 5,
    count = 0
  for (const section of sections) {
    for (const row of section.rows) {
      if (++count > dashboardShareLimits.rows) throw fail('teloa/dashboard-share-limit')
      const line = [
        snapshot.teamId,
        snapshot.board.id,
        snapshot.board.version,
        snapshot.board.versionId,
        snapshot.board.presentationRevision,
        snapshot.board.timeRange?.selected ?? 'all',
        snapshot.capturedAt,
        snapshot.digest,
        section.widget + 1,
        section.viewId,
        section.typeId,
        row.recordId,
        row.versionId,
        row.factId,
        ...keys.map((key) => (section.columns.includes(key) ? (row.fields[key] ?? null) : null)),
      ]
        .map(cell)
        .join(',')
      bytes += encoder.encode(line).byteLength + 2
      if (bytes > dashboardShareLimits.bytes) throw fail('teloa/dashboard-share-limit')
      lines.push(line)
    }
  }
  return new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })
}
export function dashboardShareFilename(snapshot: DashboardShareSnapshot, extension: 'png' | 'csv') {
  return (
    'dashboard-' +
    snapshot.board.id +
    '-' +
    (snapshot.board.timeRange?.selected ?? 'all') +
    '-' +
    snapshot.digest.slice(0, 12) +
    '.' +
    extension
  )
}
/** 下载只读取当前固定 Blob，不创建公开 URL。 */
export function downloadDashboardShare(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob),
    anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
