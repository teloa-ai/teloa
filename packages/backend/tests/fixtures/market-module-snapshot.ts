import {createHash} from 'node:crypto'
import {marketCatalogTreeHash} from '@teloa/contract'
import type {OfficialCatalogSnapshot} from '../../src/market/official-catalog.ts'

export function moduleCatalogSnapshot(options:{count?:number;conflict?:boolean;broken?:boolean}={}):OfficialCatalogSnapshot{
 const hash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex'),files:Record<string,string>={},entries:unknown[]=[]
 for(let packageIndex=0;packageIndex<2;packageIndex++){
  const packageId='team-'+packageIndex,entryId='example.'+packageId,count=packageIndex===0?(options.count??105):1
  const resources=Array.from({length:count},(_,index)=>({id:'doc-'+index,identity:{namespace:'example.documents',name:'doc-'+index},kind:'knowledge',title:'工作资料 '+String(index).padStart(3,'0'),version:'1.0.0',required:true,taxonomy:{functions:['unknown-docs'],industries:['security']},source:{kind:'local',path:'docs/'+index+'.md'}}))
  const optional={id:'optional-skill',identity:{namespace:'example.skills',name:'optional-'+packageIndex},kind:'skill',title:'可选方法',version:'1.0.0',required:false,source:{kind:'local',path:'optional/SKILL.md'}}
  const manifest={format:'teloa.business-package/v5',id:packageId,identity:{namespace:'example',name:packageId},purpose:'team',title:'远程团队 '+packageIndex,version:'1.0.0',scope:'soc',domain:'security',description:'工作资料集合',resources:[...resources,optional],relations:[],entrypoints:[]}
  const content:Record<string,string>={'teloa.json':JSON.stringify(manifest),LICENSE:'MIT License',...Object.fromEntries(resources.map(resource=>[resource.source.path,(options.conflict&&packageIndex===1?'另一份内容 ':'参考资料 ')+resource.id]))}
  const bytes=Object.entries(content).map(([path,text])=>({path,bytes:Buffer.from(text)})),artifactFiles=bytes.map(({path,bytes})=>({path,sha256:hash(bytes),size:bytes.length})).sort((a,b)=>a.path.localeCompare(b.path))
  entries.push({format:'teloa.market-catalog-entry/v1',id:entryId,kind:'solution',delivery:'install',version:'1.0.0',upstream:null,taxonomy:{functions:['office-docs'],industries:['general']},solution:{packageId:options.broken&&packageIndex===1?'another-package':packageId,title:{'zh-CN':manifest.title,en:'Remote team '+packageIndex},summary:{'zh-CN':'资料集合',en:'Working materials'},scope:'soc',capabilities:{now:[{'zh-CN':'提供资料',en:'Provide materials'}],needs:[{'zh-CN':'核对内容',en:'Review contents'}],permissions:[{'zh-CN':'单独授权',en:'Separate access configuration'}]}},modifications:[],license:{spdx:'MIT',files:['LICENSE']},compatibility:{status:'content-only',teloa:'>=0.2.0-alpha.6',dsh:'0.1.7-rc.1',conditions:[]},requires:{tools:[],network:false,runtimes:[]},review:{status:'approved',reviewedAt:'2026-11-08',reviewer:'Teloa'},artifact:{files:artifactFiles,treeHash:marketCatalogTreeHash(artifactFiles,hash)}})
  for(const file of bytes)files[entryId+'/1.0.0/'+file.path]=file.bytes.toString('base64')
 }
 const index={format:'teloa.market-catalog/v1',catalogVersion:'test-2026.11.8',entries}
 return {indexSha256:hash(JSON.stringify(index)),index,files}
}
