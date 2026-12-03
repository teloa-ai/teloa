import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { ConversationActivity, VisibleMessage } from '@teloa/protocol'
import {
  deriveTrajectoryLayout,
  numberTrajectoryRequests,
} from '../../../../vendor/session-projection.js'
import { useNativeSessionRead } from '../inspection/use-native-session-read.ts'
import { verifiedBytes } from '../../artifacts/verified-bytes.ts'
import { useI18n } from '../../i18n/provider.tsx'
import { MessageAttachments } from '../attachments/AttachmentViews.tsx'
import { TrajectoryView } from '../trajectory/TrajectoryView.tsx'
import type { ImageAttachmentRef, RenderImages } from '../trajectory/inspection-data.ts'
import { trajectoryTranslation } from '../trajectory/locales.ts'
import { trajectorySnapshot } from './native-views.ts'
import css from './insights.module.css'
const StatsPlugin = lazy(() => import('./StatsPlugin.tsx'))
type FileRef = NonNullable<VisibleMessage['attachments']>[number]
function useInsightImages(messages: readonly VisibleMessage[]) {
  const files = useMemo(() => messages.flatMap((message) => message.attachments ?? []), [messages])
  const match = useCallback(
    (ref: ImageAttachmentRef) =>
      files.find(
        (file) =>
          file.bytes === ref.bytes &&
          file.mediaType === ref.mediaType &&
          (file.id === ref.attachmentId || file.digest === ref.attachmentId),
      ),
    [files],
  )
  const cache = useMemo(
    () => ({ urls: new Map<string, Promise<string>>(), controller: new AbortController() }),
    [files],
  )
  useEffect(
    () => () => {
      cache.controller.abort()
      for (const url of cache.urls.values()) void url.then(URL.revokeObjectURL, () => {})
    },
    [cache],
  )
  const loadImage = useCallback(
    async (ref: ImageAttachmentRef) => {
      const file = match(ref)
      if (!file) throw Error('image_unavailable')
      let request = cache.urls.get(file.id)
      if (!request) {
        request = (async () => {
          const response = await fetch('/api/files/' + file.id, {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: cache.controller.signal,
          })
          const bytes = await verifiedBytes(response, file.bytes, file.digest)
          cache.controller.signal.throwIfAborted()
          return URL.createObjectURL(new Blob([bytes], { type: file.mediaType }))
        })()
        cache.urls.set(file.id, request)
        void request.catch(() => cache.urls.delete(file.id))
      }
      return request
    },
    [cache, match],
  )
  const { t } = useI18n()
  const renderImages: RenderImages = ({ images }) => {
    const permitted = images.map((x) => match(x.attachment)).filter((f): f is FileRef => !!f)
    return permitted.length ? (
      <MessageAttachments files={permitted} />
    ) : (
      <span>{t('artifactFiles.imageUnavailable')}</span>
    )
  }
  return { loadImage, renderImages }
}
function Ledger({
  data,
  conversation,
  images,
}: {
  data: ConversationActivity
  conversation: string
  images: ReturnType<typeof useInsightImages>
}) {
  const { locale } = useI18n(),
    t = useMemo(() => trajectoryTranslation(locale), [locale]),
    [actual, setActual] = useState(false)
  const snapshot = useMemo(() => trajectorySnapshot(data.records), [data.records])
  const turns = useMemo(
    () => deriveTrajectoryLayout({ ...snapshot, nodes: snapshot.eventNodes }, t),
    [snapshot, t],
  )
  const numbers = useMemo(() => numberTrajectoryRequests(snapshot, t), [snapshot, t])
  return (
    <TrajectoryView
      executionId={conversation}
      turns={turns}
      requestNumbers={numbers}
      actualDuration={actual}
      setActualDuration={setActual}
      hasOlderHistory={false}
      loadOlder={async () => false}
      t={t}
      {...images}
    />
  )
}
class ViewBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
export default function ConversationInsights({
  conversation,
  view,
  revision,
  messages,
}: {
  conversation: string
  view: 'trajectory' | 'stats'
  revision: number
  messages: readonly VisibleMessage[]
}) {
  const { t } = useI18n(),
    [retry, setRetry] = useState(0)
  const [cut, setCut] = useState(revision)
  useEffect(() => {
    const timer = setTimeout(() => setCut(revision), 350)
    return () => clearTimeout(timer)
  }, [revision])
  const read = useNativeSessionRead(conversation, 'activity', cut + retry)
  const images = useInsightImages(messages)
  const error = (
    <div className={css.state} role="status">
      <p>
        {t(
          read.error === 'context_unsupported'
            ? 'place.upgrade'
            : read.error === 'context_too_large'
              ? 'composer.contextTooLarge'
              : 'composer.contextUnavailable',
        )}
      </p>
      <button onClick={() => setRetry((n) => n + 1)}>{t('common.retry')}</button>
    </div>
  )
  if (read.error) return error
  if (!read.data?.data)
    return (
      <div className={css.state} role="status">
        {t(read.data ? 'insights.empty' : 'navigation.reading')}
      </div>
    )
  return (
    <ViewBoundary key={view + retry} fallback={error}>
      <Suspense fallback={<p role="status">{t('navigation.reading')}</p>}>
        {view === 'stats' ? (
          <StatsPlugin data={read.data.data} loadImage={images.loadImage} />
        ) : (
          <Ledger conversation={conversation} data={read.data.data} images={images} />
        )}
      </Suspense>
    </ViewBoundary>
  )
}
