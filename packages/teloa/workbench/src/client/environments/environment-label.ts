import { optionLabel } from '../display/option-label.ts'
import type { EnvironmentProfile } from '@teloa/protocol'
import type { TeloaTranslate } from '../i18n/index.ts'

type NamedEnvironment = {
  id?: string
  environmentId?: string
  name?: string | null
  machine?: string | null
  kind?: EnvironmentProfile['kind'] | null
  profile?: Pick<EnvironmentProfile, 'name' | 'kind' | 'platformHost'> | null
}

export function readableMachineName(value?: string | null): string | undefined {
  const name = value?.trim()
  if (!name || /^(?:[a-f\d]{12,64}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i.test(name))
    return undefined
  return name
}

function baseName(t: TeloaTranslate, env: NamedEnvironment): string {
  const name =
    readableMachineName(env.name) ??
    readableMachineName(env.profile?.name) ??
    readableMachineName(env.machine)
  if (name) return name
  switch (env.profile?.kind ?? env.kind) {
    case 'container':
      return t('place.containerName')
    case 'computer':
      return t('place.computerName')
    case 'server':
      return t('place.serverName')
    default:
      return t('place.environment')
  }
}

/** Identifiers stay in option values. Only colliding display names need a number. */
export function environmentLabel(
  t: TeloaTranslate,
  env?: NamedEnvironment,
  choices?: readonly NamedEnvironment[],
): string {
  if (!env) return t('place.environment')
  return choices
    ? optionLabel(
        env,
        choices,
        (candidate) => baseName(t, candidate),
        (candidate) => candidate.environmentId ?? candidate.id ?? '',
      )
    : baseName(t, env)
}
