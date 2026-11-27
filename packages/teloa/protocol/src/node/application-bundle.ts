import { resourceDefinition, type TeamResource } from '../teams/definitions.ts'
import { applicationLockMaxBytes } from '../teams/application-program.ts'
import { canonicalJson } from '../canonical-json.ts'
import { sha256 } from './files.ts'

type Application = Extract<TeamResource, { kind: 'application' }>
const header = Buffer.from('teloa.cli-input/v1\n')
const maxDefinitionBytes = 900000
const invalid = () => new Error('invalid_application_program_input')

/** Carry the public edition and the exact original lock in the execution's chunked file channel. */
export function applicationInputPrefix(resource: Application) {
  const definition = Buffer.from(canonicalJson(resource))
  if (definition.length > maxDefinitionBytes) throw invalid()
  const size = Buffer.alloc(4)
  size.writeUInt32BE(definition.length)
  return Buffer.concat([header, size, definition])
}
export function packApplicationInput(resource: Application, lock: Uint8Array) {
  if (
    !lock.length ||
    lock.length > applicationLockMaxBytes ||
    sha256(lock) !== resource.definition.program?.dependencyLock.sha256
  )
    throw invalid()
  return Buffer.concat([applicationInputPrefix(resource), lock])
}

export function readApplicationInput(bytes: Buffer, definitionDigest: string) {
  const start = header.length + 4
  if (bytes.length < start || !bytes.subarray(0, header.length).equals(header)) throw invalid()
  const size = bytes.readUInt32BE(header.length)
  const end = start + size
  if (
    !size ||
    size > maxDefinitionBytes ||
    end >= bytes.length ||
    bytes.length - end > applicationLockMaxBytes
  )
    throw invalid()
  const definition = bytes.subarray(start, end)
  if (sha256(definition) !== definitionDigest) throw invalid()
  const resource = resourceDefinition.parse(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(definition)),
  )
  const lock = bytes.subarray(end)
  if (
    resource.kind !== 'application' ||
    resource.definition.transport !== 'cli' ||
    sha256(lock) !== resource.definition.program?.dependencyLock.sha256
  )
    throw invalid()
  return { resource, lock }
}
