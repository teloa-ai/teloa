export interface TaskSkill {
  resourceId: string
  source: string
  key: string
  version: string
  digest: string
  title: string
  stepCount: number
}
export interface TaskSkillDirectory {
  items: TaskSkill[]
  needsNodeUpdate: boolean
  unavailable: {
    source: string
    key: string
    version: string
    title: string
    required: boolean
    reason: 'skill_program_unavailable' | 'task_skill_unavailable'
  }[]
}
