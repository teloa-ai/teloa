import { connect, createServer } from 'node:net'

// Let the host browser reach the one isolated web service even when internal
// Docker networks cannot publish ports. Clients cannot choose the upstream.
createServer((client) => {
  const upstream = connect(3000, 'platform')
  client.on('error', () => upstream.destroy())
  upstream.on('error', () => client.destroy())
  client.on('close', () => upstream.destroy())
  upstream.on('close', () => client.destroy())
  client.pipe(upstream).pipe(client)
}).listen(3080, '0.0.0.0')
