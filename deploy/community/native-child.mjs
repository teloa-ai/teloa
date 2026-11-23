import { pathToFileURL } from 'node:url'

// If the launcher disappears, release this installation's sockets and database connections.
if (!process.connected) throw new Error('Start native services through the community launcher')
process.once('disconnect', () => process.kill(process.pid, 'SIGTERM'))
process.argv.splice(1, 1)
await import(pathToFileURL(process.argv[1]).href)
