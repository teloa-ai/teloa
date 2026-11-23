/** This public contract contains no server, Node runtime or engine dependencies. */
export const employeeApiVersion = '1'
export const employeeApiStates = [
  'queued',
  'running',
  'waiting',
  'awaiting-review',
  'succeeded',
  'cancel_requested',
  'cancelled',
]
export const employeeApiPermissions = ['read', 'execute', 'cancel']
export class EmployeeApiError extends Error {
  constructor(code, message, status = 400, requestId) {
    super(message)
    this.name = 'EmployeeApiError'
    this.code = code
    this.status = status
    this.requestId = requestId
  }
}
const uuidPattern = '^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
const uuid = { type: 'string', format: 'uuid', pattern: uuidPattern }
const text = { type: 'string' }
const input = { type: 'string', minLength: 1, maxLength: 6000 }
const positive = { type: 'integer', minimum: 1, maximum: 2147483647 }
const stamp = { type: 'string', format: 'date-time' }
const object = (properties, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
export const employeeApiSchemas = {
  StartWork: object(
    { employeeId: uuid, input, title: { type: 'string', minLength: 1, maxLength: 120 } },
    ['employeeId', 'input'],
  ),
  ContinueWork: object({ expectedVersion: positive, input }),
  CancelWork: object({ expectedVersion: positive }),
  Work: object({
    id: uuid,
    employeeId: uuid,
    employeeVersion: text,
    employeeVersionId: uuid,
    version: positive,
    round: positive,
    state: { type: 'string', enum: employeeApiStates },
    title: text,
    createdAt: stamp,
    updatedAt: stamp,
    resultVersion: { ...positive, type: ['integer', 'null'] },
    links: object({ self: text, result: text, events: text }),
  }),
  Employee: object({
    id: uuid,
    version: text,
    versionId: uuid,
    name: text,
    scope: uuid,
    state: { type: 'string', enum: ['active', 'unavailable'] },
  }),
  Result: object({
    workId: uuid,
    version: positive,
    round: positive,
    text,
    sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    createdAt: stamp,
    review: { type: 'string', enum: ['accepted', 'unreviewed'] },
  }),
  WorkEvent: object({
    specversion: { type: 'string', const: '1.0' },
    id: uuid,
    source: text,
    type: { type: 'string', const: 'ai.teloa.work.changed.v1' },
    subject: uuid,
    time: stamp,
    datacontenttype: { type: 'string', const: 'application/json' },
    data: object({
      id: uuid,
      version: positive,
      round: positive,
      state: { type: 'string', enum: employeeApiStates },
      resultVersion: { ...positive, type: ['integer', 'null'] },
    }),
  }),
  Error: object({ error: object({ code: text, message: text, requestId: uuid }) }),
}
export const employeeApiOperations = [
  {
    id: 'listEmployees',
    method: 'get',
    path: '/api/v1/employees',
    permission: 'read',
    response: 'Employee',
    list: true,
  },
  {
    id: 'startWork',
    method: 'post',
    path: '/api/v1/works',
    permission: 'execute',
    body: 'StartWork',
    response: 'Work',
    idempotent: true,
    status: 202,
  },
  {
    id: 'getWork',
    method: 'get',
    path: '/api/v1/works/{workId}',
    permission: 'read',
    response: 'Work',
  },
  {
    id: 'continueWork',
    method: 'post',
    path: '/api/v1/works/{workId}/inputs',
    permission: 'execute',
    body: 'ContinueWork',
    response: 'Work',
    idempotent: true,
    status: 202,
  },
  {
    id: 'cancelWork',
    method: 'post',
    path: '/api/v1/works/{workId}/cancel',
    permission: 'cancel',
    body: 'CancelWork',
    response: 'Work',
    idempotent: true,
    status: 202,
  },
  {
    id: 'getResult',
    method: 'get',
    path: '/api/v1/works/{workId}/result',
    permission: 'read',
    response: 'Result',
    resultVersion: true,
  },
  {
    id: 'listEvents',
    method: 'get',
    path: '/api/v1/works/{workId}/events',
    permission: 'read',
    events: true,
  },
]
export function employeeApiId(value) {
  if (typeof value !== 'string' || !new RegExp(uuidPattern, 'i').test(value))
    throw new EmployeeApiError('invalid_request', 'A valid UUID is required.')
  return value.toLowerCase()
}
export function employeeApiEndpoint(value) {
  if (!URL.canParse(value))
    throw new EmployeeApiError('invalid_request', 'An absolute service URL is required.')
  const url = new URL(value)
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    throw new EmployeeApiError(
      'invalid_request',
      'Use HTTPS or loopback HTTP without credentials, query or fragment.',
    )
  return url.href
}
function containsControlCharacter(text) {
  for (const character of text) {
    const code = character.charCodeAt(0)
    if (code === 127 || (code < 32 && ![9, 10, 13].includes(code))) return true
  }
  return false
}
function valid(schema, value) {
  if (schema.type === 'object')
    return (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      schema.required.every((key) => Object.hasOwn(value, key)) &&
      Object.entries(value).every(
        ([key, item]) =>
          Object.hasOwn(schema.properties, key) && valid(schema.properties[key], item),
      )
    )
  if (schema.type === 'integer')
    return Number.isSafeInteger(value) && value >= schema.minimum && value <= schema.maximum
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    value.length <= (schema.maxLength ?? Infinity) &&
    (!schema.pattern || new RegExp(schema.pattern, 'i').test(value)) &&
    !containsControlCharacter(value)
  )
}
export function readEmployeeApiRequest(kind, value) {
  const schema = employeeApiSchemas[kind]
  if (!['StartWork', 'ContinueWork', 'CancelWork'].includes(kind) || !valid(schema, value))
    throw new EmployeeApiError('invalid_request', 'Request does not match the employee API schema.')
  return kind === 'StartWork'
    ? { ...value, employeeId: employeeApiId(value.employeeId) }
    : { ...value }
}
