import type { ReportDetail } from '@teloa/protocol'

export function reportDownload(task: string, report: ReportDetail) {
  const markdown = '# ' + report.title + '\n\n' + report.report.body + '\n'
  return {
    download: 'teloa-' + task + '-v' + report.version + '.md',
    href: 'data:text/markdown;charset=utf-8,' + encodeURIComponent(markdown),
  }
}
