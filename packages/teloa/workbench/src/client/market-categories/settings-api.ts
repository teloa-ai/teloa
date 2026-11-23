import { useMemo } from 'react'
import {
  marketCategoryConfiguration,
  marketCategoryMutation,
  type MarketCategoryChange,
  type MarketCategoryConfiguration,
  type MarketCategoryMutation,
} from '@teloa/protocol'
import { useOwnerSetting } from '../profile/use-owner-profile.ts'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'

const path = '/api/settings/market-categories'
export const useMarketCategories = (owner: DirectoryOwner) =>
  useOwnerSetting<MarketCategoryConfiguration>(owner, path, 'marketCategoriesChanged')

/** Keep the original changes and request ID together until the platform accounts for this save. */
export function useCategoryWriter(
  owner: DirectoryOwner,
  state: ReturnType<typeof useMarketCategories>,
) {
  const scope = owner.sessionId + ':' + owner.workspace.id
  const { accept, refresh } = state
  return useMemo(() => {
    const key = 'teloa:market-category-save:' + scope
    let inMemory: MarketCategoryMutation | undefined
    const pending = () => {
      if (inMemory) return inMemory
      let raw
      try {
        raw = sessionStorage.getItem(key)
      } catch {
        return undefined
      }
      if (raw) inMemory = marketCategoryMutation.parse(JSON.parse(raw))
      return inMemory
    }
    const clear = () => {
      inMemory = undefined
      try {
        sessionStorage.removeItem(key)
      } catch {
        /* The in-memory receipt is already accounted for. */
      }
    }
    async function send(request: MarketCategoryMutation) {
      let receipt: { revision: number }
      try {
        receipt = await teamRequest(path, 'PUT', request)
      } catch (error) {
        if (
          error instanceof TeamRequestError &&
          [400, 401, 403, 404, 409, 413, 415, 422].includes(error.status)
        ) {
          clear()
          refresh()
        }
        throw error
      }
      if (receipt.revision !== request.expectedRevision + 1)
        throw new Error('invalid_market_category_receipt')
      const latest = marketCategoryConfiguration.parse(await teamRequest(path))
      if (latest.revision < receipt.revision) throw new Error('invalid_market_category_receipt')
      accept(latest)
      clear()
    }
    return {
      pending,
      retry: async () => {
        const request = pending()
        if (!request) throw new Error('market_category_request_missing')
        await send(request)
      },
      configure: async (changes: MarketCategoryChange[], expectedRevision: number) => {
        if (pending()) throw new Error('market_category_request_pending')
        const parsed = marketCategoryMutation.safeParse({
          requestId: crypto.randomUUID(),
          expectedRevision,
          changes,
        })
        if (!parsed.success) throw new Error('invalid_market_categories')
        inMemory = parsed.data
        try {
          sessionStorage.setItem(key, JSON.stringify(inMemory))
        } catch {
          /* The mounted page retains its pending write. */
        }
        await send(inMemory)
      },
    }
  }, [scope, accept, refresh])
}
