/** Display values supplied to the retained comparison panel. No platform update endpoint is enabled. */
export type EmployeeTemplateField =
  | 'name'
  | 'avatarKey'
  | 'duty'
  | 'dataScope'
  | 'executionScope'
  | 'responsibility'
  | 'runtimeConfig'
export interface EmployeeFieldDifference {
  field: EmployeeTemplateField
  current: string
  candidate: string
  change: 'update' | 'keep-local' | 'conflict'
}
export interface EmployeeUpgradePreview {
  digest: string
  items: {
    itemInstanceId: string
    change: { name: string; mayPause: boolean; fields: EmployeeFieldDifference[] }
  }[]
}
export type EmployeeUpgradeChoices = Record<string, 'keep-local' | 'use-template'>
