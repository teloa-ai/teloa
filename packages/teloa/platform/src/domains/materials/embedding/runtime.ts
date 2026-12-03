import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readFile, readdir, readlink, rename, rm, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { promisify } from 'node:util'
import lock from './runtime/onnx-lock.json' with { type: 'json' }
import recipe from './runtime/onnxruntime.json' with { type: 'json' }
import { AssetDownloadError, withModelCacheLock } from './assets.ts'

const packages = lock.packages
const root = packages['node_modules/onnxruntime-node']
const lockHash = createHash('sha256').update(JSON.stringify(lock)).digest('hex')
const marker = '.teloa-runtime.json'

async function treeHash(dir: string) {
  const hash = createHash('sha256')
  async function walk(path: string) {
    for (const name of (await readdir(join(dir, path))).sort()) {
      const relative = join(path, name),
        file = join(dir, relative),
        info = await lstat(file)
      hash.update(relative + '\0' + info.mode + '\0')
      if (info.isSymbolicLink()) hash.update(await readlink(file))
      else if (info.isDirectory()) await walk(relative)
      else if (info.isFile()) {
        const content = createHash('sha256')
        for await (const part of createReadStream(file)) content.update(part)
        hash.update(content.digest())
      } else throw Error('Unexpected ONNX runtime file')
    }
  }
  await walk('node_modules')
  return hash.digest('hex')
}

export function createRuntimeStage(base: string) {
  const dir = join(base, 'onnxruntime-node-' + recipe.version)
  async function check() {
    try {
      const record = JSON.parse(await readFile(join(dir, marker), 'utf8'))
      return record.lock === lockHash && record.tree === (await treeHash(dir))
    } catch {
      return false
    }
  }
  async function install(signal = AbortSignal.timeout(600_000)) {
    await mkdir(dirname(dir), { recursive: true, mode: 0o700 })
    return withModelCacheLock(dir + '.install', signal, async () => {
      if (await check()) return dir
      if (root.version !== recipe.version || root.integrity !== recipe.integrity)
        throw Error('Invalid ONNX runtime recipe')
      const staging = dir + '.partial-' + randomUUID()
      await mkdir(staging, { mode: 0o700 })
      try {
        const manifest = {
          name: lock.name,
          version: lock.version,
          private: true,
          dependencies: packages[''].dependencies,
        }
        await writeFile(join(staging, 'package.json'), JSON.stringify(manifest))
        await writeFile(join(staging, 'package-lock.json'), JSON.stringify(lock))
        await writeFile(join(staging, '.npmrc'), 'registry=https://registry.npmjs.org/\n')
        await promisify(execFile)('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
          cwd: staging,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            SystemRoot: process.env.SystemRoot,
          },
          signal,
          timeout: 600_000,
          killSignal: 'SIGKILL',
        })
        const tree = await treeHash(staging)
        await writeFile(join(staging, marker), JSON.stringify({ lock: lockHash, tree }), {
          mode: 0o600,
        })
        signal.throwIfAborted()
        await rm(dir, { recursive: true, force: true })
        await rename(staging, dir)
        return dir
      } catch (error) {
        signal.throwIfAborted()
        throw new AssetDownloadError(
          recipe.package,
          'registry.npmjs.org',
          (error as NodeJS.ErrnoException).code === 'ENOSPC' ? 'storage' : 'unknown',
          'ONNX 运行时安装或校验失败。',
        )
      } finally {
        await rm(staging, { recursive: true, force: true })
      }
    })
  }
  return { dir, recipe, check, install }
}
