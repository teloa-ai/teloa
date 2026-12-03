// Keep the real AWS middleware and signer. Replace only the final HTTP transport before DSH loads.
import { createRequire, syncBuiltinESMExports } from 'node:module'
import net from 'node:net'
import { writeFileSync } from 'node:fs'
import { Readable } from 'node:stream'
net.Socket.prototype.connect = function () {
  throw Error('Unexpected network connection in Bedrock fixture')
}
syncBuiltinESMExports()
const requirePlatform = createRequire(
  new URL('../../../packages/teloa/platform/package.json', import.meta.url),
)
const { BedrockRuntimeClient } = requirePlatform('@aws-sdk/client-bedrock-runtime')
const send = BedrockRuntimeClient.prototype.send
BedrockRuntimeClient.prototype.send = function (command, options) {
  this.config.requestHandler.handle = async (req) => {
    writeFileSync(
      process.env.TELOA_TEST_BEDROCK_RECEIPT,
      JSON.stringify({
        host: req.hostname,
        path: req.path,
        signature: req.headers.authorization,
        token: req.headers['x-amz-security-token'],
      }),
    )
    return {
      response: {
        statusCode: 403,
        headers: {
          'content-type': 'application/json',
          'x-amzn-errortype': 'AccessDeniedException',
        },
        body: Readable.from([Buffer.from('{}')]),
      },
    }
  }
  return send.call(this, command, options)
}
