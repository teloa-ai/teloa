import {useEffect,useRef,useState} from 'react'
import {applicationHttpMethods,readApplicationHttpScopeText,type ApplicationHttpRule,type ApplicationHttpFields} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import css from './ApplicationAccessPanel.module.css'

type FieldDraft={all:boolean;names:string;required:string}
type RuleDraft={paths:ApplicationHttpRule['paths'];methods:ApplicationHttpRule['methods'];headers:FieldDraft;query:FieldDraft;bodyKind:ApplicationHttpRule['body']['kind'];body:FieldDraft;contentType:string}
const fieldDraft=(field:ApplicationHttpFields):FieldDraft=>({all:field.allowed===null,names:field.allowed?.join('\n')??'',required:JSON.stringify(field.required,null,2)})
const emptyFields=():FieldDraft=>({all:false,names:'',required:'{}'})
const emptyRule=():RuleDraft=>({paths:[{path:'',match:'exact'}],methods:[],headers:emptyFields(),query:emptyFields(),bodyKind:'none',body:emptyFields(),contentType:'text/plain'})
const decode=(value:string):RuleDraft[]=>{
 try{return readApplicationHttpScopeText(value).rules.map(rule=>({paths:rule.paths,methods:rule.methods,headers:fieldDraft(rule.headers),query:fieldDraft(rule.query),bodyKind:rule.body.kind,body:'fields'in rule.body?fieldDraft(rule.body.fields):emptyFields(),contentType:rule.body.kind==='text'?rule.body.contentType:'text/plain'}))}catch{return [emptyRule()]}
}
const jsonDraft=(value:string):unknown=>{try{return JSON.parse(value)}catch{return value}}
const encodeFields=(field:FieldDraft)=>({allowed:field.all?null:field.names.split(/[\n,]/).map(value=>value.trim()).filter(Boolean),required:jsonDraft(field.required)})
const encode=(draft:RuleDraft[])=>JSON.stringify({rules:draft.map(rule=>({paths:rule.paths,methods:rule.methods,headers:encodeFields(rule.headers),query:encodeFields(rule.query),body:rule.bodyKind==='none'?{kind:'none'}:rule.bodyKind==='text'?{kind:'text',contentType:rule.contentType}:{kind:rule.bodyKind,fields:encodeFields(rule.body)}}))})
export const emptyApplicationHttpScope=()=>encode([emptyRule()])
export const applicationHttpScopeReady=(value:string)=>{try{return readApplicationHttpScopeText(value).rules.length>0}catch{return false}}

function FieldEditor({value,onChange,headers=false}:{value:FieldDraft;onChange:(value:FieldDraft)=>void;headers?:boolean}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 return <>
  {!headers&&<label className={css.check}><input type="checkbox" checked={value.all} onChange={event=>onChange({...value,all:event.target.checked})}/>{c('允许未列出的字段','Allow unlisted fields')}</label>}
  {!value.all&&<label>{headers?c('允许的请求头（每行一个）','Allowed headers (one per line)'):c('允许的字段（每行一个）','Allowed fields (one per line)')}<textarea aria-label={headers?c('允许的请求头（每行一个）','Allowed headers (one per line)'):c('允许的字段（每行一个）','Allowed fields (one per line)')} rows={2} value={value.names} onChange={event=>onChange({...value,names:event.target.value})}/></label>}
  <label>{c('必须提供的字段及允许值','Required fields and allowed values')}<textarea aria-label={c('必须提供的字段及允许值','Required fields and allowed values')} rows={3} placeholder={'{"tenant":["security"]}'} value={value.required} onChange={event=>onChange({...value,required:event.target.value})}/></label>
  <p className={css.muted}>{c('填写 JSON 对象，例如 {"tenant":["security"]}。空对象表示没有必填值限制；请求头、查询及表单的值使用字符串。','Use a JSON object, for example {"tenant":["security"]}. An empty object adds no required values. Header, query, and form values are strings.')}</p>
 </>
}
export function ApplicationHttpScopeEditor({value,onChange,disabled}:{value:string;onChange:(value:string)=>void;disabled:boolean}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en,[draft,setDraft]=useState(()=>decode(value)),last=useRef(value)
 useEffect(()=>{if(last.current!==value){last.current=value;setDraft(decode(value))}},[value])
 const change=(next:RuleDraft[])=>{setDraft(next);last.current=encode(next);onChange(last.current)}
 const update=(at:number,patch:Partial<RuleDraft>)=>change(draft.map((rule,index)=>index===at?{...rule,...patch}:rule))
 return <fieldset disabled={disabled}><legend>{c('受限 HTTP 范围','Restricted HTTP scope')}</legend>
  <p>{c('每个请求必须完整满足下面某一条范围。路径相对于连接的基础地址；不能更换主机、覆盖认证或跟随重定向。','Each request must fully match one scope below. Paths are relative to the connection base address; requests cannot change hosts, override authentication, or follow redirects.')}</p>
  {draft.map((rule,index)=><fieldset key={index}><legend>{c(`范围 ${index+1}`,`Scope ${index+1}`)}</legend>
   {rule.paths.map((path,at)=><div key={at}>
    <label>{c('允许的路径','Allowed path')}<input placeholder="/services/search" value={path.path} onChange={event=>update(index,{paths:rule.paths.map((item,i)=>i===at?{...item,path:event.target.value}:item)})}/></label>
    <label>{c('路径匹配方式','Path matching')}<select aria-label={c('路径匹配方式','Path matching')} value={path.match} onChange={event=>update(index,{paths:rule.paths.map((item,i)=>i===at?{...item,match:event.target.value as 'exact'|'prefix'}:item)})}><option value="exact">{c('仅此路径','Exact path')}</option><option value="prefix">{c('此路径及下级路径','This path and descendants')}</option></select></label>
    {rule.paths.length>1&&<button type="button" onClick={()=>update(index,{paths:rule.paths.filter((_item,i)=>i!==at)})}>{c('移除此路径','Remove path')}</button>}
   </div>)}
   <button type="button" disabled={rule.paths.length>=32} onClick={()=>update(index,{paths:[...rule.paths,{path:'',match:'exact'}]})}>{c('添加路径','Add path')}</button>
   <fieldset><legend>{c('允许的方法','Allowed methods')}</legend>{applicationHttpMethods.map(method=><label key={method} className={css.check}><input type="checkbox" checked={rule.methods.includes(method)} onChange={event=>update(index,{methods:event.target.checked?[...rule.methods,method]:rule.methods.filter(value=>value!==method)})}/>{method}</label>)}</fieldset>
   <details><summary>{c('查询参数','Query parameters')}</summary><FieldEditor value={rule.query} onChange={query=>update(index,{query})}/></details>
   <details><summary>{c('附加请求头','Additional request headers')}</summary><p>{c('认证、目标、方法覆盖和传输控制头不能由调用者设置；内容类型由请求体格式决定。','Callers cannot set authentication, target, method-override, or transport headers. The body format determines content type.')}</p><FieldEditor headers value={rule.headers} onChange={headers=>update(index,{headers})}/></details>
   <label>{c('请求体格式','Request body format')}<select aria-label={c('请求体格式','Request body format')} value={rule.bodyKind} onChange={event=>update(index,{bodyKind:event.target.value as RuleDraft['bodyKind']})}><option value="none">{c('不允许请求体','No request body')}</option><option value="json">{c('JSON 对象','JSON object')}</option><option value="form">{c('表单','Form')}</option><option value="text">{c('原始文本（不限制字段）','Raw text (no field restrictions)')}</option></select></label>
   {(rule.bodyKind==='json'||rule.bodyKind==='form')&&<fieldset><legend>{c('请求体字段','Request body fields')}</legend><FieldEditor value={rule.body} onChange={body=>update(index,{body})}/></fieldset>}
   {rule.bodyKind==='text'&&<><label>{c('内容类型','Content type')}<input value={rule.contentType} onChange={event=>update(index,{contentType:event.target.value})}/></label><p>{c('原始文本按完整内容发送，不校验其中的字段或查询语言。需要必填参数或业务范围限制时，选择 JSON、表单或命名操作。','Raw text is sent unchanged; fields and query languages are not checked. Use JSON, form fields, or a named operation when parameter constraints are required.')}</p></>}
   <button type="button" onClick={()=>change(draft.filter((_item,i)=>i!==index))}>{c('移除此范围','Remove scope')}</button>
  </fieldset>)}
  <button type="button" disabled={draft.length>=32} onClick={()=>change([...draft,emptyRule()])}>{c('添加请求范围','Add request scope')}</button>
  {!applicationHttpScopeReady(value)&&<p role="alert">{c('请补全路径、方法和参数范围后保存。','Complete paths, methods, and parameter constraints before saving.')}</p>}
 </fieldset>
}
