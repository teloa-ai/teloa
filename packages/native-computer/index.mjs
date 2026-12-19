/**
 * Build a Solaris-native `DynamicMcpServerSpec` for attaching desktop Computer Use
 * into `SolarisMcpManager` under tool group `mcp:computer` with mandatory HITL approval.
 */
export function createComputerUseMcpSpec(options = {}) {
  const command = typeof options.command === 'string' && options.command.trim() ? options.command.trim() : 'cua-driver'
  const args = Array.isArray(options.args) ? [...options.args] : ['mcp']
  return {
    id: options.id ?? 'computer',
    label: options.label ?? 'Desktop Computer Use',
    description: 'Native desktop GUI automation via Solaris MCP dynamic group mcp:computer.',
    transport: 'stdio',
    command,
    args,
    ...(options.env ? { env: { ...options.env } } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    namePrefix: options.namePrefix ?? 'computer_',
    approvalPolicy:
      options.approvalPolicy ??
      ((_args, ctx) => {
        const mode = ctx?.conversationMetadata?.permissionMode
        if (mode === 'readonly') {
          return { status: 'deny', reason: '只读模式禁止桌面操作。' }
        }
        return { status: 'require_approval', summary: '确认执行桌面 Computer Use 操作' }
      }),
  }
}
