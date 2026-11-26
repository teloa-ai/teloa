export type WebAccessDraft = {
  expectedVersion: number
  enabled: boolean
  blocked: string[]
  input: string
  dirty: boolean
}

/** 由已登录的设置外壳持有，切换页签保留输入。 */
export function createWebAccessDraftStore() {
  let draft: WebAccessDraft | undefined
  const listeners = new Set<() => void>()
  const publish = (): void => {
    for (const listener of listeners) listener()
  }
  return {
    write: (next: WebAccessDraft): void => {
      draft = next
      publish()
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: (): WebAccessDraft | undefined => draft,
  }
}
