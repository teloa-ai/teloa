export function readAssistantProposal(body: string, name: 'project' | 'permissions'): unknown {
  if (body.length > 65536) return
  const blocks = [
    ...body.matchAll(/^```teloa-(project|permissions)[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/gmu),
  ].filter((match) => match[1] === name)
  if (blocks.length !== 1) return
  try {
    return JSON.parse(blocks[0]![2]!)
  } catch {
    return
  }
}
