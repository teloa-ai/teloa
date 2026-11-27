import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { NodeJournal, TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'

export async function employeeDialogueFixture(t) {
  const f = await protocolFixture(t),
    peers = [],
    stops = [],
    journals = [],
    seen = [],
    privateRuns = []
  f.closePeers(async () => {
    for (const stop of stops) await stop()
    for (const p of peers) await p.stop()
    for (const j of journals) j.close()
  })
  async function connect(node) {
    const signal = new AbortController(),
      ready = Promise.withResolvers()
    const loop = node.connect(f.endpoint, ready.resolve, signal.signal)
    void loop.catch(() => {})
    let done = false
    const stop = async () => {
      if (!done) {
        done = true
        signal.abort()
        await loop.catch(() => {})
        await node.stop()
      }
    }
    stops.push(stop)
    await Promise.race([ready.promise, loop])
    return stop
  }
  async function listen(node, id) {
    const ready = Promise.withResolvers()
    const listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
      onReady: ready.resolve,
    })
    const path = '/api/nodes/' + id + '/connection'
    let stopped = false
    const stop = async () => {
      if (stopped) return
      stopped = true
      await f.json('PUT', path, { endpoint: null })
      await listener.close()
      await node.stop()
    }
    stops.push(stop)
    await f.json('PUT', path, { endpoint: listener.endpoint.href })
    await ready.promise
    return stop
  }
  await connect(
    new TeloaNode(
      f.journal,
      f.pairing,
      async (turn) => {
        privateRuns.push(turn)
        return 'private assistant response'
      },
      undefined,
      { directory: await realpath(f.dir), name: 'Private laptop', kind: 'computer' },
    ),
  )
  async function staff(name, options = {}) {
    const team = await recordTeam(f.json, name, options.source),
      journal = new NodeJournal(':memory:')
    journals.push(journal)
    const model = 'model-' + (seen.length + peers.length + 1)
    const active = await activateTeamEmployee(f.json, team, f.endpoint, journal.key, {
      provider: 'openai-compatible',
      model,
      url: options.modelUrl ?? 'http://127.0.0.1:9/v1',
      secret: { mode: 'none' },
    })
    peers.push(active.peer)
    await active.peer.stop()
    const employee = active.employee,
      root = '/api/teams/' + team.id + '/employees/' + employee.id + '/dialogues'
    const run = async (turn) => {
      const record = {
        employee: employee.id,
        model: turn.model?.name,
        text: turn.text,
        workspace: turn.workspace,
        native: turn.nativeSessionId,
        tools: turn.environmentTools,
        docs: null,
      }
      seen.push(record)
      const list = await turn.materials.call({ kind: 'list' })
      record.docs = list.items.map((v) => v.title)
      const query = turn.text.split('\n\nUser message:\n').at(-1)
      if (query === 'read source' && list.items.length) {
        const doc = list.items[0]
        const passage = await turn.materials.call({
          kind: 'read',
          documentId: doc.documentId,
          version: doc.version,
          digest: doc.digest,
          offset: 0,
        })
        return passage.text
      }
      turn.onText('Employee reply', false)
      return 'Employee reply ' + query
    }
    run.answerQuestion = async (turn) => {
      assert.equal(turn.materials, undefined)
      return 'Internal-only note. Public excerpt.'
    }
    const node = new TeloaNode(journal, active.pairing, options.driver ?? run, undefined, {
      directory: await realpath(f.dir),
      name: options.nodeName ?? name,
      kind: 'container',
    })
    const stop = options.listener
      ? await listen(node, active.pairing.binding.nodeId)
      : await connect(node)
    return {
      team,
      employee,
      root,
      model,
      stop,
      environment: active.pairing.binding.environmentId,
      node: active.pairing.binding.nodeId,
    }
  }
  const open = (who, projectId, mode = 'recent', requestId = randomUUID()) =>
    f.json('POST', who.root, { requestId, mode, ...(projectId ? { projectId } : {}) })
  async function setCoordinator(who, employeeId = who.employee.id) {
    const path = '/api/teams/' + who.team.id + '/responsibility'
    const { current, members } = await f.json('GET', path)
    const person = members.find((m) => m.id === employeeId)
    if (employeeId) assert.ok(person)
    return f.json('PUT', path, {
      requestId: randomUUID(),
      expectedRevision: current.revision,
      employee: person
        ? {
            id: person.id,
            profileRevision: person.profileRevision,
            lifecycleRevision: person.lifecycleRevision,
          }
        : null,
    })
  }
  const send = async (id, text, requestId = randomUUID()) => {
    const root = '/conversations/' + id + '/messages',
      r = await f.json('POST', root, { requestId, text })
    const history = await until(
      () => f.json('GET', root),
      (v) =>
        v.messages.some((m) => m.role === 'assistant' && m.executionId === r.executionId) ||
        v.latestExecution?.state === 'failed',
      'scoped employee response',
    )
    assert.notEqual(
      history.latestExecution?.state,
      'failed',
      JSON.stringify(history.latestExecution),
    )
    return {
      r,
      reply: history.messages.find(
        (m) => m.role === 'assistant' && m.executionId === r.executionId,
      ),
    }
  }
  return { ...f, staff, open, send, seen, privateRuns, setCoordinator }
}
