import {
  ROLE_AVATAR_SHAPES,
  ROLE_AVATAR_COLORS,
  roleAvatarKeyOf,
  type RoleAvatarShape,
  type RoleAvatarColor,
} from '@teloa/protocol'
import { botAvatarParts } from '../bot-avatar.ts'
import type { TeloaTranslate } from '../i18n/index.ts'

export const avatarShapes = ROLE_AVATAR_SHAPES,
  avatarColors = ROLE_AVATAR_COLORS,
  avatarKeyOf = roleAvatarKeyOf
export const avatarChoice = botAvatarParts
export const avatarShapeName = (shape: RoleAvatarShape, t: TeloaTranslate) =>
  t(`employeeProfile.shape.${shape}`)
export const avatarColorName = (color: RoleAvatarColor, t: TeloaTranslate) =>
  t(`employeeProfile.color.${color}`)
export function employeeAvatarName(key: string | undefined, t: TeloaTranslate) {
  const { shape, color } = avatarChoice(key)
  return avatarColorName(color, t) + ' · ' + avatarShapeName(shape, t)
}
