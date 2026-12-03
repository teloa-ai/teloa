import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

export async function pairedEnvironments(
  t,
  beforeRead,
  answerQuestion,
  officeFor,
  {
    reportsWorkingFiles = false,
    reportsExecutionTeam = false,
    desktopLauncher = false,
    reportedNames = {},
  } = {},
) {
  const f = await protocolFixture(t, { pairAssistant: false })
  const peers = [],
    turns = []
  const conversation = await f.json('POST', '/conversations/assistant')
  const root = '/conversations/' + conversation.id
  f.closePeers(async () => {
    for (const peer of peers) await peer.stop()
  })
  async function add(name, kind, platformHost = false) {
    const journal = new NodeJournal(join(f.dir, name + '.sqlite'))
    const nodeKey = publicIdentity(journal.key)
    const pairing = platformHost
      ? await f.ctx.nodes.registry.provisionDefault(nodeKey)
      : await f.json('POST', '/api/nodes', { nodeKey })
    if (typeof pairing === 'string')
      throw Error('Default assistant environment unavailable: ' + pairing)
    const directory = join(await realpath(f.dir), name),
      project = join(directory, 'project')
    await mkdir(project, { recursive: true })
    await writeFile(join(directory, 'marker.txt'), name + ' default')
    await writeFile(join(project, 'marker.txt'), name + ' project')
    const driver = async (turn) => {
      const native = turn.nativeSessionId ?? randomUUID()
      turns.push({
        name,
        text: turn.text,
        directory: turn.workspace,
        prior: turn.nativeSessionId,
        native,
      })
      turn.onSession(native)
      const override = await beforeRead?.(turn)
      if (override !== undefined) return override
      return readFile(join(turn.workspace, 'marker.txt'), 'utf8')
    }
    if (answerQuestion) driver.answerQuestion = (turn) => answerQuestion(turn, name)
    if (reportsWorkingFiles) driver.reportsWorkingFiles = true
    if (reportsExecutionTeam) driver.reportsExecutionTeam = true
    const node = new TeloaNode(
      journal,
      pairing,
      driver,
      undefined,
      {
        directory,
        kind,
        name: reportedNames[name] ?? name,
        platformHost,
        desktopLauncher,
      },
      undefined,
      officeFor?.(name),
    )
    const abort = new AbortController(),
      ready = Promise.withResolvers()
    const connected = node.connect(f.endpoint, ready.resolve, abort.signal)
    void connected.catch(() => {})
    let stopped = false
    const peer = {
      name,
      pairing,
      id: pairing.binding.environmentId,
      nodeId: pairing.binding.nodeId,
      directory,
      project,
      async stop() {
        if (stopped) return
        stopped = true
        abort.abort()
        try {
          await connected
        } finally {
          await node.stop()
          journal.close()
        }
      },
    }
    peers.push(peer)
    await Promise.race([
      ready.promise,
      connected.then(() => {
        throw Error('Node disconnected before admission')
      }),
    ])
    await until(
      () => f.json('GET', root + '/context'),
      (r) =>
        r.environments.some(
          (e) => e.id === peer.id && e.online && e.profile?.name === (reportedNames[name] ?? name),
        ),
      'authenticated environment profile',
    )
    return peer
  }
  const personal = await add('personal', 'computer', true)
  const container = await add('container', 'container')
  return { ...f, root, conversation, personal, container, turns, addEnvironment: add }
}
