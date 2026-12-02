import { randomUUID, type KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import { z } from 'zod'
import {
  desktopChallenge,
  desktopLaunchPath,
  desktopOpenRequest,
  desktopProofPath,
  desktopProof,
} from '@teloa/protocol'
import { canonicalJson, checkRequestProof, requestProof, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'

function browserOrigin(request: IncomingMessage) {
  const origin = request.headers.origin
  if (typeof origin !== 'string' || origin.length > 512)
    throw new HttpError(403, 'desktop_origin_required')
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    throw new HttpError(403, 'desktop_origin_required')
  }
  if (
    url.origin !== origin ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.host !== request.headers.host
  )
    throw new HttpError(403, 'desktop_origin_required')
  return origin
}

export function mountDesktopOpen(ctx: Context, nodes: Context['nodes'], key: KeyObject) {
  async function target(scope: { userId: string; workspace: { id: string } }, environment: string) {
    if (!z.uuid().safeParse(environment).success) throw new HttpError(404, 'desktop_unavailable')
    const { rows } = await ctx.database.pool.query<{ node: string; publicKey: string }>(
      `SELECT node_id AS node,public_key AS "publicKey" FROM node_bindings
       WHERE environment_id=$1 AND owner_id=$2 AND workspace_id=$3 AND team_id IS NULL
         AND revoked_at IS NULL AND profile->>'kind'='computer'`,
      [environment, scope.userId, scope.workspace.id],
    )
    const original = rows[0]
    const local = original && nodes.desktopHost(original.node)
    if (!original || !local) throw new HttpError(404, 'desktop_unavailable')
    return { ...original, local }
  }
  async function verify(
    owner: { userId: string; workspace: { id: string }; sessionId: string },
    origin: string,
    environmentId: string,
    proof: z.infer<typeof desktopProof>,
  ) {
    const { local, node, publicKey } = await target(owner, environmentId)
    const { challenge, signature, nodeSignature } = proof
    const digest = sha256(canonicalJson(challenge))
    if (
      challenge.nodeId !== node ||
      challenge.origin !== origin ||
      challenge.environmentId !== environmentId ||
      challenge.sessionDigest !== sha256(owner.sessionId) ||
      challenge.expiry <= Date.now() ||
      !checkRequestProof(
        nodes.registry.platformKey,
        challenge.nonce,
        'POST',
        desktopProofPath,
        digest,
        signature,
      ) ||
      !checkRequestProof(
        publicKey,
        challenge.nonce,
        'RESPONSE',
        desktopProofPath,
        digest,
        nodeSignature,
      )
    )
      throw new HttpError(403, 'desktop_proof_required')
    return { local, node }
  }
  const route = '/api/environments/:environment/desktop'
  ctx.http.route(ctx, 'POST', route + '/challenge', async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const origin = browserOrigin(request),
      environmentId = params.environment!
    const { local, node } = await target(owner, environmentId)
    const challenge = desktopChallenge.parse({
      nodeId: node,
      environmentId,
      origin,
      sessionDigest: sha256(owner.sessionId),
      nonce: randomUUID(),
      expiry: Date.now() + 4 * 60_000,
    })
    return {
      port: local.port,
      operatingSystem: local.operatingSystem,
      challenge,
      signature: requestProof(
        key,
        challenge.nonce,
        'POST',
        desktopProofPath,
        sha256(canonicalJson(challenge)),
      ),
    }
  })
  ctx.http.route(ctx, 'POST', route + '/verify', async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const origin = browserOrigin(request)
    const proof = desktopProof.safeParse(await jsonBody(request, 4096))
    if (!proof.success) throw new HttpError(400, 'desktop_request_invalid')
    const { local } = await verify(owner, origin, params.environment!, proof.data)
    return { port: local.port, operatingSystem: local.operatingSystem }
  })
  ctx.http.route(ctx, 'POST', route + '/open', async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const origin = browserOrigin(request),
      environmentId = params.environment!
    const input = desktopOpenRequest.safeParse(await jsonBody(request, 16384))
    if (!input.success) throw new HttpError(400, 'desktop_request_invalid')
    const { local, node } = await verify(owner, origin, environmentId, input.data.proof)
    const command = {
      nodeId: node,
      environmentId,
      origin,
      nonce: randomUUID(),
      expiry: Date.now() + 15000,
      target: input.data.target,
    }
    return {
      port: local.port,
      ticket: {
        command,
        signature: requestProof(
          key,
          command.nonce,
          'POST',
          desktopLaunchPath,
          sha256(canonicalJson(command)),
        ),
      },
    }
  })
}
