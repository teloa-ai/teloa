import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

// Only the first attempt to hand one approved input to the employee rolls back.
// The sequence and the caller's model counter survive independently of that transaction.
export async function rollBackFirstInput(pool) {
  await pool.query(`CREATE SEQUENCE input_admission_attempt;
    CREATE FUNCTION interrupt_input_admission() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF nextval('input_admission_attempt') = 1 THEN
        RAISE EXCEPTION 'synthetic admission rollback' USING ERRCODE='40P01';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER interrupt_input BEFORE UPDATE OF issued_at ON work_turns
    FOR EACH ROW WHEN (OLD.issued_at IS NULL AND NEW.issued_at IS NOT NULL)
    EXECUTE FUNCTION interrupt_input_admission();`)
}

export async function readPendingApprovalWhileLocked(database, id, read) {
  let opened
  try {
    await database.transaction(async (writer) => {
      await writer.query('SELECT id FROM work_approvals WHERE id=$1 FOR UPDATE', [id])
      opened = read()
      const result = await Promise.race([opened, delay(8000, null, { ref: false })])
      assert.ok(
        result,
        'an ordinary approval detail read waited for another transaction to release the decision',
      )
      assert.equal(result.eligible, true)
    })
  } finally {
    if (opened) await opened
  }
}
