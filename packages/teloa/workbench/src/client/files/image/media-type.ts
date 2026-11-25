const mediaTypes = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['bmp', 'image/bmp'],
  ['ico', 'image/x-icon'],
  ['svg', 'image/svg+xml'],
])

export function imageMediaType(name: string) {
  const extension = name.match(/\.([a-z0-9]+)$/iu)?.[1]
  return extension && mediaTypes.get(extension.toLowerCase())
}
