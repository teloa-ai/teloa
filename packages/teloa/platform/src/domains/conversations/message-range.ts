import { HttpError } from '../http/index.ts'

export function messageSequence(value: string | null) {
  if (!value || !/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n)
    throw new HttpError(400, 'invalid_message_cursor')
  return value
}

export function messageRange(url: URL) {
  const from = messageSequence(url.searchParams.get('from')),
    through = messageSequence(url.searchParams.get('through'))
  if (BigInt(from) > BigInt(through)) throw new HttpError(400, 'invalid_source_cursor')
  return { from, through }
}
