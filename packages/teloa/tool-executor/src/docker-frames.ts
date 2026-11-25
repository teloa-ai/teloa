import { unavailable } from './protocol.ts'

/** Read newline-delimited JSON carried in Docker's multiplexed stdout. Stderr never becomes an application reply. */
export function dockerJsonFrames(limit: number, receive: (value: unknown) => void) {
  let raw: Buffer = Buffer.alloc(0),
    lines: Buffer = Buffer.alloc(0)
  return (chunk: Buffer) => {
    raw = Buffer.concat([raw, chunk])
    while (raw.length >= 8) {
      const length = raw.readUInt32BE(4)
      if (length > limit || ![1, 2].includes(raw[0]!) || raw[1] || raw[2] || raw[3])
        throw unavailable()
      if (raw.length < 8 + length) break
      if (raw[0] === 2 && length) throw unavailable()
      lines = Buffer.concat([lines, raw.subarray(8, 8 + length)])
      raw = raw.subarray(8 + length)
      let end
      while ((end = lines.indexOf(10)) >= 0) {
        if (end > limit) throw unavailable()
        const line = lines.subarray(0, end)
        lines = lines.subarray(end + 1)
        receive(JSON.parse(line.toString('utf8')))
      }
      if (lines.length > limit) throw unavailable()
    }
  }
}
