import {useState,useSyncExternalStore} from 'react'
import type {BusinessScopeLabel,MarketEmployeeTemplateChoice,MarketTeamAdoptionReceipt,MarketKnowledgePreparationReceipt,MarketLibraryEntry,MarketTeamResourcePreview} from '@teloa/contract'
import type {MarketLibraryApi} from './market-library-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {useCollectionWindow} from './collection-window.js'
import {CollectionFooter} from './CollectionFooter.js'
import {EmployeeTemplateDifferences} from './EmployeeTemplateDifferences.js'
import css from './MarketLibraryInstall.module.css'

type Common={api:MarketLibraryApi;entries:readonly MarketLibraryEntry[];spaces:readonly BusinessScopeLabel[]}
type Knowledge=Common&{openResource?:((id:string)=>void)|undefined}
type Adoption=Common&{visibleEntries?:ReadonlyMap<string,MarketLibraryEntry>|undefined;openLoad?:((loadId:string,itemInstanceId?:string)=>void)|undefined;onAdopted?:(()=>void)|undefined}
type Props=({kind:'knowledge'}&Knowledge)|({kind:'employee'|'resource'}&Adoption)

export function MarketKnowledgePreparation(props:Knowledge){return <TeamPreparation {...props} kind="knowledge"/>}
export function MarketEmployeePreparation(props:Adoption){return <TeamPreparation {...props} kind="employee"/>}
export function MarketTeamResourcePreparation(props:Adoption){return <TeamPreparation {...props} kind="resource"/>}

function TeamPreparation(props:Props){
 const {locale}=useI18n(),[open,setOpen]=useState(false),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 if(!props.entries.length)return null
 const label=props.kind==='employee'?c('采用员工模板','Adopt employee templates'):props.kind==='resource'?c('采用到团队','Adopt into team'):c('加入业务资料','Add to business knowledge')
 return <details onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>{label}</summary>
  {open&&<Preparation {...props} label={label}/>}
 </details>
}

function Preparation(props:Props&{label:string}){
 const {api,entries,spaces,label}=props
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const adoption=props.kind==='employee'?api.employeeAdoptions:props.kind==='resource'?api.teamResourceAdoptions:undefined
 const getStatus=adoption?.getStatus??api.getKnowledgeStatus
 const status=useSyncExternalStore(api.subscribe,getStatus,getStatus)
 const targets=spaces.filter(space=>space.scope!=='general'&&(!adoption||space.kind==='domain'&&space.workState!=='draining'))
 const [scope,setScope]=useState(''),[selected,setSelected]=useState<string[]>([]),[error,setError]=useState<unknown>()
 const [result,setResult]=useState<MarketKnowledgePreparationReceipt|MarketTeamAdoptionReceipt>()
 const [review,setReview]=useState<MarketTeamResourcePreview>(),[checking,setChecking]=useState(false)
 const [employeeChoices,setEmployeeChoices]=useState<Record<string,MarketEmployeeTemplateChoice['choice']>>({})
 const clearReview=()=>{setReview(undefined);setEmployeeChoices({})}
 const visibleEntries=props.kind==='resource'?props.visibleEntries:undefined
 const selectedIds=new Set(selected)
 const visible=visibleEntries?entries.filter(entry=>visibleEntries.has(entry.id)||selectedIds.has(entry.id)):entries
 const chosenEntries=entries.length===1?visible:entries.filter(entry=>selectedIds.has(entry.id))
 const chosen=chosenEntries.map(entry=>entry.id)
 const versionChanges=(preview:MarketTeamResourcePreview)=>preview.items.some(item=>item.currentVersion!==undefined&&item.currentVersion!==item.version)
 const replacesVersion=review&&versionChanges(review)
 const reviewLabel=replacesVersion?c('版本切换预览','Preview version change'):c('批量采用预览','Preview batch adoption')
 const mixed=props.kind==='resource'&&new Set(chosenEntries.map(entry=>entry.kind)).size>1
 const conflicts=review?.items.filter(item=>item.employeeChange?.fields.some(field=>field.change==='conflict'))??[]
 const decisions=conflicts.flatMap(item=>employeeChoices[item.entryId]?[{entryId:item.entryId,choice:employeeChoices[item.entryId]!}]:[])
 const window=useCollectionWindow(visible,entry=>entry.id)
 const run=async(retry=false)=>{
  setError(undefined);setResult(undefined)
  try{
   if(adoption){
    if(retry)setResult(await adoption.retry())
    else{
     let fixed=review
     if(!fixed){
      setChecking(true)
      fixed=await adoption.preview(scope,chosen)
      if(mixed||versionChanges(fixed)){
       setReview(fixed);return
      }
     }
     setResult(await adoption.prepare(scope,chosen,fixed.previewHash,decisions))
    }
    clearReview();if(props.kind!=='knowledge')props.onAdopted?.()
   }else setResult(await (retry?api.retryKnowledge():api.prepareKnowledge(scope,chosen)))
  }
  catch(error){setError(error);clearReview()}finally{setChecking(false)}
 }
 const targetTitle=(id:string)=>targets.find(target=>target.scope===id)?.title??id
 const blocked=checking||status.saving||!!status.pending
 return <section className={css.panel} aria-label={label}>
  {(error!==undefined||status.error!==undefined)&&<p role="alert">{localizeWorkError(locale,error??status.error)}</p>}
  {status.pending?<div className={css.actions}>
   <p role="status">{adoption?c('采用结果待核对','Adoption needs checking'):c('加入结果待核对','Addition needs checking')} · {targetTitle(status.pending.scope)}</p>
   <button type="button" disabled={status.saving} onClick={()=>void run(true)}>{c('核对原请求','Check original request')}</button>
  </div>:<form onSubmit={event=>{event.preventDefault();void run()}}>
   <label className={css.check}>{c('目标业务','Business')} <select value={scope} disabled={blocked} onChange={event=>{setScope(event.target.value);setResult(undefined);clearReview()}}>
    <option value="">{c('选择业务','Select business')}</option>
    {targets.map(item=><option key={item.scope} value={item.scope}>{item.title}{adoption&&item.workState==='archived'?c('（已归档）',' (archived)'):''}</option>)}
   </select></label>
   {entries.length>1&&<>
    <ul className={css.list}>{window.items.map(entry=><li key={entry.id}><label className={css.check}>
     <input type="checkbox" checked={selected.includes(entry.id)} disabled={blocked} onChange={event=>{
      const checked=event.target.checked
      setSelected(old=>checked?[...old,entry.id]:old.filter(id=>id!==entry.id));setResult(undefined);clearReview()
     }}/>{entry.title} · {entry.version}
    </label></li>)}</ul>
    <CollectionFooter {...window}/>
   </>}
   {chosen.length>100&&<p role="status">{c('每次最多选择 100 项。','Select up to 100 items at a time.')}</p>}
   {review&&<section aria-label={reviewLabel}>
    <h4>{reviewLabel}</h4>
    <ul className={css.list+' '+css.review}>{review.items.map(item=><li key={item.entryId}>
     <strong>{item.title}</strong><span>{item.currentVersion?item.currentVersion===item.version?c('继续使用 ','Keep using ')+item.version:item.currentVersion+' → '+item.version:c('新增采用 ','Adopt ')+item.version}</span>
     {!!item.dependencies.length&&<small>{item.dependencies.map(dependency=>dependency.title+' '+dependency.version).join(' · ')}</small>}
     {!!item.plansToPause&&<small>{c('停止接收新工作的计划','Plans that will stop accepting new work')} {item.plansToPause}</small>}
     {!!item.connectionsToPrepare&&<small>{c('需单独准备的资源','Resources requiring setup')} {item.connectionsToPrepare}</small>}
     {item.employeeChange&&<div className={css.sourceChange}>
      <small>{c('沿用员工','Existing employee')} · {item.employeeChange.name}</small>
      {item.employeeChange.dependenciesChanged&&<small>{c('请核对新版的关联资源。','Review the dependencies in this version.')}</small>}
      {item.employeeChange.mayPause&&<small>{c('换版后可能需要准备并重新启用员工。','This change may require preparation before the employee can be enabled again.')}</small>}
      <EmployeeTemplateDifferences fields={item.employeeChange.fields}/>
      {!!item.employeeChange.knowledgeDocuments?.length&&<details>
       <summary>{c('换版时归档的知识副本','Knowledge copies archived on change')} {item.employeeChange.knowledgeDocuments.length}</summary>
       {item.employeeChange.knowledgeDocuments.map((document,index)=><small key={index}>{document.title}</small>)}
      </details>}
      {conflicts.some(conflict=>conflict.entryId===item.entryId)&&<label className={css.check}>
       {c('冲突字段处理','Resolve conflicting fields')}
       <select disabled={blocked} value={employeeChoices[item.entryId]??''} onChange={event=>{
        const choice=event.target.value
        setEmployeeChoices(previous=>{
         const next={...previous}
         if(choice==='keep-local'||choice==='use-template')next[item.entryId]=choice
         else delete next[item.entryId]
         return next
        })
       }}>
        <option value="">{c('选择处理方式','Select a resolution')}</option>
        <option value="keep-local">{c('保留当前定制','Keep customization')}</option>
        <option value="use-template">{c('采用所选模板字段','Use template fields')}</option>
       </select>
      </label>}
     </div>}
     {item.dataSourceChange&&<div className={css.sourceChange}>
      <small>{c('原来源','Previous source')} {item.dataSourceChange.previous.sourceId} · {item.dataSourceChange.previous.scopes.join('、')}</small>
      <small>{c('待核验来源','Source to verify')} {item.dataSourceChange.candidate.sourceId} · {item.dataSourceChange.candidate.scopes.join('、')}</small>
      {!!item.dataSourceChange.synchronizations.length&&<details>
       <summary>{c('引用原来源的采集规则','Sync rules using the previous source')} {item.dataSourceChange.synchronizations.length}</summary>
       {item.dataSourceChange.synchronizations.map(rule=><small key={rule.id}>{rule.title} · {rule.id}</small>)}
       <p>{c('在业务配置中预览并采用采集规则的变更。','Preview and apply changes to these rules in the business configuration.')}</p>
      </details>}
     </div>}
    </li>)}</ul>
   </section>}
   <button type="submit" disabled={blocked||!targets.some(target=>target.scope===scope)||!chosen.length||chosen.length>100||decisions.length!==conflicts.length}>
    {checking?c('正在核对版本…','Checking versions…'):review?(replacesVersion?c('确认切换版本','Confirm version change'):c('确认采用','Confirm adoption')):props.kind==='employee'?c('采用所选模板','Adopt selected templates'):adoption?c('采用所选资源','Adopt selected resources'):c('加入所选资料','Add selected knowledge')}
   </button>
  </form>}
  {status.error!==undefined&&<button type="button" disabled={status.saving} onClick={()=>{
   try{(adoption?.discard??api.discardKnowledgeRecovery)();setError(undefined)}catch(error){setError(error)}
  }}>{c('清除本机核对记录','Clear local recovery record')}</button>}
  {result&&<>
   <p role="status">{targetTitle(result.scope)} · {result.items.length} {props.kind==='employee'?c('项员工模板已采用。','employee templates adopted.'):adoption?c('项资源已采用。','resources adopted.'):c('项知识的加入记录已确认。','knowledge additions confirmed.')}</p>
   {result.items.map(item=>{
    const entry=entries.find(entry=>entry.id===item.entryId),title=entry?.title??''
    if('loadId' in item&&props.kind!=='knowledge'&&props.openLoad){
     const employee=props.kind==='employee'||entry?.kind==='role'
     return <button key={item.itemInstanceId} type="button" onClick={()=>props.openLoad?.(item.loadId,employee?undefined:item.itemInstanceId)}>{employee?c('准备员工','Prepare employee'):c('打开团队资源','Open team resource')} {title}</button>
    }
    if('resourceId' in item&&props.kind==='knowledge'&&props.openResource){
     return <button key={item.resourceId} type="button" onClick={()=>props.openResource?.(item.resourceId)}>{c('查看资料','View knowledge')} {title}</button>
    }
    return null
   })}
  </>}
 </section>
}
