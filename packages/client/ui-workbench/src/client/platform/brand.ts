export type Brand<T, B extends string> = T & { readonly __brand?: B }

export function brandString<T = string>(value: string): T {
  return value as unknown as T
}
