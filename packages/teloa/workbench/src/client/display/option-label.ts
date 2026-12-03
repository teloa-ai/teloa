/** Number identical labels in stable identity order while keeping the identifier out of the text. */
export function optionLabel<T>(
  item: T,
  options: readonly T[],
  label: (item: T) => string,
  key: (item: T) => string,
): string {
  const name = label(item)
  const matching = options.filter((other) => label(other) === name)
  if (matching.length < 2) return name
  const index = matching.map(key).sort().indexOf(key(item))
  return index < 0 ? name : name + ' (' + (index + 1) + ')'
}
