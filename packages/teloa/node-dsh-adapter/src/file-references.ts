import {
  WorkspaceFileSearch,
  DEFAULT_FILE_SEARCH_MAX_ENTRIES,
  DEFAULT_FILE_SEARCH_MAX_RESULTS,
  DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES,
} from '@deepseek-ai/dsh-file-reference-local/search'

/** Keep bounded DSH search indices local to this personal Node. Directory listings are always live. */
export function workspaceReferenceSearch() {
  const indexes = new Map<string, { index: WorkspaceFileSearch; refreshed: number }>()
  return (path: string, query: string, signal: AbortSignal) => {
    let entry = indexes.get(path)
    if (!entry) {
      if (indexes.size >= 4) {
        const oldest = indexes.keys().next().value!
        indexes.get(oldest)!.index.dispose()
        indexes.delete(oldest)
      }
      entry = {
        index: new WorkspaceFileSearch(path, {
          maxResults: DEFAULT_FILE_SEARCH_MAX_RESULTS,
          maxEntries: DEFAULT_FILE_SEARCH_MAX_ENTRIES,
          excludedDirectories: DEFAULT_FILE_SEARCH_EXCLUDED_DIRECTORIES,
        }),
        refreshed: Date.now(),
      }
    } else if (Date.now() - entry.refreshed > 5000) {
      entry.index.invalidate()
      entry.refreshed = Date.now()
    }
    indexes.delete(path)
    indexes.set(path, entry)
    return entry.index.list(query, signal)
  }
}
