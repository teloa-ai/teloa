import {createHash} from 'node:crypto'
import {marketCatalogTreeHash} from '@teloa/contract'
import {moduleCatalogSnapshot} from './market-module-snapshot.ts'
import {catalogEntry,solutionEntry,roleEntry} from '../../../client/ui-workbench/tests/market-catalog-fixture.ts'
import {connectorEntry,navigationSkill} from '../../../client/ui-workbench/tests/market-navigation-fixture.ts'
import {dashboardBody,dashboardManifestV5} from './business-dashboard.ts'
import {marketDefinitionContent} from './market-definition-content.ts'

export const unifiedUpstreamEntry=()=>{const entry=navigationSkill();return {...entry,origin:{...entry.origin,installsLabel:'暂无统计'}}}

/** 旧独立目录、多次公共引用、派生员工和新版包模块同时存在；不改变原远程模块夹具。 */
export function unifiedMarketSnapshot(options:{dashboard?:boolean;definitions?:boolean}={}){
 const snapshot=moduleCatalogSnapshot(),index=structuredClone(snapshot.index) as {entries:any[]},files={...snapshot.files},hash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex')
 const add=(entry:any,contents:Record<string,string>)=>{
  const artifactFiles=Object.entries(contents).map(([path,text])=>{const bytes=Buffer.from(text);files[entry.id+'/'+entry.version+'/'+path]=bytes.toString('base64');return {path,sha256:hash(bytes),size:bytes.length}}).sort((a,b)=>a.path.localeCompare(b.path))
  index.entries.push({...entry,artifact:{files:artifactFiles,treeHash:marketCatalogTreeHash(artifactFiles,hash)}})
 }
 for(let i=0;i<55;i++)add({...catalogEntry(),id:'example.method-'+i,skill:{name:'method-'+i,title:{'zh-CN':'独立方法 '+String(i).padStart(3,'0'),en:'Method '+i},summary:{'zh-CN':'工作方法',en:'Work method'}},license:{spdx:'MIT',files:['LICENSE']}},{'SKILL.md':'---\nname: method-'+i+'\ndescription: Work method\n---\n# Method\n','LICENSE':'MIT License'})
 const role=roleEntry(),manifest={format:'teloa.business-package/v2',id:'mixed-team',title:'混合团队',version:'1.0.0',domain:'general',scope:'test',description:'独立资源与业务包共用资源。',resources:[
  {id:'shared-method',kind:'skill',title:'公共方法',version:'1.0.0',required:true,source:{kind:'public',id:'method-0',version:'1.0.0'}},
  {id:'shared-method-again',kind:'skill',title:'公共方法再引用',version:'1.0.0',required:true,source:{kind:'public',id:'method-0',version:'1.0.0'}},
  {id:'worker',kind:'role',title:'测试岗',version:'1.0.0',required:true,source:{kind:'local',path:'roles/worker.json'}},
 ],relations:[],entrypoints:[]}
 add({...solutionEntry(),id:'example.mixed-team',solution:{...solutionEntry().solution,packageId:manifest.id,scope:manifest.scope},license:{spdx:'MIT',files:['LICENSE']}},{'teloa.json':JSON.stringify(manifest),'roles/worker.json':JSON.stringify(role.role.definition),LICENSE:'MIT License'})
 add({...role,id:'example.worker',role:{...role.role,fromSolution:{packageId:manifest.id,version:'1.0.0',path:'roles/worker.json'}}},{'role.json':JSON.stringify(role.role.definition),LICENSE:'MIT License'})
 add(connectorEntry(),{LICENSE:'MIT License'})
 if(options.dashboard){
  const manifest=dashboardManifestV5('soc')
  const {solution,...entry}=solutionEntry()
  add({...entry,id:'example.soc-dashboard',kind:'dashboard',compatibility:{...entry.compatibility,teloa:'>=0.2.0-alpha.7'},
   dashboard:{...solution,packageId:manifest.id,scope:manifest.scope,title:{'zh-CN':manifest.title,en:'Security dashboard'}},
  },{'teloa.json':JSON.stringify(manifest),'configuration.json':JSON.stringify(dashboardBody('soc')),LICENSE:'Apache-2.0'})
 }
 if(options.definitions){
  const {manifest,contents}=marketDefinitionContent()
  const entry=solutionEntry()
  add({...entry,id:'example.incident-definitions',
   solution:{...entry.solution,packageId:manifest.id,scope:manifest.scope,title:{'zh-CN':manifest.title,en:'Incident definitions'}},
  },contents)
 }
 return {index,files,indexSha256:hash(JSON.stringify(index))}
}
