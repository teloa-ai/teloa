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

export async function repeatWhileSourceIsChanging(ctx, original, request, listChoices) {
  let response
  let pending, listing
  try {
    await ctx.database.transaction(async (source) => {
      // Take the locks in the same order as an in-flight task before starting the competing readers.
      const task = await source.query('SELECT id FROM work_tasks WHERE id=$1 FOR NO KEY UPDATE', [
        original.taskId,
      ])
      assert.equal(task.rowCount, 1)
      const locked = await source.query(
        'SELECT id FROM business_record_index WHERE id=$1 FOR UPDATE',
        [original.source.recordId],
      )
      assert.equal(locked.rowCount, 1)
      // Another viewer can check available actions while the source is changing.
      listing = listChoices()
      await until(
        () => waitsFor(ctx.database, source, 'SELECT r.id FROM business_record_index'),
        Boolean,
        'another view waits to read current action eligibility',
        10000,
      )
      pending = request().then((result) => {
        response = result
      })
      await until(
        () => response,
        Boolean,
        'the duplicate request receives its decision while the source is locked',
        10000,
      )
    })
  } finally {
    await Promise.all([pending, listing])
  }
  return response
}
