import {useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {employeeKnowledgeHistoryKey} from '@teloa/contract'
import type {EmployeeKnowledgeContent,EmployeeKnowledgeRevision,EmployeeKnowledgeVersion,WorkResource} from '@teloa/contract'
import {createResourceApi} from '../../src/client/resource-api.js'
import {ResourceKnowledgeDocument} from '../../src/client/ResourceKnowledgeDocument.js'
import {RoleKnowledge} from '../../src/client/RoleKnowledge.js'
import {I18nProvider} from '../../src/client/i18n/provider.js'
import {translateMessage} from '../../src/client/i18n/messages.js'
import {prototypeThemes} from '../../src/brand/prototype-theme.js'
import tokens from '../../src/client/theme-tokens.module.css'
const roleA='10000000-0000-4000-8000-000000000001',roleB='10000000-0000-4000-8000-000000000002',resourceId='20000000-0000-4000-8000-000000000001',at='2026-10-29T00:00:00.000Z',text='# 调查操作手册\n\n核对设备与告警时间，并保留调查依据。\n\n## 处理步骤\n\n1. 阅读告警摘要。\n2. 核对原始日志。\n3. 记录结论与依据。',calls:Array<{endpoint:string;input:any}>=[]
const roles=[{id:roleA,name:'调查员工甲'},{id:roleB,name:'调查员工乙'}]
const hash=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),byte=>byte.toString(16).padStart(2,'0')).join('')
let original:WorkResource,documents:Record<string,EmployeeKnowledgeContent[]>={},mode='success',ready=false
const archives:Record<string,{roleId:string;archivedAt:string;documents:EmployeeKnowledgeContent[]}>=JSON.parse(localStorage.getItem('fixture-archives')??'{}')
const baselines:Record<string,{roleId:string;archivedAt:string;document:EmployeeKnowledgeContent}>=JSON.parse(localStorage.getItem('fixture-baselines')??'{}')
const selections:Record<string,{version:number;revision:number}>=JSON.parse(localStorage.getItem('fixture-selections')??'{}')
const removed=new Set<string>(),pendingImports=new Set<string>(),bindingChanges:string[][]=[]
const receipts:Record<string,EmployeeKnowledgeRevision>=JSON.parse(localStorage.getItem('fixture-receipts')??'{}')
const store=()=>{localStorage.setItem('fixture-documents',JSON.stringify(documents));localStorage.setItem('fixture-receipts',JSON.stringify(receipts));localStorage.setItem('fixture-archives',JSON.stringify(archives));localStorage.setItem('fixture-baselines',JSON.stringify(baselines));localStorage.setItem('fixture-selections',JSON.stringify(selections))}
const initial=async()=>{
 const contentHash=await hash(text)
 original={id:resourceId,ownerId:'self',title:'调查操作手册',sourceId:'industry_fixture',sourceVersion:contentHash,scopeIds:['general'],version:1,status:'active',createdAt:at,updatedAt:at}
 documents=JSON.parse(localStorage.getItem('fixture-documents')??'null')??Object.fromEntries(roles.map(role=>[role.id,[{roleId:role.id,resourceId,documentId:original.sourceId,knowledgeId:null,title:original.title,bodyVersion:1,contentHash,bytes:new TextEncoder().encode(text).byteLength,resource:original,origin:{resourceId,sourceId:original.sourceId,sourceVersion:contentHash},editing:'fork-on-write',indexState:'not-enrolled',markdown:text}]]))
}
const saveVersion=async(roleId:string,markdown:string)=>{
 const rows=documents[roleId]!,prior=rows.at(-1)!,contentHash=await hash(markdown),id=crypto.randomUUID(),knowledgeId=prior.knowledgeId??crypto.randomUUID()
 const next:EmployeeKnowledgeContent={...prior,knowledgeId,bodyVersion:prior.bodyVersion+1,contentHash,bytes:new TextEncoder().encode(markdown).byteLength,editing:'employee-copy',indexState:'pending',resource:{...prior.resource,id,sourceId:'knowledge_'+knowledgeId,sourceVersion:contentHash},markdown}
 if(selections[roleId]){selections[roleId]={version:next.bodyVersion,revision:selections[roleId]!.revision+1};next.selectionRevision=selections[roleId]!.revision;next.editVersion=next.bodyVersion}
 rows.push(next);store();return next
}
const reimport=async(roleId:string)=>{
 const rows=documents[roleId]!,prior=rows.at(-1)!,archiveId=prior.knowledgeId!
 if(archiveId)archives[archiveId]={roleId,archivedAt:new Date().toISOString(),documents:rows.map(row=>({...row,knowledgeId:archiveId,editing:'employee-copy'}))}
 const baseline=rows[0]!;baselines[roleId+':'+baseline.resource.id]={roleId,archivedAt:new Date().toISOString(),document:{...baseline,knowledgeId:null,editing:'fork-on-write'}}
 const markdown='# 新包正文',contentHash=await hash(markdown),sourceId='import_'+crypto.randomUUID(),resource={...original,id:crypto.randomUUID(),sourceId,sourceVersion:contentHash}
 documents[roleId]=[{...prior,bodyVersion:1,knowledgeId:null,editing:'fork-on-write',markdown,contentHash,bytes:new TextEncoder().encode(markdown).byteLength,resource,origin:{resourceId,sourceId,sourceVersion:contentHash}}];store();return archiveId
}
const api=createResourceApi(async(endpoint,input:any)=>{
 calls.push({endpoint,input})
 if(endpoint==='resources/list')return {drafts:[],resources:[original]}
 if(endpoint==='resources/sources')return [{id:original.sourceId,title:original.title,source:'市场模板',version:original.sourceVersion,bytes:new TextEncoder().encode(text).byteLength}]
 if(endpoint==='resources/read-content')return {resource:original,text}
 const rows=documents[input.roleId]??[],selection=selections[input.roleId],head=selection?{...rows.find(row=>row.bodyVersion===selection.version)!,selectionRevision:selection.revision,editVersion:rows.at(-1)!.bodyVersion}:rows.at(-1)!
 if(endpoint==='employee-knowledge/list'){
  if(input.requireReady&&pendingImports.has(input.roleId))throw Object.assign(Error('Import pending'),{code:'teloa/conflict',rejected:true,details:{reason:'employee-knowledge-import-pending'}})
  if(removed.has(input.roleId))return []
  const {markdown:_markdown,...document}=head;return [ready?{...document,indexState:'ready'}:document]
 }
 if(endpoint==='employee-knowledge/read'){const row=input.version?rows.find(row=>row.bodyVersion===input.version):head;return ready&&row?{...row,indexState:'ready'}:row}
 if(endpoint==='employee-knowledge/versions')return rows.map(row=>({version:row.bodyVersion,contentHash:row.contentHash,bytes:row.bytes,resourceId:row.resource.id,createdAt:at} satisfies EmployeeKnowledgeVersion))
 if(endpoint==='employee-knowledge/history'){
  const all=Object.entries(archives).filter(([,archive])=>archive.roleId===input.roleId).sort(([,a],[,b])=>b.archivedAt.localeCompare(a.archivedAt)).flatMap(([archiveId,archive])=>[...archive.documents].reverse().map(row=>({archiveKind:'employee-copy' as const,archiveId,archivedAt:archive.archivedAt,version:row.bodyVersion,contentHash:row.contentHash,bytes:row.bytes,resourceId:row.resource.id,createdAt:at})))
  const originals=Object.values(baselines).filter(row=>row.roleId===input.roleId).map(({archivedAt,document})=>({archiveKind:'package-baseline' as const,archiveId:document.resource.id,archivedAt,version:1,contentHash:document.contentHash,bytes:document.bytes,resourceId:document.resource.id,createdAt:at}))
  const history=[...all,...originals],start=input.cursor?history.findIndex(row=>employeeKnowledgeHistoryKey(row)===input.cursor)+1:0,versions=history.slice(start,start+2),last=versions.at(-1)
  return {roleId:input.roleId,resourceId:input.resourceId,versions,nextCursor:start+2<history.length?employeeKnowledgeHistoryKey(last!):null}
 }
 if(endpoint==='employee-knowledge/readArchive'){
  if(localStorage.getItem('fixture-archive-revoked'))throw Object.assign(Error('Archive withdrawn'),{code:'teloa/resource-withdrawn',rejected:true})
  if(input.archiveKind==='package-baseline'){const row=baselines[input.roleId+':'+input.archiveId];if(!row||input.version!==1)throw Error('Baseline unavailable');return {archiveKind:'package-baseline',archiveId:input.archiveId,archivedAt:row.archivedAt,document:row.document}}
  const archive=archives[input.archiveId],document=archive?.documents.find(row=>row.bodyVersion===input.version)
  if(!archive||archive.roleId!==input.roleId||!document)throw Object.assign(Error('Archive unavailable'),{code:'teloa/not-found',rejected:true})
  return {archiveId:input.archiveId,archivedAt:archive.archivedAt,document}
 }
 if(endpoint==='employee-knowledge/status'){if(mode==='status-conflict')throw Object.assign(Error('Receipt unavailable'),{code:'teloa/version-conflict',rejected:true});return receipts[input.requestId]??null}
 if(endpoint==='employee-knowledge/revise'||endpoint==='employee-knowledge/restore'){
  if(receipts[input.requestId])return receipts[input.requestId]
  if(mode==='offline')throw Error('Connection lost before save')
  if(head?.bodyVersion!==input.expectedBodyVersion||head.contentHash!==input.expectedContentHash)throw Object.assign(Error('Version changed'),{code:'teloa/version-conflict',rejected:true})
  if(selection&&(input.expectedSelectionRevision!==selection.revision||input.expectedEditVersion!==head.editVersion))throw Object.assign(Error('Adoption changed'),{code:'teloa/version-conflict',rejected:true})
  const markdown=endpoint.endsWith('/restore')?(input.archiveKind==='package-baseline'?[baselines[input.roleId+':'+input.archiveId]!.document]:input.archiveId?archives[input.archiveId]!.documents:rows).find(row=>row.bodyVersion===input.restoreVersion)!.markdown:input.markdown,next=await saveVersion(input.roleId,markdown),receipt:EmployeeKnowledgeRevision={requestId:input.requestId,operation:endpoint.endsWith('/restore')?'restore':'revise',forked:head.editing==='fork-on-write',document:next}
  receipts[input.requestId]=receipt;store();if(mode==='lost')throw Error('Connection lost after save');return receipt
 }
 throw Error(endpoint)
},undefined,localStorage)
const snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},i18n={subscribe:()=>()=>{},getSnapshot:()=>snapshot,t:(key:any,params:any)=>translateMessage('zh-CN',key,params)}
function App(){
 const [loaded,setLoaded]=useState(false),[view,setView]=useState<'global'|'role'>('global'),[role,setRole]=useState(roles[0]!),[mounted,setMounted]=useState(true),[editable,setEditable]=useState(false),[ids,setIds]=useState([resourceId]),[editorWidth,setEditorWidth]=useState<number>()
 useEffect(()=>{void initial().then(()=>setLoaded(true))},[])
 Object.assign(window,{fixture:{calls,roles,documents,archives,adopt:(version:number)=>{selections[role.id]={version,revision:(selections[role.id]?.revision??0)+1};store()},reimport:()=>reimport(role.id),revokeArchives:()=>localStorage.setItem('fixture-archive-revoked','true'),bindingChanges,width:setEditorWidth,editable:setEditable,pending:(value:boolean)=>{if(value)pendingImports.add(role.id);else pendingImports.delete(role.id)},removed:(value:boolean)=>{if(value)removed.add(role.id);else removed.delete(role.id)},retitle:(title:string)=>{const document=documents[role.id]!.at(-1)!;document.title=title;document.resource={...document.resource,title}},mode:(value:string)=>{mode=value},bump:()=>saveVersion(role.id,'# 远端更新\n\n新版本正文'),ready:()=>{ready=true},mount:setMounted,role:(id:string)=>{setRole(roles.find(row=>row.id===id)!)},view:setView}})
 return <main className={tokens.tokens} style={{...prototypeThemes.light,minHeight:'100vh',padding:'clamp(12px,3vw,40px)',background:'var(--teloa-background)',color:'var(--teloa-text)'} as any}><div data-editor-host style={{width:editorWidth??'100%',maxWidth:'100%',minWidth:0,margin:'0 auto',padding:editorWidth===432?'24px 28px':0}}>{loaded&&mounted&&(view==='global'?<ResourceKnowledgeDocument api={api} resource={original} employees={roles} beforeLeave={action=>action()} source={undefined} onPublished={()=>{}} onCopy={()=>{}} onWithdraw={()=>{}} onNotice={()=>{}} onError={()=>{}}/>:<RoleKnowledge key={role.id} compact api={api} role={role} ids={ids} scopes={['general']} {...(editable?{change:(value:string[])=>{bindingChanges.push(value);setIds(value)}}:{})}/>)}</div></main>
}
createRoot(document.getElementById('root')!).render(<I18nProvider runtime={i18n as any}><App/></I18nProvider>)
