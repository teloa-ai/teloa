import type { LibraryDirectory } from '@teloa/protocol'

export function libraryDestinations(directory: LibraryDirectory, exclude?: string) {
  const folders = new Map(directory.folders.map((f) => [f.id, f]))
  return directory.folders.flatMap((f) => {
    const names = [f.name]
    let ancestor = f
    while (true) {
      if (ancestor.id === exclude) return []
      const parent = ancestor.parent && folders.get(ancestor.parent)
      if (!parent) break
      names.unshift(parent.name)
      ancestor = parent
    }
    return [{ id: f.id, label: names.join(' / ') }]
  })
}
