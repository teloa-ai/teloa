import { fileURLToPath } from 'node:url'
import { docker } from './recovery/volumes.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const recipe = fileURLToPath(new URL('./Node.Dockerfile', import.meta.url))
const built = docker(['build', '--quiet', '--target', 'extension-host', '-f', recipe, root])
if (!/^sha256:[0-9a-f]{64}$/.test(built)) throw Error('Missing extension host build digest')

// Resolve the local image ID on the same engine that will run the trusted executor.
const [image] = JSON.parse(docker(['image', 'inspect', built]))
if (
  !/^sha256:[0-9a-f]{64}$/.test(image?.Id) ||
  image.Os !== 'linux' ||
  image.Config?.Labels?.['ai.teloa.extension-host.protocol'] !== '1' ||
  image.Config.User !== 'node' ||
  image.Config.Entrypoint?.length !== 2 ||
  image.Config.Entrypoint[0] !== 'node' ||
  image.Config.Entrypoint[1] !== '/opt/teloa/node/lib/extension-host.mjs'
)
  throw Error('Unexpected extension host image')
console.log(image.Id)
