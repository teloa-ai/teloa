import {useEffect,useMemo,useRef,useState} from 'react'
import {applicationKey,applicationOperationGrants,readApplicationMcpCatalog,type TeamConfigurationComposition} from '@teloa/contract'
import {useApplicationAccessApi} from './ApplicationAccessPanel.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './TeamConfigurationHistory.module.css'

type Check={checkedAt:string;count:number;missing:string[];changed:string[];grantState:'known'|'missing'|'unknown'}|{error:string}

export function TeamRestoredRemoteServices({scope,snapshot,restored=false}:{scope:string;snapshot:TeamConfigurationComposition;restored?:boolean}){
 const api=useApplicationAccessApi(),{t,locale,dateTime}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 const [checks,setChecks]=useState<Record<string,Check>>({}),[checking,setChecking]=useState<string>()
 const request=useRef(0),busy=useRef(false)
 useEffect(()=>{
  setChecking(undefined);setChecks({})
  return()=>{request.current++;busy.current=false}
 },[api])
 const rows=useMemo(()=>{
  if(!('applications'in snapshot))return []
  const names=new Map(snapshot.employees.map(role=>[role.roleId,role.definition.name])),connections=new Map(snapshot.applications.connections.map(connection=>[connection.id,connection]))
  return snapshot.applications.employees.flatMap(employee=>employee.connections.flatMap(id=>{
   const connection=connections.get(id)!,capabilities=connection.definition.capabilities
   return capabilities.kind==='http'||capabilities.kind==='mcp'&&capabilities.transport==='http'?[{key:employee.roleId+':'+id,roleId:employee.roleId,name:names.get(employee.roleId)??employee.roleId,connection}]:[]
  }))
 },[snapshot])
 const check=async({key,roleId,connection}:typeof rows[number])=>{
  if(!api||busy.current)return
  busy.current=true;const token=++request.current;setChecking(key)
  try{
   await api.refresh(true,true)
   if(request.current!==token)return
   const {value,roles}=api.getSnapshot(),current=value?.connections.find(c=>c.id===connection.id),role=roles?.find(r=>r.id===roleId)
   const capabilities=current?.definition.capabilities
   const selected=value?.selections?.find(selection=>selection.roleId===roleId)
   if(!current||current.libraryEntryId!==connection.libraryEntryId||capabilities?.kind!=='mcp'||capabilities.transport!=='http'
    ||!role||!role.scopes.includes(scope)||role.state==='retired'||selected&&!selected.connectionIds.includes(connection.id)){
    throw Error(t('teamConfiguration.remote.currentChanged'))
   }
   const catalog=readApplicationMcpCatalog(await api.discover({kind:'employee',id:roleId},current.id))
   if(request.current!==token)return
   const binding=api.getSnapshot().value?.bindings.find(b=>b.connectionId===current.id&&b.subject.kind==='employee'&&b.subject.id===roleId&&b.state==='active')
   if(catalog.state!=='ready'||catalog.connectionId!==current.id||catalog.bindingId!==binding?.id||catalog.bindingVersion!==binding.version)throw Error(t('teamConfiguration.remote.currentChanged'))
   const allowed=await api.rolePermissions(roleId).catch(()=>undefined)
   if(request.current!==token)return
   const discovered=catalog.tools.filter(tool=>tool.available)
   const tools=new Map(discovered.filter(tool=>tool.execution?.taskSupport!=='required').map(tool=>[tool.name,tool]))
   const missing=capabilities.requiredTools.filter(name=>!tools.has(name))
   const grants=allowed?.grant?.state==='active'?applicationOperationGrants(allowed.grant.rules).filter(g=>g.application===applicationKey(current.definition)&&g.connectionId===current.id):[]
   const changed=grants.filter(grant=>{const tool=tools.get(grant.operation);return !tool||tool.hash!==grant.toolHash||tool.revision!==grant.toolRevision}).map(grant=>grant.operation)
   const grantState=!allowed?'unknown':grants.length?'known':'missing'
   setChecks(previous=>({...previous,[key]:{checkedAt:catalog.checkedAt,count:discovered.length,missing,changed,grantState}}))
  }catch(error){if(request.current===token)setChecks(previous=>({...previous,[key]:{error:localizeWorkError(locale,error)}}))}
  finally{if(request.current===token){busy.current=false;setChecking(undefined)}}
 }
 if(!rows.length)return null
 return <section className={css.businessRestore} aria-label={t('teamConfiguration.remote.title')}>
  <h5>{t('teamConfiguration.remote.title')}</h5>
  <p role="status">{t(restored?'teamConfiguration.remote.restored':'teamConfiguration.remote.preview')}</p>
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.remote.connections',{count:rows.length})}</summary>{open&&<>
   <ul className={css.changes}>{rows.slice(0,limit).map(row=>{
    const result=checks[row.key],isMcp=row.connection.definition.capabilities.kind==='mcp'
    return <li key={row.key}><strong>{row.name} · {row.connection.name}</strong><p>{row.connection.definition.title} · {row.connection.definition.version} · {row.connection.environment}</p>
     {result&&'error'in result?<p role="alert">{t('teamConfiguration.remote.failed')} {result.error}</p>:result?<>
      <p role="status">{t('teamConfiguration.remote.observed',{count:result.count,time:dateTime(result.checkedAt)})}</p>
      {!!result.missing.length&&<p>{t('teamConfiguration.remote.missing',{tools:result.missing.join('、')})}</p>}
      {!!result.changed.length&&<p>{t('teamConfiguration.remote.changed',{tools:result.changed.join('、')})}</p>}
      {result.grantState!=='known'&&<p>{t(result.grantState==='missing'?'teamConfiguration.remote.grantsMissing':'teamConfiguration.remote.grantsUnknown')}</p>}
     </>:<p>{t(isMcp?'teamConfiguration.remote.pending':'teamConfiguration.remote.httpPending')}</p>}
     {restored&&api&&isMcp&&<button type="button" disabled={checking!==undefined} onClick={()=>void check(row)}>{t(checking===row.key?'teamConfiguration.remote.checking':'teamConfiguration.remote.check')}</button>}
    </li>
   })}</ul>
   {limit<rows.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
  </>}</details>
 </section>
}
