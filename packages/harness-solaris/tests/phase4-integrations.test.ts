import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { EmployeeApiRuntime, EmployeeIntegrationIdentity } from '@teloa/backend'
import type { ProviderProtocol } from 'solaris-agent'
import {
  SolarisRuntime,
  TeloaCredentialStore,
  TeloaModelCatalog,
  attachEmployeeIntegrationHost,
  createTeloaSolarisHost,
} from '../src/index.ts'
import { EmployeeApiError } from '../../sdk/contract.mjs'
import { TeloaClient } from '../../sdk/index.mjs'

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'teloa-solaris-p4-'))
  try {
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const noopProtocol: ProviderProtocol = {
  async *stream(req) {
    req.onTransportConfirmed?.()
    yield { type: 'result', text: 'ok', stop: 'stop' }
  },
}

test('Phase 4.1: attachEmployeeIntegrationHost preserves @teloa/sdk OpenAPI /api/v1/* and Streamable HTTP /mcp wire contracts', async () => {
  await withTempDir(async dir => {
    const credHome = join(dir, 'home')
    const keyDir = join(dir, 'keys')
    const workspace = join(dir, 'ws')
    await mkdir(workspace, { recursive: true })

    const credentials = new TeloaCredentialStore({
      credentialsHome: credHome,
      keyring: undefined,
      keyDir,
      env: {},
    })
    await credentials.open()
    await credentials.setSecret('DEEPSEEK_API_KEY', 'sk-deepseek-p4-test-12345')

    const catalog = new TeloaModelCatalog({ runtimeRoot: dir, credentials })
    await catalog.load()

    const runtime = new SolarisRuntime({
      runtimeRoot: dir,
      workspaceRoot: workspace,
      credentials,
      modelCatalog: catalog,
      protocol: noopProtocol,
    })
    await runtime.start()

    const host = createTeloaSolarisHost({ runtime, host: '127.0.0.1', port: 0 })

    const validToken = 'teloa_api_' + 'A'.repeat(43)
    const fakeIdentity: EmployeeIntegrationIdentity = {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'CI Bot',
      ownerId: 'owner-1',
      employeeId: '22222222-2222-4222-8222-222222222222',
      employeeVersion: 1,
      scope: 'general',
      permissions: ['read', 'execute', 'cancel'],
      maxConcurrent: 4,
      expiresAt: '2030-01-01T00:00:00.000Z',
      revokedAt: null,
      webhookUrl: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      tokenHash: 'deadbeef',
    }
    const employeesPayload = {
      items: [
        {
          id: fakeIdentity.employeeId,
          version: 1,
          name: 'Finance Analyst',
          description: 'Quarterly financial analysis',
          scope: 'general',
          state: 'active',
        },
      ],
    }

    const attached = attachEmployeeIntegrationHost(host, {
      owner: 'owner-1',
      pool: async () => ({}) as never,
      employees: async () => [],
      scopes: async () => ['general'],
      runtime: {} as EmployeeApiRuntime,
      customServices: async () => ({
        keys: {
          pool: {} as never,
          authenticate: async token => {
            if (token !== validToken) {
              throw new EmployeeApiError('unauthorized', 'Bad key', 401)
            }
            return fakeIdentity
          },
          current: async () => fakeIdentity as never,
          list: async () => [],
          create: async () => ({}) as never,
          rotate: async () => ({}) as never,
          revoke: async () => ({}) as never,
        },
        work: {
          employees: async () => employeesPayload as never,
          command: async () => ({}) as never,
          get: async () => ({}) as never,
          result: async () => ({}) as never,
          events: async () => ({ items: [], nextCursor: 0 }) as never,
          tick: async () => {},
          forOwnerTask: async () => null as never,
          continueOwnerTask: async () => ({}) as never,
        },
        hooks: {
          list: async () => [],
          retry: async () => ({}) as never,
          tick: async () => {},
        },
      }),
    })

    const { origin } = await host.listen()
    try {
      // 1) Public OpenAPI spec served cleanly
      const specRes = await fetch(`${origin}/api/v1/openapi.json`)
      assert.equal(specRes.status, 200)
      const spec = (await specRes.json()) as { openapi?: string }
      assert.ok(spec.openapi)

      // 2) Official @teloa/sdk TeloaClient works unmodified against Solaris host
      const client = new TeloaClient({ baseUrl: origin, apiKey: validToken })
      const list = await client.listEmployees()
      assert.equal(list.items.length, 1)
      assert.equal(list.items[0]?.name, 'Finance Analyst')

      // 3) Unauthorized key rejected with 401 + WWW-Authenticate header
      const unauth = await fetch(`${origin}/api/v1/employees`, {
        headers: { authorization: 'Bearer bad-key' },
      })
      assert.equal(unauth.status, 401)
      assert.match(unauth.headers.get('www-authenticate') ?? '', /Bearer/)

      // 4) Stateless Streamable HTTP MCP endpoint lists tools
      const mcpRes = await fetch(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${validToken}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        }),
      })
      assert.equal(mcpRes.status, 200)
      const mcpJson = (await mcpRes.json()) as { result?: { tools?: Array<{ name: string }> } }
      const toolNames = (mcpJson.result?.tools ?? []).map(t => t.name)
      assert.ok(toolNames.includes('teloa_list_employees'))
      assert.ok(toolNames.includes('teloa_start_work'))
    } finally {
      await attached.close()
      await host.close()
      await runtime.close()
      await credentials.close()
    }
  })
})
