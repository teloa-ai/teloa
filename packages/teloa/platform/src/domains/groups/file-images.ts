import { groupFileIsImage } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'

const pixelBudget = 2048 * 2048
const encodedBudget = 4 * 1024 * 1024

/** Inspect images in the platform content store without giving a Node access to the group. */
export async function prepareGroupFile(data: Buffer, mediaType: string) {
  if (!groupFileIsImage(mediaType)) return { data, mediaType }
  const { default: sharp } = await import('sharp').catch(() => {
    throw new HttpError(503, 'group_image_processor_unavailable')
  })
  try {
    const raster = sharp(data, { limitInputPixels: 64_000_000, failOn: 'error' })
    const meta = await raster.metadata()
    const { width, height } = meta.autoOrient
    if ('image/' + meta.format !== mediaType || Math.max(width, height) > 8192)
      throw new HttpError(422, 'invalid_group_image')
    const annotated =
      meta.exif ||
      meta.xmp ||
      meta.iptc ||
      meta.icc ||
      meta.hasProfile ||
      meta.tifftagPhotoshop ||
      meta.comments?.length ||
      meta.orientation
    if (
      !annotated &&
      (meta.pages ?? 1) === 1 &&
      meta.depth === 'uchar' &&
      meta.space === 'srgb' &&
      width * height <= pixelBudget &&
      data.length <= encodedBudget
    ) {
      // Decode the whole frame before accepting the byte-identical fast path.
      await raster.stats()
      return { data, mediaType }
    }
    const scale = Math.min(1, Math.sqrt(pixelBudget / (width * height)))
    const frame = raster
      .autoOrient()
      .toColourspace('srgb')
      .resize({
        width: Math.max(1, Math.floor(width * scale)),
        height: Math.max(1, Math.floor(height * scale)),
        fit: 'inside',
        withoutEnlargement: true,
      })
    let smallest: Buffer | undefined
    for (const quality of [85, 75, 60]) {
      const image = frame.clone()
      const bytes = await (
        meta.hasAlpha ? image.webp({ quality, effort: 0 }) : image.jpeg({ quality })
      ).toBuffer()
      if (!smallest || bytes.length < smallest.length) smallest = bytes
      if (bytes.length <= encodedBudget) break
    }
    return { data: smallest!, mediaType: meta.hasAlpha ? 'image/webp' : 'image/jpeg' }
  } catch {
    throw new HttpError(422, 'invalid_group_image')
  }
}
