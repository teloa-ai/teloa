import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import {
  ChevronUp,
  EyeOff,
  ListChecks,
  MessageCircle,
  Mic,
  Minus,
  Phone,
  Smile,
  X,
} from 'lucide-react'
import standing from '../../brand/companion/standing.webp'
import reading from '../../brand/companion/reading.webp'
import celebrating from '../../brand/companion/celebrating.webp'
import wink from '../../brand/companion/wink.webp'
import thinking from '../../brand/companion/thinking.webp'
import curious from '../../brand/companion/curious.webp'
import cheeky from '../../brand/companion/cheeky.webp'
import lyingflat from '../../brand/companion/lying-flat.webp'
import mememelon from '../../brand/companion/meme-melon.webp'
import { useMousePress } from '../use-mouse-press.ts'
import { useI18n } from '../i18n/provider.tsx'
import css from './AssistantCompanion.module.css'
import type { AssistantCompanionActivitySnapshot } from './quick-chat.ts'
import { companionInputRegions, companionSafePoint } from './assistant-companion-position.js'
import type { AssistantMiniChatPort } from './assistant-mini-chat.js'
import { AssistantMiniChat } from './AssistantMiniChat.js'

import type { CompanionLabel } from '../i18n/locales/companion.ts'

type PresentationStorage = Pick<Storage, 'getItem' | 'setItem'>
const presentationKey = 'teloa.personal-assistant-presentation/v1'
const poses = [
  { id: 'standing', image: standing },
  { id: 'reading', image: reading },
  { id: 'celebrating', image: celebrating },
  { id: 'wink', image: wink },
  { id: 'thinking', image: thinking },
  { id: 'curious', image: curious },
  { id: 'cheeky', image: cheeky },
  { id: 'lying-flat', image: lyingflat },
  { id: 'meme-melon', image: mememelon },
] as const
function visibleViewport() {
  const viewport = window.visualViewport
  return {
    left: viewport?.offsetLeft ?? 0,
    top: viewport?.offsetTop ?? 0,
    width: viewport?.width ?? window.innerWidth,
    height: viewport?.height ?? window.innerHeight,
  }
}

function readPresentation(storage?: PresentationStorage) {
  try {
    const value = JSON.parse(storage?.getItem(presentationKey) ?? 'null')
    if (!value || typeof value !== 'object') return null
    const position =
      value.position && Number.isFinite(value.position.x) && Number.isFinite(value.position.y)
        ? { x: value.position.x, y: value.position.y }
        : null
    return {
      position,
      pose: poses.some((item) => item.id === value.pose) ? value.pose : 'standing',
      mode:
        value.mode === 'manual' ||
        (value.mode !== 'auto' && value.pose && value.pose !== 'standing')
          ? ('manual' as const)
          : ('auto' as const),
      collapsed: value.collapsed === true,
    }
  } catch {
    return null
  }
}
/** chat 为同一原主聊的小窗端口；缺省时会话图标仍按旧行为打开完整会话。 */
export type AssistantCompanionProps = {
  name?: string
  startCall?: (() => Promise<void>) | undefined
  voiceMessage?: ReactNode
  activity?: AssistantCompanionActivitySnapshot
  storage?: PresentationStorage
  active: boolean
  setActive: (active: boolean) => void
  openConversation: () => Promise<void>
  chat?: AssistantMiniChatPort | undefined
  openAttention: () => void
  needCount: number
  attentionKnown: boolean
}
type Point = { x: number; y: number }
type Drag = { pointerId: number; start: Point; origin: Point; moved: boolean }
type Panel = 'expressions' | 'voice' | 'call' | 'chat'

/** 显示偏好与工作执行分开；组件只引用平台原会话和待处理入口。 */
export function AssistantCompanion({
  name = 'Teloa',
  startCall,
  voiceMessage,
  activity = { status: 'idle', pose: 'standing' },
  storage,
  active,
  setActive,
  openConversation,
  chat,
  openAttention,
  needCount,
  attentionKnown,
}: AssistantCompanionProps) {
  const { locale, number, t } = useI18n(),
    text = (key: CompanionLabel) => t(`companion.pet.${key}`)
  const chatPress = useMousePress()
  const [initial] = useState(() => readPresentation(storage)),
    [collapsed, setCollapsed] = useState(initial?.collapsed ?? false),
    [pose, setPose] = useState<string>(initial?.pose ?? 'standing'),
    [mode, setMode] = useState<'auto' | 'manual'>(initial?.mode ?? 'auto'),
    [panel, setPanel] = useState<Panel | null>(null),
    [position, setPosition] = useState<Point | null>(initial?.position ?? null),
    [opening, setOpening] = useState(false),
    [failed, setFailed] = useState(false)
  const root = useRef<HTMLElement>(null),
    drag = useRef<Drag | null>(null),
    openingRef = useRef(false),
    mounted = useRef(true),
    suppressClick = useRef(false),
    panelRef = useRef<HTMLDivElement>(null),
    panelTrigger = useRef<HTMLButtonElement | null>(null)
  const preferredPosition = useRef<Point | null>(initial?.position ?? null)
  const [viewport, setViewport] = useState(visibleViewport)
  const [panelSize, setPanelSize] = useState({ width: 0, height: 320 })
  useLayoutEffect(() => {
    if (!active || !panel || !panelRef.current) return
    const measure = () => {
      const bounds = panelRef.current?.getBoundingClientRect()
      if (bounds?.width && bounds.height) {
        const { width, height } = bounds
        setPanelSize((previous) =>
          previous.width === width && previous.height === height ? previous : { width, height },
        )
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(panelRef.current)
    return () => observer.disconnect()
  }, [active, panel, locale])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    try {
      storage?.setItem(
        presentationKey,
        JSON.stringify({ position: preferredPosition.current, pose, mode, collapsed }),
      )
    } catch {
      /* Presentation settings are optional when browser storage is unavailable. */
    }
  }, [storage, position, pose, mode, collapsed])
  useEffect(() => {
    if (!active) setPanel(null)
  }, [active])
  // 小窗可见期间才持有原会话读取引用；关闭、收起、隐藏或卸载只释放读取，不停止工作。
  const chatVisible = !!chat && active && !collapsed && panel === 'chat'
  useEffect(() => {
    if (!chatVisible || !chat) return
    chat.open()
    return () => chat.close()
  }, [chatVisible, chat])
  useEffect(() => {
    if (!active || !panel) return
    // 小窗是持续对话窗口：外部点击不关闭，避免等待回复时被页面操作打断；其余轻面板保持外部点击关闭。
    const dismiss = (event: globalThis.PointerEvent) => {
      if (panel !== 'chat' && !root.current?.contains(event.target as Node)) setPanel(null)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.isComposing &&
        root.current?.contains(event.target as Node)
      ) {
        event.preventDefault()
        event.stopPropagation()
        setPanel(null)
        panelTrigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape, true)
    }
  }, [active, panel])
  function clamp(point: Point): Point {
    const box = root.current?.getBoundingClientRect(),
      viewport = window.visualViewport
    const left = viewport?.offsetLeft ?? 0,
      top = viewport?.offsetTop ?? 0,
      width = viewport?.width ?? window.innerWidth,
      height = viewport?.height ?? window.innerHeight
    const margin = 8,
      maxX = Math.max(left + margin, left + width - (box?.width ?? 0) - margin),
      maxY = Math.max(top + margin, top + height - (box?.height ?? 0) - margin)
    return {
      x: Math.max(left + margin, Math.min(point.x, maxX)),
      y: Math.max(top + margin, Math.min(point.y, maxY)),
    }
  }
  function move(point: Point, remember = true) {
    const bounded = clamp(point),
      box = root.current?.getBoundingClientRect(),
      viewport = window.visualViewport
    if (remember) preferredPosition.current = bounded
    const next =
      box && root.current
        ? companionSafePoint(
            bounded,
            box,
            {
              x: viewport?.offsetLeft ?? 0,
              y: viewport?.offsetTop ?? 0,
              width: viewport?.width ?? window.innerWidth,
              height: viewport?.height ?? window.innerHeight,
            },
            companionInputRegions(root.current).map((element) => element.getBoundingClientRect()),
          )
        : bounded
    setPosition((previous) => (previous?.x === next.x && previous.y === next.y ? previous : next))
  }
  useLayoutEffect(() => {
    if (!active || !root.current) return
    let frame = 0
    const watched = new Set<HTMLElement>()
    const fit = () => {
      frame = 0
      const box = root.current?.getBoundingClientRect()
      if (!box || !root.current) return
      const area = visibleViewport()
      setViewport((previous) =>
        previous.left === area.left &&
        previous.top === area.top &&
        previous.width === area.width &&
        previous.height === area.height
          ? previous
          : area,
      )
      const regions = companionInputRegions(root.current),
        current = new Set(regions)
      for (const element of watched)
        if (!current.has(element)) {
          observer.unobserve(element)
          watched.delete(element)
        }
      for (const element of current)
        if (!watched.has(element)) {
          observer.observe(element)
          watched.add(element)
        }
      move(
        preferredPosition.current ?? {
          x: area.left + area.width - box.width - 28,
          y: area.top + area.height - box.height - 28,
        },
        false,
      )
    }
    const schedule = () => {
        if (!frame) frame = requestAnimationFrame(fit)
      },
      observer = new ResizeObserver(schedule)
    observer.observe(root.current)
    fit()
    const mutations = new MutationObserver((records) => {
      if (records.some((record) => !root.current?.contains(record.target))) schedule()
    })
    mutations.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'inert'],
    })
    window.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('scroll', schedule)
    return () => {
      observer.disconnect()
      mutations.disconnect()
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('scroll', schedule)
      drag.current = null
    }
  }, [active, collapsed])
  function beginDrag(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return
    const box = root.current?.getBoundingClientRect()
    if (!box) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      origin: { x: box.x, y: box.y },
      moved: false,
    }
    suppressClick.current = false
  }
  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    const dx = event.clientX - current.start.x,
      dy = event.clientY - current.start.y
    if (Math.hypot(dx, dy) > 5) current.moved = true
    if (current.moved) {
      suppressClick.current = true
      setPanel((previous) => (previous === 'chat' ? previous : null))
      move({ x: current.origin.x + dx, y: current.origin.y + dy })
    }
  }
  function endDrag(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointerId !== event.pointerId) return
    suppressClick.current = drag.current.moved || event.type !== 'pointerup'
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
  }
  function moveWithKeyboard(event: KeyboardEvent<HTMLButtonElement>) {
    const steps: Record<string, Point> = {
        ArrowLeft: { x: -1, y: 0 },
        ArrowRight: { x: 1, y: 0 },
        ArrowUp: { x: 0, y: -1 },
        ArrowDown: { x: 0, y: 1 },
      },
      step = steps[event.key]
    const box = root.current?.getBoundingClientRect()
    if (!step || !box) return
    event.preventDefault()
    event.stopPropagation()
    const distance = event.shiftKey ? 40 : 16
    move({ x: box.x + step.x * distance, y: box.y + step.y * distance })
  }
  async function continueConversation() {
    if (openingRef.current) return false
    openingRef.current = true
    setOpening(true)
    setFailed(false)
    try {
      await openConversation()
      return true
    } catch {
      if (mounted.current) setFailed(true)
      return false
    } finally {
      openingRef.current = false
      if (mounted.current) setOpening(false)
    }
  }
  if (!active) return null
  const countKnown = attentionKnown && Number.isSafeInteger(needCount) && needCount >= 0
  const statusKey = (
    {
      idle: 'activityIdle',
      processing: 'activityProcessing',
      completed: 'activityCompleted',
      waiting: 'activityWaiting',
      stopped: 'activityStopped',
      failed: 'activityFailed',
      unknown: 'activityUnknown',
    } as const
  )[activity.status]
  const selected =
    poses.find((item) => item.id === (mode === 'auto' ? activity.pose : pose)) ?? poses[0]
  const { left, top, width, height } = viewport
  const panelHeight = panelSize.height
  const panelStyle = {
    left: Math.max(
      left + 8,
      Math.min(position?.x ?? left + width - 268, left + width - Math.min(240, width - 16) - 8),
    ),
    top: Math.max(
      top + 8,
      Math.min(
        (position?.y ?? top + height - 232) - panelHeight - 8,
        top + height - panelHeight - 8,
      ),
    ),
  }
  // 小窗不遮挡小松鼠及其控制：依次尝试上方、下方、左侧、右侧；仅极窄视口才在可视区内重叠。
  const box = root.current?.getBoundingClientRect(),
    pet = {
      x: position?.x ?? box?.x ?? left + width - 168,
      y: position?.y ?? box?.y ?? top + height - 232,
      width: box?.width ?? 140,
      height: box?.height ?? 200,
    }
  const maxChatWidth = Math.max(0, width - 24)
  const chatWidth = Math.min(panelSize.width || maxChatWidth, maxChatWidth),
    chatHeight = Math.min(460, height - 16),
    minimum = Math.min(chatHeight, 300)
  const clampX = (x: number) => Math.max(left + 8, Math.min(x, left + width - chatWidth - 8)),
    clampY = (y: number, h: number) => Math.max(top + 8, Math.min(y, top + height - h - 8))
  const roomAbove = pet.y - top - 16,
    roomBelow = top + height - pet.y - pet.height - 16
  const chatStyle =
    roomAbove >= minimum
      ? {
          left: clampX(pet.x + pet.width - chatWidth),
          top: pet.y - 8 - Math.min(chatHeight, roomAbove),
          height: Math.min(chatHeight, roomAbove),
        }
      : roomBelow >= minimum
        ? {
            left: clampX(pet.x + pet.width - chatWidth),
            top: pet.y + pet.height + 8,
            height: Math.min(chatHeight, roomBelow),
          }
        : {
            left:
              pet.x - chatWidth - 8 >= left + 8
                ? pet.x - chatWidth - 8
                : pet.x + pet.width + 8 + chatWidth <= left + width - 8
                  ? pet.x + pet.width + 8
                  : clampX(pet.x + pet.width - chatWidth),
            top: clampY(pet.y + pet.height - chatHeight, chatHeight),
            height: chatHeight,
          }
  const pointerProps = {
    onPointerDown: beginDrag,
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onLostPointerCapture: () => {
      drag.current = null
    },
    onKeyDown: moveWithKeyboard,
  }
  const closePanel = () => {
    setPanel(null)
    panelTrigger.current?.focus()
  }
  const showPanel = (value: Panel, trigger: HTMLButtonElement) => {
    panelTrigger.current = trigger
    setPanel((previous) => (previous === value ? null : value))
  }
  // 小窗是会话图标、角色和名称的同一入口；未接入端口时保留原完整会话行为。
  const openChat = (trigger: HTMLButtonElement) => {
    if (chat) {
      setFailed(false)
      showPanel('chat', trigger)
    } else void continueConversation()
  }
  const clickPet = (event: { currentTarget: HTMLButtonElement }) => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    openChat(event.currentTarget)
  }
  return (
    <section
      ref={root}
      className={css.companion}
      data-assistant-companion
      data-collapsed={collapsed}
      data-activity={activity.status}
      data-pose-mode={mode}
      aria-label={text('title')}
      style={
        position ? { left: position.x, top: position.y, right: 'auto', bottom: 'auto' } : undefined
      }
    >
      {collapsed ? (
        <div className={css.collapsed}>
          <button
            type="button"
            {...pointerProps}
            className={css.restore}
            aria-label={text('expand')}
            onClick={() => {
              if (suppressClick.current) {
                suppressClick.current = false
                return
              }
              setCollapsed(false)
            }}
          >
            {name}
            <ChevronUp size={14} />
          </button>
          <button
            type="button"
            className={css.icon}
            aria-label={text('hide')}
            onClick={() => setActive(false)}
          >
            <EyeOff size={14} />
          </button>
        </div>
      ) : (
        <>
          <div className={css.controls}>
            <button
              type="button"
              className={css.icon}
              aria-label={text('expression')}
              title={text('expression')}
              aria-expanded={panel === 'expressions'}
              onClick={(event) => showPanel('expressions', event.currentTarget)}
            >
              <Smile size={14} />
            </button>
            <button
              type="button"
              className={css.icon}
              aria-label={text('collapse')}
              title={text('collapse')}
              onClick={() => {
                setPanel(null)
                setCollapsed(true)
              }}
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              className={css.icon}
              aria-label={text('hide')}
              title={text('hide')}
              onClick={() => setActive(false)}
            >
              <EyeOff size={14} />
            </button>
          </div>
          <button
            type="button"
            {...pointerProps}
            className={css.pet}
            aria-label={text('pet')}
            title={mode === 'manual' ? text('manual') + ' · ' + text('move') : text('move')}
            disabled={opening}
            onClick={clickPet}
          >
            <img
              key={selected.id}
              data-assistant-pet
              src={selected.image}
              alt={t(`companion.pose.${selected.id}`)}
              draggable={false}
            />
          </button>
          <button
            type="button"
            className={css.name}
            {...chatPress}
            disabled={opening}
            aria-busy={opening}
            aria-expanded={chat ? panel === 'chat' : undefined}
            onClick={(event) => openChat(event.currentTarget)}
          >
            {name}
            {opening ? (
              <small>{text('opening')}</small>
            ) : (
              <span className={css.status} role="status" aria-live="polite">
                {text(statusKey)}
              </span>
            )}
          </button>

          <div className={css.actions}>
            <button
              type="button"
              className={css.icon}
              disabled={opening}
              aria-label={text('conversation')}
              {...chatPress}
              title={text('conversation')}
              aria-haspopup={chat ? 'dialog' : undefined}
              aria-expanded={chat ? panel === 'chat' : undefined}
              onClick={(event) => openChat(event.currentTarget)}
            >
              <MessageCircle size={16} />
            </button>
            <button
              type="button"
              className={css.icon}
              aria-label={text('voice')}
              title={text('voice')}
              onClick={(event) => showPanel('voice', event.currentTarget)}
            >
              <Mic size={16} />
            </button>
            <button
              type="button"
              className={css.icon}
              aria-label={text('call')}
              title={text('call')}
              disabled={opening}
              onClick={(event) => {
                if (!startCall) {
                  showPanel('call', event.currentTarget)
                  return
                }
                if (openingRef.current) return
                openingRef.current = true
                setOpening(true)
                setFailed(false)
                void startCall()
                  .catch(() => {
                    if (mounted.current) setFailed(true)
                  })
                  .finally(() => {
                    openingRef.current = false
                    if (mounted.current) setOpening(false)
                  })
              }}
            >
              <Phone size={16} />
            </button>
            <button
              type="button"
              className={css.icon}
              disabled={!countKnown}
              aria-label={
                countKnown ? `${text('attention')} · ${number(needCount)}` : text('unknown')
              }
              title={countKnown ? `${text('attention')} · ${number(needCount)}` : text('unknown')}
              onClick={openAttention}
            >
              <ListChecks size={16} />
              {countKnown && needCount > 0 && <sup>{number(needCount)}</sup>}
            </button>
          </div>
        </>
      )}
      {chatVisible && chat && (
        <AssistantMiniChat
          chat={chat}
          name={name}
          status={text(statusKey)}
          style={{ ...chatStyle, maxWidth: maxChatWidth }}
          containerRef={panelRef}
          openConversation={continueConversation}
          opening={opening}
          openFailed={failed}
          onExpanded={() => setPanel(null)}
          onClose={closePanel}
        />
      )}
      {panel && panel !== 'chat' && !collapsed && (
        <div
          ref={panelRef}
          className={css.panel}
          role="region"
          aria-label={panel === 'expressions' ? text('appearance') : text(panel)}
          style={panelStyle}
        >
          <header>
            <strong>{panel === 'expressions' ? text('appearance') : text(panel)}</strong>
            <button
              type="button"
              className={css.icon}
              aria-label={text('close')}
              onClick={closePanel}
            >
              <X size={14} />
            </button>
          </header>
          {panel === 'expressions' ? (
            <>
              <button
                type="button"
                className={css.automatic}
                aria-pressed={mode === 'auto'}
                onClick={() => {
                  setMode('auto')
                  closePanel()
                }}
              >
                {text('automatic')}
              </button>
              <div className={css.poses}>
                {poses.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    aria-label={t(`companion.pose.${item.id}`)}
                    aria-pressed={mode === 'manual' && pose === item.id}
                    onClick={() => {
                      setMode('manual')
                      setPose(item.id)
                      closePanel()
                    }}
                  >
                    <img src={item.image} alt="" draggable={false} />
                    <span>{t(`companion.pose.${item.id}`)}</span>
                  </button>
                ))}
              </div>
            </>
          ) : panel === 'voice' && voiceMessage ? (
            voiceMessage
          ) : (
            <p role="status">{text(panel === 'voice' ? 'voiceUnavailable' : 'callUnavailable')}</p>
          )}
        </div>
      )}
      {failed && !collapsed && !chatVisible && (
        <p className={css.error} role="alert">
          {text('failed')}
        </p>
      )}
    </section>
  )
}
