import type { SolarisTaskRunExecutor, TaskRunExecutionInput, TaskRunExecutionOutcome } from './task-run-executor.ts'

export type DuePlanOccurrence = Readonly<{
  occurrenceId: string
  planId: string
  runInput: TaskRunExecutionInput
}>

export type PlanSchedulerPorts = Readonly<{
  executor: SolarisTaskRunExecutor
  claimDueOccurrences: (nowIso: string) => Promise<readonly DuePlanOccurrence[]>
  onOccurrenceSettled?: (
    occurrence: DuePlanOccurrence,
    outcome: TaskRunExecutionOutcome | null,
    error?: unknown,
  ) => void | Promise<void>
  pollIntervalMs?: number
}>

/**
 * Solaris-native Plan Scheduler.
 * Periodically claims due recurring plan occurrences with single-flight protection
 * and executes each occurrence inside its own Solaris TaskRun session.
 */
export class SolarisPlanScheduler {
  private readonly ports: PlanSchedulerPorts
  private readonly inFlight = new Set<string>()
  private timer: NodeJS.Timeout | undefined
  private ticking = false

  constructor(ports: PlanSchedulerPorts) {
    this.ports = ports
  }

  start(): void {
    if (this.timer) return
    const intervalMs = this.ports.pollIntervalMs ?? 30_000
    this.timer = setInterval(() => {
      void this.tick()
    }, intervalMs)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }

  async tick(nowIso: string = new Date().toISOString()): Promise<number> {
    if (this.ticking) return 0
    this.ticking = true
    let triggered = 0
    try {
      const due = await this.ports.claimDueOccurrences(nowIso)
      for (const occurrence of due) {
        if (this.inFlight.has(occurrence.occurrenceId)) continue
        this.inFlight.add(occurrence.occurrenceId)
        triggered++
        try {
          const outcome = await this.ports.executor.executeRun(occurrence.runInput)
          await this.ports.onOccurrenceSettled?.(occurrence, outcome)
        } catch (error) {
          await this.ports.onOccurrenceSettled?.(occurrence, null, error)
        } finally {
          this.inFlight.delete(occurrence.occurrenceId)
        }
      }
      return triggered
    } finally {
      this.ticking = false
    }
  }
}
