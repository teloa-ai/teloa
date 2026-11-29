import { useLayoutEffect, useRef, type MouseEvent } from 'react'
import { setWorkbenchHash } from '../route-query.ts'

interface MarketReturn {
  session: string
  list: string
  origin?: string
  detail: string
  rowKey?: string
  top: number
}

/** Leave opening a new tab or window to the browser. */
export function followMarketLink(event: MouseEvent<HTMLAnchorElement>, navigate: () => void) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return
  event.preventDefault()
  navigate()
}

function scrollContainer(root: HTMLElement) {
  for (let el: HTMLElement | null = root; el; el = el.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight)
      return el
  }
  return document.scrollingElement
}

/** Keep the originating row on its own browser history entry, including across a detail reload. */
export function useMarketNavigation(
  session: string,
  list: string,
  showingRows: boolean,
  historyKey: 'marketReturn' | 'extensionReturn' = 'marketReturn',
) {
  const page = useRef<HTMLDivElement>(null)
  const focusedDetail = useRef('')
  function saved(): MarketReturn | undefined {
    const mark = history.state?.[historyKey]
    if (
      mark?.session === session &&
      mark.list === list &&
      typeof mark.detail === 'string' &&
      Number.isFinite(mark.top)
    )
      return mark
    return undefined
  }
  function open(detail: string, rowKey = detail) {
    if (!page.current) return
    const row = page.current.querySelector<HTMLElement>(
      '[data-market-target="' + CSS.escape(rowKey) + '"]',
    )
    const mark = {
      session,
      list,
      origin: location.hash,
      detail,
      rowKey,
      top: scrollContainer(row ?? page.current)?.scrollTop ?? 0,
    }
    history.replaceState({ ...history.state, [historyKey]: mark }, '', location.href)
    setWorkbenchHash(detail, 'push', { [historyKey]: mark })
  }
  function back() {
    if (saved()?.detail === location.hash) history.back()
    else if (location.hash !== list) setWorkbenchHash(list, 'replace')
  }
  function restoreListFocus() {
    const root = page.current
    const mark = saved()
    if (!root || !mark || !showingRows || location.hash !== (mark.origin ?? mark.list)) return
    focusedDetail.current = ''
    const row = root.querySelector<HTMLElement>(
      '[data-market-target="' + CSS.escape(mark.rowKey ?? mark.detail) + '"]',
    )
    if (!row) return
    if (!root.contains(document.activeElement) || document.activeElement === row) {
      const container = scrollContainer(row)
      if (container) container.scrollTop = mark.top
      row.focus({ preventScroll: true })
    }
    const state = { ...history.state }
    delete state[historyKey]
    history.replaceState(state, '', location.href)
  }
  useLayoutEffect(() => {
    const mark = saved()
    if (mark && location.hash === mark.detail && !showingRows) {
      const button = page.current?.querySelector<HTMLElement>('[data-market-detail-back]')
      if (button && focusedDetail.current !== mark.detail) {
        button.focus()
        focusedDetail.current = mark.detail
      }
    } else restoreListFocus()
  })
  return { page, open, back, restoreListFocus }
}
