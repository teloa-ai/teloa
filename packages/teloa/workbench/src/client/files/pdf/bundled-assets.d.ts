declare module 'virtual:teloa-pdf-assets' {
  const files: Readonly<
    Record<'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl', Readonly<Record<string, string>>>
  >
  export default files
}
