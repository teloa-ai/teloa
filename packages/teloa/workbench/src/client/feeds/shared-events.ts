import type { DeploymentSession, WorkbenchNotice, WorkbenchSubscription } from '@teloa/protocol'
import '../browser-crypto-compat.ts'

type Owner = Extract<DeploymentSession, { status: 'signed-in' }>
const peerLifetime = 6000
interface Peer {
  topics: string[]
  foreground: boolean
  seen: number
}
type Dispatch =
  | {
      kind: 'hello' | 'presence'
      topics: string[]
      foreground: boolean
      sentAt?: number
      cursor?: string
    }
  | { kind: 'leaving' | 'sync' | 'signed-out' }
  | { kind: 'snapshot'; snapshot: WorkbenchSubscription }
  | { kind: 'notice'; notice: WorkbenchNotice }
type Envelope = Dispatch & { sender: string }
export interface FeedObserver {
  snapshot: (snapshot: WorkbenchSubscription) => void
  notice: (notice: WorkbenchNotice) => void
  refresh: () => void
  clear: (reason?: 'signed-out') => void
}

export class SharedWorkbenchEvents {
  private readonly me = crypto.randomUUID()
  private readonly channel: BroadcastChannel | undefined
  private readonly observers: FeedObserver
  private readonly peers = new Map<string, Peer>()
  private topics: string[] = []
  private leader = ''
  private wantedSet = ''
  private source: EventSource | undefined
  private registering: AbortController | undefined
  private subscription: WorkbenchSubscription | undefined
  private cursor = ''
  private waitingSince: number | undefined = Date.now()
  private generation = 0
  private timer: ReturnType<typeof setInterval>
  private settle: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private suspended = false
  private readonly fallback: boolean
  private lastRefresh = 0
  private failures = 0
  private retryAt = 0
  constructor(owner: Owner, observers: FeedObserver) {
    this.observers = observers
    try {
      this.channel = new BroadcastChannel(
        'teloa-workbench:' + owner.workspace.id + ':' + owner.sessionId,
      )
    } catch {
      /* Poll the visible tab. */
    }
    this.fallback = !this.channel || typeof EventSource === 'undefined'
    if (this.channel) this.channel.onmessage = ({ data }: { data: Envelope }) => this.receive(data)
    this.timer = setInterval(() => this.tick(), 1200)
    document.addEventListener('visibilitychange', this.visibility)
    window.addEventListener('pagehide', this.away)
    window.addEventListener('pageshow', this.resume)
    this.announce('hello')
    this.plan()
  }
  watch(topics: readonly string[]) {
    this.topics = [...new Set(topics)].sort()
    this.announce('presence')
    this.plan()
  }
  private broadcast(message: Dispatch) {
    if (!this.closed && (!this.suspended || message.kind === 'signed-out'))
      this.channel?.postMessage({ ...message, sender: this.me })
  }
  private announce(kind: 'hello' | 'presence') {
    this.broadcast({
      kind,
      sentAt: Date.now(),
      topics: this.topics,
      foreground: !document.hidden,
      ...(this.leader === this.me && this.cursor ? { cursor: this.cursor } : {}),
    })
  }
  private visibility = () => {
    if (this.suspended) return
    this.announce('hello')
    this.plan()
    if (!document.hidden) this.observers.refresh()
  }
  private away = () => {
    if (this.suspended) return
    this.broadcast({ kind: 'leaving' })
    this.suspended = true
    clearTimeout(this.settle)
    this.settle = undefined
    this.peers.clear()
    this.abandon()
    this.leader = ''
  }
  private resume = () => {
    this.suspended = false
    this.visibility()
  }
  private receive(data: Envelope) {
    if (!data || data.sender === this.me || typeof data.sender !== 'string' || this.closed) return
    if (data.kind === 'signed-out') {
      this.close()
      this.observers.clear('signed-out')
      return
    }
    if (this.suspended) return
    if (data.kind === 'hello' || data.kind === 'presence') {
      if (!Array.isArray(data.topics) || data.topics.length > 64) return
      const now = Date.now()
      const seen =
        typeof data.sentAt === 'number' && Number.isFinite(data.sentAt)
          ? Math.min(now, data.sentAt)
          : now
      if (now - seen > peerLifetime || (this.peers.get(data.sender)?.seen ?? 0) > seen) return
      this.peers.set(data.sender, {
        topics: data.topics,
        foreground: data.foreground,
        seen,
      })
      if (data.kind === 'hello') this.announce('presence')
      if (this.leader === data.sender && data.cursor && this.cursor !== data.cursor)
        this.broadcast({ kind: 'sync' })
      this.plan()
      return
    }
    if (data.kind === 'leaving') {
      this.peers.delete(data.sender)
      this.plan()
      return
    }
    if (data.kind === 'sync') {
      if (
        this.leader === this.me &&
        this.subscription &&
        this.source?.readyState === EventSource.OPEN
      ) {
        // A missed confirmation needs a current database snapshot at the new cursor.
        this.wantedSet = ''
        this.plan()
      }
      return
    }
    if (data.sender !== this.leader) return
    if (data.kind === 'snapshot') {
      this.applySnapshot(data.snapshot)
      return
    }
    if (data.kind === 'notice') this.applyNotice(data.notice)
  }
  private applySnapshot(snapshot: WorkbenchSubscription) {
    this.cursor = snapshot.cursor
    this.waitingSince = undefined
    this.observers.snapshot(snapshot)
  }
  private applyNotice(notice: WorkbenchNotice) {
    if (notice.type === 'change') {
      if (notice.cursor === this.cursor) return
      if (notice.previousCursor !== this.cursor) {
        this.observers.refresh()
        if (this.leader === this.me) {
          // BroadcastChannel does not deliver a tab's request to itself.
          this.abandon()
          this.plan()
        } else this.broadcast({ kind: 'sync' })
        return
      }
      this.cursor = notice.cursor
    }
    if (notice.type === 'reset') {
      this.cursor = ''
      this.waitingSince ??= Date.now()
      this.observers.clear()
      return
    }
    if (notice.type === 'text' && !this.topics.includes(notice.conversationId)) return
    if (
      notice.type === 'change' &&
      'conversationId' in notice.change &&
      !this.topics.includes(notice.change.conversationId)
    )
      return
    this.observers.notice(notice)
  }
  private tick() {
    if (this.suspended) return
    const now = Date.now()
    if (
      this.fallback ||
      this.failures >= 3 ||
      (this.waitingSince !== undefined && now - this.waitingSince >= 4000)
    ) {
      if (!document.hidden && now - this.lastRefresh > 3800) {
        this.lastRefresh = now
        this.observers.refresh()
      }
      if (this.fallback) return
    }
    this.announce('presence')
    this.plan()
  }
  private plan() {
    if (this.closed || this.suspended || this.fallback || this.settle) return
    this.settle = setTimeout(() => {
      this.settle = undefined
      this.elect()
    }, 160)
  }
  private elect() {
    const now = Date.now()
    for (const [key, peer] of this.peers) if (now - peer.seen > peerLifetime) this.peers.delete(key)
    const candidates = [...this.peers].map(([key, peer]) => ({ key, foreground: peer.foreground }))
    candidates.push({ key: this.me, foreground: !document.hidden })
    candidates.sort(
      (a, b) => Number(b.foreground) - Number(a.foreground) || a.key.localeCompare(b.key),
    )
    const next = candidates[0]!.key
    if (next !== this.leader) {
      this.abandon()
      this.leader = next
    }
    if (next !== this.me || Date.now() < this.retryAt) return
    const topics = [
      ...new Set([...this.topics, ...[...this.peers.values()].flatMap((peer) => peer.topics)]),
    ].sort()
    const key = JSON.stringify(topics)
    if (key === this.wantedSet) return
    this.abandon()
    this.wantedSet = key
    void this.subscribe(topics, this.generation)
  }
  private async subscribe(topics: string[], generation: number) {
    const request = new AbortController()
    this.registering = request
    const deadline = setTimeout(() => request.abort(), 12_000)
    try {
      const result = await fetch('/workbench/subscriptions', {
        method: 'POST',
        signal: request.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversations: topics }),
      })
      if (!result.ok) {
        if (generation !== this.generation || this.closed) return
        if (result.status === 401) {
          this.close(true)
          this.observers.clear('signed-out')
          return
        }
        if (result.status === 403 || result.status === 404) this.observers.clear()
        throw new Error('subscription_unavailable')
      }
      const snapshot: WorkbenchSubscription = await result.json()
      if (generation !== this.generation || this.closed) {
        this.release(snapshot)
        return
      }
      this.subscription = snapshot
      const query = new URLSearchParams({
        subscription: snapshot.subscriptionId,
        cursor: snapshot.cursor,
      })
      const source = new EventSource('/workbench/events?' + query.toString())
      this.source = source
      let published = false
      source.onopen = () => {
        if (this.source !== source || generation !== this.generation) return
        this.failures = 0
        this.retryAt = 0
        // Secure the one streaming connection before six tabs start their snapshot reads.
        if (!published) {
          published = true
          this.applySnapshot(snapshot)
          this.broadcast({ kind: 'snapshot', snapshot })
        }
      }
      for (const kind of ['text', 'change', 'reset']) {
        source.addEventListener(kind, (event: MessageEvent<string>) => {
          if (this.source !== source || generation !== this.generation) return
          const notice: WorkbenchNotice = JSON.parse(event.data)
          this.applyNotice(notice)
          if (this.source !== source) return
          this.broadcast({ kind: 'notice', notice })
          if (notice.type === 'reset') {
            this.abandon()
            this.plan()
          }
        })
      }
      source.onerror = () => {
        if (this.source !== source) return
        this.observers.refresh()
        // Let native EventSource send Last-Event-ID on a transient disconnect.
        if (source.readyState === EventSource.CLOSED || ++this.failures >= 3) this.retry()
      }
    } catch {
      if (generation === this.generation && !this.closed) this.retry()
    } finally {
      clearTimeout(deadline)
      if (this.registering === request) this.registering = undefined
    }
  }
  private retry() {
    this.failures++
    this.retryAt = Date.now() + Math.min(15000, 500 * Math.max(1, this.failures))
    this.abandon()
    this.observers.refresh()
  }
  private release(snapshot: WorkbenchSubscription) {
    void fetch('/workbench/subscriptions/' + snapshot.subscriptionId, {
      method: 'DELETE',
      keepalive: true,
    }).catch(() => {})
  }
  private abandon() {
    this.generation++
    this.cursor = ''
    this.waitingSince ??= Date.now()
    this.registering?.abort()
    this.registering = undefined
    this.source?.close()
    this.source = undefined
    if (this.subscription) this.release(this.subscription)
    this.subscription = undefined
    this.wantedSet = ''
  }
  close(signedOut = false) {
    if (this.closed) return
    this.broadcast({ kind: signedOut ? 'signed-out' : 'leaving' })
    this.closed = true
    clearInterval(this.timer)
    clearTimeout(this.settle)
    document.removeEventListener('visibilitychange', this.visibility)
    window.removeEventListener('pagehide', this.away)
    window.removeEventListener('pageshow', this.resume)
    this.abandon()
    this.channel?.close()
    this.peers.clear()
  }
}

interface TabSubscription {
  watch(topics: readonly string[]): void
  close(): void
}
type TabFeed = { stream: SharedWorkbenchEvents; members: Map<FeedObserver, readonly string[]> }
const tabFeeds = new Map<string, TabFeed>()

export function endWorkbenchSession(owner: Owner) {
  tabFeeds.get(owner.workspace.id + '/' + owner.sessionId)?.stream.close(true)
}

/** The sidebar and the active page are separate readers of the same tab connection. */
export function observeWorkbench(owner: Owner, observer: FeedObserver): TabSubscription {
  const key = owner.workspace.id + '/' + owner.sessionId
  let group = tabFeeds.get(key)
  if (!group) {
    const members = new Map<FeedObserver, readonly string[]>()
    const stream = new SharedWorkbenchEvents(owner, {
      snapshot: (value) => members.forEach((_, reader) => reader.snapshot(value)),
      notice: (value) => members.forEach((_, reader) => reader.notice(value)),
      refresh: () => members.forEach((_, reader) => reader.refresh()),
      clear: (reason) => members.forEach((_, reader) => reader.clear(reason)),
    })
    group = { stream, members }
    tabFeeds.set(key, group)
  }
  const { stream, members } = group
  members.set(observer, [])
  const sync = () => stream.watch([...new Set([...members.values()].flat())])
  return {
    watch(topics) {
      if (members.has(observer)) {
        members.set(observer, topics)
        sync()
      }
    },
    close() {
      if (!members.delete(observer)) return
      if (members.size) {
        sync()
        return
      }
      stream.close()
      tabFeeds.delete(key)
    },
  }
}
