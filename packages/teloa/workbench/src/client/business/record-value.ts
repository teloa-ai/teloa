export function valueText(value: unknown) {
  return Array.isArray(value) ? value.join(', ') : String(value ?? '—')
}
