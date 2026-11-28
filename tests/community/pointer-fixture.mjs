import { until } from './compose-project.mjs'

/** Start a real access check in the same click event that the keyboard sends to the control. */
export async function activateDuringFocusRefresh(page, control, key, readPath) {
  await control.waitFor()
  await page.evaluate(() => {
    globalThis.addEventListener('click', () => globalThis.dispatchEvent(new Event('focus')), {
      once: true,
    })
  })
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === readPath && r.ok()),
    control.press(key),
  ])
  await response.finished()
}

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
              !element.matches(':disabled, [aria-disabled="true"]') &&
              element.contains(event.target)
            ) {
              result.bounds = {
                ...element.getBoundingClientRect().toJSON(),
                clientX: event.clientX,
                clientY: event.clientY,
              }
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

/** Release a real task action after the detail pane expands from narrow to desktop. */
export async function clickAcrossTaskLayouts(page, button) {
  const desktop = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  const before = await pressMouseOn(page, button)
  try {
    await page.setViewportSize(desktop)
    await until(
      () =>
        button.evaluate(
          (element, point) => {
            const bounds = element.getBoundingClientRect()
            return (
              point.x < bounds.left ||
              point.x > bounds.right ||
              point.y < bounds.top ||
              point.y > bounds.bottom
            )
          },
          { x: before.x + before.width / 2, y: before.y + before.height / 2 },
        ),
      Boolean,
      'task detail relayout moves the pressed control',
      5000,
    )
  } finally {
    await page.mouse.up()
  }
}

/** Hold a genuine group message action across the list's permission refresh. */
export async function pressDuringGroupHistoryCheck(
  page,
  control,
  { groupId, reader = null, revealFrom, dragAway = false },
) {
  const bounds = await pressMouseOn(page, control, revealFrom)
  const release = Promise.withResolvers()
  const match = (url) =>
    url.pathname === '/api/groups/' + groupId + '/messages' &&
    url.searchParams.get('asEmployee') === reader
  let held = false
  await page.route(match, async (route) => {
    held = true
    await release.promise
    await route.continue().catch(() => {})
  })
  try {
    await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await until(() => held, Boolean, 'group history refresh while holding the action', 10000)
    await page.waitForFunction(() => !globalThis.document.querySelector('[data-group-message]'))
    if (dragAway) await page.mouse.move(bounds.x + bounds.width + 25, bounds.y + bounds.height + 25)
  } finally {
    await page.mouse.up().finally(() => release.resolve())
    await page.unroute(match)
  }
}
