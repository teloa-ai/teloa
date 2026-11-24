import type { ReactNode } from 'react'
import type { TrajectoryCellProps } from './trajectory-record.ts'

export interface FileAttachmentRef {
  attachmentId: string
  bytes: number
  name: string
}
export interface ImageAttachmentRef {
  attachmentId: string
  bytes: number
  name?: string
  width: number
  height: number
  mediaType: string
}
export interface AssistantRequestConfig {
  provider: string
  model: string
  purpose?: string
  thinking?: string
  reasoningEffort?: string
  temperature?: number
  maxTokens?: number
  stop?: readonly string[]
}
export interface ConversationPromptSnapshot {
  config: AssistantRequestConfig
  system: string
  tools: readonly { name: string; description: string; parameters: Record<string, unknown> }[]
}
export type MessageImageLoader = ((attachment: ImageAttachmentRef) => Promise<string>) & {
  peek?: (attachment: ImageAttachmentRef) => string | undefined
}
export type RenderImages = (options: {
  images: readonly { attachment: ImageAttachmentRef; label?: string }[]
  align: 'start'
  thumbnail?: boolean
  loadImage: MessageImageLoader
}) => ReactNode

/** Presentation input from the currently authorized execution. */
export interface TrajectoryTurnModel {
  turn: number | null
  groups: readonly { title: string; description?: string; cells: readonly TrajectoryCellProps[] }[]
}
