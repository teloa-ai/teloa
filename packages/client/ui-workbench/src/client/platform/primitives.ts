import { createElement, Fragment, useEffect, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { AlertTriangle, Check, Copy } from 'lucide-react'

export type MarkdownLabels = Readonly<{
  code?: Readonly<{
    copyLabel?: string
    copiedLabel?: string
  }>
  footnotes?: string
}>

export function IconWarningOutlineRegular({ size = 16, className }: { size?: number; className?: string | undefined }): ReactElement {
  return createElement(AlertTriangle, { size, className, 'aria-hidden': 'true' })
}

export function StateDot({
  state,
  className,
}: {
  state: 'idle' | 'running' | 'success' | 'warning' | 'error' | 'info' | string
  className?: string | undefined
}): ReactElement {
  const color =
    state === 'error'
      ? 'var(--teloa-danger, #d93025)'
      : state === 'warning'
        ? 'var(--teloa-warn, #d97706)'
        : state === 'success'
          ? 'var(--teloa-good, #16a34a)'
          : state === 'running'
            ? 'var(--teloa-accent, #2563eb)'
            : 'var(--teloa-muted, #6b7280)'
  return createElement('span', {
    className,
    'data-state': state,
    'aria-hidden': 'true',
    style: {
      display: 'inline-block',
      width: 8,
      height: 8,
      borderRadius: '50%',
      backgroundColor: color,
      flexShrink: 0,
    },
  })
}

export function Switch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  label: string
  onChange: (next: boolean) => void | Promise<void>
}): ReactElement {
  return createElement(
    'button',
    {
      type: 'button',
      role: 'switch',
      'aria-checked': checked,
      'aria-label': label,
      disabled,
      onClick: () => void onChange(!checked),
      style: {
        width: 36,
        height: 20,
        borderRadius: 999,
        border: '1px solid var(--teloa-border, #d1d5db)',
        background: checked ? 'var(--teloa-primary, #111827)' : 'var(--teloa-subtle, #e5e7eb)',
        padding: 2,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: checked ? 'flex-end' : 'flex-start',
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        transition: 'background-color 120ms ease',
      },
    },
    createElement('span', {
      'aria-hidden': 'true',
      style: {
        width: 14,
        height: 14,
        borderRadius: '50%',
        background: 'var(--teloa-surface, #ffffff)',
        boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
      },
    }),
  )
}

export function ReferenceChip({
  appearance,
  label,
  title,
}: {
  appearance?: 'session' | 'file' | 'default' | string
  label: string
  title?: string
}): ReactElement {
  return createElement(
    'span',
    {
      'data-appearance': appearance ?? 'default',
      title: title ?? label,
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        padding: '1px 6px',
        borderRadius: 6,
        fontSize: '0.9em',
        fontWeight: 500,
        background: 'var(--teloa-accent-bg, rgba(37, 99, 235, 0.1))',
        color: 'var(--teloa-accent, #1d4ed8)',
        verticalAlign: 'baseline',
      },
    },
    label,
  )
}

export function Toast({
  text,
  icon,
  anchor,
  onDone,
  durationMs = 4000,
}: {
  text: string
  icon?: ReactNode
  anchor?: HTMLElement | null
  onDone?: () => void
  durationMs?: number
}): ReactElement {
  useEffect(() => {
    if (!onDone) return
    const timer = setTimeout(onDone, durationMs)
    return () => clearTimeout(timer)
  }, [onDone, durationMs, text])

  const rect = anchor?.getBoundingClientRect()
  const style: CSSProperties = rect
    ? {
        position: 'fixed',
        left: Math.max(12, Math.min(rect.left, window.innerWidth - 360)),
        top: Math.max(12, rect.top - 48),
        zIndex: 9999,
      }
    : {
        position: 'fixed',
        bottom: 24,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 9999,
      }

  return createElement(
    'div',
    {
      role: 'status',
      'aria-live': 'polite',
      style: {
        ...style,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 14px',
        borderRadius: 10,
        background: 'var(--teloa-surface, #111827)',
        color: 'var(--teloa-text, #f9fafb)',
        border: '1px solid var(--teloa-border, #374151)',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.16)',
        fontSize: 13,
      },
    },
    icon,
    createElement('span', null, text),
  )
}

function isSafeHref(raw: string): boolean {
  try {
    const parsed = new URL(raw, 'https://teloa.local')
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:'
  } catch {
    return false
  }
}

function renderInlineMarkdown(line: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const tokenRe = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[([^\]]+)\]\(([^)]+)\))/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let idx = 0
  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index))
    }
    const token = match[0]
    const k = `${keyPrefix}-${idx++}`
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(createElement('strong', { key: k }, token.slice(2, -2)))
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(createElement('em', { key: k }, token.slice(1, -1)))
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(createElement('code', { key: k }, token.slice(1, -1)))
    } else if (match[2] !== undefined && match[3] !== undefined && isSafeHref(match[3])) {
      nodes.push(
        createElement('a', { key: k, href: match[3], target: '_blank', rel: 'noreferrer noopener' }, match[2]),
      )
    } else {
      nodes.push(token)
    }
    lastIndex = match.index + token.length
  }
  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex))
  }
  return nodes
}

function CodeBlock({
  code,
  language,
  labels,
}: {
  code: string
  language?: string | undefined
  labels?: MarkdownLabels['code'] | undefined
}) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return createElement(
    'div',
    { style: { position: 'relative', margin: '8px 0' } },
    createElement(
      'pre',
      {
        'data-language': language || undefined,
        style: {
          margin: 0,
          padding: '10px 12px',
          borderRadius: 8,
          overflowX: 'auto',
          background: 'var(--teloa-subtle, rgba(128,128,128,0.1))',
          fontSize: '0.9em',
        },
      },
      createElement('code', null, code),
    ),
    createElement(
      'button',
      {
        type: 'button',
        onClick: copy,
        'aria-label': copied ? (labels?.copiedLabel ?? '已复制') : (labels?.copyLabel ?? '复制代码'),
        style: {
          position: 'absolute',
          top: 6,
          right: 6,
          border: '1px solid var(--teloa-border, rgba(128,128,128,0.25))',
          background: 'var(--teloa-surface, #fff)',
          color: 'var(--teloa-muted, #666)',
          borderRadius: 6,
          padding: '2px 6px',
          fontSize: 11,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          cursor: 'pointer',
        },
      },
      createElement(copied ? Check : Copy, { size: 12 }),
      createElement('span', null, copied ? (labels?.copiedLabel ?? '已复制') : (labels?.copyLabel ?? '复制')),
    ),
  )
}

/**
 * Safe React Markdown renderer replacing the external DSH MarkdownText primitive.
 * Renders headings, fenced code blocks, lists, blockquotes, bold/italic/code/links without `innerHTML`.
 */
export function MarkdownText({
  text,
  labels,
  className,
}: {
  text: string
  labels?: MarkdownLabels
  className?: string
}): ReactElement {
  const lines = (text ?? '').replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    const fence = /^```([A-Za-z0-9_+-]*)\s*$/.exec(line)
    if (fence) {
      const lang = fence[1] || undefined
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i]!.startsWith('```')) {
        codeLines.push(lines[i]!)
        i++
      }
      if (i < lines.length) i++
      blocks.push(createElement(CodeBlock, { key: `code-${i}`, code: codeLines.join('\n'), language: lang, labels: labels?.code }))
      continue
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line)
    if (heading) {
      const level = heading[1]!.length
      const content = renderInlineMarkdown(heading[2]!, `h-${i}`)
      blocks.push(createElement(`h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6', { key: `b-${i}` }, ...content))
      i++
      continue
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: ReactNode[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]!)) {
        items.push(
          createElement('li', { key: `li-${i}` }, ...renderInlineMarkdown(lines[i]!.replace(/^\s*[-*+]\s+/, ''), `li-${i}`)),
        )
        i++
      }
      blocks.push(createElement('ul', { key: `ul-${i}` }, ...items))
      continue
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: ReactNode[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        items.push(
          createElement('li', { key: `oli-${i}` }, ...renderInlineMarkdown(lines[i]!.replace(/^\s*\d+\.\s+/, ''), `oli-${i}`)),
        )
        i++
      }
      blocks.push(createElement('ol', { key: `ol-${i}` }, ...items))
      continue
    }
    if (line.startsWith('> ')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i]!.startsWith('> ')) {
        quoteLines.push(lines[i]!.slice(2))
        i++
      }
      blocks.push(
        createElement(
          'blockquote',
          { key: `bq-${i}` },
          ...quoteLines.map((ql, qIdx) =>
            createElement(Fragment, { key: qIdx }, qIdx > 0 ? createElement('br') : null, ...renderInlineMarkdown(ql, `bq-${i}-${qIdx}`)),
          ),
        ),
      )
      continue
    }
    if (line.trim() === '') {
      i++
      continue
    }
    const paraLines: string[] = []
    while (
      i < lines.length &&
      lines[i]!.trim() !== '' &&
      !lines[i]!.startsWith('```') &&
      !/^#{1,6}\s+/.test(lines[i]!) &&
      !/^\s*[-*+]\s+/.test(lines[i]!) &&
      !/^\s*\d+\.\s+/.test(lines[i]!) &&
      !lines[i]!.startsWith('> ')
    ) {
      paraLines.push(lines[i]!)
      i++
    }
    blocks.push(
      createElement(
        'p',
        { key: `p-${i}` },
        ...paraLines.map((pl, pIdx) =>
          createElement(Fragment, { key: pIdx }, pIdx > 0 ? createElement('br') : null, ...renderInlineMarkdown(pl, `p-${i}-${pIdx}`)),
        ),
      ),
    )
  }
  return createElement('div', { className }, ...blocks)
}
