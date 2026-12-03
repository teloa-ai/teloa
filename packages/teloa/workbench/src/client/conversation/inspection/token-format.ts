export function compactTokens(
  n: number,
  number: (value: number, options?: Intl.NumberFormatOptions) => string,
) {
  if (n >= 1e6) return number(n / 1e6, { maximumFractionDigits: 1 }) + 'M'
  if (n >= 1000) return number(n / 1000, { maximumFractionDigits: 1 }) + 'K'
  return number(n)
}
