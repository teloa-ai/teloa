import assert from 'node:assert/strict'
import { until } from '../compose-project.mjs'

async function waitsFor(db, holder, queryPrefix) {
  const waiting = await db.pool.query(
    'SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)) AND starts_with(query,$2)',
    [holder.processID, queryPrefix],
  )
  return waiting.rowCount > 0
}

export async function proposeWhilePlanRevisits({
  ctx,
  owner,
  team,
  task,
  input,
  revisit,
  expectedPath,
}) {
  let submitted
  let dispatch
  try {
    submitted = await ctx.database.transaction(async (caller) => {
      const work = await ctx.workDeliveries.task(caller, owner, team, task, null, true)
      dispatch = revisit()
      await until(
        () => waitsFor(ctx.database, caller, 'SELECT a.task_id AS'),
        Boolean,
        'plan selecting the same task',
        10000,
      )
      return ctx.workActions.propose(caller, owner, work, input, {
        kind: 'owner',
        id: owner.userId,
      })
    })
  } finally {
    if (dispatch) assert.equal(await dispatch, expectedPath)
  }
  return submitted
}

export async function repeatWhileSourceIsChanging(ctx, original, request) {
  let response
  let pending
  try {
    await ctx.database.transaction(async (source) => {
      const locked = await source.query(
        'SELECT id FROM business_record_index WHERE id=$1 FOR UPDATE',
        [original.source.recordId],
      )
      assert.equal(locked.rowCount, 1)
      pending = request().then((result) => {
        response = result
      })
      await until(
        async () =>
          response ||
          (await waitsFor(ctx.database, source, 'SELECT r.id FROM business_record_index')),
        Boolean,
        'repeated request receives a decision',
        10000,
      )
      assert.ok(
        response,
        'a recorded effect must be reported while the source row is being updated',
      )
    })
  } finally {
    await pending
  }
  return response
}
