import {useEffect,useRef,useState} from 'react'
import {applicationKey,type ApplicationTarget,type ApplicationConnection} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './ProjectApplicationTargets.module.css'

export type ApplicationTargetEditorConfiguration={id:string;version:number;targets:ApplicationTarget[];basisVersion?:number}
export type ApplicationTargetEditorView={configuration:ApplicationTargetEditorConfiguration;candidates:ApplicationConnection[]}
export type ApplicationTargetEditorApi={get:(id:string)=>Promise<ApplicationTargetEditorView>;pending:()=>{id:string}|undefined;change:(configuration:ApplicationTargetEditorConfiguration)=>Promise<unknown>;retry:()=>Promise<unknown>}
type Props={api:ApplicationTargetEditorApi;id:string;kind:'project'|'task';unavailable:boolean;basisVersion?:number;changed?:()=>void}
export function ApplicationTargetsEditor(props:Props){
 const {api,id}=props,origin=useRef({api,id,key:0})
 if(origin.current.api!==api||origin.current.id!==id)origin.current={api,id,key:origin.current.key+1}
 return <TargetPanel key={origin.current.key} {...props}/>
}
function TargetPanel({api,id,kind,unavailable,basisVersion,changed}:Props){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const [open,setOpen]=useState(false),[view,setView]=useState<ApplicationTargetEditorView>(),[draft,setDraft]=useState<ApplicationTargetEditorConfiguration>(),[error,setError]=useState<unknown>(),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(false)
 const live=useRef(true),sequence=useRef(0),saving=useRef(false)
 useEffect(()=>{live.current=true;return()=>{live.current=false;sequence.current++}},[api])
 let pending:{id:string}|undefined,damaged=false
 try{pending=api.pending()}catch{damaged=true}
 const refresh=async(reset=false)=>{
  const turn=++sequence.current;setLoading(true)
  try{const value=await api.get(id);if(!live.current||turn!==sequence.current)return;setView(value);setDraft(old=>reset||!old?value.configuration:old);setError(undefined)}catch(cause){if(live.current&&turn===sequence.current)setError(cause)}finally{if(live.current&&turn===sequence.current)setLoading(false)}
 }
 useEffect(()=>{if(open&&(!view||basisVersion!==undefined&&view.configuration.basisVersion!==undefined&&basisVersion>view.configuration.basisVersion))void refresh()},[open,api,id,basisVersion])
 const run=async(action:()=>Promise<unknown>)=>{if(saving.current)return;saving.current=true;setBusy(true);setError(undefined);setNotice(false);sequence.current++
  try{await action();if(live.current){changed?.();await refresh(true);if(live.current)setNotice(true)}}catch(cause){if(live.current)setError(cause)}finally{saving.current=false;if(live.current)setBusy(false)}
 }
 const blocked=busy||loading||!!pending||damaged||unavailable,stale=!!draft&&!!view&&(draft.version!==view.configuration.version||draft.basisVersion!==view.configuration.basisVersion||basisVersion!==undefined&&draft.basisVersion!==undefined&&basisVersion>draft.basisVersion)
 const keys=[...new Set([...(view?.candidates.map(item=>applicationKey(item.definition))??[]),...(draft?.targets.map(item=>item.application)??[])])].sort()
 return <section className={css.panel} aria-label={kind==='project'?c('项目默认应用连接','Project application defaults'):c('任务应用目标','Task application targets')}>
  <header><h3>{kind==='project'?c('项目默认应用连接','Project application defaults'):c('任务应用目标','Task application targets')}</h3><button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?c('收起','Close'):kind==='project'?c('配置默认连接','Configure defaults'):c('选择应用目标','Select application targets')}</button></header>
  {open&&<>
   <p>{kind==='task'?c('为此任务明确选择连接，优先于项目和执行人的默认配置。已准备的工作及原会话续办保持原目标；改变连接需要重新准备工作。','Select connections for this task before project or executor defaults. Prepared work and continuations keep their original targets; changing a connection requires new preparation.'):c('用于后续项目工作，优先于员工或本人的默认连接。每位执行人仍须具有自己的账号绑定和操作权限；已准备的工作保持原目标。','Used for future project work before employee or owner defaults. Each executor still needs their own account binding and permissions. Prepared work keeps its original target.')}</p>
   <p>{kind==='task'?c('候选只包含当前负责人已获准使用的连接。选择目标不授予账号或工具权限；目标不可用时不会自动回退。','Only connections authorized for the current executor are listed. Selecting a target grants no account or tool permissions; an unavailable target never falls back.'):c('候选来自你或手动加入项目的成员已获准使用的连接。默认连接不可用时会提示配置，不会自动改用其他账号或环境。','Candidates are connections already authorized for you or manually added members. An unavailable default requires attention; work never silently switches accounts or environments.')}</p>
   {error!==undefined&&<p role="alert">{localizeWorkError(locale,error)}</p>}{notice&&<p role="status">{c('已核对保存结果。','Saved result verified.')}</p>}
   {damaged&&<p role="alert">{c('上次修改记录不可读，请保留记录并核对。','The previous change cannot be read. Keep it for verification.')}</p>}
   {pending&&<p role="status">{pending.id===id?c('上次修改结果待核对。','The previous change needs verification.'):c('请先回到原页面核对上次修改。','Verify the previous change in its original page first.')}{pending.id===id&&<button type="button" disabled={busy} onClick={()=>void run(()=>api.retry())}>{c('核对原请求','Verify original request')}</button>}</p>}
   <button type="button" disabled={busy||loading} onClick={()=>void refresh()}>{c('刷新连接配置','Refresh connections')}</button>
   {loading&&!view?<p role="status">{c('正在读取连接配置…','Loading connections…')}</p>:view&&draft&&<form onSubmit={event=>{event.preventDefault();void run(()=>api.change(draft))}}>
    {keys.map(key=>{const candidates=view.candidates.filter(item=>applicationKey(item.definition)===key),selected=draft.targets.find(item=>item.application===key)?.connectionId??'',title=candidates[0]?.definition.title??key
     return <label key={key}><strong>{title}</strong><select aria-label={(kind==='project'?c('默认连接：','Default connection: '):c('任务连接：','Task connection: '))+title} disabled={blocked} value={selected} onChange={event=>{const connectionId=event.target.value;setNotice(false);setDraft({...draft,targets:[...draft.targets.filter(item=>item.application!==key),...(connectionId?[{application:key,connectionId}]:[])]})}}>
      <option value="">{kind==='project'?c('不设置项目默认','No project default'):c('沿用项目或执行人的默认连接','Use project or executor defaults')}</option>
      {selected&&!candidates.some(item=>item.id===selected)&&<option value={selected}>{c('原连接（当前不可用）','Previous connection (unavailable)')}</option>}
      {candidates.map(item=><option key={item.id} value={item.id}>{item.name} · {item.environment}</option>)}
     </select></label>})}
    {!keys.length&&<p>{kind==='project'?c('暂无已授权的应用连接，请先完成本人或项目成员的应用配置。','No authorized connections. Configure applications for you or a project member first.'):c('暂无可用候选，请先确定任务负责人并完成其应用配置。','No candidates. Assign an executor and configure their applications first.')}</p>}
    {stale&&<p role="alert">{c('其他页面已修改配置，或任务负责人已有变化。当前选择已保留，请读取最新配置后重新选择。','Configuration or task assignment changed. Your choices are retained; load the latest configuration before selecting again.')}</p>}
    <footer><button type="button" disabled={busy||loading||!!pending||damaged} onClick={()=>{setDraft(view.configuration);setNotice(false)}}>{c('使用最新配置','Use latest configuration')}</button><button type="submit" disabled={blocked||stale||JSON.stringify(draft.targets)===JSON.stringify(view.configuration.targets)}>{kind==='project'?c('保存项目默认','Save project defaults'):c('保存任务目标','Save task targets')}</button></footer>
   </form>}
  </>}
 </section>
}
