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
      makePaneTab: (id) => ({ id, contentId: guide, title: '', kind: guide }),
    })
    dock.setExpanded(expanded)
    return dock
  })
  const layout = useSyncExternalStore(controller.subscribe, controller.getSnapshot).state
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
    for (const tab of tabs) {
      if (!existing.has(tab.id)) {
        controller.openContent({ contentId: tab.id, title: tab.name, kind: 'workbench' })
      }
    }
    const next = entries().find((tab) => tab.contentId === selection)
    const preferred = moved ? next?.id : focused && read().tabs[focused] ? focused : next?.id
    const current = read().nodes[read().activePaneId]
    if (preferred && current?.kind === 'pane' && current.activeTabId !== preferred)
      controller.focusTab(preferred)
  })
  return { controller, layout, content }
}

export function dockedView(element: Element | null | undefined): HTMLElement | undefined {
  return element?.closest<HTMLElement>('[data-workbench-dock-content]') ?? undefined
}

export function DockedFileTabs({
  dock,
  chrome,
  seed,
  labels,
  splitAllowed,
  onSplitReady,
}: {
  dock: ReturnType<typeof useFileDock>
  chrome: ReactNode
  seed: (pane: PaneId) => ReactNode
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
        return tab?.kind === guide || !!(tab && content.get(tab.contentId)?.close)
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
          {content.get(tab.contentId)?.title ?? labels.addTab}
        </span>
      )}
      renderTab={(tab) => {
        const pane = findTabPane(layout, tab.id)
        return (
          <div
            data-workbench-dock-content={tab.contentId}
            data-workbench-dock-tab-id={tab.id}
            role="tabpanel"
            aria-label={labels.tabNameFor?.(tab) ?? tab.title}
            style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
          >
            {tab.kind === guide
              ? seed(pane.id)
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
