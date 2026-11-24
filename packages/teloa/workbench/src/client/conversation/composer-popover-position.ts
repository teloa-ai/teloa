/** 菜单坐标使用 CSS 视口像素，随缩放、滚动与内容高度变化重算。 */
export function composerPopoverPosition(
  anchor: { left: number; top: number; bottom: number },
  desiredWidth: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
) {
  const edge = 12,
    gap = 8,
    width = Math.min(desiredWidth, Math.max(0, viewportWidth - edge * 2))
  const above = Math.max(0, Math.min(anchor.top, viewportHeight - edge) - gap - edge)
  const below = Math.max(0, viewportHeight - edge - Math.max(edge, anchor.bottom) - gap)
  const useAbove = above >= Math.min(height, 480) || above >= below
  const maxHeight = Math.min(480, useAbove ? above : below),
    visibleHeight = Math.min(height, maxHeight)
  return {
    left: Math.max(edge, Math.min(anchor.left, viewportWidth - edge - width)),
    top: useAbove
      ? Math.max(edge, Math.min(anchor.top, viewportHeight - edge) - gap - visibleHeight)
      : Math.max(edge, anchor.bottom) + gap,
    width,
    maxHeight,
  }
}
