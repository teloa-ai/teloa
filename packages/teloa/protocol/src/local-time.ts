import { z } from 'zod'

export const localClockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
export const timeZoneName = z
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
