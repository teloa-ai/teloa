import { useEffect, useState } from 'react'

export function DirectoryMoreButton({
  fresh,
  loading,
  more,
  label,
  className,
}: {
  fresh: boolean
  loading: boolean
  more: () => Promise<void>
  label: string
  className?: string | undefined
}) {
  const [queued, setQueued] = useState(false)
  useEffect(() => {
    if (queued && fresh && !loading) {
      setQueued(false)
      void more()
    }
  }, [queued, fresh, loading, more])

  return (
    <button
      type="button"
      className={className}
      disabled={loading || queued}
      onClick={() => setQueued(true)}
    >
      {label}
    </button>
  )
}
