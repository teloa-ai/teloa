import test from 'node:test'
import assert from 'node:assert/strict'
import {readTeamConfigurationComposition,readTeamConfigurationRevision,teamConfigurationSummary,readTeamConfigurationHistory,type TeamConfigurationComposition} from '../src/team-configuration.ts'
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
function fixture():Extract<TeamConfigurationComposition,{format:'teloa.team-configuration/v5'}>{
 const kinds=['data-source','execution-tool','mcp','plugin'] as const,pack={loadId:id(1),contentId:id(2),contentHash:'a'.repeat(64),templateId:'resources',templateVersion:'1.0.0',mappingHash:'b'.repeat(64),items:kinds.map((kind,index)=>({localId:kind,instanceId:id(index+10),kind,version:'1.0.0',required:false,skipped:false,carriedFrom:null})),relations:[],entrypoints:[]}
 const base=(index:number)=>({loadId:pack.loadId,itemInstanceId:pack.items[index]!.instanceId,instanceId:id(index+20),source:{loadId:pack.loadId,itemInstanceId:pack.items[index]!.instanceId,itemLocalId:pack.items[index]!.localId,contentId:pack.contentId,contentHash:pack.contentHash,itemVersion:'1.0.0'}})
 return {format:'teloa.team-configuration/v5',packages:[pack],skills:[],businessConfiguration:null,employees:[],knowledge:{resources:[],packages:[],employees:[]},applications:{connections:[],employees:[]},packageInstances:[
  {...base(0),kind:'data-source',binding:{sourceId:'security-alert-http',scopes:['SOC'],definitionHash:'c'.repeat(64)}},
  {...base(1),kind:'execution-tool',binding:{adapterId:'security-action-http',tools:['security.endpoint.isolate'],definitionHash:'d'.repeat(64)}},
  {...base(2),kind:'mcp',binding:{serverName:'logs',tools:[{raw:'search',fullName:'mcp__logs__search'}],definitionHash:'e'.repeat(64)}},
  {...base(3),kind:'plugin',definition:{format:'teloa.plugin/v1',registry:'npm',packageName:'example-plugin',version:'2.0.0'},definitionHash:'f'.repeat(64),installationId:id(30)},
 ]}
}
test('v5保存四类真实实例及原始来源，旧v4不追认实例覆盖范围',()=>{
 const value=fixture(),expected=readTeamConfigurationComposition(value);value.packageInstances.reverse();assert.deepEqual(readTeamConfigurationComposition(value),expected)
 const {packageInstances:_,...base}=fixture(),older={ownerId:'owner',scope:'SOC',version:1,parentHash:null,snapshot:{...base,format:'teloa.team-configuration/v4'},snapshotHash:'a'.repeat(64),change:{kind:'package-load',requestId:id(40)},hash:'b'.repeat(64),createdAt:'2026-11-08T00:00:00.000Z'}
 const previous=teamConfigurationSummary(readTeamConfigurationRevision(older)),next=teamConfigurationSummary(readTeamConfigurationRevision({...older,version:2,parentHash:older.hash,snapshot:value,change:{kind:'package-instance-adoption',requestId:id(41)},hash:'c'.repeat(64)}))
 assert.equal(next.packageInstances,4);assert.equal(next.coverage.at(-1),'package-instances');assert.ok(!('packageInstances' in previous));assert.equal(previous.coverage.at(-1),'application-connections')
 assert.deepEqual(readTeamConfigurationHistory({items:[next,previous],nextBefore:null}).items,[next,previous])
 assert.throws(()=>readTeamConfigurationHistory({items:[{...next,packageInstances:undefined},previous],nextBefore:null}))
 assert.throws(()=>readTeamConfigurationComposition({...base,format:'teloa.team-configuration/v5'}))
})
test('沿用实例保持旧来源版本；待接入实例没有伪造的授权或探测结果',()=>{
 const value=fixture(),instance=value.packageInstances[0]!,item=value.packages[0]!.items[0]!
 item.carriedFrom=item.instanceId;item.instanceId=id(90);item.version='2.0.0';item.localId='new-source';instance.itemInstanceId=item.instanceId;instance.source.loadId=id(91);instance.source.contentId=id(92)
 const parsed=readTeamConfigurationComposition(value);assert.equal(parsed.format,'teloa.team-configuration/v5');if(parsed.format!=='teloa.team-configuration/v5')throw Error('missing instances')
 assert.equal(parsed.packageInstances.find(row=>row.kind==='data-source')!.source.itemVersion,'1.0.0');assert.equal(parsed.packages[0]!.items.find(row=>row.localId==='new-source')!.version,'2.0.0')
 for(const current of value.packageInstances)if(current.kind!=='plugin')current.binding=null
 const plugin=value.packageInstances.find(row=>row.kind==='plugin')!;plugin.installationId=null
 const pending=readTeamConfigurationComposition(value);if(pending.format!=='teloa.team-configuration/v5')throw Error('missing instances');assert.ok(pending.packageInstances.every(row=>row.kind==='plugin'?row.installationId===null:row.binding===null))
})
test('实例必须闭合到真实包项，拒绝错误来源、外域工具名与运行状态',()=>{
 for(const mutate of [
  (v:ReturnType<typeof fixture>)=>v.packageInstances[0]!.loadId=id(99),
  (v:ReturnType<typeof fixture>)=>v.packageInstances[0]!.source.loadId=id(99),
  (v:ReturnType<typeof fixture>)=>v.packageInstances[0]!.source.contentHash='0'.repeat(64),
  (v:ReturnType<typeof fixture>)=>v.packageInstances[0]!.source.itemVersion='2.0.0',
  (v:ReturnType<typeof fixture>)=>v.packages[0]!.items[0]!.skipped=true,
  (v:ReturnType<typeof fixture>)=>v.packageInstances.push(v.packageInstances[0]!),
  (v:ReturnType<typeof fixture>)=>Object.assign(v.packageInstances[0]!,{state:'active'}),
  (v:ReturnType<typeof fixture>)=>Object.assign(v.packageInstances[0]!,{revision:1}),
  (v:ReturnType<typeof fixture>)=>Object.assign(v.packageInstances[0]!,{synchronizationCursor:'old-cursor'}),
  (v:ReturnType<typeof fixture>)=>{const row=v.packageInstances[0]!;if(row.kind==='data-source')Object.assign(row.binding!,{probedAt:'2026-11-08T00:00:00.000Z'})},
  (v:ReturnType<typeof fixture>)=>{const row=v.packageInstances[2]!;if(row.kind==='mcp')row.binding!.tools[0]!.fullName='mcp__other__search'},
  (v:ReturnType<typeof fixture>)=>{const row=v.packageInstances[3]!;if(row.kind==='plugin')Object.assign(row.definition,{permissions:['*']})},
 ]){const value=fixture();mutate(value);assert.throws(()=>readTeamConfigurationComposition(value))}
})
