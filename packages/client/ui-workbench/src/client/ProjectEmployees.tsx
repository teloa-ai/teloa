import {useEffect,useRef,useState} from 'react'
import type {ProjectEmployeePage,ProjectEmployeeMutation,ProjectItem,WorkProject} from '@teloa/contract'
import type {ProjectApi} from './project-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './ProjectEmployees.module.css'

/** 成员写操作只发生在点击添加／移出时，不从关联、任务或候选读取效果推导。 */
export function ProjectEmployees({api,project}:{api:ProjectApi;project:WorkProject}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en,service=api.employees
 const [page,setPage]=useState<ProjectEmployeePage>(),[error,setError]=useState<unknown>(),[busy,setBusy]=useState(false),[adding,setAdding]=useState(false),[query,setQuery]=useState(''),[candidates,setCandidates]=useState<ProjectItem[]>([]),[selected,setSelected]=useState<string[]>([]),[searching,setSearching]=useState(false)
 const live=useRef(true),sequence=useRef(0)
 useEffect(()=>{live.current=true;return()=>{live.current=false;sequence.current++}},[])
 const refresh=async(append=false)=>{
  const turn=++sequence.current
  try{const next=await service.list(project.id,append?page?.nextCursor??null:null);if(!live.current||turn!==sequence.current)return
   if(append&&page&&page.revision!==next.revision){const restarted=await service.list(project.id);if(live.current&&turn===sequence.current){setPage(restarted);setError(undefined)}return}
   setPage(previous=>append&&previous?{...next,rows:[...previous.rows,...next.rows]}:next);setError(undefined)
  }catch(cause){if(live.current&&turn===sequence.current)setError(cause)}
 }
 useEffect(()=>{void refresh()},[service,project.id])
 useEffect(()=>{if(!adding)return;let active=true;setSearching(true);const timer=setTimeout(()=>{void api.candidates(project.scope,'role',query).then(rows=>{if(active)setCandidates(rows)},cause=>{if(active)setError(cause)}).finally(()=>{if(active)setSearching(false)})},200);return()=>{active=false;clearTimeout(timer)}},[adding,api,project.scope,query])
 const run=async(operation:()=>Promise<unknown>)=>{if(busy)return;setBusy(true);setError(undefined);try{await operation();if(live.current){setSelected([]);setAdding(false);await refresh()}}catch(cause){if(live.current)setError(cause)}finally{if(live.current)setBusy(false)}}
 const change=(changes:ProjectEmployeeMutation['changes'])=>page&&run(()=>service.change(project.id,page.revision,changes))
 let pending:ProjectEmployeeMutation|undefined,damaged=false
 try{pending=service.pending()}catch{damaged=true}
 const pendingHere=pending?.projectId===project.id,blocked=busy||!!pending||damaged
 return <section className={css.panel} aria-label={c('项目成员','Project members')}>
  <header><h3>{c('项目成员','Project members')}</h3><button type="button" disabled={busy} onClick={()=>void refresh()}>{c('刷新','Refresh')}</button>{project.state!=='archived'&&<button type="button" disabled={blocked||!page} onClick={()=>setAdding(value=>!value)}>{adding?c('收起','Close'):c('添加成员','Add members')}</button>}</header>
  <p>{c('由你手动维护名单。交办、自动化和协作不会自动添加成员；移出后停止该员工的项目访问。','You maintain this roster. Tasks, automation and collaboration never add members; removing a member ends their project access.')}</p>
  {error!==undefined&&<p role="alert">{localizeWorkError(locale,error)}</p>}
  {(pending||damaged)&&!busy&&<p role="status">{damaged?c('成员修改恢复记录不可读，请保留记录并核对。','The saved member change cannot be read. Keep it for verification.'):pendingHere?c('上次修改结果待核对。','The previous change needs verification.'):c('另一个项目的成员修改结果待核对，请先回到原项目处理。','Verify the pending change in its original project first.')}{pendingHere&&<button type="button" disabled={busy} onClick={()=>void run(()=>service.retry())}>{c('重试原请求','Retry original request')}</button>}</p>}
  {!page?<p role="status">{error===undefined?c('正在读取成员名单…','Loading members…'):c('暂时无法读取成员名单，请刷新重试。','Members are unavailable. Refresh to retry.')}</p>:!page.rows.length?<p>{c('尚未设置成员，请先手动添加。','No members yet. Add them before assigning project work.')}</p>:<ul>{page.rows.map(member=><li key={member.roleId}><span><strong>{member.name??c('员工不可用','Employee unavailable')}</strong><small>{member.state==='removed'?c('已移出','Removed'):member.roleState==='active'?c('有效成员','Active member'):c('成员暂不可执行','Member unavailable for execution')}</small></span>{member.state==='active'?<button type="button" disabled={blocked} onClick={()=>void change([{roleId:member.roleId,state:'removed'}])}>{c('移出','Remove')}</button>:project.state!=='archived'&&member.roleState!==null&&member.roleState!=='retired'?<button type="button" disabled={blocked} onClick={()=>void change([{roleId:member.roleId,state:'active'}])}>{c('重新添加','Add again')}</button>:null}</li>)}</ul>}
  {page?.nextCursor&&<button type="button" disabled={busy} onClick={()=>void refresh(true)}>{c('更多成员','More members')}</button>}
  {adding&&<div className={css.picker}><label>{c('搜索员工','Search employees')}<input value={query} disabled={blocked} onChange={event=>setQuery(event.target.value)}/></label>{searching?<p role="status">{c('正在搜索…','Searching…')}</p>:<ul>{candidates.filter(row=>!page?.rows.some(member=>member.roleId===row.id&&member.state==='active')).map(row=><li key={row.id}><label><input type="checkbox" disabled={blocked} checked={selected.includes(row.id)} onChange={event=>setSelected(ids=>event.target.checked?[...ids,row.id]:ids.filter(id=>id!==row.id))}/>{row.title}</label></li>)}</ul>}<button type="button" disabled={blocked||!selected.length||selected.length>100} onClick={()=>void change(selected.map(roleId=>({roleId,state:'active'})))}>{c('添加所选成员','Add selected members')}</button></div>}
 </section>
}
