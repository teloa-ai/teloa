import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { EmbeddingLibrary } from './embedding/library.ts'
import { registerRetrievalModels } from './embedding/routes.ts'
import { materialPageCursor } from './library-directory.ts'
export { trackedMaterialsPlugin } from './tracked-files.ts'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  adoptPackageEdition,
  materialEditTargets,
  teamEditionState,
  teamEditionBody,
  resolveTeamEdition,
} from './team-editions.ts'
import { adoptPackageMaterial, resolveMaterialEdit } from '@teloa/protocol'
import { indexInstalledMaterials } from './package-materials.ts'
export {
  pinTemplateMaterials,
  taskMaterials,
  taskMaterialState,
  setTaskMaterial,
} from './task-references.ts'
export { indexInstalledMaterials } from './package-materials.ts'
import {
  employeeMaterialGrant,
  createMaterial,
  reviseMaterial,
  materialDistribution,
  readMaterialExcerptRange,
  materialTeamUse,
  materialSearchEnrollment,
  materialIndexRebuild,
  changeMaterialSearch,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { MaterialStore } from './store.ts'
import { registerMaterialLibrary } from './library.ts'
import { registerMaterialCreationReceipts } from './creation-receipts.ts'
import { registerSavedMessageMaterials } from './message-receipts.ts'
import { teamMaterials, teamMaterialIndex, teamMaterialVersion, teamUse } from './team-use.ts'
import { materialGrants, changeMaterialGrant } from './employee-access.ts'
import { enrollEmployeeMaterial, setMaterialSearch } from './search-enrollment.ts'
import { readSearchExcerpt, rebuildMaterialIndex, searchTeamMaterials } from './retrieval.ts'
export { requireMaterialAccess } from './employee-access.ts'
export { searchTeamMaterials } from './retrieval.ts'
export { teamMaterials, teamMaterialVersion, teamUse } from './team-use.ts'
export { exportOptions, readDistributable } from './distribution.ts'
export type { MaterialStore } from './store.ts'
declare module 'cordis' {
  interface Events {
    'team-materials-adopted': (c: PoolClient, team: string) => Promise<void>
  }
  interface Context {
    materials: MaterialStore
  }
}
function versionNumber(raw: string) {
  if (!/^[1-9][0-9]{0,8}$/.test(raw)) throw new HttpError(400, 'invalid_material_version')
  return Number(raw)
}
// A UTF-8 text control character can occupy six bytes in the enclosing JSON string.
const materialRequestBytes = 3 * 1024 * 1024

export const materialsPlugin = {
  inject: ['database', 'http', 'identity', 'files', 'teams'],
  apply(
    ctx: Context,
    config: { contentDirectory?: string | undefined; ollamaEndpoint?: string | undefined } = {},
  ) {
    ctx.on('team-materials-adopted', indexInstalledMaterials)
    const root = join(
      config.contentDirectory
        ? dirname(config.contentDirectory)
        : join(homedir(), '.teloa', 'platform'),
      'embedding',
    )
    const embeddings = new EmbeddingLibrary(ctx.database.pool, root, config.ollamaEndpoint)
    const materials = new MaterialStore(ctx, embeddings)
    ctx.on('dispose', () => embeddings.close())
    registerRetrievalModels(ctx, embeddings)
    ctx.set('materials', materials)
    registerMaterialLibrary(ctx, materials)
    registerMaterialCreationReceipts(ctx)
    registerSavedMessageMaterials(ctx)
    const path = '/api/materials',
      doc = path + '/:doc',
      version = doc + '/versions/:version',
      team = '/api/teams/:team/materials'
    ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        q = url.searchParams.get('q')?.trim() ?? ''
      if (q.length > 240 || q.includes('\0')) throw new HttpError(422, 'invalid_material_query')
      return materials.list(owner, materialPageCursor(url), q)
    })
    ctx.http.route(ctx, 'POST', path, async ({ request, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = createMaterial.safeParse(await jsonBody(request, materialRequestBytes))
      if (!input.success) throw new HttpError(422, 'invalid_material')
      return materials.write(owner, null, input.data)
    })
    ctx.http.route(ctx, 'POST', doc + '/versions', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = reviseMaterial.safeParse(await jsonBody(request, materialRequestBytes))
      if (!input.success) throw new HttpError(422, 'invalid_material')
      return materials.write(owner, params.doc!, input.data)
    })
    ctx.http.route(ctx, 'GET', doc + '/versions', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        before = url.searchParams.get('before')
      return ctx.database.transaction((c) =>
        materials.history(c, owner, params.doc!, before === null ? null : versionNumber(before)),
      )
    })
    ctx.http.route(ctx, 'GET', version, async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      return ctx.database.transaction(async (c) => {
        await materials.document(c, owner, params.doc!)
        const row = await materials.version(c, params.doc!, versionNumber(params.version!))
        if (row.teamId) throw new HttpError(404, 'original_material_not_found')
        return materials.content(row)
      })
    })
    ctx.http.route(ctx, 'PUT', version + '/distribution', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = materialDistribution.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_material_distribution')
      return ctx.database.transaction((c) =>
        materials.distribution(c, owner, params.doc!, versionNumber(params.version!), input.data),
      )
    })
    ctx.http.route(ctx, 'GET', team, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) =>
        teamMaterials(
          c,
          owner,
          params.team!,
          materialPageCursor(url),
          url.searchParams.get('asEmployee'),
        ),
      )
    })
    ctx.http.route(
      ctx,
      'PUT',
      team + '/:doc/search-enrollment',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url)
        const input = materialSearchEnrollment.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(422, 'invalid_material_search_enrollment')
        return ctx.database.transaction((c) =>
          enrollEmployeeMaterial(c, owner, materials, params.team!, params.doc!, input.data),
        )
      },
    )
    ctx.http.route(ctx, 'PUT', team + '/:doc/search-status', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      const input = changeMaterialSearch.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_material_search_enrollment')
      return ctx.database.transaction((c) =>
        setMaterialSearch(c, owner, materials, params.team!, params.doc!, input.data),
      )
    })
    ctx.http.route(ctx, 'GET', team + '/search-status', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) =>
        teamMaterialIndex(
          c,
          owner,
          params.team!,
          materialPageCursor(url),
          url.searchParams.get('asEmployee'),
        ),
      )
    })
    ctx.http.route(
      ctx,
      'PUT',
      team + '/:doc/versions/:version/search-index',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url)
        const input = materialIndexRebuild.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(422, 'invalid_material_search_index')
        return ctx.database.transaction((c) =>
          rebuildMaterialIndex(
            c,
            materials,
            owner,
            params.team!,
            params.doc!,
            versionNumber(params.version!),
            input.data.digest,
          ),
        )
      },
    )
    ctx.http.route(ctx, 'GET', team + '/search', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) =>
        searchTeamMaterials(
          c,
          owner,
          params.team!,
          url.searchParams.get('q')?.trim() ?? '',
          materialPageCursor(url),
          url.searchParams.get('asEmployee'),
          null,
          100,
          url.searchParams.get('mode') === 'keyword' ? undefined : embeddings,
        ),
      )
    })
    ctx.http.route(
      ctx,
      'GET',
      team + '/:doc/versions/:version/excerpt',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        const range = readMaterialExcerptRange(url.searchParams.get('passage'))
        const digest = url.searchParams.get('digest')
        if (!range || !digest || !/^[a-f0-9]{64}$/.test(digest))
          throw new HttpError(422, 'invalid_material_excerpt')
        return ctx.database.transaction((c) =>
          readSearchExcerpt(
            c,
            materials,
            owner,
            params.team!,
            url.searchParams.get('asEmployee'),
            params.doc!,
            versionNumber(params.version!),
            digest,
            range,
          ),
        )
      },
    )
    ctx.http.route(ctx, 'PUT', doc + '/head', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = adoptPackageMaterial.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_material_edition')
      return ctx.database.transaction((c) =>
        adoptPackageEdition(
          c,
          owner,
          materials,
          params.doc!,
          input.data.expectedHead,
          input.data.version,
        ),
      )
    })
    ctx.http.route(ctx, 'GET', doc + '/teams', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      return ctx.database.transaction(async (c) => ({
        items: await materialEditTargets(c, owner, materials, params.doc!),
      }))
    })
    ctx.http.route(ctx, 'GET', team + '/:doc/edition', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      return ctx.database.transaction((c) =>
        teamEditionState(c, owner, materials, params.team!, params.doc!),
      )
    })
    ctx.http.route(ctx, 'GET', team + '/:doc/current', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      return ctx.database.transaction((c) =>
        teamEditionBody(c, owner, materials, params.team!, params.doc!),
      )
    })
    ctx.http.route(ctx, 'POST', team + '/:doc/versions', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = reviseMaterial.safeParse(await jsonBody(request, materialRequestBytes))
      if (!input.success) throw new HttpError(422, 'invalid_material')
      return materials.write(owner, params.doc!, input.data, {
        team: params.team!,
        authorize: async (c) => {
          await teamEditionState(c, owner, materials, params.team!, params.doc!)
        },
      })
    })
    ctx.http.route(ctx, 'PUT', team + '/:doc/edition', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = resolveMaterialEdit.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_material_resolution')
      return ctx.database.transaction((c) =>
        resolveTeamEdition(c, owner, materials, params.team!, params.doc!, input.data),
      )
    })
    ctx.http.route(ctx, 'GET', team + '/:doc/employees', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      return ctx.database.transaction(async (c) => ({
        items: await materialGrants(c, owner, params.team!, params.doc!),
      }))
    })
    ctx.http.route(
      ctx,
      'PUT',
      team + '/:doc/employees/:person',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.requireOwnerView(request, url),
          input = employeeMaterialGrant.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(422, 'invalid_material_grant')
        return ctx.database.transaction((c) =>
          changeMaterialGrant(c, owner, params.team!, params.doc!, params.person!, input.data),
        )
      },
    )
    ctx.http.route(ctx, 'GET', team + '/:doc/use', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      return ctx.database.transaction((c) =>
        teamUse(c, owner, materials, params.doc!, params.team!),
      )
    })
    ctx.http.route(ctx, 'PUT', team + '/:doc/use', async ({ request, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url),
        input = materialTeamUse.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_material_team_use')
      return ctx.database.transaction((c) =>
        teamUse(c, owner, materials, params.doc!, params.team!, input.data),
      )
    })
    ctx.http.route(
      ctx,
      'GET',
      team + '/:doc/versions/:version',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        return ctx.database.transaction(async (c) =>
          materials.content(
            await teamMaterialVersion(
              materials,
              c,
              owner,
              params.team!,
              params.doc!,
              versionNumber(params.version!),
              url.searchParams.get('asEmployee'),
            ),
          ),
        )
      },
    )
  },
}

export {
  executionMaterialReferences,
  projectShareDigest,
  readableProjectShare,
} from './project-use.ts'
export { readEmployeeMaterial, type IssuedMaterialPassage } from './read-tool.ts'
export { readMaterialExcerpts } from './retrieval.ts'
