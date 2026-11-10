import {useEffect,useRef,useState,useSyncExternalStore} from 'react'
import {RefreshCw} from 'lucide-react'
import {WorkError,type SkillProgramView,type SkillProgramPermissionChange} from '@teloa/contract'
import type {SkillProgramPermissionApi} from './skill-program-permission-api.js'
import type {SkillInstallationRecord} from './skill-install-api.js'
import {ToolbarIconButton} from './ToolbarIconButton.js'
import {ExecutionNodeStatus} from './ExecutionNodeStatus.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './RealSkillInstallations.module.css'

type Props={api:SkillProgramPermissionApi;record:SkillInstallationRecord;revision:number;onChanged?:()=>void}
/** 详情页按需读声明与许可；不为安装目录逐行发请求，不在授权后启动代码。 */
export function SkillProgramPermissionPanel({api,record,revision,onChanged}:Props){
 useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot)
 const {locale,t,dateTime}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const [view,setView]=useState<SkillProgramView>(),[receipt,setReceipt]=useState<SkillProgramPermissionChange['receipt']>(),[error,setError]=useState<unknown>(),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0),[discarded,setDiscarded]=useState(false)
 const sequence=useRef(0),operation=useRef(false),scope=useRef({api,id:record.id,hash:record.bundleHash}),loaded=useRef<typeof scope.current>()
 if(scope.current.api!==api||scope.current.id!==record.id||scope.current.hash!==record.bundleHash)scope.current={api,id:record.id,hash:record.bundleHash}
 const here=scope.current,current=loaded.current===here?view:undefined,displayScope=useRef(here)
 const checked=async()=>{const value=await api.get(record.id);if(value.definition&&(value.definition.source.bundleHash!==record.bundleHash||value.definition.source.skill!==record.native.name))throw new WorkError('teloa/invalid-host-response','程序声明与当前安装不一致。');return value}
 useEffect(()=>{
  const token=++sequence.current;operation.current=false;setBusy(false);setLoading(true);setError(undefined)
  if(displayScope.current!==here){displayScope.current=here;setReceipt(undefined);setDiscarded(false)}
  void checked().then(value=>{if(scope.current===here&&sequence.current===token){loaded.current=here;setView(value)}},cause=>{if(scope.current===here&&sequence.current===token)setError(cause)}).finally(()=>{if(scope.current===here&&sequence.current===token)setLoading(false)})
  return()=>{sequence.current++}
 },[api,record.id,record.bundleHash,record.native.name,record.version,revision,refresh])
 const pending=api.pending(),recoveryError=api.recoveryMessage(),pendingHere=pending?.installationId===record.id,definition=current?.definition
 const submit=async(recover=false)=>{
  if(operation.current||api.isBusy()||!recover&&(!definition||!current||loading||pending||recoveryError))return
  const request=!recover&&definition&&current?{requestId:crypto.randomUUID(),installationId:record.id,digest:definition.digest,expectedVersion:current.permission?.version??0,action:current.permission?.state==='granted'?'revoke' as const:'grant' as const}:undefined
  operation.current=true;const token=++sequence.current;setBusy(true);setError(undefined);setDiscarded(false)
  try{
   const result=recover?await api.recover(record.id):await api.change(request!)
   if(scope.current!==here||sequence.current!==token)return
   setReceipt(result.receipt)
   onChanged?.()
   // 重新读取启停与声明；历史回执不能当作当前运行许可。
   loaded.current=undefined;setView(undefined);setLoading(true)
   const value=await checked();if(scope.current===here&&sequence.current===token){loaded.current=here;setView(value)}
  }catch(cause){if(scope.current===here&&sequence.current===token)setError(cause)}
  finally{if(scope.current===here&&sequence.current===token){operation.current=false;setBusy(false);setLoading(false)}}
 }
 return <section className={css.sheet} aria-label={c('技能程序运行许可','Skill program permission')}>
  <h3>{c('程序运行许可','Program permission')}</h3>
  {loading&&<p role="status">{c('正在核对程序声明和许可…','Checking program declarations and permission…')}</p>}
  {current&&!definition&&<p>{c('此技能没有声明受管脚本。','This skill does not declare managed scripts.')}</p>}
  {definition&&<>
   <p role="status">{current?.permission?.state==='granted'?c('已允许此版本的程序运行。','Program execution is allowed for this version.'):current?.permission?.state==='revoked'?c('已撤销此版本的程序运行许可。','Program permission is revoked for this version.'):c('尚未允许此版本的程序运行。','Program execution has not been allowed for this version.')}</p>
   <p>{c('允许后，以下脚本获得此固定版本的运行许可。实际执行还需要运行节点就绪，以及员工使用权限和应用授权。','Allowing grants program permission for this fixed version. Execution also requires a ready execution node, employee access and application authorization.')}</p>
   <ExecutionNodeStatus api={api.executionNode}/>
   <ul aria-label={c('声明的脚本和应用操作','Declared scripts and application operations')}>{definition.manifest.scripts.map(script=><li key={script.id}><strong style={{overflowWrap:'anywhere'}}>{script.id}</strong><small>{script.entry}</small>{script.applications.length?script.applications.map(app=><span key={app.application+':'+app.operation}>{app.application} · {app.operation}</span>):<span>{c('未声明应用操作','No application operations declared')}</span>}</li>)}</ul>
   <p>{c('撤销后，正在运行的脚本不能继续调用应用或提交结果；已发送的外部操作不会撤回。','Revoking prevents running scripts from making further application calls or delivering results; external operations already sent are not undone.')}</p>
   {current?.availability==='disabled'&&<p>{c('技能已停用。启用后才能允许程序运行。','The skill is disabled. Enable it before allowing program execution.')}</p>}
   <details><summary>{c('查看固定版本','View fixed version')}</summary><dl><dt>{c('版本','Version')}</dt><dd>{record.source.resourceVersion}</dd><dt>{c('内容校验值','Content checksum')}</dt><dd>{record.bundleHash}</dd></dl></details>
  </>}
  {(error||recoveryError)&&<p role="alert">{localizeWorkError(locale,error||recoveryError)}</p>}
  {recoveryError&&<p>{t('recovery.nextStep')}</p>}
  <div className={css.buttons}>
   <ToolbarIconButton label={c('刷新程序许可','Refresh program permission')} icon={RefreshCw} disabled={busy||loading} onClick={()=>setRefresh(value=>value+1)}/>
   {definition&&!pending&&!recoveryError&&<button type="button" disabled={busy||loading||!!error||current?.availability==='disabled'&&current.permission?.state!=='granted'} onClick={()=>void submit()}>{current?.permission?.state==='granted'?c('撤销程序运行许可','Revoke program permission'):c('允许此版本的程序运行','Allow this version’s program')}</button>}
   {pendingHere&&<button type="button" disabled={busy||loading} onClick={()=>void submit(true)}>{c('核对原程序许可请求','Review original program permission request')}</button>}
   {recoveryError&&<button type="button" disabled={busy} onClick={()=>{api.discard();setDiscarded(true);setRefresh(value=>value+1)}}>{t('recovery.discard')}</button>}
  </div>
  {pendingHere&&<p role="status">{c('原请求尚未确认，核对时只恢复这次许可变更，不启动脚本。','The original request is unconfirmed. Reviewing only recovers that permission change; it does not start a script.')}</p>}
  {discarded&&<p role="status">{t('recovery.discarded')}</p>}
  {receipt&&loaded.current===here&&<p role="status">{c('原请求已确认；当前许可以上方最新状态为准。','The original request is confirmed; use the latest permission state above.')} {dateTime(receipt.createdAt)}</p>}
 </section>
}

/** 原安装已卸载或当前在目录中时，仍可凭原请求核对；不依赖该安装的详情读取成功。 */
export function SkillProgramPermissionRecovery({api,activeInstallationId,onOpenInstallation}:{api:SkillProgramPermissionApi;activeInstallationId:string|undefined;onOpenInstallation:(id:string)=>void}){
 useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot)
 const {locale,t}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const [outcome,setOutcome]=useState<{api:SkillProgramPermissionApi;result:SkillProgramPermissionChange}>(),[error,setError]=useState<unknown>(),[discarded,setDiscarded]=useState(false),scope=useRef(api),generation=useRef(0)
 scope.current=api
 useEffect(()=>{generation.current++;setOutcome(undefined);setError(undefined);setDiscarded(false);return()=>{generation.current++}},[api])
 const pending=api.pending(),recoveryError=api.recoveryMessage(),busy=api.isBusy(),result=outcome?.api===api?outcome.result:undefined
 if(pending&&pending.installationId===activeInstallationId||!pending&&!recoveryError&&!result&&!discarded||!pending&&recoveryError&&activeInstallationId)return null
 const recover=async()=>{
  if(!pending||busy)return;const token=++generation.current;setError(undefined);setOutcome(undefined)
  try{const result=await api.recover(pending.installationId);if(scope.current===api&&generation.current===token)setOutcome({api,result})}
  catch(cause){if(scope.current===api&&generation.current===token)setError(cause)}
 }
 return <section className={css.sheet} aria-label={c('待核对的程序许可','Pending program permission')}>
  <h3>{c('核对原程序许可请求','Review original program permission request')}</h3>
  {pending&&<><p>{c('此请求属于安装：','This request belongs to installation: ')}{pending.installationId}</p><p>{c('核对只恢复原许可变更，不启动脚本；安装已卸载时也可核对。','Reviewing only recovers the original permission change, without starting a script. It also works after the installation is removed.')}</p><div className={css.buttons}><button type="button" disabled={busy} onClick={()=>void recover()}>{c('核对原程序许可请求','Review original program permission request')}</button><button type="button" disabled={busy} onClick={()=>onOpenInstallation(pending.installationId)}>{c('查看原技能安装','View original skill installation')}</button></div></>}
  {(error||recoveryError)&&<p role="alert">{localizeWorkError(locale,error||recoveryError)}</p>}
  {recoveryError&&<><p>{t('recovery.nextStep')}</p><button type="button" disabled={busy} onClick={()=>{api.discard();setDiscarded(true)}}>{t('recovery.discard')}</button></>}
  {discarded&&<p role="status">{t('recovery.discarded')}</p>}
  {result&&<p role="status">{c('原请求已确认。','The original request is confirmed.')} {result.current===null?c('原安装已卸载，当前没有运行许可。','The installation has been removed and has no current program permission.'):result.current.state==='granted'?c('该安装当前允许程序运行。','Program execution is currently allowed for that installation.'):c('该安装当前程序运行许可已撤销。','Program permission is currently revoked for that installation.')}</p>}
 </section>
}
