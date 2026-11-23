/** Serialize the local preference read/check/write in every same-origin tab, including HTTP. */
export async function withBrowserPreferenceWrite<T>(
  window: Window,
  lockName: string,
  databaseName: string,
  write: () => Promise<T>,
): Promise<T> {
  if (window.navigator.locks) return window.navigator.locks.request(lockName, write)
  // Insecure origins have IndexedDB transactions even when Web Locks are unavailable.
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('writers')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction('writers', 'readwrite')
      const writers = transaction.objectStore('writers')
      let result: { value: T } | undefined
      transaction.oncomplete = () =>
        result ? resolve(result.value) : reject(new Error('Preference write was interrupted'))
      transaction.onabort = () =>
        reject(transaction.error ?? new Error('Preference write was interrupted'))
      // Keep ownership until the validated storage write has resolved, even if it is queued after a refresh.
      const keep = () => {
        if (!result) writers.get(0).onsuccess = keep
      }
      writers.get(0).onsuccess = () => {
        keep()
        void write().then(
          (value) => {
            result = { value }
          },
          (error) => {
            transaction.abort()
            reject(error)
          },
        )
      }
    })
  } finally {
    database.close()
  }
}
