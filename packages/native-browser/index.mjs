/**
 * Build a Solaris-native `DynamicMcpServerSpec` for attaching Playwright MCP
 * into `SolarisMcpManager` under tool group `mcp:browser`.
 */
export function createPlaywrightBrowserMcpSpec(options = {}) {
  const command = typeof options.command === 'string' && options.command.trim() ? options.command.trim() : 'npx'
  const args = Array.isArray(options.args)
    ? [...options.args]
    : ['-y', '@playwright/mcp@latest', ...(options.headless === false ? [] : ['--headless'])]
  return {
    id: options.id ?? 'browser',
    label: options.label ?? 'Playwright Browser',
    description: 'Playwright browser automation via Solaris MCP dynamic group mcp:browser.',
    transport: 'stdio',
    command,
    args,
    ...(options.env ? { env: { ...options.env } } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    namePrefix: options.namePrefix ?? 'browser_',
    approvalPolicy:
      options.approvalPolicy ??
      ((_args, ctx) => {
        const mode = ctx?.conversationMetadata?.permissionMode
        if (mode === 'readonly') {
          return { status: 'deny', reason: '只读模式禁止执行浏览器交互操作。' }
        }
        return mode === 'confirm'
          ? { status: 'require_approval', summary: '确认执行浏览器自动化动作' }
          : { status: 'allow' }
      }),
  }
}
