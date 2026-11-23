import type { BusinessEvidence } from '@teloa/protocol'
type ArtifactFile = Pick<BusinessEvidence, 'title'>
export function fileText(bytes: Uint8Array, partial = false): string | null {
  try {
    if (bytes.some((byte) => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13)) return null
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes, {
      stream: partial,
    })
  } catch {
    return null
  }
}
// 只为已知栅格格式生成图片预览；文件名不能把 HTML/SVG 变成活动文档。
export function fileImageType(bytes: Uint8Array): string | null {
  const starts = (values: number[]) => values.every((value, index) => bytes[index] === value)
  if (starts([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png'
  if (starts([255, 216, 255])) return 'image/jpeg'
  const prefix = new TextDecoder('ascii').decode(bytes.subarray(0, 12))
  if (prefix.startsWith('GIF87a') || prefix.startsWith('GIF89a')) return 'image/gif'
  if (prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WEBP') return 'image/webp'
  return null
}
export type ArtifactAssetKind = 'image' | 'video' | 'audio' | 'text' | 'binary'
type Content = { kind: ArtifactAssetKind; mime: string; text?: string }
export const artifactAssetName = (file: ArtifactFile) => file.title.split('/').at(-1) || file.title
export function content(file: ArtifactFile, bytes: Uint8Array, partial = false): Content {
  const image = fileImageType(bytes)
  if (image) return { kind: 'image', mime: image }
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end)),
    extension = artifactAssetName(file).split('.').at(-1)?.toLowerCase()
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return { kind: 'audio', mime: 'audio/wav' }
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12)
    if (['M4A ', 'M4B ', 'M4P '].includes(brand)) return { kind: 'audio', mime: 'audio/mp4' }
    if (
      [
        'isom',
        'iso2',
        'iso3',
        'iso4',
        'iso5',
        'iso6',
        'mp41',
        'mp42',
        'avc1',
        'dash',
        'M4V ',
        'qt  ',
      ].includes(brand)
    )
      return { kind: 'video', mime: brand === 'qt  ' ? 'video/quicktime' : 'video/mp4' }
  }
  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3 &&
    ascii(0, 4096).includes('webm')
  )
    return {
      kind: extension === 'weba' ? 'audio' : 'video',
      mime: extension === 'weba' ? 'audio/webm' : 'video/webm',
    }
  if (ascii(0, 4) === 'OggS')
    return {
      kind: extension === 'ogv' ? 'video' : 'audio',
      mime: extension === 'ogv' ? 'video/ogg' : 'audio/ogg',
    }
  if (
    ascii(0, 3) === 'ID3' ||
    (bytes[0] === 0xff && bytes[1] !== undefined && (bytes[1] & 0xe0) === 0xe0)
  )
    return { kind: 'audio', mime: 'audio/mpeg' }
  // PDF、Office与压缩包不作为文本伪预览，更不交给活动文档容器。
  if (
    ascii(0, 5) === '%PDF-' ||
    [
      'pdf',
      'doc',
      'docx',
      'xls',
      'xlsx',
      'ppt',
      'pptx',
      'odt',
      'ods',
      'odp',
      'zip',
      'gz',
      'rar',
      '7z',
    ].includes(extension ?? '')
  )
    return { kind: 'binary', mime: 'application/octet-stream' }
  const text = fileText(bytes, partial)

  return text === null
    ? { kind: 'binary', mime: 'application/octet-stream' }
    : { kind: 'text', mime: 'text/plain;charset=utf-8', text }
}
