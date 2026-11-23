import light from '../../brand/teloa-light.svg'
import dark from '../../brand/teloa-dark.svg'
import { LOGOTYPE_ASPECT } from '../../brand/logotype.ts'
export function BrandLogo({ theme, height = 34 }: { theme: 'light' | 'dark'; height?: number }) {
  const width = height * LOGOTYPE_ASPECT
  return (
    <img
      src={theme === 'dark' ? dark : light}
      alt="Teloa"
      width={width}
      height={height}
      style={{ display: 'block', maxWidth: 'none' }}
    />
  )
}
