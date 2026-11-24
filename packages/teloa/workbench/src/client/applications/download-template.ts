export function downloadTemplate(documentText: string, version: { key: string; version: string }) {
  const url = URL.createObjectURL(new Blob([documentText], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = version.key + '-' + version.version + '.json'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
