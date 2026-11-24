import { z } from 'zod'
import { recordChangeCommand } from '../records/record-changes.ts'
import { scopedPublicKey } from './scoped-input.ts'

export const recordChangesCapability = 'scoped-record-changes-v1'
export const signedRecordChange = z.strictObject({
  key: scopedPublicKey,
  call: recordChangeCommand,
})
