import test from 'node:test'
import assert from 'node:assert/strict'
import {readTeamConfigurationComposition,readTeamConfigurationRevision,teamConfigurationSummary,readTeamConfigurationHistory,type TeamConfigurationComposition} from '../src/team-configuration.ts'
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
function fixture():Extract<TeamConfigurationComposition,{format:'teloa.team-configuration/v6'}>{return {
 format:'teloa.team-configuration/v6',packages:[],skills:[],businessConfiguration:null,employees:[],knowledge:{resources:[],packages:[],employees:[]},applications:{connections:[],employees:[]},packageInstances:[],plans:[{
  planId:id(1),fields:{title:'每日核对',goal:'生成简报',scope:'SOC',roleId:id(2),dataScope:'明确资料',delivery:'简报',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'},notificationPolicy:'attention',groupId:null,completion:{kind:'verified',verifier:'material-version-summary',verifierVersion:1}},source:{kind:'manual'},work:null,packageSource:null,
 }],
}}
const revision=(snapshot:unknown)=>({ownerId:'owner',scope:'SOC',version:1,parentHash:null,snapshot,snapshotHash:'a'.repeat(64),change:{kind:'plan-create',requestId:id(9)},hash:'b'.repeat(64),createdAt:'2026-11-08T00:00:00.000Z'})
test('v6区分自动化配置覆盖范围，旧v5仍按原字段校验',()=>{
 const value=fixture(),parsed=readTeamConfigurationRevision(revision(value)),summary=teamConfigurationSummary(parsed)
 assert.equal(summary.plans,1);assert.equal(summary.coverage.at(-1),'automation-definitions');assert.deepEqual(readTeamConfigurationHistory({items:[summary],nextBefore:null}).items,[summary])
 const {plans:_,...old}=value,previous=teamConfigurationSummary(readTeamConfigurationRevision(revision({...old,format:'teloa.team-configuration/v5'})))
 assert.equal(previous.coverage.at(-1),'package-instances');assert.ok(!('plans'in previous));assert.throws(()=>readTeamConfigurationComposition({...old,format:'teloa.team-configuration/v6'}))
 value.plans.push({...value.plans[0]!,planId:id(3)});const sorted=readTeamConfigurationComposition(value);value.plans.reverse();assert.deepEqual(readTeamConfigurationComposition(value),sorted)
})
test('配置拒绝授权、控制身份、执行状态、错误范围与伪造来源',()=>{
 for(const mutate of [
  (v:ReturnType<typeof fixture>)=>Object.assign(v.plans[0]!,{state:'active'}),
  (v:ReturnType<typeof fixture>)=>Object.assign(v.plans[0]!.fields,{roleVersion:3}),
  (v:ReturnType<typeof fixture>)=>Object.assign(v.plans[0]!.fields.completion,{authorizationVersion:2}),
  (v:ReturnType<typeof fixture>)=>v.plans[0]!.fields.scope='AppSec',
  (v:ReturnType<typeof fixture>)=>v.plans[0]!.source={kind:'system-digest',roleId:id(3)},
  (v:ReturnType<typeof fixture>)=>v.plans[0]!.packageSource={loadId:id(4),itemInstanceId:id(5),snapshotDigest:'a'.repeat(64)},
  (v:ReturnType<typeof fixture>)=>v.plans.push(v.plans[0]!),
 ]){const value=fixture();mutate(value);assert.throws(()=>readTeamConfigurationRevision(revision(value)))}
})
test('长期配置保留触发条件与额度策略，拒绝不匹配日程和已消耗用量',()=>{
 const value=fixture(),plan=value.plans[0]!
 plan.work={triggers:[{kind:'schedule',schedule:plan.fields.trigger}],budget:{maxGoalRounds:32,maxTokens:2000,maxElapsedMs:600000,maxConcurrent:1,maxRetries:3,stagnationRounds:3,money:null},overlap:'forbid',missed:'coalesce',safeRecovery:false}
 assert.deepEqual(readTeamConfigurationComposition(value),value)
 for(const patch of [{authorization:{kind:'owner'}},{definitionControlId:id(6)},{budgetAccountId:id(7)},{consumedTokens:23}])assert.throws(()=>readTeamConfigurationComposition({...value,plans:[{...plan,work:{...plan.work,...patch}}]}))
 plan.work.triggers=[{kind:'schedule',schedule:{...plan.fields.trigger,time:'10:00'}}];assert.throws(()=>readTeamConfigurationComposition(value))
 plan.work=null;plan.fields.notificationPolicy=null;assert.deepEqual(readTeamConfigurationComposition(value),value,'历史缺省通知策略保持缺省')
})
