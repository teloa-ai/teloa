import {useEffect,useRef,useState} from 'react'
import {applicationKey,applicationDefinitionHash,type ApplicationPreparation,type ApplicationAdoptionResource,WorkError} from '@teloa/contract'
import type {ApplicationAdoptionApi} from './application-adoption-api.js'
import {ApplicationDefinitionPreview} from './ApplicationDefinitionPreview.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'

/** 完整定义按当前团队实际采用读取，不能拿原包或同名安装代替。 */
export function TeamApplicationDetail({api,loadId,itemInstanceId,expected}:{api:ApplicationAdoptionApi;loadId:string;itemInstanceId:string;expected:ApplicationPreparation|undefined}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const [source,setSource]=useState<ApplicationAdoptionResource>(),[error,setError]=useState<unknown>(),[revision,setRevision]=useState(0),sequence=useRef(0)
 const scope=loadId+':'+itemInstanceId,known=useRef({scope,expected}),loaded=useRef('')
 if(known.current.scope!==scope)known.current={scope,expected}
 else if(expected)known.current.expected=expected
 // 清单写后短暂失效不卸载正在配置的应用；采用摘要真正改变时才重新读取定义。
 const fixed=known.current.expected,identity=scope+':'+(fixed?.definitionHash??'')
 useEffect(()=>{const token=++sequence.current;loaded.current='';setSource(undefined);setError(undefined)
  if(!fixed)return
  void api.directory(loadId).then(result=>{
   const state=result.items.find(s=>s.itemInstanceId===itemInstanceId),current=state?.current
   if(!current||applicationKey(current.definition)!==fixed.application||current.definition.version!==fixed.version||applicationDefinitionHash(current.definition)!==fixed.definitionHash)throw new WorkError('teloa/version-conflict','团队应用采用已变化，请重新核对准备清单。')
   if(sequence.current===token){loaded.current=identity;setSource(current)}
  }).catch(cause=>{if(sequence.current===token)setError(cause)})
  return()=>{sequence.current++}
 },[api,identity,revision])
 const current=loaded.current===identity?source:undefined
 return <section aria-label={c('团队应用配置','Team application configuration')}>
  {error?<p role="alert">{localizeWorkError(locale,error)}</p>:!current&&<p role="status">{c('正在核对当前采用的应用…','Checking the adopted application…')}</p>}
  {!!error&&<button type="button" onClick={()=>setRevision(v=>v+1)}>{c('重新读取应用','Reload application')}</button>}
  {current&&<ApplicationDefinitionPreview key={identity} definition={current.definition} source={current} configure presetSource={{loadId,itemInstanceId,rolesKey:fixed?.checks.flatMap(check=>check.subject?.kind==='employee'?[check.subject.id]:[]).sort().join(',')??''}}/>}
 </section>
}
