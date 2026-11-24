/** 跨采集分片保留平均窗口，避免 44.1k 输入在每个分片边缘丢采样。 */
export function createPCM16Encoder() {
  let sourceRate = 0,
    ratio = 1,
    remaining = 1,
    sum = 0
  return {
    reset() {
      sourceRate = 0
      ratio = 1
      remaining = 1
      sum = 0
    },
    encode(samples: Float32Array, rate: number): ArrayBuffer {
      if (!Number.isFinite(rate) || rate < 16000 || rate > 192000 || samples.length > 16384)
        throw Error('语音采样不正确。')
      if (rate !== sourceRate) {
        sourceRate = rate
        ratio = rate / 16000
        remaining = ratio
        sum = 0
      }
      const bytes = new ArrayBuffer((Math.ceil(samples.length / ratio) + 1) * 2),
        view = new DataView(bytes)
      let offset = 0
      for (const raw of samples) {
        const sample = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0
        let available = 1
        while (available > 1e-9) {
          const used = Math.min(available, remaining)
          sum += sample * used
          remaining -= used
          available -= used
          if (remaining < 1e-9) {
            const value = Math.max(-1, Math.min(1, sum / ratio))
            view.setInt16(offset, value < 0 ? value * 32768 : value * 32767, true)
            offset += 2
            remaining = ratio
            sum = 0
          }
        }
      }
      return bytes.slice(0, offset)
    },
  }
}
