/** Follow the same team card as a signed-in user. The two buttons open different views of that team. */
export async function openTeamPage(page, id, view) {
  await page
    .getByRole('navigation', { name: '主导航', exact: true })
    .getByRole('button', { name: '团队', exact: true })
    .click()
  const card = page.locator('[data-directory-team="' + id + '"]')
  if (view === 'staff') await card.locator('[data-team-staff]').click()
  else await card.getByRole('button').first().click()
}

export async function importTeamPackage(page, file) {
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '从本地文件导入', exact: true }).click(),
  ])
  await picker.setFiles(file)
}
