/** 输入框「下一条建议」设置项：先定稿简繁英，其余语言回退英文，不在开发中反复补译。 */
const rows = [
  ['title', '显示下一条建议', '顯示下一條建議', 'Show next-step suggestions'],
  [
    'detail',
    '助手回复后，在空输入框里用灰字给出下一步建议。按 Tab 才放入草稿，不会自动发送。',
    '助手回覆後，在空白輸入框以灰字給出下一步建議。按 Tab 才放入草稿，不會自動傳送。',
    'After a reply, show a grey next-step suggestion in the empty composer. Pressing Tab puts it in the draft; it is never sent automatically.',
  ],
  [
    'aria',
    '下一步建议是「{text}」。按 Tab 放入草稿，按 Escape 收起。',
    '下一步建議是「{text}」。按 Tab 放入草稿，按 Escape 收起。',
    'Suggested next step: {text}. Press Tab to use it in your draft or Escape to dismiss.',
  ],
] as const
export type ComposerSuggestionMessageKey = `composerSuggestion.${(typeof rows)[number][0]}`
export const COMPOSER_SUGGESTION_MESSAGE_KEYS = rows.map(
  (row) => `composerSuggestion.${row[0]}` as ComposerSuggestionMessageKey,
)
const column = (index: 1 | 2 | 3) =>
  Object.fromEntries(rows.map((row) => [`composerSuggestion.${row[0]}`, row[index]])) as Readonly<
    Record<ComposerSuggestionMessageKey, string>
  >
export const composerSuggestionMessages = {
  'zh-CN': column(1),
  'zh-Hant': column(2),
  en: column(3),
}
