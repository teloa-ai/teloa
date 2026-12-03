import { useCallback, useMemo, useState } from 'react'
import { TrajectoryTable, type TrajectoryTableProps } from './TrajectoryTable.tsx'
import { TrajectoryToolbar } from './TrajectoryToolbar.tsx'
import { TrajectoryTimeline } from './TrajectoryTimeline.tsx'
import {
  trajectoryTimelineFocusIndexes,
  type TrajectoryTimelineMode,
  type TrajectoryTimeRange,
} from './timeline.ts'
import { trajectoryRecordId } from './trajectory-record.ts'
import type { TrajectoryTurnModel } from './inspection-data.ts'
import { TrajectorySearchIndex } from './trajectory-search-index.ts'
import css from './views.module.css'

const EMPTY_TURN_IDS: ReadonlySet<number> = new Set()
const EMPTY_RECORD_IDS: ReadonlySet<string> = new Set()

export interface TrajectoryViewProps extends Pick<
  TrajectoryTableProps,
  | 'renderImages'
  | 'loadImage'
  | 'requestNumbers'
  | 'inspectCallId'
  | 'onInspectApplied'
  | 'historyLoading'
  | 'olderHistoryLoading'
  | 'historyStartSeq'
  | 't'
> {
  executionId: string
  /** Current authorized rows, including any in-progress updates. */
  turns: readonly TrajectoryTurnModel[]
  actualDuration: boolean
  setActualDuration: (actual: boolean) => void
  jsonStringWrapping?: Omit<NonNullable<TrajectoryTableProps['stringWrapping']>, 'label'>
  hasOlderHistory: boolean
  loadOlder: () => Promise<boolean>
}
export function TrajectoryView(props: TrajectoryViewProps) {
  return <ExecutionTrajectory key={props.executionId} {...props} />
}
function ExecutionTrajectory({
  turns: timelineTurns,
  actualDuration,
  setActualDuration,
  loadOlder,
  hasOlderHistory,
  historyLoading = false,
  olderHistoryLoading = false,
  historyStartSeq,
  requestNumbers = [],
  inspectCallId = null,
  onInspectApplied,
  renderImages,
  loadImage,
  t,
  jsonStringWrapping,
}: TrajectoryViewProps) {
  const [collapsedTurns, setCollapsedTurns] = useState<ReadonlySet<number>>(EMPTY_TURN_IDS)
  const [collapsedAssistants, setCollapsedAssistants] =
    useState<ReadonlySet<string>>(EMPTY_RECORD_IDS)
  const [collapsedTools, setCollapsedTools] = useState<ReadonlySet<string>>(EMPTY_RECORD_IDS)
  const [timelineSelection, setTimelineSelection] = useState<TrajectoryTimeRange | null>(null)
  const [actualTime, setActualTime] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchIndex] = useState(() => new TrajectorySearchIndex())
  const [selectedTimelineIndex, setSelectedTimelineIndex] = useState<number | null>(null)
  const [timelineRecordSelection, setTimelineRecordSelection] = useState<{
    readonly index: number
  } | null>(null)
  const [timelineRecordFocus, setTimelineRecordFocus] = useState<{
    readonly index: number
  } | null>(null)
  const timelineMode: TrajectoryTimelineMode = actualDuration
    ? actualTime
      ? 'actual'
      : 'duration'
    : actualTime
      ? 'time'
      : 'sequence'
  const searchMatchIndexes = useMemo(() => {
    if (!searchQuery.trim()) return null
    // A replacement projection can withdraw part of a visible record.
    searchIndex.update([timelineTurns])
    const matches = searchIndex.search(searchQuery)
    const indexes = new Set<number>()
    for (const turn of timelineTurns)
      for (const group of turn.groups)
        for (const cell of group.cells) {
          if (matches?.has(trajectoryRecordId(cell))) indexes.add(cell.index)
        }
    return indexes
  }, [timelineTurns, searchIndex, searchQuery])
  const timelineRange = timelineSelection
  const timelineFocusIndexes = useMemo(
    () =>
      timelineRange === null
        ? null
        : trajectoryTimelineFocusIndexes(timelineTurns, timelineRange, timelineMode),
    [timelineMode, timelineRange, timelineTurns],
  )
  const handleRecordSelect = useCallback(
    (index: number) => {
      if (timelineFocusIndexes !== null && !timelineFocusIndexes.has(index)) {
        setTimelineSelection(null)
      }
    },
    [timelineFocusIndexes],
  )
  const handleTimelineRangeChange = useCallback((range: TrajectoryTimeRange | null) => {
    setTimelineSelection(range)
  }, [])
  const handleTimelineRecordSelect = useCallback((index: number) => {
    setTimelineSelection(null)
    setTimelineRecordSelection({ index })
    setSelectedTimelineIndex(index)
  }, [])
  const handleTimelineRecordFocus = useCallback((index: number) => {
    setTimelineRecordFocus({ index })
  }, [])
  const collapsibleTurnIds = useMemo(
    () =>
      timelineTurns
        .filter(
          (turn) =>
            turn.turn !== null &&
            turn.groups.reduce(
              (count, group) =>
                count +
                group.cells.filter((cell) => cell.requestOnly !== true && cell.kind !== 'system')
                  .length,
              0,
            ) > 1,
        )
        .flatMap((turn) => (turn.turn === null ? [] : [turn.turn])),
    [timelineTurns],
  )
  const allTurnsCollapsed =
    collapsibleTurnIds.length > 0 && collapsibleTurnIds.every((turn) => collapsedTurns.has(turn))
  const collapsibleAssistantIds = useMemo(() => {
    const ids: string[] = []
    for (const turn of timelineTurns) {
      const cells = turn.groups.flatMap((group) => group.cells)
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i]
        if (cell?.kind !== 'message') continue
        const next = cells[i + 1]
        if (next?.kind === 'tool' || next?.kind === 'subtool') {
          ids.push(trajectoryRecordId(cell))
        }
      }
    }
    return ids
  }, [timelineTurns])
  const allAssistantsCollapsed =
    collapsibleAssistantIds.length > 0 &&
    collapsibleAssistantIds.every((index) => collapsedAssistants.has(index))

  const collapsibleToolIds = useMemo(
    () =>
      timelineTurns.flatMap((turn) =>
        turn.groups.flatMap((group) =>
          group.cells.flatMap((cell, index) =>
            cell.kind === 'tool' && group.cells[index + 1]?.kind === 'subtool'
              ? [trajectoryRecordId(cell)]
              : [],
          ),
        ),
      ),
    [timelineTurns],
  )
  const allSubCallsCollapsed =
    collapsibleToolIds.length > 0 && collapsibleToolIds.every((id) => collapsedTools.has(id))

  const toggleTurn = (turn: number) => {
    setCollapsedTurns((current) => {
      const collapsed = new Set(current)
      if (collapsed.has(turn)) collapsed.delete(turn)
      else collapsed.add(turn)
      return collapsed
    })
  }

  const toggleAllTurns = () => {
    setCollapsedTurns((current) => {
      const collapsed = new Set(current)
      if (allTurnsCollapsed) {
        for (const turn of collapsibleTurnIds) collapsed.delete(turn)
      } else {
        for (const turn of collapsibleTurnIds) collapsed.add(turn)
      }
      return collapsed
    })
  }

  const toggleAssistant = (id: string) => {
    setCollapsedAssistants((current) => {
      const collapsed = new Set(current)
      if (collapsed.has(id)) collapsed.delete(id)
      else collapsed.add(id)
      return collapsed
    })
  }

  const toggleAllAssistants = () => {
    setCollapsedAssistants((current) => {
      const collapsed = new Set(current)
      if (allAssistantsCollapsed) {
        for (const index of collapsibleAssistantIds) collapsed.delete(index)
      } else {
        for (const index of collapsibleAssistantIds) collapsed.add(index)
      }
      return collapsed
    })
  }

  const toggleTool = (id: string) => {
    setCollapsedTools((current) => {
      const collapsed = new Set(current)
      if (collapsed.has(id)) collapsed.delete(id)
      else collapsed.add(id)
      return collapsed
    })
  }

  const toggleAllSubCalls = () => {
    setCollapsedTools((current) => {
      const collapsed = new Set(current)
      if (allSubCallsCollapsed) {
        for (const id of collapsibleToolIds) collapsed.delete(id)
      } else {
        for (const id of collapsibleToolIds) collapsed.add(id)
      }
      return collapsed
    })
  }

  return (
    <div className={css.root} data-conversation-composer-overlay="">
      <TrajectoryToolbar
        actualDuration={actualDuration}
        onActualDurationChange={(nextActualDuration) => {
          setActualDuration(nextActualDuration)
          setTimelineSelection(null)
        }}
        actualTime={actualTime}
        onActualTimeChange={(nextActualTime) => {
          setActualTime(nextActualTime)
          setTimelineSelection(null)
        }}
        allTurnsCollapsed={allTurnsCollapsed}
        onToggleAllTurns={toggleAllTurns}
        allAssistantsCollapsed={allAssistantsCollapsed}
        onToggleAllAssistants={toggleAllAssistants}
        allSubCallsCollapsed={allSubCallsCollapsed}
        onToggleAllSubCalls={toggleAllSubCalls}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        t={t}
      />
      <TrajectoryTimeline
        t={t}
        turns={timelineTurns}
        mode={timelineMode}
        range={timelineRange}
        hasEarlierRecords={hasOlderHistory}
        onLoadEarlier={loadOlder}
        selectedIndex={selectedTimelineIndex}
        searchMatchIndexes={searchMatchIndexes}
        onRangeChange={handleTimelineRangeChange}
        onRecordSelect={handleTimelineRecordSelect}
        onRecordFocus={handleTimelineRecordFocus}
      />
      <div className={css.ledger}>
        <TrajectoryTable
          t={t}
          stringWrapping={
            jsonStringWrapping === undefined
              ? undefined
              : {
                  ...jsonStringWrapping,
                  label: t('record.wrapLines'),
                }
          }
          renderImages={renderImages}
          loadImage={loadImage}
          requestNumbers={requestNumbers}
          turns={timelineTurns}
          timelineFocusIndexes={timelineFocusIndexes}
          searchMatchIndexes={searchMatchIndexes}
          onSelectedIndexChange={setSelectedTimelineIndex}
          onRecordSelect={handleRecordSelect}
          recordSelection={timelineRecordSelection}
          recordFocus={timelineRecordFocus}
          historyLoading={historyLoading}
          olderHistoryLoading={olderHistoryLoading}
          historyStartSeq={historyStartSeq}
          hasOlderRecords={hasOlderHistory}
          onLoadOlder={loadOlder}
          onClearSelection={() => {
            setTimelineSelection(null)
          }}
          collapsedTurns={collapsedTurns}
          onToggleTurn={toggleTurn}
          collapsedAssistants={collapsedAssistants}
          onToggleAssistant={toggleAssistant}
          collapsedTools={collapsedTools}
          onToggleTool={toggleTool}
          inspectCallId={inspectCallId}
          onInspectApplied={onInspectApplied}
        />
      </div>
    </div>
  )
}
