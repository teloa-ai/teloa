import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,type IndustrySkillUpgradePreview} from '@teloa/contract'
import {industryUpgradePlanBlockers} from '../src/work/industry-upgrade-plans.ts'
import {industryUpgradeRunBlockers} from '../src/work/industry-upgrade-runs.ts'
import type {IndustryLoadRecord} from '../src/work/industry-loads.ts'
import {readUnloadBlockers} from '../../client/ui-workbench/src/client/industry-load-api.ts'

for(const kind of ['plan-occurrence','task-run'] as const)test('大量 '+kind+' 阻塞仍能在客户端列出可处理的原工作',async()=>{
 const rows=Array.from({length:150},()=>({id:randomUUID(),state:'submission_unknown'})).sort((a,b)=>a.id.localeCompare(b.id))
 const db={query:async()=>({rows})} as unknown as PoolClient,owner='local:owner',loadId=randomUUID()
 const blocked=kind==='plan-occurrence'
  ?await industryUpgradePlanBlockers(db,owner,loadId,new Set(['teloa_plan_occurrences','teloa_plans','teloa_industry_plan_sources','teloa_tasks']))
  :await industryUpgradeRunBlockers(db,owner,{id:loadId,items:[]} as unknown as IndustryLoadRecord,[],new Set(['teloa_task_runs']),{resources:{},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'},{items:[]} as unknown as IndustrySkillUpgradePreview)
 const visible=readUnloadBlockers(new WorkError('teloa/conflict','请先处理原工作。',{blockers:blocked}))
 assert.equal(visible.length,100);assert.deepEqual(visible.map(item=>item.id),rows.slice(0,100).map(row=>row.id));assert.ok(visible.every(item=>item.kind===kind))
})
