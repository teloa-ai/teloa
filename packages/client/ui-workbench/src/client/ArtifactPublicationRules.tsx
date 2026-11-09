import {useEffect,useMemo,useRef,useState} from 'react'
import type {ArtifactPublicationRule,ArtifactPublicationRuleDefinition,ArtifactPublicationJob} from '@teloa/contract'
import type {ArtifactPublicationPort} from './ArtifactPublicationPanel.tsx'
import {useI18n} from './i18n/provider.tsx'
import {localizeWorkError} from './i18n/errors.ts'
import css from './ArtifactPublicationPanel.module.css'
type Project=Awaited<ReturnType<ArtifactPublicationPort['projects']['list']>>[number]

/** 默认折叠；规则、项目候选与执行记录均只在本人打开后读取。 */
export function ArtifactPublicationRules({port,scope}:{port:ArtifactPublicationPort;scope:string}){
 const {t}=useI18n(),[open,setOpen]=useState(false)
 return <section className={css.directory}><button type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>{t('artifact.rules.entry')}</button>{open&&<RuleEditor port={port} initialScope={scope}/>}</section>
}
function RuleEditor({port,initialScope}:{port:ArtifactPublicationPort;initialScope:string}){
 const {t,locale,dateTime}=useI18n(),api=port.api.rules,identity=useMemo(()=>({api,projects:port.projects}),[api,port.projects]),active=useRef<object>(),serial=useRef(0),[rules,setRules]=useState<ArtifactPublicationRule[]>(),[jobs,setJobs]=useState<ArtifactPublicationJob[]>(),[cursor,setCursor]=useState<{id:string;createdAt:string}|null>(null),[reading,setReading]=useState(false),[busy,setBusy]=useState(false),busyRef=useRef(false),[error,setError]=useState<unknown>()
 const [editing,setEditing]=useState<ArtifactPublicationRule>(),[name,setName]=useState(''),[sourceScope,setSourceScope]=useState(initialScope),[sourceProject,setSourceProject]=useState(''),[targetScope,setTargetScope]=useState(initialScope),[targetKind,setTargetKind]=useState<'team'|'project'>('team'),[targetProject,setTargetProject]=useState(''),[enabled,setEnabled]=useState(true),[review,setReview]=useState<ArtifactPublicationRuleDefinition>(),[confirmed,setConfirmed]=useState(false),[limit,setLimit]=useState(20)
 const cache=useMemo(()=>new Map<string,{rows?:Project[];loading:boolean;error?:unknown}>(),[identity]),[,redraw]=useState(0)
 const live=()=>active.current===identity
 const recoveryError=api.recoveryError(),pending=recoveryError?undefined:api.pending(),locked=busy||!!pending||!!recoveryError
 const load=async()=>{const request=++serial.current;setReading(true);setError(undefined);try{const [rows,page]=await Promise.all([api.list(),api.jobs()]);if(live()&&request===serial.current){setRules(rows);setJobs(page.items);setCursor(page.nextCursor)}}catch(error){if(live()&&request===serial.current)setError(error)}finally{if(live()&&request===serial.current)setReading(false)}}
 useEffect(()=>{active.current=identity;void load();const changed=()=>{if(live())redraw(value=>value+1)};window.addEventListener('storage',changed);return()=>{active.current=undefined;serial.current++;window.removeEventListener('storage',changed)}},[identity])
 const projects=async(scope:string,reload=false)=>{
  if(!scope||cache.get(scope)?.loading||!reload&&cache.has(scope))return
  cache.set(scope,{loading:true});redraw(value=>value+1)
  try{const rows=await port.projects.list(scope);if(live()){cache.set(scope,{rows,loading:false});redraw(value=>value+1)}}catch(error){if(live()){cache.set(scope,{loading:false,error});redraw(value=>value+1)}}
 }
 useEffect(()=>{void projects(sourceScope);if(targetKind==='project')void projects(targetScope)},[identity,sourceScope,targetScope,targetKind])
 const run=async(work:()=>Promise<unknown>,refresh=true)=>{if(busyRef.current)return;busyRef.current=true;setBusy(true);setError(undefined);try{await work();if(live()&&refresh)await load()}catch(error){if(live())setError(error)}finally{busyRef.current=false;if(live())setBusy(false)}}
 const edit=(rule?:ArtifactPublicationRule)=>{setEditing(rule);setName(rule?.name??'');setSourceScope(rule?.source.scope??initialScope);setSourceProject(rule?.source.projectId??'');setTargetScope(rule?.target.scope??initialScope);setTargetKind(rule?.target.kind??'team');setTargetProject(rule?.target.kind==='project'?rule.target.projectId:'');setEnabled(rule?.enabled??true);setReview(undefined);setConfirmed(false);setError(undefined)}
 const sourceRows=cache.get(sourceScope)?.rows??[],targetRows=cache.get(targetScope)?.rows??[],source=sourceRows.find(row=>row.id===sourceProject),target=targetRows.find(row=>row.id===targetProject)
 const ready=!!name.trim()&&!!source&&source.state!=='archived'&&port.scopes.some(row=>row.scope===targetScope)&&(targetKind==='team'||!!target&&target.state!=='archived')
 const definition=():ArtifactPublicationRuleDefinition=>({name:name.trim(),enabled,source:{projectId:sourceProject,scope:sourceScope},target:targetKind==='team'?{kind:'team',scope:targetScope}:{kind:'project',scope:targetScope,projectId:targetProject}})
 const scopes=(value:string,set:(scope:string)=>void,label:string)=><label>{label}<select aria-label={label} value={value} disabled={locked||!!review} onChange={event=>set(event.target.value)}><option value="">{t('artifact.publication.choose')}</option>{port.scopes.map(row=><option key={row.scope} value={row.scope}>{row.title}</option>)}</select></label>
 const jobState=(state:ArtifactPublicationJob['state'])=>t(state==='completed'?'artifact.rules.completed':state==='pending'?'artifact.rules.pending':state==='failed'?'artifact.rules.failed':'artifact.rules.cancelled')
 const mayRetry=(job:ArtifactPublicationJob)=>rules?.some(rule=>rule.id===job.ruleId&&rule.version===job.ruleVersion&&rule.enabled)
 return <div className={css.form}>
  <p>{t('artifact.rules.description')}</p><p>{t('artifact.rules.boundary')}</p>
  {recoveryError?<div role="alert"><p>{t('artifact.rules.recoveryCorrupt')}</p><button type="button" disabled={busy} onClick={()=>void run(()=>api.clearCorrupt())}>{t('artifact.publication.confirmClear')}</button></div>:pending&&<div role="status"><p>{t('artifact.rules.recovery')}</p><button type="button" disabled={busy} onClick={()=>void run(()=>api.recover())}>{t('artifact.rules.recover')}</button></div>}
  <header><h3>{t('artifact.rules.configured')}</h3><button type="button" disabled={busy||reading} onClick={()=>void load()}>{t('artifact.publication.refresh')}</button></header>
  {reading&&<p role="status">{t('artifact.publication.loading')}</p>}{rules?.length===0&&!reading&&<p>{t('artifact.rules.empty')}</p>}
  {rules?.slice(0,limit).map(rule=><article className={css.copy} key={rule.id}><h4>{rule.name}</h4><p>{t(rule.enabled?'artifact.rules.enabled':'artifact.rules.disabled')} · {t('artifact.rules.version',{version:rule.version})}</p><div className={css.actions}><button type="button" disabled={locked} onClick={()=>edit(rule)}>{t('artifact.rules.edit')}</button>{rule.enabled&&<button type="button" disabled={locked} onClick={()=>void run(()=>api.save(rule.id,rule.version,{name:rule.name,enabled:false,source:rule.source,target:rule.target}))}>{t('artifact.rules.disable')}</button>}</div></article>)}
  {!!rules&&rules.length>limit&&<button type="button" onClick={()=>setLimit(value=>value+20)}>{t('artifact.publication.more')}</button>}
  <section className={css.form} aria-label={t(editing?'artifact.rules.edit':'artifact.rules.create')}>
   <h3>{t(editing?'artifact.rules.edit':'artifact.rules.create')}</h3>{editing&&<button type="button" disabled={locked} onClick={()=>edit()}>{t('artifact.rules.create')}</button>}
   <fieldset className={css.fields} disabled={locked||!!review}>
    <label>{t('artifact.rules.name')}<input aria-label={t('artifact.rules.name')} value={name} maxLength={200} onChange={event=>setName(event.target.value)}/></label>
    {scopes(sourceScope,value=>{setSourceScope(value);setSourceProject('')},t('artifact.rules.sourceScope'))}
    <label>{t('artifact.rules.sourceProject')}<select aria-label={t('artifact.rules.sourceProject')} disabled={!cache.has(sourceScope)||cache.get(sourceScope)?.loading} value={sourceProject} onChange={event=>setSourceProject(event.target.value)}><option value="">{t('artifact.publication.choose')}</option>{sourceRows.filter(row=>row.state!=='archived').map(row=><option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
    <label>{t('artifact.publication.kind')}<select aria-label={t('artifact.publication.kind')} value={targetKind} onChange={event=>{setTargetKind(event.target.value as 'team'|'project');setTargetProject('')}}><option value="team">{t('artifact.publication.team')}</option><option value="project">{t('artifact.publication.project')}</option></select></label>
    {scopes(targetScope,value=>{setTargetScope(value);setTargetProject('')},t('artifact.rules.targetScope'))}
    {targetKind==='project'&&<label>{t('artifact.publication.projectLabel')}<select aria-label={t('artifact.publication.projectLabel')} disabled={!cache.has(targetScope)||cache.get(targetScope)?.loading} value={targetProject} onChange={event=>setTargetProject(event.target.value)}><option value="">{t('artifact.publication.choose')}</option>{targetRows.filter(row=>row.state!=='archived').map(row=><option key={row.id} value={row.id}>{row.title}</option>)}</select></label>}
    <label className={css.check}><input type="checkbox" checked={enabled} onChange={event=>setEnabled(event.target.checked)}/><span>{t('artifact.rules.enable')}</span></label>
   </fieldset>
   {[...new Set([sourceScope,...(targetKind==='project'?[targetScope]:[])])].map(scope=>cache.get(scope)?.error?<p role="alert" key={scope}>{localizeWorkError(locale,cache.get(scope)!.error)} <button type="button" onClick={()=>void projects(scope,true)}>{t('artifact.publication.refresh')}</button></p>:null)}
   {!review?<button type="button" disabled={locked||!ready} onClick={()=>{setReview(definition());setConfirmed(false)}}>{t('artifact.rules.review')}</button>:<section className={css.review} aria-label={t('artifact.rules.review')}>
    <h4>{review.name}</h4><p>{t('artifact.rules.sourceProject')}: {source?.title}</p><p>{t('artifact.publication.kind')}: {review.target.kind==='project'?target?.title:port.scopes.find(row=>row.scope===review.target.scope)?.title}</p><p>{t('artifact.rules.effect')}</p><p>{t('artifact.rules.boundary')}</p>
    {review.enabled?<label className={css.check}><input type="checkbox" checked={confirmed} disabled={locked} onChange={event=>setConfirmed(event.target.checked)}/><span>{t('artifact.rules.allow')}</span></label>:<p>{t('artifact.rules.keepDisabled')}</p>}
    <div className={css.actions}><button type="button" disabled={locked} onClick={()=>setReview(undefined)}>{t('artifact.publication.back')}</button><button type="button" disabled={locked||review.enabled&&!confirmed} onClick={()=>void run(async()=>{await api.save(editing?.id??crypto.randomUUID(),editing?.version??0,review);if(live())edit()})}>{t('artifact.rules.save')}</button></div>
   </section>}
  </section>
  {!!error&&<p role="alert">{localizeWorkError(locale,error)}</p>}
  <section className={css.directory} aria-label={t('artifact.rules.executions')}><h3>{t('artifact.rules.executions')}</h3>{jobs?.length===0&&!reading&&<p>{t('artifact.rules.noExecutions')}</p>}
   {jobs?.map(job=><article className={css.copy} key={job.id}><h4>{job.ruleName}</h4><p>{jobState(job.state)} · {t('artifact.rules.version',{version:job.ruleVersion})} · {t('artifact.publication.sourceVersion',{version:job.source.version})}</p><time dateTime={job.updatedAt}>{dateTime(job.updatedAt)}</time>{job.error&&<p>{localizeWorkError(locale,job.error)}</p>}{job.state==='failed'&&!mayRetry(job)&&<p>{t('artifact.rules.changed')}</p>}<div className={css.actions}><button type="button" disabled={busy} onClick={()=>void run(()=>port.open(job.source.artifactId,live))}>{t('artifact.rules.openSource')}</button>{job.publicationId&&<button type="button" disabled={busy} onClick={()=>void run(()=>port.open(job.publicationId!,live))}>{t('artifact.publication.open')}</button>}{job.state==='failed'&&mayRetry(job)&&<button type="button" disabled={locked} onClick={()=>void run(()=>api.retry(job.id,job.attempts))}>{t('artifact.rules.retry')}</button>}</div></article>)}
   {cursor&&<button type="button" disabled={busy||reading} onClick={()=>void run(async()=>{const page=await api.jobs({cursor});if(live()){setJobs(rows=>[...rows??[],...page.items]);setCursor(page.nextCursor)}},false)}>{t('artifact.publication.more')}</button>}
  </section>
 </div>
}
