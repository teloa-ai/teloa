import { HttpError } from '../http/index.ts'

// The workbench export rules check recognizable credentials without reading the deployment's secret store.
const reference = (body: string) => {
  const value = body.replace(/=+$/, '')
  return (
    /^[A-Za-z_$][A-Za-z_$]*(?:\.[A-Za-z_$][A-Za-z_$]*)+$/.test(value) ||
    /^[A-Z][A-Z_]*$/.test(value)
  )
}
/** 第 1 捕获组是判随机度的主体；顺序即同起点时的优先级（anthropic 先于 openai）。 */
const rules: readonly { pattern: RegExp; minEntropy: number; skip?: (body: string) => boolean }[] =
  [
    {
      pattern:
        /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g,
      minEntropy: 0,
    },
    { pattern: /\bteloa_api_([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/g, minEntropy: 3 },
    { pattern: /\bsk-ant-(?:[a-z]+\d{2}-)?([A-Za-z0-9_-]{20,})/g, minEntropy: 3 },
    // 真实键主体是大小写混合的 base62；只有单一大小写的 slug、CSS 类名、占位符不报。
    {
      pattern: /\bsk-(?:proj-|svcacct-|admin-)?([A-Za-z0-9_-]{20,})/g,
      minEntropy: 3,
      skip: (body) => !/[a-z]/.test(body) || !/[A-Z]/.test(body),
    },
    { pattern: /\b(?:gh[pousr]_|github_pat_)([A-Za-z0-9_]{22,})/g, minEntropy: 3 },
    { pattern: /\bglpat-([A-Za-z0-9_-]{20,})/g, minEntropy: 3 },
    { pattern: /\bxox[baprs]-([A-Za-z0-9-]{10,})/g, minEntropy: 3 },
    { pattern: /\b(?:AKIA|ASIA)([0-9A-Z]{16})\b/g, minEntropy: 2.5 }, // 主体仅 16 位（base32），阈值 3 会漏掉约 0.3% 的真实键
    { pattern: /\bAIza([0-9A-Za-z_-]{35})/g, minEntropy: 3 },
    { pattern: /\bxai-([A-Za-z0-9]{20,})/g, minEntropy: 3 },
    {
      pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})/g,
      minEntropy: 3,
    },
    { pattern: /\bBearer\s+([A-Za-z0-9._~+/-]{20,}=*)/g, minEntropy: 3 },
    // 只在同一行内取值（`[ \t]*`），不把 .env 空模板的下一行当值；值是引用时不报。
    {
      pattern:
        /\b(?:api[_-]?key|(?:client[_-]?)?secret|access[_-]?token|auth[_-]?token|password|passwd)["']?[ \t]*[:=][ \t]*["']?([A-Za-z0-9_\-+/=.]{16,})/gi,
      minEntropy: 3.5,
      skip: reference,
    },
  ]
/** 每字符香农熵（bit）。 */
function shannonEntropy(text: string): number {
  if (!text.length) return 0
  const counts = new Map<string, number>()
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1)
  let bits = 0
  for (const count of counts.values()) {
    const share = count / text.length
    bits -= share * Math.log2(share)
  }
  return bits
}

function inspectText(text: string) {
  for (const { pattern, minEntropy, skip } of rules) {
    for (const match of text.matchAll(pattern)) {
      const body = match[1] ?? match[0]
      if ((!minEntropy || shannonEntropy(body) >= minEntropy) && !skip?.(body))
        throw new HttpError(422, 'share_contains_credential')
    }
  }
  const outsideLinks = text.replace(/\b[a-z][a-z\d+.-]{0,31}:\/\/[^\s"'<>]+/gi, (link) => {
    let url: URL
    try {
      url = new URL(link)
    } catch {
      return link
    }
    if (url.protocol === 'file:') throw new HttpError(422, 'share_contains_local_path')
    if (url.username || url.password) throw new HttpError(422, 'share_contains_credential')
    return ''
  })
  if (/(?:\/Users\/|\/home\/|[A-Z]:\\Users\\|file:\/\/)/i.test(outsideLinks))
    throw new HttpError(422, 'share_contains_local_path')
}

/** Check the decoded fields that will actually leave the deployment, including keys in a mapping. */
export function inspectPortableExport(value: unknown): void {
  if (typeof value === 'string') inspectText(value)
  else if (Array.isArray(value)) value.forEach(inspectPortableExport)
  else if (value && typeof value === 'object')
    for (const [key, entry] of Object.entries(value)) {
      inspectText(key)
      inspectPortableExport(entry)
    }
}
