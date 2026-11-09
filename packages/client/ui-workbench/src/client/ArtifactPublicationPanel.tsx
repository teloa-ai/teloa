import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {artifactPublicationSourceKey,artifactPublicationSourceVersion,isArtifactPublicationRecordSource,businessObjectReference,type ArtifactAvailability,type BusinessObjectSnapshot,type ArtifactPublication,type ArtifactPublicationTarget} from '@teloa/contract'
import type {ArtifactApi} from './artifact-api.ts'
import type {Artifact,ArtifactVersion} from './artifact-preview.ts'
import type {ArtifactPublicationApi,ArtifactPublicationPreview,RecordPublicationPreview} from './artifact-publication-api.ts'
import type {ProjectApi} from './project-api.ts'
import type {BusinessScopeLabel} from './business-directory.ts'
import {useArtifactWithdrawal,type ArtifactWithdrawalApi} from './use-artifact-withdrawal.ts'
import {useBusinessScopes} from './business-scope-context.tsx'
import {useI18n} from './i18n/provider.tsx'
import {localizeWorkError} from './i18n/errors.ts'
import {MarkdownPreview} from './knowledge-markdown.tsx'
import {ArtifactAssetDownload,ArtifactAssetPreview} from './ArtifactAssetPreview.tsx'
import {ArtifactPublicationRules} from './ArtifactPublicationRules.tsx'
import {artifactReaderCopy} from './artifact-reader-copy.ts'
import css from './ArtifactPublicationPanel.module.css'

export type ArtifactPublicationPort={api:ArtifactPublicationApi;projects:Pick<ProjectApi,'list'>;scopes:readonly Pick<BusinessScopeLabel,'scope'|'title'>[];withdrawal:ArtifactWithdrawalApi&Partial<Pick<ArtifactApi,'publicationWithdrawalRecoveries'|'recoveryMessage'>>;open:(id:string,current:()=>boolean)=>Promise<void>}
type Props={port:ArtifactPublicationPort;blocked:boolean;identity?:object|undefined}&({artifact:Artifact;version:ArtifactVersion;record?:never}|{record:BusinessObjectSnapshot;artifact?:never;version?:never})
type ProjectRow=Awaited<ReturnType<ProjectApi['list']>>[number]

/** 打开本人发布入口才读目录；预览和项目候选按需读取，不加入任务/会话轮询。 */
export function ArtifactPublicationPanel({port,artifact,version,record,blocked,identity}:Props){
 const {api,projects,scopes}=port,{t,locale}=useI18n(),names=useBusinessScopes()
 const reference=record?businessObjectReference({scope:record.scope,type:record.type,id:record.id,version:record.version,snapshotHash:record.snapshotHash}):undefined,sourceId=reference?artifactPublicationSourceKey({kind:'business-record',record:reference}):artifact!.id,sourceVersion=record?.version??version!.number,sourceTitle=record?.title??version!.title
 const owner=useMemo(()=>({api,projects,id:sourceId,version:sourceVersion,hash:record?.snapshotHash,identity}),[api,projects,sourceId,sourceVersion,record?.snapshotHash,identity]),current=useRef(owner),mounted=useRef(false)
 current.current=owner
 const projectCache=useMemo(()=>new Map<string,{rows?:ProjectRow[];error?:unknown;loading:boolean}>(),[owner])
 const [rows,setRows]=useState<ArtifactPublication[]>([]),[listError,setListError]=useState<unknown>(),[reading,setReading]=useState(false),[limit,setLimit]=useState(20),listSequence=useRef(0)
 const [scope,setScope]=useState(''),[kind,setKind]=useState<'team'|'project'>('team'),[projectId,setProjectId]=useState('')
 const [reviewed,setReviewed]=useState<{preview:ArtifactPublicationPreview|RecordPublicationPreview;target:ArtifactPublicationTarget}>(),[error,setError]=useState<unknown>(),[busy,setBusy]=useState(false),busyRef=useRef(false),[receipt,setReceipt]=useState<ArtifactPublication>(),[,update]=useState(0)
 const selection=JSON.stringify([kind,scope,projectId]),selectionRef=useRef(selection);selectionRef.current=selection
 const live=()=>mounted.current&&current.current===owner
 const pending=api.pending(sourceId),recoveryError=api.recoveryError()
 const cannotPublish=blocked
 const load=async()=>{const request=++listSequence.current;setReading(true);setListError(undefined);try{const result=await(reference?api.listRecord(reference):api.list(sourceId));if(live()&&request===listSequence.current)setRows(result.reverse())}catch(error){if(live()&&request===listSequence.current)setListError(error)}finally{if(live()&&request===listSequence.current)setReading(false)}}
 useLayoutEffect(()=>{
  mounted.current=true;setRows([]);setReceipt(undefined);setReviewed(undefined);setError(undefined);setScope('');setProjectId('');setKind('team');setLimit(20);busyRef.current=false;setBusy(false);void load()
  const changed=()=>{if(live())update(value=>value+1)};window.addEventListener('storage',changed);window.addEventListener('focus',changed)
  return()=>{mounted.current=false;listSequence.current++;window.removeEventListener('storage',changed);window.removeEventListener('focus',changed)}
 },[owner])
 useEffect(()=>{setReviewed(undefined);setError(undefined)},[selection])
 const projectScopes=JSON.stringify([...new Set([...(kind==='project'&&scope?[scope]:[]),...(pending?.input.target.kind==='project'?[pending.input.target.scope]:[]),...rows.slice(0,limit).flatMap(row=>row.target.kind==='project'?[row.target.scope]:[])])].sort())
 const loadProjects=async(scope:string,reload=false)=>{
  if(projectCache.get(scope)?.loading||!reload&&projectCache.has(scope))return
  projectCache.set(scope,{loading:true});update(value=>value+1)
  try{const rows=await projects.list(scope);if(live()){projectCache.set(scope,{rows,loading:false});update(value=>value+1)}}catch(error){if(live()){projectCache.set(scope,{error,loading:false});update(value=>value+1)}}
 }
 useEffect(()=>{for(const scope of JSON.parse(projectScopes) as string[])void loadProjects(scope)},[owner,projectScopes])
 const candidates=(projectCache.get(scope)?.rows??[]).filter(row=>row.state!=='archived'),projectError=projectCache.get(scope)?.error,projectLoading=kind==='project'&&!!scope&&(!projectCache.has(scope)||projectCache.get(scope)?.loading)
 const run=async(action:()=>Promise<void>)=>{if(busyRef.current)return;busyRef.current=true;setBusy(true);setError(undefined);try{await action()}catch(error){if(live())setError(error)}finally{if(live()){busyRef.current=false;setBusy(false);update(value=>value+1)}}}
 const target=():ArtifactPublicationTarget|undefined=>!scopes.some(row=>row.scope===scope)?undefined:kind==='team'?{kind:'team',scope}:candidates.some(row=>row.id===projectId&&row.scope===scope)?{kind:'project',scope,projectId}:undefined
 const targetLabel=(value:ArtifactPublicationTarget)=>`${names[value.scope]??scopes.find(row=>row.scope===value.scope)?.title??value.scope} · ${value.kind==='team'?t('artifact.publication.team'):projectCache.get(value.scope)?.rows?.find(row=>row.id===value.projectId)?.title??value.projectId}`
 const publish=()=>run(async()=>{if(!reviewed||cannotPublish||pending||recoveryError)return;const result=await('record'in reviewed.preview?api.publishRecord(reviewed.preview,reviewed.target):api.publish(reviewed.preview,reviewed.target));if(live()){setReceipt(result);setReviewed(undefined);await load()}})
 const recover=()=>run(async()=>{const result=await api.recover(sourceId);if(live()){setReceipt(result);setReviewed(undefined);await load()}})
 return <div className={css.panel}>
  {recoveryError&&<section className={css.notice}><p role="alert">{localizeWorkError(locale,recoveryError)}</p><details><summary>{t('artifact.publication.clearCorrupt')}</summary><p>{t('artifact.publication.clearCorruptHint')}</p><button type="button" disabled={busy||reading||!!listError} onClick={()=>void run(async()=>{await api.discardCorrupt()})}>{t('artifact.publication.confirmClear')}</button></details></section>}
  {pending?<section className={css.notice} aria-label={t('artifact.publication.recover')}><h3>{pending.title} · v{artifactPublicationSourceVersion(pending.input.source)}</h3><p>{targetLabel(pending.input.target)}</p><p>{t('artifact.publication.pending')}</p><button type="button" disabled={busy} onClick={()=>void recover()}>{t('artifact.publication.recover')}</button></section>:(record||artifact!.source.kind!=='publication')&&<section className={css.form}>
   <h3>{t('artifact.publication.new')}</h3><p>{sourceTitle} · v{sourceVersion}</p>
   {blocked&&<p role="status">{t('artifact.publication.unavailable')}</p>}
   {!reviewed?<><fieldset disabled={busy||cannotPublish||!!recoveryError} className={css.fields}>
    <label>{t('artifact.publication.kind')}<select aria-label={t('artifact.publication.kind')} value={kind} onChange={event=>{setKind(event.target.value as 'team'|'project');setProjectId('')}}><option value="team">{t('artifact.publication.team')}</option><option value="project">{t('artifact.publication.project')}</option></select></label>
    <label>{t('artifact.publication.scope')}<select aria-label={t('artifact.publication.scope')} value={scope} onChange={event=>{setScope(event.target.value);setProjectId('')}}><option value="">{t('artifact.publication.choose')}</option>{scopes.map(row=><option key={row.scope} value={row.scope}>{names[row.scope]??row.title}</option>)}</select></label>
    {kind==='project'&&<label>{t('artifact.publication.projectLabel')}<select aria-label={t('artifact.publication.projectLabel')} value={projectId} disabled={projectLoading||!scope} onChange={event=>setProjectId(event.target.value)}><option value="">{t(projectLoading?'artifact.publication.loading':'artifact.publication.choose')}</option>{candidates.map(row=><option key={row.id} value={row.id}>{row.title}</option>)}</select></label>}
    <button type="button" disabled={!target()||projectLoading||busy} onClick={()=>void run(async()=>{const selected=target(),selectedKey=selection;if(!selected)return;const preview=await(reference?api.previewRecord(reference):api.preview(sourceId,sourceVersion));if(live()&&selectionRef.current===selectedKey)setReviewed({preview,target:selected})})}>{t('artifact.publication.review')}</button>
   </fieldset>{!!projectError&&<div role="alert"><p>{localizeWorkError(locale,projectError)}</p><button type="button" onClick={()=>void loadProjects(scope,true)}>{t('artifact.publication.refresh')}</button></div>}</>:<section className={css.review} aria-label={t('artifact.publication.reviewTitle')}>
    {'record'in reviewed.preview?<><h4>{reviewed.preview.record.title}</h4><p>{targetLabel(reviewed.target)}</p><p>{t('artifact.recordPublication.contents',{version:reviewed.preview.record.version,count:reviewed.preview.record.fields.length})}</p><p>{t('artifact.recordPublication.references')}</p><div className={css.content}><p>{reviewed.preview.record.summary}</p><dl>{reviewed.preview.record.fields.map(field=><div key={field.label}><dt>{field.label}</dt><dd>{String(field.value)}</dd></div>)}</dl></div></>:<>
    <h4>{reviewed.preview.artifact.content.title}</h4><p>{targetLabel(reviewed.target)}</p><p>{t('artifact.publication.summary',{version:reviewed.preview.source.version,files:reviewed.preview.artifact.content.snapshotIds.length+(reviewed.preview.imageFiles?.length??0),messages:reviewed.preview.artifact.content.messageSnapshotIds?.length??0})}</p>
    <div className={css.content}>{reviewed.preview.artifact.content.sections.map(section=><section key={section.id}><h4>{section.title}</h4><MarkdownPreview markdown={section.text} images={false}/></section>)}{reviewed.preview.artifact.content.note&&<p>{reviewed.preview.artifact.content.note}</p>}
    {!!version?.files?.length&&<section aria-label={t('artifact.publication.files')}><h4>{t('artifact.publication.files')}</h4><ul>{version.files.map(file=><li key={file.id+file.sha256}><span>{file.path}</span><ArtifactAssetDownload file={file}/></li>)}</ul></section>}
    {!!reviewed.preview.imageFiles?.length&&<section aria-label={t('artifact.publication.images')}><h4>{t('artifact.publication.images')}</h4>{reviewed.preview.imageFiles.map(image=><div key={image.snapshotId}><ArtifactAssetPreview file={image.file}/><ArtifactAssetDownload file={image.file}/></div>)}</section>}
    {!!version?.messages?.length&&<section aria-label={t('artifact.publication.messages')}><h4>{t('artifact.publication.messages')}</h4>{version.messages.map(message=><section key={message.sessionId+':'+message.messageId+':'+message.seq}><MarkdownPreview markdown={message.text} images={false}/></section>)}</section>}</div></>}
    <p>{t('artifact.publication.effect')}</p><p>{t('artifact.publication.permissions')}</p>
    <div className={css.actions}><button type="button" disabled={busy} onClick={()=>setReviewed(undefined)}>{t('artifact.publication.back')}</button><button type="button" disabled={busy||cannotPublish||!!recoveryError} onClick={()=>void publish()}>{t('artifact.publication.publish')}</button></div>
   </section>}
  </section>}
  {!!error&&<p role="alert">{localizeWorkError(locale,error)}</p>}
  {receipt&&<p role="status">{t('artifact.publication.success')} · {targetLabel(receipt.target)}</p>}
  <section className={css.directory} aria-label={t('artifact.publication.directory')}><header><h3>{t('artifact.publication.directory')}</h3><button type="button" disabled={reading||busy} onClick={()=>void load()}>{t('artifact.publication.refresh')}</button></header>
   {reading&&<p role="status">{t('artifact.publication.loading')}</p>}{!!listError&&<p role="alert">{localizeWorkError(locale,listError)}</p>}
   {!reading&&!listError&&!rows.length&&<p>{t('artifact.publication.empty')}</p>}
   {rows.slice(0,limit).map(row=><PublishedCopy key={row.artifactId} value={row} port={port} targetLabel={targetLabel(row.target)} current={live}/>)}
   {rows.length>limit&&<button type="button" onClick={()=>setLimit(value=>value+20)}>{t('artifact.publication.more')}</button>}
  </section>
  {version&&<ArtifactPublicationRules port={port} scope={version.source.scope}/>}
 </div>
}

export function PublishedCopy({value,port,targetLabel,current,title,availability,updated}:{value:ArtifactPublication;port:ArtifactPublicationPort;targetLabel:string;current:()=>boolean;title?:string|undefined;availability?:ArtifactAvailability|undefined;updated?:((value:ArtifactAvailability)=>void)|undefined}){
 const {t,locale,dateTime}=useI18n(),withdrawal=useArtifactWithdrawal(value.artifactId,port.withdrawal,1,availability?{initial:availability,refreshOnFocus:false,onChange:updated}:undefined),reader=artifactReaderCopy(locale),[confirm,setConfirm]=useState(false),[opening,setOpening]=useState(false),[error,setError]=useState<unknown>(),active=useRef(false),openingRef=useRef(false)
 useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
 const live=()=>active.current&&current()
 const open=async()=>{if(openingRef.current)return;openingRef.current=true;setOpening(true);setError(undefined);try{await port.open(value.artifactId,live)}catch(error){if(live())setError(error)}finally{openingRef.current=false;if(live())setOpening(false)}}
 return <article className={css.copy} aria-label={title??targetLabel}>
  <h4>{title??targetLabel}</h4>{title&&<p>{targetLabel}</p>}<p>{t(isArtifactPublicationRecordSource(value.source)?'artifact.recordPublication.sourceVersion':'artifact.publication.sourceVersion',{version:artifactPublicationSourceVersion(value.source)})} · <time dateTime={value.publishedAt}>{dateTime(value.publishedAt)}</time></p>
  {withdrawal.state==='withdrawn'&&<p role="status">{t('artifact.publication.withdrawn')}</p>}
  <div className={css.actions}><button type="button" disabled={opening} onClick={()=>void open()}>{t('artifact.publication.open')}</button>{withdrawal.state!=='withdrawn'&&!withdrawal.pending&&!confirm&&<button type="button" disabled={withdrawal.blocked} onClick={()=>setConfirm(true)}>{t('artifact.publication.withdraw')}</button>}</div>
  {confirm&&withdrawal.state!=='withdrawn'&&!withdrawal.pending&&<section className={css.notice}><p>{t('artifact.publication.withdrawInfo')}</p><div className={css.actions}><button type="button" onClick={()=>setConfirm(false)}>{t('market.common.cancel')}</button><button type="button" disabled={withdrawal.blocked} onClick={()=>{setConfirm(false);void withdrawal.withdraw()}}>{t('artifact.publication.withdrawConfirm')}</button></div></section>}
  {withdrawal.pending&&<div className={css.notice} role="status"><p>{reader.withdrawPending}</p><button type="button" disabled={withdrawal.working} onClick={()=>void withdrawal.recover()}>{reader.recoverWithdrawal}</button></div>}
  {!!withdrawal.error&&!withdrawal.pending&&<div role="alert"><p>{reader.availabilityError}</p><button type="button" disabled={withdrawal.loading} onClick={()=>void withdrawal.refresh()}>{reader.retryAvailability}</button></div>}
  {!!(error??withdrawal.actionError)&&<p role="alert">{localizeWorkError(locale,error??withdrawal.actionError)}</p>}
 </article>
}
