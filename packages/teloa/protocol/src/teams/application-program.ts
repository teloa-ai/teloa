import { z } from 'zod'
import { packageName, fixedVersion } from './package-identity.ts'
import { validProgramFilePath } from './skill-program.ts'

const relativeFile = z
  .string()
  .regex(/^[A-Za-z0-9@._/-]+$/)
  .refine(validProgramFilePath)
export const fixedProgramArgument = z
  .string()
  .min(1)
  .max(1000)
  .refine(
    (value) =>
      value === value.trim() &&
      !value.includes('${') &&
      !Array.from(value).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127),
  )

// Numeric releases and prerelease identifiers use their canonical npm versions.
export const programVersion = fixedVersion.max(80).refine((value) => {
  const [release, build] = value.split('+')
  const [core, ...prerelease] = release!.split('-')
  if (core!.split('.').some((part) => /^0\d/.test(part)) || build?.split('.').includes(''))
    return false
  return (
    !prerelease.length ||
    prerelease
      .join('-')
      .split('.')
      .every((part) => part.length > 0 && !/^0\d+$/.test(part))
  )
})

export const programIntegrity = z.string().regex(/^sha512-[A-Za-z0-9+/]{85}[AQgw]==$/)
export const applicationLockMaxBytes = 8 * 1024 * 1024

/** bin is relative to the program package. The companion lock path belongs to the distribution. */
export const managedApplicationProgram = z.strictObject({
  runtime: z.literal('node'),
  package: packageName,
  version: programVersion,
  integrity: programIntegrity,
  bin: relativeFile,
  args: z.array(fixedProgramArgument).max(50),
  dependencyLock: z.strictObject({
    path: relativeFile,
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  }),
})

export type ManagedApplicationProgram = z.infer<typeof managedApplicationProgram>

export type ApplicationLockReview =
  { state: 'required' | 'damaged' } | { state: 'verified'; bytes: number; packages: number }
