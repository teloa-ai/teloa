import { until } from './compose-project.mjs'

/** Move or resize only after the requested control received a native primary press. */
export async function pressMouseOn(page, control, revealFrom) {
  async function moveTo(target) {
    const point = await target.evaluate((element) => {
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const bounds = element.getBoundingClientRect()
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
    })
    await page.mouse.move(point.x, point.y)
    return point
  }
  return until(
    async () => {
      if (revealFrom) {
        // A re-read can replace the hovered row. Approach its visible content with the real pointer.
        await moveTo(revealFrom)
        const point = await moveTo(control)
        const reachable = await control.evaluate(
          (element, at) => element.contains(element.ownerDocument.elementFromPoint(at.x, at.y)),
          point,
        )
        if (!reachable) return null
      } else await control.hover()
      const hit = await control.evaluateHandle((element) => {
        const result = { bounds: null }
        element.ownerDocument.addEventListener(
          'pointerdown',
          (event) => {
            if (
              event.isTrusted &&
              event.isPrimary &&
              event.button === 0 &&
              element.contains(event.target)
            ) {
              result.bounds = element.getBoundingClientRect().toJSON()
            }
          },
          { capture: true, once: true },
        )
        return result
      })
      await page.mouse.down()
      const bounds = await hit.evaluate((result) => result.bounds)
      await hit.dispose()
      if (!bounds) {
        await page.mouse.move(0, 0)
        await page.mouse.up()
      }
      return bounds
    },
    Boolean,
    'native primary press on the intended control',
    10000,
  )
}

/** Finish a real mouse click after the data that can move its target has been painted. */
export async function clickDuringUpdate(page, target, update) {
  await target.hover()
  await page.mouse.down()
  try {
    await update()
    await page.evaluate(() => new Promise((resolve) => globalThis.requestAnimationFrame(resolve)))
  } finally {
    await page.mouse.up()
  }
}
