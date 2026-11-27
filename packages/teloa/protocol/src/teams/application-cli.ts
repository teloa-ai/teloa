import { z } from 'zod'
import { fixedProgramArgument } from './application-program.ts'

const scalar = z.union([z.string().max(2048), z.number(), z.boolean()])
const parameter = z.strictObject({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
  title: z.string().trim().min(1).max(240),
  type: z.enum(['string', 'number', 'integer', 'boolean']),
  required: z.boolean(),
  flag: z
    .string()
    .max(66)
    .regex(/^--[A-Za-z][A-Za-z0-9-]*$/),
  enum: z.array(scalar).min(1).max(50).optional(),
})
type Parameter = z.infer<typeof parameter>

function matchesType(type: Parameter['type'], value: unknown) {
  switch (type) {
    case 'string':
      return typeof value === 'string' && value.length <= 32000 && !value.includes('\0')
    case 'boolean':
      return typeof value === 'boolean'
    case 'integer':
      return Number.isSafeInteger(value)
    case 'number':
      return Number.isFinite(value)
  }
}

export const applicationCliOperation = z
  .strictObject({
    args: z.array(fixedProgramArgument).max(50),
    parameters: z.array(parameter).max(50),
  })
  .refine(
    ({ parameters }) =>
      new Set(parameters.map((p) => p.name)).size === parameters.length &&
      new Set(parameters.map((p) => p.flag)).size === parameters.length &&
      parameters.every(
        (p) =>
          !p.enum ||
          (new Set(p.enum).size === p.enum.length && p.enum.every((v) => matchesType(p.type, v))),
      ),
  )
export type ApplicationCliOperation = z.infer<typeof applicationCliOperation>

export function validCliOptions(
  programArgs: readonly string[],
  operation: ApplicationCliOperation,
) {
  const fixed = [...programArgs, ...operation.args]
  const flags = new Set(operation.parameters.map((p) => p.flag))
  return (
    fixed.length + flags.size <= 100 &&
    (!flags.size || fixed.every((arg) => arg !== '--' && !flags.has(arg.split('=', 1)[0]!)))
  )
}

/** Keep the order declared in the adopted edition and pass each named value as one process argument. */
export function applicationCliArguments(
  programArgs: readonly string[],
  operation: ApplicationCliOperation,
  values: Record<string, unknown>,
) {
  const invalid = () => new Error('invalid_application_cli_arguments')
  if (
    !values ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(values)) ||
    !validCliOptions(programArgs, operation)
  )
    throw invalid()
  const names = new Set(operation.parameters.map((p) => p.name))
  if (Object.keys(values).some((name) => !names.has(name))) throw invalid()
  const args = [...programArgs, ...operation.args]
  for (const p of operation.parameters) {
    if (!Object.hasOwn(values, p.name)) {
      if (p.required) throw invalid()
      continue
    }
    const value = values[p.name]
    if (!matchesType(p.type, value) || (p.enum && !p.enum.some((v) => v === value))) throw invalid()
    args.push(p.flag + '=' + String(value))
  }
  if (new TextEncoder().encode(JSON.stringify(args)).length > 128 * 1024) throw invalid()
  return args
}
