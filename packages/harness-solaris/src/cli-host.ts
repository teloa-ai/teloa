import { access, mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createReferenceServer } from '@teloa/mcp-reference'
import { createPublicReferenceCatalog } from '@teloa/mcp-reference/local'
import { TeloaCredentialStore } from './credentials/store.ts'
import { TeloaModelCatalog } from './models/catalog.ts'
import { SolarisRuntime, TELOA_PROFILE_IDS } from './runtime/index.ts'
import {
  createTeloaSolarisHost,
  type TeloaSolarisHost,
} from './server/host-server.ts'
import {
  WORKSPACE_SERIAL_TOOLS,
  createCoreDomainTools,
  createTeloaDeferredToolGroups,
  createWorkspaceGuard,
  createWorkspaceTools,
  type TeloaDomainDispatcher,
} from './tools/index.ts'
import { SolarisMcpManager } from './surface/mcp-manager.ts'
import { SolarisSkillSync, TELOA_BUILTIN_SKILLS } from './surface/skills-sync.ts'
import { openTeloaBackendContext, type TeloaBackendContext } from './endpoints/backend-context.ts'
import { mountTeloaBackendEndpoints } from './endpoints/rpc-router.ts'
import {
  SolarisHitlCoordinator,
  createTaskRunSettlePolicy,
  createTeloaResolveSpawn,
  suggestNextUserInput,
} from './orchestration/index.ts'

export type StartSolarisHostOptions = Readonly<{
  host?: string
  port?: number
  runtimeRoot?: string
  workspaceRoot?: string
  solarisHome?: string
  databaseConfigPath?: string
  clientAssetsDir?: string
  startupToken?: string
  ownerId?: string
  printStartupUrl?: boolean
}>

export type RunningSolarisHost = Readonly<{
  host: TeloaSolarisHost
  runtime: SolarisRuntime
  credentials: TeloaCredentialStore
  modelCatalog: TeloaModelCatalog
  mcpManager: SolarisMcpManager
  skillSync: SolarisSkillSync
  hitl: SolarisHitlCoordinator
  backend?: TeloaBackendContext
  origin: string
  port: number
  startupUrl: string
  close(): Promise<void>
}>

async function detectDefaultClientAssetsDir(): Promise<string | undefined> {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    process.env.TELOA_CLIENT_ASSETS_DIR,
    resolve(here, '../../../client/ui-workbench/lib'),
    resolve(here, '../../client/ui-workbench/lib'),
  ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
  for (const dir of candidates) {
    try {
      await access(join(dir, 'app.js'))
      return dir
    } catch {
      // try next candidate
    }
  }
  return undefined
}

export async function startSolarisHostFromEnv(
  overrides: StartSolarisHostOptions = {},
): Promise<RunningSolarisHost> {
  const hostAddress = overrides.host ?? process.env.TELOA_HOST ?? '127.0.0.1'
  const port = overrides.port ?? Number(process.env.TELOA_PORT ?? '3100')
  const runtimeRoot = resolve(
    overrides.runtimeRoot ?? process.env.TELOA_RUNTIME_ROOT ?? join(process.cwd(), '.runtime/data'),
  )
  const workspaceRoot = resolve(
    overrides.workspaceRoot ?? process.env.TELOA_WORKSPACE_ROOT ?? join(process.cwd(), '.runtime/workspace'),
  )
  const solarisHome = resolve(
    overrides.solarisHome ??
      process.env.TELOA_SOLARIS_HOME ??
      process.env.TELOA_CREDENTIALS_HOME ??
      join(runtimeRoot, 'solaris-home'),
  )
  let databaseConfigPath =
    overrides.databaseConfigPath ?? process.env.TELOA_DB_CONFIG ?? undefined
  if (!databaseConfigPath) {
    const defaultDbConfig = resolve(process.cwd(), '.runtime/teloa/database.json')
    try {
      await access(defaultDbConfig)
      databaseConfigPath = defaultDbConfig
    } catch {
      // no local database provisioned yet
    }
  }
  const ownerId = overrides.ownerId ?? process.env.TELOA_OWNER_ID ?? 'local:teloa-owner'

  await Promise.all([
    mkdir(runtimeRoot, { recursive: true, mode: 0o700 }),
    mkdir(workspaceRoot, { recursive: true, mode: 0o700 }),
    mkdir(solarisHome, { recursive: true, mode: 0o700 }),
  ])

  const credentials = new TeloaCredentialStore({ credentialsHome: solarisHome })
  await credentials.open()
  const modelCatalog = new TeloaModelCatalog({ runtimeRoot, credentials })
  await modelCatalog.load()

  let backend: TeloaBackendContext | undefined
  let domainDispatch: TeloaDomainDispatcher = async method => {
    throw new Error(`Backend database is not connected; cannot execute domain RPC "${method}".`)
  }

  const guard = await createWorkspaceGuard({
    workspaceRoot,
    secretValues: () => credentials.secretValues(),
  })

  const workspaceTools = createWorkspaceTools({
    guard,
    webPolicy: async () =>
      backend ? backend.webAccess.get(ownerId, {}) : { version: 0, enabled: true, blocked: [] },
    proxyConfig: () => modelCatalog.proxyConfig(),
  })

  const coreDomainTools = createCoreDomainTools({
    describeCapabilities: () => ({
      engine: 'solaris-agent',
      profiles: Object.values(TELOA_PROFILE_IDS),
      backendConnected: backend !== undefined,
    }),
  })

  const deferredGroups = createTeloaDeferredToolGroups((method, payload, identity, signal) =>
    domainDispatch(method, payload, identity, signal),
  )

  const skillsRoot = join(runtimeRoot, 'skills')
  await mkdir(skillsRoot, { recursive: true, mode: 0o700 })

  const runtime = new SolarisRuntime({
    runtimeRoot,
    workspaceRoot,
    credentials,
    modelCatalog,
    registeredTools: [...workspaceTools, ...coreDomainTools],
    serialTools: [...WORKSPACE_SERIAL_TOOLS],
    toolGroups: deferredGroups,
    skillRoots: [skillsRoot],
    resolveSpawn: createTeloaResolveSpawn(),
    onBeforeTaskRunSettle: createTaskRunSettlePolicy(),
  })
  await runtime.start()

  const skillSync = new SolarisSkillSync({ runtime, skillsRoot })
  await skillSync.sync(TELOA_BUILTIN_SKILLS)

  const mcpManager = new SolarisMcpManager(runtime)
  const referenceServer = createReferenceServer(createPublicReferenceCatalog())
  await mcpManager.attach({
    id: 'teloa-reference',
    label: 'Teloa Reference',
    transport: 'in-memory',
    server: referenceServer as unknown as Parameters<SolarisMcpManager['attach']>[0] extends {
      transport: 'in-memory'
      server: infer S
    }
      ? S
      : never,
  })

  const hitl = new SolarisHitlCoordinator(runtime)
  hitl.start()
  const clientAssetsDir = overrides.clientAssetsDir ?? (await detectDefaultClientAssetsDir())

  const host = createTeloaSolarisHost({
    runtime,
    host: hostAddress,
    port,
    ...(overrides.startupToken !== undefined ? { startupToken: overrides.startupToken } : {}),
    ...(clientAssetsDir !== undefined ? { clientAssetsDir } : {}),
  })

  let rpcCleanup: (() => void) | undefined
  if (databaseConfigPath) {
    backend = await openTeloaBackendContext({
      databaseConfigPath,
      runtimeRoot,
      ownerId,
      ensureSolarisSession: async sessionId => {
        const session = await runtime.ensureSession(sessionId, {
          metadata: { ownerId },
        })
        return session.sessionId
      },
      inspectSolarisSession: async sessionId => {
        await runtime.withInspector(sessionId, () => undefined)
      },
      forkSolarisSession: async sourceSessionId => {
        const forked = await runtime.forkSession(sourceSessionId)
        return forked.sessionId
      },
    })
    const mounted = mountTeloaBackendEndpoints(host, backend, {
      runtime,
      credentials,
      modelCatalog,
      mcpManager,
      skillSync,
      workspaceRoot,
      runtimeRoot,
    })
    domainDispatch = mounted.dispatchDomainMethod
    rpcCleanup = mounted.dispose
  }

  host.registerRpc('composer-suggestion/read', async payload => {
    const obj = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {}
    const sessionId = typeof obj.sessionId === 'string' ? obj.sessionId : undefined
    if (!sessionId) return { text: null }
    try {
      const session = await runtime.acquireSession(sessionId)
      const suggestions = await suggestNextUserInput(session)
      return { text: suggestions[0] ?? null }
    } catch {
      return { text: null }
    }
  })

  const listened = await host.listen()
  if (overrides.printStartupUrl !== false) {
    process.stdout.write(`Teloa Solaris ready: ${listened.startupUrl}\n`)
  }

  let closed = false
  const close = async (): Promise<void> => {
    if (closed) return
    closed = true
    rpcCleanup?.()
    hitl.stop()
    await host.close().catch(() => {})
    await mcpManager.closeAll().catch(() => {})
    await runtime.close().catch(() => {})
    await backend?.close().catch(() => {})
  }

  return {
    host,
    runtime,
    credentials,
    modelCatalog,
    mcpManager,
    skillSync,
    hitl,
    ...(backend !== undefined ? { backend } : {}),
    origin: listened.origin,
    port: listened.port,
    startupUrl: listened.startupUrl,
    close,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startSolarisHostFromEnv()
    .then(running => {
      const shutdown = () => {
        void running.close().finally(() => process.exit(0))
      }
      process.once('SIGTERM', shutdown)
      process.once('SIGINT', shutdown)
    })
    .catch(error => {
      process.stderr.write(`Teloa Solaris host startup failed: ${(error as Error).message}\n`)
      process.exitCode = 1
    })
}
