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
