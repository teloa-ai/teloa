import { optionLabel } from '../display/option-label.ts'

type Edition = { documentId: string; title: string; version: number; digest: string }

export function materialChoiceLabel<T extends Edition>(edition: T, choices: readonly T[]): string {
  return optionLabel(
    edition,
    choices,
    (row) => row.title + ' · v' + row.version,
    (row) => row.documentId + ':' + row.version + ':' + row.digest,
  )
}
