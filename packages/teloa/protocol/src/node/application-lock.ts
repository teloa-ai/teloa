import { z } from 'zod'
import {
  applicationLockMaxBytes,
  programIntegrity,
  programVersion,
  type ManagedApplicationProgram,
} from '../teams/application-program.ts'
import { packageName } from '../teams/package-identity.ts'
import { sha256 } from './files.ts'

const dependencies = z.record(packageName, z.string().min(1).max(4096))
const platformList = z.union([z.string().max(64), z.array(z.string().max(64)).max(64)])
const lock = z.object({
  lockfileVersion: z.literal(3),
  packages: z.record(z.string(), z.unknown()),
})
const root = z.object({
  dependencies,
  optionalDependencies: dependencies.optional(),
  devDependencies: dependencies.optional(),
  peerDependencies: dependencies.optional(),
})
const entry = z.object({
  name: packageName.optional(),
  version: programVersion,
  integrity: programIntegrity,
  link: z.literal(false).optional(),
  resolved: z.url({ protocol: /^https?$/ }).refine((s) => {
    const url = URL.parse(s)
    return !!url && !url.username && !url.password && !url.search && !url.hash
  }),
  dependencies: dependencies.optional(),
  optionalDependencies: dependencies.optional(),
  peerDependencies: dependencies.optional(),
  peerDependenciesMeta: z
    .record(packageName, z.object({ optional: z.boolean().optional() }))
    .optional(),
  optional: z.boolean().optional(),
  devOptional: z.boolean().optional(),
  os: platformList.optional(),
  cpu: platformList.optional(),
  libc: platformList.optional(),
})

function validLocation(path: string) {
  return (
    path.length <= 4096 &&
    path.startsWith('node_modules/') &&
    path
      .slice('node_modules/'.length)
      .split('/node_modules/')
      .every((name) => packageName.safeParse(name).success)
  )
}

/** npm looks in the requesting package first, then each parent, up to the root node_modules. */
function hasDependency(locations: ReadonlySet<string>, location: string, name: string) {
  let parent = location
  while (parent) {
    if (locations.has(parent + '/node_modules/' + name)) return true
    const separator = parent.lastIndexOf('/node_modules/')
    parent = separator < 0 ? '' : parent.slice(0, separator)
  }
  return locations.has('node_modules/' + name)
}

/** Inspect the companion bytes as data. Registry locations are never contacted by this check. */
export function readApplicationLock(bytes: Uint8Array, program: ManagedApplicationProgram) {
  if (
    !bytes.length ||
    bytes.length > applicationLockMaxBytes ||
    sha256(bytes) !== program.dependencyLock.sha256
  )
    throw Error('application_lock_digest_mismatch')
  let document: unknown
  try {
    document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw Error('invalid_application_lock')
  }
  const parsed = lock.safeParse(document)
  if (!parsed.success) throw Error('invalid_application_lock')
  const packages = parsed.data.packages
  const pins = root.safeParse(packages[''])
  if (
    !pins.success ||
    Object.keys(pins.data.dependencies).length !== 1 ||
    pins.data.dependencies[program.package] !== program.version ||
    [pins.data.optionalDependencies, pins.data.devDependencies, pins.data.peerDependencies].some(
      (group) => group && Object.keys(group).length,
    )
  )
    throw Error('application_lock_program_mismatch')
  const locations = new Set(Object.keys(packages))
  locations.delete('')
  const entries = new Map<string, z.infer<typeof entry>>()
  if (!locations.has('node_modules/' + program.package))
    throw Error('application_lock_program_mismatch')
  for (const location of locations) {
    if (!validLocation(location)) throw Error('invalid_application_lock')
    const pin = entry.safeParse(packages[location])
    if (!pin.success) throw Error('invalid_application_lock')
    const row = pin.data
    if (
      location === 'node_modules/' + program.package &&
      (row.version !== program.version ||
        row.integrity !== program.integrity ||
        (row.name !== undefined && row.name !== program.package))
    )
      throw Error('application_lock_program_mismatch')
    const required = [
      ...Object.keys(row.dependencies ?? {}).filter(
        (name) => !Object.hasOwn(row.optionalDependencies ?? {}, name),
      ),
      ...Object.keys(row.peerDependencies ?? {}).filter(
        (name) => !row.peerDependenciesMeta?.[name]?.optional,
      ),
    ]
    if (required.some((name) => !hasDependency(locations, location, name)))
      throw Error('incomplete_application_lock')
    entries.set(location, row)
  }
  return entries
}

export function inspectApplicationLock(bytes: Uint8Array, program: ManagedApplicationProgram) {
  return { packages: readApplicationLock(bytes, program).size }
}
