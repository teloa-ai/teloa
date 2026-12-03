import type { ComponentType, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { EnvironmentChoice } from '@teloa/protocol'
import type { MessageKey } from '../../i18n/messages.ts'
import type { WorkbenchCommand } from '../../shortcuts/keyboard.ts'
import type { FileDockTab } from '../DockedFileTabs.tsx'

import type { WorkspaceFileTabs, WorkspaceTerminalTabs } from './workspace-tabs.tsx'
import type { ConversationDetailTabs } from './conversation-detail-tabs.tsx'

export interface SidebarPageProps {
  conversation: string
  personal: boolean
  setTitle: (title: string) => void
}
export interface SidebarToolAvailability {
  environment: EnvironmentChoice | undefined
  terminalReady: boolean
}
export interface SidebarGuideHost extends SidebarToolAvailability {
  openTerminal: (shell?: string) => Promise<string | undefined>
  openTree: () => string
}
export interface GuideEntryProps {
  host: SidebarGuideHost
  button: ReactNode
  open: (shell?: string) => void
}
export interface SidebarTool {
  id: string
  icon: LucideIcon
  title: MessageKey
  guide?: {
    description: MessageKey
    shortcut?: WorkbenchCommand
    showShortcutHint?: boolean
    toolbar?: boolean
    disabled?: (host: SidebarToolAvailability) => boolean
    Entry?: ComponentType<GuideEntryProps>
    open?: (
      host: SidebarGuideHost,
      shell?: string,
    ) => string | undefined | Promise<string | undefined>
  }
  multiple?: boolean
  keepMounted?: boolean
  Page?: ComponentType<SidebarPageProps>
  /** Tabs already bound to files, PTYs or a domain object by the conversation. */
  tabs?: (sources: SidebarTabSources) => readonly FileDockTab[]
}
export interface SidebarTabSources {
  files: WorkspaceFileTabs
  terminals: WorkspaceTerminalTabs
  work: ConversationDetailTabs
}

/** Trusted front-end modules contribute their guide entry and tab body together. */
export class SidebarToolRegistry {
  private tools: readonly SidebarTool[] = []
  private listeners = new Set<() => void>()
  getSnapshot = () => this.tools
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => {
      this.listeners.delete(notify)
    }
  }
  private publish() {
    for (const notify of this.listeners) notify()
  }
  register(tool: SidebarTool) {
    if (this.tools.some((entry) => entry.id === tool.id))
      throw Error('Duplicate sidebar tool: ' + tool.id)
    this.tools = [...this.tools, tool]
    this.publish()
    return () => {
      if (!this.tools.includes(tool)) return
      this.tools = this.tools.filter((entry) => entry !== tool)
      this.publish()
    }
  }
}
