/** Only commands with a first-party handler in the pinned DSH base composition. */
export function nativeComposerCommand(line: string) {
  return /^\/(goal|plan|compact)(?=\s|$)/u.exec(line.trim())?.[1]
}

export function conversationMention(id: string, title: string) {
  return (
    '@[' +
    title.replace(/[\\\]\r\n]/gu, (char) => (/[\r\n]/u.test(char) ? ' ' : '\\' + char)) +
    '](conversation:' +
    id +
    ')'
  )
}

export function conversationMentions(text: string) {
  return Array.from(
    text.matchAll(
      /@\[((?:\\[\\\]]|[^\]\\\r\n]){1,400})\]\(conversation:([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\)/giu,
    ),
    (match) => ({
      start: match.index,
      text: match[0],
      title: match[1]!.replace(/\\([\\\]])/gu, '$1'),
      id: match[2]!.toLowerCase(),
    }),
  )
}

export function conversationMentionLabels(text: string) {
  let start = 0,
    display = ''
  for (const item of conversationMentions(text)) {
    display += text.slice(start, item.start) + '@' + item.title
    start = item.start + item.text.length
  }
  return display + text.slice(start)
}
