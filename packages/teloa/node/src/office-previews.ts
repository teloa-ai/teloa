import { extname } from 'node:path'
import { officePdfPreviewBytes } from '@teloa/protocol'
import { sha256 } from '@teloa/protocol/node'

type Extension = 'doc' | 'docx' | 'ppt' | 'pptx'
export interface OfficeSource {
  key: string
  version: string
  bytes: number
  read: (signal: AbortSignal, maxBytes: number) => Promise<{ bytes: Uint8Array; version: string }>
}
export interface OfficeConverter {
  convert: (
    extension: Extension,
    source: OfficeSource,
    signal: AbortSignal,
  ) => Promise<{ pdf: Uint8Array; missingFonts: string[] }>
  close: () => Promise<void>
}
interface Preview {
  data: Uint8Array
  version: string
  fontData: Uint8Array
  fontVersion: string
  missingFontCount: number
}

/** The caller verifies the original selected file on every range request, including cache hits. */
export class NodeOfficePreviews {
  private readonly recent = new Map<string, Preview>()
  private readonly lifetime = new AbortController()
  constructor(private readonly converter: OfficeConverter) {}
  async get(path: string, source: OfficeSource, signal: AbortSignal) {
    const extension = extname(path).slice(1).toLowerCase()
    if (extension !== 'doc' && extension !== 'docx' && extension !== 'ppt' && extension !== 'pptx')
      throw Error('unsupported-format')
    const key = JSON.stringify([source.key, source.version, extension])
    const cached = this.recent.get(key)
    if (cached) return cached
    const active = AbortSignal.any([this.lifetime.signal, signal])
    const result = await this.converter.convert(extension, source, active)
    active.throwIfAborted()
    if (result.pdf.byteLength > officePdfPreviewBytes) throw Error('output-too-large')
    const fontData = Buffer.from(JSON.stringify(result.missingFonts))
    if (fontData.byteLength > officePdfPreviewBytes) throw Error('output-too-large')
    const preview = {
      data: result.pdf,
      version: sha256(result.pdf),
      fontData,
      fontVersion: sha256(fontData),
      missingFontCount: result.missingFonts.length,
    }
    if (this.recent.size >= 2) this.recent.delete(this.recent.keys().next().value!)
    this.recent.set(key, preview)
    return preview
  }
  async close() {
    this.lifetime.abort()
    this.recent.clear()
    await this.converter.close()
  }
}
