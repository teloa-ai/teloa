import { Context } from '@deepseek-ai/cordis'
import type { OfficeExtension, OfficeToPdfRequest } from '@deepseek-ai/dsh-office-to-pdf'
import { officePdfPreviewBytes } from '@teloa/protocol'

async function start() {
  const { default: OfficeToPdf, OfficeSourceKey } = await import('@deepseek-ai/dsh-office-to-pdf')
  const ctx = new Context()
  try {
    await ctx.plugin(OfficeToPdf, {
      maxConcurrentConversions: 1,
      maxBackgroundConversions: 0,
      maxOutputBytes: officePdfPreviewBytes,
      // The Node retains the last two PDFs for range reads. Keep no second disk-sized copy here.
      maxCachedBytes: 1,
    })
    return { provider: ctx.officeToPdf, OfficeSourceKey, close: () => ctx.fiber.dispose() }
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}

export function localOffice() {
  let current: ReturnType<typeof start> | undefined
  return {
    async convert(
      extension: OfficeExtension,
      source: Omit<OfficeToPdfRequest['source'], 'key'> & { key: string },
      signal: AbortSignal,
    ) {
      signal.throwIfAborted()
      const entry = (current ??= start())
      const { provider, OfficeSourceKey } = await entry.catch((error: unknown) => {
        if (entry === current) current = undefined
        throw error
      })
      return provider.convert(
        {
          extension,
          priority: 'foreground',
          source: { ...source, key: OfficeSourceKey(source.key) },
        },
        signal,
      )
    },
    async close() {
      const entry = current
      current = undefined
      if (entry) await (await entry).close()
    },
  }
}
