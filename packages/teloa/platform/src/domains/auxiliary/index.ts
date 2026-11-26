import type { Context } from 'cordis'
import { AuxiliaryModels } from './service.ts'
import { registerConversationModel, nextConversationAuxiliary } from './conversation.ts'
declare module 'cordis' {
  interface Context {
    auxiliaryModels: AuxiliaryModels
  }
}
export const auxiliaryPlugin = {
  inject: ['database', 'http', 'identity', 'workspaceModels', 'credentials'],
  apply(ctx: Context) {
    const models = new AuxiliaryModels(ctx)
    ctx.set('auxiliaryModels', models)
    const timer = setInterval(() => models.tick(), 350).unref()
    const stop = async () => {
      clearInterval(timer)
      await models.stop()
    }
    ctx.on('platform-stopping', stop)
    ctx.on('dispose', stop)
  },
}
export const conversationAuxiliaryPlugin = {
  inject: ['auxiliaryModels', 'database', 'workspaceModels', 'http', 'identity'],
  apply(ctx: Context) {
    registerConversationModel(ctx)
    let pending: Promise<void> | undefined
    const timer = setInterval(() => {
      if (!ctx.database.ready) return
      if (!pending)
        pending = ctx.database
          .transaction((c) => nextConversationAuxiliary(ctx, c))
          .catch((e: unknown) =>
            console.error(
              'Conversation auxiliary scheduling failed',
              (e as { code?: string }).code ?? 'internal_error',
            ),
          )
          .finally(() => {
            pending = undefined
          })
    }, 350).unref()
    const stop = async () => {
      clearInterval(timer)
      await pending
    }
    ctx.on('platform-stopping', stop)
    ctx.on('dispose', stop)
  },
}

export { memoryAuxiliaryPlugin } from './memory.ts'
export { DailyMemorySchedules, type DailyMemoryCadence } from './daily-memory-schedules.ts'
