import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { routeSuggestionKey } from './composer-suggestion-keys.ts'
import { useI18n } from '../i18n/provider.tsx'
import styles from './ComposerSuggestionGhost.module.css'

/**
 * 输入框里的灰色「下一条建议」。
 *
 * 与 Codex 一致：灰字出现在**输入框内部**、盖住占位提示的位置，按 Tab 才放进草稿、绝不发送。
 * 官方 composer 的占位提示是独立元素，所以显示建议时临时隐藏它，隐藏建议时恢复。
 */
export function ComposerSuggestionGhost({
  text,
  onAccept,
  onDismiss,
  onDraft,
  visible,
  overlay,
  target,
}: {
  text: string | null
  visible: boolean
  onAccept: (text: string) => void
  onDismiss: () => void
  /** 输入框内容变化（含删空）：只做临时让位，不清候选。 */
  onDraft?: (text: string) => void
  overlay?: boolean
  /** 输入框内用于挂载的容器（官方 composer 的 grow 层，position:relative）。 */
  target?: HTMLElement | null
}) {
  const { t } = useI18n()
  // 建议本身可能已带句号，拼进无障碍句子前去掉结尾标点，避免出现「。。」。
  const label = t('composerSuggestion.aria', { text: (text ?? '').replace(/[。！？.!?]+$/u, '') })
  useEffect(() => {
    if (!visible || !text) return
    const onKeyDown = (event: KeyboardEvent) => {
      // 小窗、搜索框同样拥有自己的按键；只处理来自本编辑器且仍由它持有焦点的事件。
      if (
        !target?.isConnected ||
        !target.contains(document.activeElement) ||
        !event.composedPath().includes(target)
      )
        return
      const outcome = routeSuggestionKey({
        key: event.key,
        visible: true,
        composing: event.isComposing,
        modifier: event.shiftKey || event.altKey || event.metaKey || event.ctrlKey,
      })
      if (outcome === 'accept') {
        event.preventDefault()
        onAccept(text)
      } else if (outcome === 'dismiss') {
        event.preventDefault()
        onDismiss()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [text, visible, onAccept, onDismiss, target])
  // 显示建议时把官方占位提示让位；恢复时还原原值。
  useEffect(() => {
    const parent = target?.parentElement
    const placeholder = parent
      ? (parent.querySelector('[class*="_placeholder"]') as HTMLElement | null)
      : null
    if (!placeholder) return
    const previous = placeholder.style.visibility
    placeholder.style.visibility = visible && text ? 'hidden' : previous
    return () => {
      placeholder.style.visibility = previous
    }
  }, [target, visible, text])
  // 同时核对实际编辑器正文，覆盖粘贴、删空与快照更新之间的间隙。
  useEffect(() => {
    // 等待模型或建议隐藏期间也监听草稿，防止迟答短暂盖住本人输入。
    if (!target) return
    // 官方编辑器删到空时不保证再抛 input 事件（实测），所以除了监听事件再定时核对一次内容。
    let last: string | undefined
    const report = () => {
      const current = target.innerText ?? ''
      if (current === last) return
      last = current
      onDraft?.(current)
    }
    report()
    target.addEventListener('input', report)
    target.addEventListener('keyup', report)
    const timer = window.setInterval(report, 400)
    return () => {
      target.removeEventListener('input', report)
      target.removeEventListener('keyup', report)
      window.clearInterval(timer)
    }
  }, [target, onDraft])
  if (!text) return null
  if (!visible || !target) return null
  // 直接对齐官方占位提示的位置与字体：灰字就落在"占位提示本来所在的那一行"。
  const box = target
  const host = box.parentElement ?? box
  const placeholder = host.querySelector('[class*="_placeholder"]') as HTMLElement | null
  const anchor = placeholder ?? box
  const acs = getComputedStyle(anchor)
  const inline: Record<string, string> = {
    position: 'absolute',
    left: `${anchor.offsetLeft}px`,
    top: `${anchor.offsetTop}px`,
    maxWidth: `${Math.max(80, host.clientWidth - anchor.offsetLeft - 16)}px`,
    boxSizing: 'border-box',
    font: acs.font || '',
    fontSize: acs.fontSize,
    lineHeight: acs.lineHeight || 'normal',
    color: 'var(--text-tertiary,rgba(120,120,128,.9))',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    pointerEvents: 'none',
    userSelect: 'none',
  }
  const styled = (
    <div
      className={overlay ? styles.ghostInline : styles.ghost}
      data-composer-suggestion="1"
      role="status"
      aria-label={label}
      title={label}
      style={inline}
    >
      <span className={styles.text}>{text}</span>
    </div>
  )
  return createPortal(styled, host)
}
