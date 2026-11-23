import type { CallerEmployee, CallerIssue, CreateCaller, EmployeeCaller } from '@teloa/protocol'
import { teamRequest } from '../teams-client.ts'
const root = '/api/employee-integrations'
export type IntegrationIssue = CallerIssue
type Delivery = {
  eventId: string
  state: 'pending' | 'failed' | 'delivered' | 'cancelled'
  attempts: number
  lastStatus: number | null
  updatedAt: string
}
export function employeeIntegrationApi(owner: string) {
  let previous: { signature: string; id: string } | undefined
  const storageKey = 'teloa:caller-registration:' + owner
  return {
    list: () => teamRequest<{ items: EmployeeCaller[]; employees: CallerEmployee[] }>(root),
    async create(input: Omit<CreateCaller, 'requestId'>) {
      const signature = JSON.stringify(input)
      try {
        const raw = sessionStorage.getItem(storageKey)
        if (raw) previous = JSON.parse(raw)
      } catch {
        /* The same-tab fallback still keeps the request ID. */
      }
      if (previous?.signature !== signature) previous = { id: crypto.randomUUID(), signature }
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(previous))
      } catch {
        /* Storage can be disabled. */
      }
      const result = await teamRequest<CallerIssue>(root, 'POST', {
        ...input,
        requestId: previous.id,
      })
      previous = undefined
      try {
        sessionStorage.removeItem(storageKey)
      } catch {
        /* No secrets are journaled. */
      }
      return result
    },
    rotate: (id: string, expectedRevision: number) =>
      teamRequest<CallerIssue>(root + '/' + id + '/rotate', 'POST', { expectedRevision }),
    revoke: (id: string, expectedRevision: number) =>
      teamRequest<CallerIssue>(root + '/' + id + '/revoke', 'POST', { expectedRevision }),
    deliveries: async (id: string) =>
      (await teamRequest<{ items: Delivery[] }>(root + '/' + id + '/deliveries')).items,
    retry: (id: string, event: string) =>
      teamRequest(root + '/' + id + '/deliveries/' + event + '/retry', 'POST', {}),
  }
}
export type EmployeeIntegrationApi = ReturnType<typeof employeeIntegrationApi>
