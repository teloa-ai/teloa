import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {artifactPublicationSourceKey,artifactPublicationSourceVersion,WorkError,type ArtifactAvailability,type ArtifactPublicationDirectoryInput,type ArtifactPublicationDirectoryItem} from '@teloa/contract'
import {PublishedCopy,type ArtifactPublicationPort} from './ArtifactPublicationPanel.tsx'
import {ArtifactPublicationRules} from './ArtifactPublicationRules.tsx'
import {useI18n} from './i18n/provider.tsx'
import {localizeWorkError} from './i18n/errors.ts'
import {useBusinessScopes} from './business-scope-context.tsx'
import css from './ArtifactPublicationPanel.module.css'

type View={owner:object;ownerId?:string;items:ArtifactPublicationDirectoryItem[];cursor?:string;loading:boolean;more:boolean;error?:unknown}
type Recoveries={owner:object;pending:ReturnType<ArtifactPublicationPort['api']['pendingItems']>;withdrawals:{artifactId:string;title:string}[];error?:unknown}
/** 跨成果管理只加载一页摘要；筛选、切页、关闭与连接换代均隔离迟到结果。 */
export function ArtifactPublicationDirectory({port,visible,query}:{port:ArtifactPublicationPort;visible:boolean;query:string}){
 const {t,locale}=useI18n(),names=useBusinessScopes(),[search,setSearch]=useState(query.trim()),[scope,setScope]=useState(''),[state,setState]=useState<ArtifactPublicationDirectoryInput['state']>('all'),[source,setSource]=useState<ArtifactPublicationDirectoryInput['source']>('all'),[target,setTarget]=useState<ArtifactPublicationDirectoryInput['target']>('all')
 useEffect(()=>{const timer=setTimeout(()=>setSearch(query.trim()),250);return()=>clearTimeout(timer)},[query])
 const input=useMemo(()=>({query:search,state,source,target,...(scope?{scope}:{}),limit:20}),[search,state,source,target,scope])
 const owner=useMemo(()=>({api:port.api,withdrawal:port.withdrawal,input,visible}),[port.api,port.withdrawal,input,visible]),current=useRef(owner),mounted=useRef(false),sequence=useRef(0),loading=useRef(false)
 current.current=owner
 const [view,setView]=useState<View>({owner,items:[],loading:true,more:false}),viewRef=useRef(view);viewRef.current=view
 const [recovery,setRecovery]=useState<Recoveries>(),[action,setAction]=useState<{owner:object;busy?:string;error?:unknown}>(),operation=useRef<string>()
 const pending=recovery?.owner===owner?recovery.pending:[],withdrawals=recovery?.owner===owner?recovery.withdrawals:[],recoveryError=recovery?.owner===owner?recovery.error:undefined,error=action?.owner===owner?action.error:undefined,busy=action?.owner===owner?action.busy:undefined
 const live=()=>mounted.current&&current.current===owner&&visible
 const recoveries=()=>{if(!live())return;setRecovery({owner,pending:port.api.pendingItems(),withdrawals:port.withdrawal.publicationWithdrawalRecoveries?.()??[],error:port.api.recoveryError()??port.withdrawal.recoveryMessage?.()})}
 const load=async(more=false)=>{
  if(!live()||more&&loading.current)return
  const before=viewRef.current,keep=before.owner===owner,after=more&&keep?before.cursor:undefined
  if(more&&!after)return
  const request=++sequence.current;loading.current=true
  setView({owner,...(keep&&before.ownerId?{ownerId:before.ownerId}:{}),items:keep?before.items:[],...(keep&&before.cursor?{cursor:before.cursor}:{}),loading:!more,more,error:undefined})
  try{
   const page=await port.api.directory({...input,...(after?{cursor:after}:{})})
   if(!live()||sequence.current!==request)return
   if(more&&(before.ownerId!==page.ownerId||page.items.some(item=>before.items.some(previous=>previous.publication.artifactId===item.publication.artifactId||previous.publication.requestId===item.publication.requestId))))throw new WorkError('teloa/conflict','发布目录分页与当前结果不一致，请刷新后重试。')
   setView({owner,ownerId:page.ownerId,items:[...(more?before.items:[]),...page.items],...(page.nextCursor?{cursor:page.nextCursor}:{}),loading:false,more:false})
  }catch(error){if(live()&&sequence.current===request)setView({owner,...(keep&&before.ownerId?{ownerId:before.ownerId}:{}),items:keep?before.items:[],...(keep&&before.cursor?{cursor:before.cursor}:{}),loading:false,more:false,error})}
  finally{if(live()&&sequence.current===request)loading.current=false}
 }
 const refresh=useRef(()=>{});refresh.current=()=>{recoveries();void load()}
 useEffect(()=>{
  mounted.current=true;loading.current=false;setAction(undefined);operation.current=undefined
  if(visible){recoveries();void load()}
  let storageTimer:ReturnType<typeof setTimeout>|undefined
  const focus=()=>refresh.current(),storage=(event:StorageEvent)=>{if(event.key!==null&&!['teloa.artifact-publication/v1','teloa.artifact-save/v1'].includes(event.key))return;clearTimeout(storageTimer);storageTimer=setTimeout(()=>refresh.current(),150)}
  if(visible){window.addEventListener('focus',focus);window.addEventListener('storage',storage)}
  return()=>{mounted.current=false;sequence.current++;clearTimeout(storageTimer);window.removeEventListener('focus',focus);window.removeEventListener('storage',storage)}
 },[owner])
 const run=async(key:string,action:()=>Promise<unknown>)=>{
  if(operation.current)return;operation.current=key;setAction({owner,busy:key})
  try{await action();if(live())await load()}catch(error){if(live())setAction({owner,busy:key,error})}finally{if(live()){operation.current=undefined;setAction(previous=>previous?.owner===owner?{owner,error:previous.error}:previous);recoveries()}}
 }
 const updated=useCallback((availability:ArtifactAvailability)=>{
  if(!live())return
  // 已确认的撤回不能被更早发出的目录读取覆盖，也不为核对结果重读整页。
  const withdrawn=availability.state==='withdrawn';if(withdrawn){sequence.current++;loading.current=false}
  recoveries();setView(previous=>previous.owner!==owner?previous:{...previous,...(withdrawn?{loading:false,more:false}:{}),items:previous.items.map(item=>item.publication.artifactId===availability.artifactId?{...item,availability}:item).filter(item=>input.state==='all'||item.availability.state===input.state)})
 },[owner,input.state])
 const scopeName=(scope:string)=>names[scope]??port.scopes.find(item=>item.scope===scope)?.title??t('artifact.directory.previousScope'),shown=view.owner===owner?view:undefined
 const selectedScope=scope&&!port.scopes.some(item=>item.scope===scope)
 return <section className={css.panel} aria-label={t('library.publications')}>
  <header className={css.directoryHeading}><div><h2>{t('library.publications')}</h2><p>{t('artifact.directory.description')}</p></div><button type="button" disabled={!!busy||!!shown?.loading||!!shown?.more} onClick={()=>refresh.current()}>{t('artifact.publication.refresh')}</button></header>
  <div className={`${css.fields} ${css.directoryFilters}`}>
   <label>{t('artifact.directory.targetScope')}<select aria-label={t('artifact.directory.targetScope')} value={scope} onChange={event=>setScope(event.target.value)}><option value="">{t('artifact.directory.all')}</option>{selectedScope&&<option value={scope}>{scopeName(scope)}</option>}{port.scopes.map(item=><option key={item.scope} value={item.scope}>{scopeName(item.scope)}</option>)}</select></label>
   <label>{t('artifact.directory.state')}<select aria-label={t('artifact.directory.state')} value={state} onChange={event=>setState(event.target.value as typeof state)}>{(['all','available','withdrawn'] as const).map(value=><option key={value} value={value}>{t('artifact.directory.'+value)}</option>)}</select></label>
   <label>{t('artifact.directory.source')}<select aria-label={t('artifact.directory.source')} value={source} onChange={event=>setSource(event.target.value as typeof source)}>{(['all','artifact','business-record'] as const).map(value=><option key={value} value={value}>{t('artifact.directory.'+value)}</option>)}</select></label>
   <label>{t('artifact.publication.kind')}<select aria-label={t('artifact.publication.kind')} value={target} onChange={event=>setTarget(event.target.value as typeof target)}><option value="all">{t('artifact.directory.all')}</option><option value="team">{t('artifact.publication.team')}</option><option value="project">{t('artifact.publication.project')}</option></select></label>
  </div>
  {!!recoveryError&&<section className={css.notice}><p role="alert">{localizeWorkError(locale,recoveryError)}</p>{port.api.recoveryError()&&<details><summary>{t('artifact.publication.clearCorrupt')}</summary><p>{t('artifact.publication.clearCorruptHint')}</p><button type="button" disabled={!!busy||!shown||shown.loading||!!shown.error} onClick={()=>void run('clear',()=>port.api.discardCorrupt())}>{t('artifact.publication.confirmClear')}</button></details>}</section>}
  {(pending.length>0||withdrawals.length>0)&&<section className={css.directory} aria-label={t('artifact.directory.pending')}><h3>{t('artifact.directory.pending')}</h3><p>{t('artifact.directory.pendingHint')}</p>{pending.map(row=>{const key=artifactPublicationSourceKey(row.input.source);return <article className={css.notice} key={row.input.requestId}><h4>{row.title} · v{artifactPublicationSourceVersion(row.input.source)}</h4><p>{scopeName(row.input.target.scope)} · {t(row.input.target.kind==='team'?'artifact.publication.team':'artifact.publication.project')}</p><p>{t('artifact.publication.pending')}</p><button type="button" disabled={!!busy} onClick={()=>void run(key,()=>port.api.recover(key))}>{t('artifact.publication.recover')}</button></article>})}{withdrawals.map(row=><article className={css.notice} key={row.artifactId}><h4>{row.title}</h4><p>{t('artifact.directory.withdrawPending')}</p><button type="button" disabled={!!busy} onClick={()=>void run(row.artifactId,()=>port.withdrawal.recoverWithdrawal(row.artifactId))}>{t('artifact.directory.recoverWithdrawal')}</button></article>)}</section>}
  {!!error&&<p role="alert">{localizeWorkError(locale,error)}</p>}
  {(!shown||shown.loading)&&<p role="status">{t('artifact.publication.loading')}</p>}
  {!!shown?.error&&<p role="alert">{localizeWorkError(locale,shown.error)}</p>}
  {shown&&!shown.loading&&!shown.error&&!shown.items.length&&<p>{t('artifact.directory.empty')}</p>}
  {shown?.items.map(item=><PublishedCopy key={item.publication.artifactId} value={item.publication} title={item.title} availability={item.availability} updated={updated} port={port} current={live} targetLabel={scopeName(item.publication.target.scope)+' · '+(item.publication.target.kind==='team'?t('artifact.publication.team'):item.targetTitle??t('artifact.directory.projectUnavailable'))}/>)}
  {shown?.cursor&&<button type="button" disabled={shown.loading||shown.more||!!busy} onClick={()=>void load(true)}>{t(shown.more?'artifact.publication.loading':'artifact.publication.more')}</button>}
  <ArtifactPublicationRules port={port} scope="general"/>
 </section>
}
