import { parse as parseYaml } from 'yaml'
import { encodedForms, minKnownSecretLength, skillSecretBindingSlot } from '@teloa/contract'

export type ApiKeyCredentialRecord = Readonly<{
  kind: 'api-key'
  key?: string
  env?: Readonly<Record<string, string>>
}>

export type GrantCredentialRecord = Readonly<{
  kind: 'grant'
  payload: Readonly<Record<string, unknown>>
}>

export type CredentialRecord = ApiKeyCredentialRecord | GrantCredentialRecord

export type CredentialsDoc = {
  refs: Map<string, string>
  records: Map<string, CredentialRecord>
}

export type StorePreference = 'auto' | 'keyring' | 'file'
export type StoreTier = 'keyring' | 'file' | 'plaintext'
export type LockReason =
  | 'key-unavailable'
  | 'meta-missing'
  | 'meta-invalid'
  | 'document-corrupt'
  | 'store-unavailable'

export type CredentialStoreStatus = Readonly<{
  tier: StoreTier | null
  fault: LockReason | null
}>

export function credentialKey(namespace: string, id: string): string {
  const ns = namespace.trim()
  const key = id.trim()
  if (!ns || !key || ns.includes('/') || key.includes('/')) {
    throw new Error(`Invalid credential key parts: ${namespace}/${id}`)
  }
  return `${ns}/${key}`
}

export function renderCredentialsDocument(doc: CredentialsDoc): string {
  return (
    JSON.stringify(
      {
        version: 1,
        refs: Object.fromEntries(doc.refs),
        records: Object.fromEntries(doc.records),
      },
      null,
      2,
    ) + '\n'
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeRecord(value: unknown): CredentialRecord {
  if (!isPlainObject(value)) throw new Error('Invalid credential record')
  if (value.kind === 'api-key') {
    if (value.key !== undefined && typeof value.key !== 'string') throw new Error('Invalid api-key record')
    const envRaw = value.env
    let env: Record<string, string> | undefined
    if (envRaw !== undefined) {
      if (!isPlainObject(envRaw)) throw new Error('Invalid api-key env')
      env = {}
      for (const [k, v] of Object.entries(envRaw)) {
        if (typeof v !== 'string') throw new Error('Invalid api-key env entry')
        env[k] = v
      }
    }
    return {
      kind: 'api-key',
      ...(typeof value.key === 'string' ? { key: value.key } : {}),
      ...(env !== undefined ? { env } : {}),
    }
  }
  if (value.kind === 'grant') {
    if (!isPlainObject(value.payload)) throw new Error('Invalid grant record payload')
    return { kind: 'grant', payload: value.payload }
  }
  throw new Error('Unknown credential record kind')
}

export function parseCredentialsDocument(text: string): CredentialsDoc {
  const trimmed = text.trim()
  if (!trimmed) {
    return { refs: new Map(), records: new Map() }
  }
  const parsed: unknown = parseYaml(trimmed)
  if (!isPlainObject(parsed)) throw new Error('Credentials document must be an object')
  if (parsed.version !== undefined && parsed.version !== 1) {
    throw new Error(`Unsupported credentials document version: ${String(parsed.version)}`)
  }
  const refs = new Map<string, string>()
  if (parsed.refs !== undefined) {
    if (!isPlainObject(parsed.refs)) throw new Error('Credentials refs must be an object')
    for (const [k, v] of Object.entries(parsed.refs)) {
      if (typeof v !== 'string') throw new Error(`Credential ref ${k} must be a string`)
      refs.set(k, v)
    }
  }
  const records = new Map<string, CredentialRecord>()
  if (parsed.records !== undefined) {
    if (!isPlainObject(parsed.records)) throw new Error('Credentials records must be an object')
    for (const [k, v] of Object.entries(parsed.records)) {
      records.set(k, normalizeRecord(v))
    }
  }
  return { refs, records }
}

const mcpNonSecretSlots = new Set([
  'oauth_token_expiry',
  'oauth_client_info',
  'oauth_as_metadata',
  'oauth_client_id',
  'oauth_token_client_id',
])
const basicUserSlotPrefix = 'basic_user_'
const basicPassSlotPrefix = 'basic_pass_'
const secretSegment =
  /^(?:token|tokens|secret|secrets|password|passwd|pwd|cookie|cookies|session|key|keys|apikey|credential|credentials|passphrase|auth)$/

export function isSecretField(field: string): boolean {
  const segments = field
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[_\-.\s]+/)
    .filter(Boolean)
  return !segments.includes('public') && segments.some(segment => secretSegment.test(segment))
}

const isLongSecret = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= minKnownSecretLength

export function secretValuesOf(key: string, record: CredentialRecord): string[] {
  if (record.kind === 'api-key') {
    return [
      record.key,
      ...Object.entries(record.env ?? {})
        .filter(
          ([slot, value]) =>
            !(
              slot === skillSecretBindingSlot &&
              (key.startsWith('teloa-skill/') || key.startsWith('teloa-skill-group/')) &&
              typeof value === 'string' &&
              /^[0-9a-f]{64}$/.test(value)
            ),
        )
        .map(([, value]) => value),
    ].filter(isLongSecret)
  }
  const out: string[] = []
  const payload = record.payload
  if (key.startsWith('teloa-managed-mcp/')) {
    for (const [slot, value] of Object.entries(payload)) {
      if (slot.startsWith(basicUserSlotPrefix)) {
        const pass = payload[basicPassSlotPrefix + slot.slice(basicUserSlotPrefix.length)]
        if (typeof value === 'string' && typeof pass === 'string' && pass) {
          const pair = `${value}:${pass}`
          const wire = Buffer.from(pair, 'utf8').toString('base64')
          out.push(...new Set([...encodedForms(pair), ...encodedForms(wire)]))
        }
        continue
      }
      if (isLongSecret(value) && !mcpNonSecretSlots.has(slot)) out.push(value)
    }
    return out
  }
  const visit = (value: unknown, field: string): void => {
    if (typeof value === 'string') {
      if (isLongSecret(value) && isSecretField(field)) out.push(value)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, field)
      return
    }
    if (isPlainObject(value)) {
      for (const [name, item] of Object.entries(value)) visit(item, name)
    }
  }
  visit(payload, '')
  return out
}
