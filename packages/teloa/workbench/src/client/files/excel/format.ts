/** Filename suffixes supported by the offline spreadsheet parsers. */
export type ExcelFormat = 'xlsx' | 'xls' | 'csv' | 'tsv'

export function excelFormat(path: string): ExcelFormat | undefined {
  const suffix = path.match(/\.([a-z0-9]+)$/iu)?.[1]?.toLowerCase()
  if (suffix === 'xlsx' || suffix === 'xls' || suffix === 'csv' || suffix === 'tsv') return suffix
}
