import { prototypeThemes } from './brand/prototype-theme.ts'
import { TELOA_LOGOTYPE_SVG } from './brand/logotype-svg.ts'
import { teloaMarkSvg } from './brand/teloa-mark.ts'

export type WebShellStaticAsset = Readonly<{
  contentType: string
  body: string
}>

const light = prototypeThemes.light
const dark = prototypeThemes.dark

const scheme = (theme: Record<string, string>) =>
  `--teloa-boot-bg:${theme['--teloa-design-bg']};--teloa-boot-text:${theme['--teloa-design-text']};--teloa-boot-track:${theme['--teloa-design-border']};--teloa-boot-ink:${theme['--teloa-design-muted']}`

const BOOTING = '#root:empty'
const LOGOTYPE_MASK =
  'var(--teloa-boot-logotype) 0 0/100% auto no-repeat,linear-gradient(#000 0 0) 0 100%/100% 2px no-repeat'
const BAR =
  'linear-gradient(90deg,transparent,var(--teloa-boot-ink),transparent) -40px 100%/40px 2px no-repeat,linear-gradient(var(--teloa-boot-track) 0 0) 0 100%/100% 2px no-repeat'
const PULSE =
  'linear-gradient(var(--teloa-boot-pulse) 0 0) 0 100%/100% 2px no-repeat'
const MASKABLE = '@supports (mask-image:url("")) or (-webkit-mask-image:url(""))'

export const TELOA_BOOT_STYLE = [
  `${BOOTING}{--teloa-boot-logotype:url("data:image/svg+xml,${encodeURIComponent(TELOA_LOGOTYPE_SVG)}");${scheme(light)}}`,
  `@media(prefers-color-scheme:dark){html:not([data-ds-theme-source]) ${BOOTING}{${scheme(dark)}}}`,
  `body[data-ds-dark-theme] ${BOOTING}{${scheme(dark)}}`,
  `${BOOTING}::before{content:"";position:fixed;inset:0;z-index:1;pointer-events:none;background:var(--teloa-boot-bg)}`,
  `${BOOTING}::after{content:"";position:fixed;z-index:1;pointer-events:none;left:calc(50% - 48px);top:calc(50% + 14px);width:96px;height:2px;color:var(--teloa-boot-text);background:${BAR};animation:teloa-boot-sweep 1.4s ease-in-out infinite}`,
  '@keyframes teloa-boot-sweep{to{background-position:96px 100%,0 100%}}',
  "@property --teloa-boot-pulse{syntax:'<color>';inherits:false;initial-value:transparent}",
  `@media(prefers-reduced-motion:reduce){${BOOTING}::after{background:${PULSE};animation:teloa-boot-breathe 2.4s ease-in-out infinite alternate}}`,
  '@keyframes teloa-boot-breathe{from{--teloa-boot-pulse:var(--teloa-boot-track)}to{--teloa-boot-pulse:var(--teloa-boot-ink)}}',
  `${MASKABLE}{${BOOTING}::after{top:calc(50% - 21px);height:37px;background-color:currentColor;-webkit-mask:${LOGOTYPE_MASK};mask:${LOGOTYPE_MASK}}}`,
].join('')

/**
 * Brand static assets served by the Solaris HTTP host (`/favicon.svg`, `/favicon-dark.svg`, `/manifest.webmanifest`).
 */
export function solarisWebShellAssets(): Readonly<Record<string, WebShellStaticAsset>> {
  return {
    '/favicon.svg': {
      contentType: 'image/svg+xml',
      body: teloaMarkSvg(light['--teloa-design-text']!),
    },
    '/favicon-dark.svg': {
      contentType: 'image/svg+xml',
      body: teloaMarkSvg(dark['--teloa-design-text']!),
    },
    '/manifest.webmanifest': {
      contentType: 'application/manifest+json',
      body: JSON.stringify({
        name: 'Teloa',
        short_name: 'Teloa',
        start_url: './',
        scope: './',
        display: 'fullscreen',
        icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
        theme_color: light['--teloa-design-bg'],
        background_color: light['--teloa-design-bg'],
      }),
    },
  }
}

/**
 * Render the standalone Solaris Web Workbench HTML document with Teloa's inline boot splash CSS
 * immediately after `<meta charset>` (keeping charset inside the first 1024 bytes).
 */
export function renderSolarisWebShellHtml(options?: { scriptSrc?: string; lang?: string }): string {
  const scriptSrc = options?.scriptSrc ?? '/assets/app.js'
  const lang = options?.lang ?? 'zh-CN'
  return [
    '<!doctype html>',
    `<html lang="${lang}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<style>${TELOA_BOOT_STYLE}</style>`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Teloa</title>',
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    '<link rel="manifest" href="/manifest.webmanifest">',
    '</head>',
    '<body style="margin:0">',
    '<div id="root"></div>',
    `<script type="module" src="${scriptSrc}"></script>`,
    '</body>',
    '</html>',
  ].join('\n')
}
