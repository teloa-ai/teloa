import {WorkError,readMarketLibraryTarget,readMarketLibraryInstall,readMarketLibraryInstallRequest,readMarketLibraryInspection,readMarketLibraryInstallReceipt,readMarketLibraryPage,readMarketLibraryList,type MarketLibraryInspection,type MarketLibraryEntry,type MarketLibraryInstallTarget,type MarketLibraryInstallRequest,type MarketLibraryInstallReceipt,type MarketLibraryPage} from '@teloa/contract'
import {readMarketLibraryTeamSelection,readMarketKnowledgePreparationReceipt,readMarketTeamAdoptionReceipt,readMarketTeamResourceConfirmation,readMarketTeamResourcePreview,readMarketTeamResourceSelection,type MarketEmployeeTemplateChoice,type MarketTeamResourceConfirmation} from '@teloa/contract'

type Target={contentId:string;contentHash:string}
type Journal={read:()=>string|null;write:(value:string)=>void;clear:()=>void}
export type MarketLibraryState={value?:MarketLibraryInspection;loading:boolean;error?:unknown}
type LibraryAdoptions=Pick<MarketLibraryPage,'configurationAdoptions'|'moduleAdoptions'>
export type MarketLibraryCollection=LibraryAdoptions&{items?:readonly MarketLibraryEntry[];adoptionRevision:number;loading:boolean;error?:unknown}
const empty:MarketLibraryState={loading:false}
const invalid=()=>new WorkError('teloa/invalid-host-response','资源库返回内容与原安装请求不一致。')
/** 按固定内容缓存，合并并发读取；失败保留旧值，迟到读取不能撤销已确认安装事实。 */
export function createMarketLibraryApi(call:(endpoint:string,payload:unknown)=>Promise<unknown>,journal?:Journal,newId=()=>crypto.randomUUID(),knowledgeJournal?:Journal,employeeJournal?:Journal,teamResourceJournal?:Journal){
 // 当前入口只追加不可变安装事实；后续卸载/撤回必须引入状态修订，不能复用此单调合并规则。
 const cache=new Map<string,MarketLibraryState>(),inflight=new Map<string,Promise<MarketLibraryInspection>>(),installed=new Map<string,MarketLibraryEntry>(),listeners=new Set<()=>void>()
 let collection:MarketLibraryCollection={loading:false,adoptionRevision:0},collectionFlight:Promise<readonly MarketLibraryEntry[]>|undefined
 let collectionRevision=-1,flightRevision=-1
 let status:{saving:boolean;pending?:MarketLibraryInstallRequest;error?:unknown}={saving:false},recoveryError:unknown,storedInstall:string|null=null
 try{
  storedInstall=journal?.read()??null
  if(storedInstall!==null)status={saving:false,pending:readMarketLibraryInstallRequest(JSON.parse(storedInstall))}
 }catch(error){recoveryError=error;status={saving:false,error}}
 const key=(target:Target)=>target.contentId.toLowerCase()+':'+target.contentHash,emit=()=>{for(const listener of listeners)listener()}
 const project=(value:MarketLibraryInspection):MarketLibraryInspection=>({...value,items:value.items.map(row=>({...row,installed:installed.get(row.resourceKey)??row.installed}))})
 const accept=(target:Target,value:MarketLibraryInspection)=>{
  if(value.contentId!==target.contentId||value.contentHash!==target.contentHash)throw invalid()
  for(const row of value.items)if(row.installed)installed.set(row.resourceKey,row.installed)
  if(collection.items)collection={...collection,items:mergeCollection(collection.items)}
  const result=project(value);cache.set(key(target),{value:result,loading:false});emit();return result
 }
 const refresh=(input:Target,force=false):Promise<MarketLibraryInspection>=>{
  const target=readMarketLibraryTarget(input),id=key(target),prior=inflight.get(id)
  if(prior)return prior
  const previous=cache.get(id)
  if(!force&&previous?.value&&!previous.error)return Promise.resolve(previous.value)
  cache.set(id,{...previous,loading:true,error:undefined});emit()
  const promise=Promise.resolve().then(()=>call('market-library/inspect',target)).then(readMarketLibraryInspection).then(value=>accept(target,value)).catch(error=>{cache.set(id,{...cache.get(id),loading:false,error});emit();throw error}).finally(()=>inflight.delete(id))
  inflight.set(id,promise);return promise
 }
 const apply=(request:MarketLibraryInstallRequest,result:MarketLibraryInstallReceipt)=>{
  const batch='targets'in request,targets=batch?request.targets:[request],results='targets'in result?result.targets:[result]
  if(result.requestId!==request.requestId||batch!==('targets'in result)||results.length!==targets.length)throw invalid()
  for(const [index,target] of targets.entries()){
   const found=results[index]!
   if(found.contentId!==target.contentId||found.contentHash!==target.contentHash||
    JSON.stringify(found.resources.map(row=>row.localId).sort())!==JSON.stringify(target.resourceIds))throw invalid()
   const source=cache.get(key(target))?.value
   for(const row of found.resources){
    const candidate=source?.items.find(item=>item.localId===row.localId)
    if(candidate&&candidate.resourceKey!==row.entry.resourceKey)throw invalid()
   }
  }
  for(const target of results)for(const row of target.resources)installed.set(row.entry.resourceKey,row.entry)
  for(const [id,state] of cache)if(state.value)cache.set(id,{...state,value:project(state.value)})
  if(collection.items)collection={...collection,items:mergeCollection(collection.items)}
  emit()
 }
 const mergeCollection=(rows:readonly MarketLibraryEntry[])=>[...new Map([...rows,...installed.values()].map(row=>[row.id,row])).values()].sort((a,b)=>b.installedAt.localeCompare(a.installedAt)||b.id.localeCompare(a.id))
 const refreshCollection=(force=false):Promise<readonly MarketLibraryEntry[]>=>{
  const {adoptionRevision}=collection
  if(collectionFlight)return flightRevision===adoptionRevision?collectionFlight:collectionFlight.then(()=>refreshCollection(force),()=>refreshCollection(force))
  if(!force&&collection.items&&!collection.error&&collectionRevision===adoptionRevision)return Promise.resolve(collection.items)
  const cached=!force&&!collection.error?collection.items:undefined
  const revision=flightRevision=adoptionRevision
  collection={...collection,loading:true,error:undefined};emit()
  collectionFlight=Promise.resolve().then(async()=>{
   let rows:MarketLibraryEntry[]=[]
   const ids=new Set<string>(),cursors=new Set<string>()
   let cursor:string|undefined,total:number|undefined,adoptions:LibraryAdoptions={}
   do{
    const page=readMarketLibraryPage(await call('market-library/list',readMarketLibraryList({limit:!cursor&&cached?1:100,...(cursor?{cursor}:{})})))
    if(total!==undefined&&page.total!==total)throw new WorkError('teloa/conflict','资源库在读取期间发生变化，请刷新列表。')
    total=page.total
    if(!cursor){
     const {configurationAdoptions,moduleAdoptions}=page
     adoptions={...(configurationAdoptions?{configurationAdoptions}:{}),...(moduleAdoptions?{moduleAdoptions}:{})}
     // 安装记录只追加。总数和首条一致时，采用变更只需读取首屏附带的使用方摘要。
     if(cached&&total===cached.length&&page.items.length===Math.min(total,1)&&page.items[0]?.id===cached[0]?.id){
      rows=cached.slice();break
     }
    }
    for(const row of page.items){if(ids.has(row.id))throw invalid();ids.add(row.id);rows.push(row)}
    if(page.nextCursor){if(!page.items.length||cursors.has(page.nextCursor))throw invalid();cursors.add(page.nextCursor)}
    cursor=page.nextCursor??undefined
   }while(cursor)
   if(rows.length!==total)throw invalid()
   for(const row of rows)installed.set(row.resourceKey,row)
   const result=mergeCollection(rows)
   collectionRevision=revision
   collection={items:result,loading:false,adoptionRevision:collection.adoptionRevision,...adoptions}
   emit();return result
  }).catch(error=>{collection={...collection,loading:false,error};emit();throw error}).finally(()=>{collectionFlight=undefined})
  return collectionFlight
 }
 const assertInstallJournal=()=>{
  if(journal&&journal.read()!==storedInstall)throw new WorkError('teloa/conflict','另一页面已更改安装请求，请重新打开市场核对。')
 }
 const clearInstallJournal=()=>{
  if(!journal)return
  assertInstallJournal();journal.clear()
  if(journal.read()!==null)throw new WorkError('teloa/recovery-clear-failed','安装请求尚未清除。')
  storedInstall=null
 }
 const save=async(request:MarketLibraryInstallRequest)=>{
  if(status.saving)throw new WorkError('teloa/conflict','模块正在安装。')
  assertInstallJournal()
  status={saving:true,pending:request};emit()
  try{
   const result=readMarketLibraryInstallReceipt(await call('market-library/install',request));apply(request,result)
   clearInstallJournal();status={saving:false};emit();return result
  }catch(error){
   // 宿主可能在数据库提交后发现连接已失效，保留原请求供本人重新核对。
   const uncertain=error&&typeof error==='object'&&'details'in error&&error.details&&typeof error.details==='object'&&'reason'in error.details&&error.details.reason==='market-install-result-unconfirmed'
   const rejected=!uncertain&&error&&typeof error==='object'&&'rejected' in error&&error.rejected===true&&'code' in error&&['teloa/invalid-input','teloa/forbidden','teloa/conflict','teloa/source-unavailable'].includes(String(error.code))
   if(rejected){try{clearInstallJournal()}catch{/* 保留原请求，下一次仍可按固定回执核对。 */status={saving:false,pending:request,error};emit();throw error}}
   status={saving:false,...(rejected?{}:{pending:request}),error};emit();throw error
  }
 }
 const beginInstall=(request:MarketLibraryInstallRequest)=>{
  if(recoveryError)throw recoveryError
  if(status.pending)throw new WorkError('teloa/conflict','上次安装结果尚未核对，请重试原请求。')
  if(journal){
   assertInstallJournal()
   const fixed=JSON.stringify(request)
   journal.write(fixed)
   if(journal.read()!==fixed)throw new WorkError('teloa/recovery-write-failed','安装请求尚未可靠保存。')
   storedInstall=fixed
  }
  return save(request)
 }
 const invalidateAdoptions=()=>{collection={...collection,adoptionRevision:collection.adoptionRevision+1};emit()}
 function teamSelection<Receipt extends {requestId:string;scope:string;items:{entryId:string}[]}>(
  endpoint:string,storage:Journal|undefined,readReceipt:(input:unknown)=>Receipt,rejections:readonly string[],changed?:()=>void,
  readRequest:(input:unknown)=>MarketTeamResourceConfirmation=readMarketLibraryTeamSelection,
 ){
  let state:{saving:boolean;pending?:MarketTeamResourceConfirmation;error?:unknown}={saving:false},readError:unknown
  const read=()=>{const raw=storage?.read();return raw?readRequest(JSON.parse(raw)):undefined}
  try{const pending=read();if(pending)state={saving:false,pending}}catch(error){readError=error;state={saving:false,error}}
  const assertCurrent=(request:MarketTeamResourceConfirmation)=>{
   const saved=read()
   if(saved&&JSON.stringify(saved)!==JSON.stringify(request))throw new WorkError('teloa/conflict','另一页面已保存待核对的采用请求。')
  }
  const send=async(request:MarketTeamResourceConfirmation)=>{
   if(state.saving)throw new WorkError('teloa/conflict','采用请求正在核对。')
   assertCurrent(request)
   const fixed=JSON.stringify(request)
   storage?.write(fixed)
   if(storage&&storage.read()!==fixed)throw new WorkError('teloa/recovery-write-failed','采用请求尚未可靠保存。')
   state={saving:true,pending:request};emit()
   try{
    const result=readReceipt(await call(endpoint,request))
    if(result.requestId!==request.requestId||result.scope!==request.scope||
     JSON.stringify(result.items.map(item=>item.entryId))!==JSON.stringify(request.entryIds))throw invalid()
    assertCurrent(request)
    storage?.clear()
    state={saving:false};emit();changed?.()
    return result
   }catch(error){
    const uncertain=error&&typeof error==='object'&&'details'in error&&error.details&&typeof error.details==='object'&&'reason'in error.details&&error.details.reason==='market-adoption-result-unconfirmed'
    const rejected=!uncertain&&error&&typeof error==='object'&&'rejected' in error&&error.rejected===true&&'code' in error&&rejections.includes(String(error.code))
    if(rejected){
     try{assertCurrent(request);storage?.clear()}catch{state={saving:false,pending:request,error};emit();throw error}
    }
    state={saving:false,...(rejected?{}:{pending:request}),error};emit();throw error
   }
  }
  return {
   getStatus:()=>state,
   prepare:(scope:string,entryIds:string[],previewHash?:string,employeeChoices?:MarketEmployeeTemplateChoice[])=>{
    if(readError)throw readError
    if(state.pending)throw new WorkError('teloa/conflict','请先核对上次的采用请求。')
    return send(readRequest({scope,entryIds,requestId:newId(),...(previewHash?{previewHash}:{}),...(employeeChoices?.length?{employeeChoices}:{})}))
   },
   retry:()=>{
    if(readError)throw readError
    if(!state.pending)throw new WorkError('teloa/not-found','没有待核对的采用请求。')
    return send(state.pending)
   },
   discard:()=>{
    if(state.saving)throw new WorkError('teloa/conflict','采用请求正在核对。')
    if(!readError){
     if(state.pending)assertCurrent(state.pending)
     else if(read())throw new WorkError('teloa/conflict','另一页面已保存待核对的采用请求。')
    }
    storage?.clear();readError=undefined;state={saving:false};emit()
   },
  }
 }
 const knowledge=teamSelection('market-library/prepare-knowledge',knowledgeJournal,readMarketKnowledgePreparationReceipt,
  ['teloa/invalid-input','teloa/not-found','teloa/source-unavailable','teloa/resource-withdrawn'])
 const adoptionRejections=['teloa/invalid-input','teloa/not-found','teloa/source-unavailable','teloa/forbidden','teloa/conflict']
 const employees=teamSelection('market-library/adopt-employees',employeeJournal,readMarketTeamAdoptionReceipt,[...adoptionRejections,'teloa/version-conflict'],invalidateAdoptions,readMarketTeamResourceConfirmation)
 const teamResources=teamSelection('market-library/adopt-team-resources',teamResourceJournal,readMarketTeamAdoptionReceipt,[...adoptionRejections,'teloa/version-conflict'],invalidateAdoptions,readMarketTeamResourceConfirmation)
 const previewAdoption=(endpoint:string)=>async(scope:string,entryIds:string[])=>{
  const request=readMarketTeamResourceSelection({scope,entryIds})
  const result=readMarketTeamResourcePreview(await call(endpoint,request))
  if(result.scope!==scope||JSON.stringify(result.items.map(item=>item.entryId))!==JSON.stringify(request.entryIds))throw invalid()
  return result
 }
 return {
  subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}},
  getSnapshot:(target:Target)=>cache.get(key(target))??empty,
  getStatus:()=>status,
  getKnowledgeStatus:knowledge.getStatus,
  getCollectionSnapshot:()=>collection,
  invalidateAdoptions,
  refreshCollection,
  refresh,
  install(target:Target,resourceIds:string[]){
   return beginInstall(readMarketLibraryInstall({...target,resourceIds,requestId:newId()})).then(result=>{
    if('targets'in result)throw invalid()
    return result
   })
  },
  installBatch(targets:MarketLibraryInstallTarget[]){
   return beginInstall(readMarketLibraryInstallRequest({targets,requestId:newId()})).then(result=>{
    if(!('targets'in result))throw invalid()
    return result
   })
  },
  retry:()=>{if(recoveryError)throw recoveryError;const request=status.pending;if(!request)throw new WorkError('teloa/not-found','没有待核对的安装请求。');return save(request)},
  prepareKnowledge:knowledge.prepare,
  retryKnowledge:knowledge.retry,
  discardKnowledgeRecovery:knowledge.discard,
  employeeAdoptions:{...employees,preview:previewAdoption('market-library/preview-employees')},
  teamResourceAdoptions:{...teamResources,preview:previewAdoption('market-library/preview-team-resources')},
  list:async(input:unknown)=>readMarketLibraryPage(await call('market-library/list',readMarketLibraryList(input))),
 }
}
export type MarketLibraryApi=ReturnType<typeof createMarketLibraryApi>
