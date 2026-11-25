import { useLayoutEffect, useRef } from 'react'
import { setWorkbenchHash } from '../route-query.ts'

interface MarketReturn {
  session: string
  list: string
  detail: string
  top: number
}

function scrollContainer(root: HTMLElement) {
  for (let el: HTMLElement | null = root; el; el = el.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight)
      return el
  }
  return document.scrollingElement
}

/** Keep the originating row on its own browser history entry, including across a detail reload. */
export function useMarketNavigation(session: string, list: string, showingRows: boolean) {
  const page = useRef<HTMLDivElement>(null)
  const focusedDetail = useRef('')
  function saved(): MarketReturn | undefined {
    const mark = history.state?.marketReturn
    if (
      mark?.session === session &&
      mark.list === list &&
      typeof mark.detail === 'string' &&
      Number.isFinite(mark.top)
    )
      return mark
    return undefined
  }
  function open(detail: string) {
    if (!page.current) return
    const row = page.current.querySelector<HTMLElement>(
      '[data-market-target="' + CSS.escape(detail) + '"]',
    )
    const mark = {
      session,
      list,
      detail,
      top: scrollContainer(row ?? page.current)?.scrollTop ?? 0,
    }
    history.replaceState({ ...history.state, marketReturn: mark }, '', location.href)
    setWorkbenchHash(detail, 'push', { marketReturn: mark })
  }
  function back() {
    if (saved()?.detail === location.hash) history.back()
    else if (location.hash !== list) setWorkbenchHash(list, 'replace')
  }
  useLayoutEffect(() => {
    const root = page.current
    const mark = saved()
    if (!root || !mark) return
    if (location.hash === mark.detail && !showingRows) {
      const button = root.querySelector<HTMLButtonElement>('[data-market-detail-back]')
      if (button && focusedDetail.current !== mark.detail) {
        button.focus()
        focusedDetail.current = mark.detail
      }
      return
    }
    if (!showingRows || location.hash !== list) return
    focusedDetail.current = ''
    const row = root.querySelector<HTMLElement>(
      '[data-market-target="' + CSS.escape(mark.detail) + '"]',
    )
    if (!row) return
    if (!root.contains(document.activeElement) || document.activeElement === row) {
      const container = scrollContainer(row)
      if (container) container.scrollTop = mark.top
      row.focus({ preventScroll: true })
    }
    const state = { ...history.state }
    delete state.marketReturn
    history.replaceState(state, '', location.href)
  })
  return { page, open, back }
}
