/** Counts in one read of an archived team's platform records. The preview grants no write capability. */
export interface TeamPurgePreview {
  teamId: string
  title: string
  archivedAt: string
  lifecycleRevision: number
  checkedAt: string
  proof: string
  team: {
    preparations: number
    employees: number
    plans: number
    tasks: number
    records: number
    reportVersions: number
    employeeMemories: number
  }
  independent: { sharedResourceVersions: number; publishedCopies: number }
  pending: { openTasks: number; pendingApprovals: number; pendingExecutions: number }
}
