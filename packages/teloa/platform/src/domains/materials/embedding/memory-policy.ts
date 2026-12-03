/** 小内存平台在两分钟空闲后释放 CPU 推理进程，其他平台保留五分钟。 */
export function memoryPolicy(totalBytes: number) {
  return { batchSize: 4, idleTimeoutMs: totalBytes <= 8 * 1024 ** 3 ? 120_000 : 300_000 }
}
