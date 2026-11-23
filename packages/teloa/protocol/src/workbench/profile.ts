import { z } from 'zod'

export function normalizedDisplayName(value: string) {
  const name = value.normalize('NFC').trim().replace(/\s+/gu, ' ')
  return /[@＠\p{Cc}]/u.test(name) || !/\p{L}/u.test(name) ? '' : name
}
const name = z
  .string()
  .transform(normalizedDisplayName)
  .refine((s) => !!s && [...s].length <= 40)
const zone = z
  .string()
  .trim()
  .min(1)
  .max(96)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value })
      return true
    } catch {
      return false
    }
  })
const language = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .refine((value) => {
    try {
      return Intl.getCanonicalLocales(value).length === 1
    } catch {
      return false
    }
  })
  .transform((value) => Intl.getCanonicalLocales(value)[0]!)
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
const workingWindow = z
  .strictObject({
    days: z
      .array(z.int().min(1).max(7))
      .min(1)
      .max(7)
      .refine((days) => new Set(days).size === days.length)
      .transform((days) => [...days].sort((a, b) => a - b)),
    start: clock,
    end: z.union([clock, z.literal('24:00')]),
  })
  .refine((v) => v.start !== v.end)

/** ISO weekdays start on Monday. An end earlier than the start belongs to the following day. */
export const ownerBasics = z
  .strictObject({
    displayName: name.nullable(),
    timeZone: zone.nullable(),
    language: language.nullable(),
    workingHours: z.array(workingWindow).max(32),
  })
  .refine((v) => !v.workingHours.length || v.timeZone !== null)
export type OwnerBasics = z.infer<typeof ownerBasics>
export type OwnerProfile = { revision: number; basics: OwnerBasics }
export const editOwnerProfile = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  basics: ownerBasics,
})
