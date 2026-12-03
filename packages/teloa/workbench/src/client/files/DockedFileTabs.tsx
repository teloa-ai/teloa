import { CompassGlyph } from './sidebar/GuideTitle.tsx'
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  DockController,
  DockLayout,
  dockPaneIds,
  findTabPane,
  getPane,
  type DockLabels,
  type PaneId,
  type TabId,
} from './dockkit/index.ts'

const guide = 'guide'

export interface FileDockTab {
  id: string
  name: string
  title: ReactNode
  render: (visible: boolean) => ReactNode
  select?: () => void
  close?: () => void
  retain?: boolean
}

export function useFileDock(tabs: readonly FileDockTab[], selection: string, expanded: boolean) {
  const [controller] = useState(() => {
    const dock = new DockController({
      makeInitialTab: (id) => ({ id, contentId: guide, title: '', kind: guide }),
      makePaneTab: (id) => ({ id, contentId: guide, title: '', kind: guide }),
    })
    dock.setExpanded(expanded)
    return dock
  })
  const layout = useSyncExternalStore(controller.subscribe, controller.getSnapshot).state
  const [reveal, setReveal] = useState<{ contentId: string; guideId: TabId | undefined }>()
  const lastSelection = useRef<string>()
  const content = new Map(tabs.map((tab) => [tab.id, tab]))
  // Follow host opens while leaving the other pane's selection to DockKit.
  useLayoutEffect(() => {
    controller.setExpanded(expanded)
    const read = () => controller.getSnapshot().state
    const entries = () => Object.values(read().tabs)
    const previous = read()
    const pane = previous.nodes[previous.activePaneId]
    const focused = pane?.kind === 'pane' ? pane.activeTabId : undefined
    const moved = lastSelection.current !== selection
    lastSelection.current = selection
    for (const tab of entries()) {
      if (tab.kind !== guide && !content.has(tab.contentId)) controller.closeTab(tab.id)
    }
    const existing = new Set(entries().map((tab) => tab.contentId))
    const picking = reveal && content.has(reveal.contentId) ? reveal : undefined
    const source =
      picking?.guideId ??
      (moved && selection !== guide && focused && previous.tabs[focused]?.kind === guide
        ? focused
        : undefined)
    const sourcePane = source && read().tabs[source] ? findTabPane(read(), source) : undefined
    for (const tab of tabs) {
      if (!existing.has(tab.id)) {
        controller.openContent({
          contentId: tab.id,
          title: tab.name,
          kind: 'workbench',
          ...(sourcePane?.host === 'dock' && tab.id === (picking?.contentId ?? selection)
            ? { paneId: sourcePane.id }
            : {}),
        })
      }
    }
    const next = entries().find((tab) => tab.contentId === (picking?.contentId ?? selection))
    const preferred =
      picking || moved ? next?.id : focused && read().tabs[focused] ? focused : next?.id
    if (source && next && next.kind !== guide && read().tabs[source]?.kind === guide)
      controller.closeTab(source)
    const current = read().nodes[read().activePaneId]
    if (
      preferred &&
      read().tabs[preferred] &&
      current?.kind === 'pane' &&
      current.activeTabId !== preferred
    )
      controller.focusTab(preferred)
    const root = read().nodes[read().rootId]
    if (root?.kind === 'pane' && !root.tabs.length) controller.addTab(root.id)
    if (picking) setReveal(undefined)
  })
  return {
    controller,
    layout,
    content,
    reveal: (contentId: string, guideId?: TabId) => setReveal({ contentId, guideId }),
  }
}

export function dockedView(element: Element | null | undefined): HTMLElement | undefined {
  return element?.closest<HTMLElement>('[data-workbench-dock-content]') ?? undefined
}

export function DockedFileTabs({
  dock,
  chrome,
  seed,
  guideLabel,
  labels,
  splitAllowed,
  onSplitReady,
}: {
  dock: ReturnType<typeof useFileDock>
  chrome: ReactNode
  seed: (tab: TabId) => ReactNode
  guideLabel: string
  labels: DockLabels
  splitAllowed: boolean
  onSplitReady: (split: (element: Element) => void) => void
}) {
  const { controller, layout, content } = dock
  const room = useRef(new Map<PaneId, boolean>())
  function splitPane(pane: PaneId) {
    const live = controller.getSnapshot().state
    if (!splitAllowed || dockPaneIds(live).length >= 2 || room.current.get(pane) === false) return
    controller.splitPane(pane)
  }
  function select(id: TabId) {
    controller.focusTab(id)
    const tab = layout.tabs[id]
    if (tab) content.get(tab.contentId)?.select?.()
  }
  function close(id: TabId) {
    const tab = layout.tabs[id]
    if (tab?.kind === guide) controller.closeTab(id)
    else if (tab) content.get(tab.contentId)?.close?.()
  }
  useLayoutEffect(() => {
    onSplitReady((element) => {
      const pane = element.closest<HTMLElement>('[data-dockkit-pane]')?.dataset.dockkitPane
      if (pane) splitPane(pane as PaneId)
    })
  })
  const canSplit = splitAllowed && dockPaneIds(layout).length < 2
  return (
    <DockLayout
      state={layout}
      labels={labels}
      canSplit={canSplit}
      hideSplitWhenBlocked={!splitAllowed}
      canAddTab={(pane) =>
        getPane(layout, pane).tabs.every((id) => layout.tabs[id]?.kind !== guide)
      }
      canCloseTab={(id) => {
        const tab = layout.tabs[id]
        return tab?.kind === guide
          ? Object.keys(layout.tabs).length > 1
          : !!(tab && content.get(tab.contentId)?.close)
      }}
      minPaneFraction={0.2}
      dropZones="horizontal"
      chrome={chrome}
      onRoom={(fits) => {
        room.current = new Map([...fits].map(([pane, fit]) => [pane, fit.row]))
      }}
      intents={{
        focusTab: select,
        focusPane: (pane) => controller.focusPane(pane),
        splitPane,
        addTab: (pane) => controller.addTab(pane),
        closeTab: close,
        duplicateTab: (tab) => controller.duplicateTab(tab),
        floatTab: (tab, rect) => controller.floatTab(tab, rect),
        unfloatPane: (pane) => controller.unfloatPane(pane),
        placeTab: (tab, pane, index) => controller.placeTab(tab, pane, index),
        dropTab: (tab, pane, zone) => {
          if (zone === 'center' || canSplit) controller.dropTab(tab, pane, zone)
        },
        moveFloat: (pane, x, y) => controller.moveFloat(pane, x, y),
        resizeFloat: (pane, rect) => controller.resizeFloat(pane, rect),
        resizeSplit: (split, sizes) => controller.resizeSplit(split, sizes),
      }}
      keepMounted={(tab) => content.get(tab.contentId)?.retain === true}
      renderTabTitle={(tab) => (
        <span data-workbench-dock-content={tab.contentId} data-workbench-dock-tab-id={tab.id}>
          {tab.kind === guide ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <CompassGlyph size={15} />
              {guideLabel}
            </span>
          ) : (
            content.get(tab.contentId)?.title
          )}
        </span>
      )}
      renderTab={(tab) => {
        const pane = findTabPane(layout, tab.id)
        return (
          <div
            data-workbench-dock-content={tab.contentId}
            data-workbench-dock-tab-id={tab.id}
            role="tabpanel"
            aria-label={tab.kind === guide ? guideLabel : (labels.tabNameFor?.(tab) ?? tab.title)}
            style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0 }}
          >
            {tab.kind === guide
              ? seed(tab.id)
              : content
                  .get(tab.contentId)
                  ?.render(
                    pane.host === 'float' || (layout.expanded && pane.activeTabId === tab.id),
                  )}
          </div>
        )
      }}
    />
  )
}
