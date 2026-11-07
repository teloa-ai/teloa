import {useEffect,useRef,useState,useSyncExternalStore} from 'react'
import type {MarketCategoryDefinition,MarketTaxonomyDimension,MarketCategoryChange} from '@teloa/contract'
import type {MarketCategoryApi} from './market-category-api.js'
import {useI18n} from './i18n/provider.js'
import {getTaxonomyLabel} from './market-taxonomy-filter.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './MarketCategorySettings.module.css'

export const marketCategorySettingsTitle=(locale:string)=>locale.startsWith('zh')?'市场分类':'Market categories'
type Editor={category:MarketCategoryDefinition;existing:boolean;revision:number;dimension:MarketTaxonomyDimension}
export function MarketCategorySettings({api}:{api:MarketCategoryApi}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const state=useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot),configuration=state.configuration
 const [dimension,setDimension]=useState<MarketTaxonomyDimension>('functions'),[selected,setSelected]=useState<string[]>([]),[editor,setEditor]=useState<Editor>(),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(),[message,setMessage]=useState('')
 const editorKey=useRef<HTMLInputElement>(null),editorName=useRef<HTMLInputElement>(null)
 useEffect(()=>{if(editor)(editor.existing?editorName:editorKey).current?.focus()},[!!editor,editor?.existing])
 useEffect(()=>{void api.refresh().catch(()=>{});try{api.pending()}catch(cause){setError(cause)}},[api])
 const rows=configuration[dimension]
 const run=async(operation:()=>Promise<unknown>)=>{
  if(busy)return
  setBusy(true);setError(undefined);setMessage('')
  try{await operation();setSelected([]);setEditor(undefined);setMessage(c('分类已保存。','Categories saved.'))}
  catch(cause){setError(cause)}finally{setBusy(false)}
 }
 const save=(changes:MarketCategoryChange[],revision=configuration.revision)=>run(()=>api.configure(changes,revision))
 const batch=(kind:'enable'|'disable'|'remove')=>{
  const changes:MarketCategoryChange[]=rows.filter(row=>selected.includes(row.key)&&row.key!=='other').map(row=>kind==='remove'?{dimension,kind:'remove',key:row.key}:{dimension,kind:'save',category:{...row,enabled:kind==='enable'}})
  if(changes.length)void save(changes)
 }
 const change=(patch:Partial<MarketCategoryDefinition>)=>setEditor(value=>value?{...value,category:{...value.category,...patch}}:value)
 let pending=false
 try{pending=!!api.pending()}catch{pending=true}
 return <section className={css.page} aria-label={marketCategorySettingsTitle(locale)}>
  <h2>{marketCategorySettingsTitle(locale)}</h2>
  <p>{c('管理资源的用途和行业分类。未配置或停用的分类显示为“其它”；补充相同标识后，已有资源会自动归类。','Manage purpose and industry categories. Missing or disabled categories appear under Other; adding the same key reclassifies existing resources.')}</p>
  <div className={css.actions} role="group" aria-label={c('分类维度','Category dimension')}>
   {(['functions','industries'] as const).map(axis=><button type="button" key={axis} aria-pressed={dimension===axis} disabled={busy||!!editor} onClick={()=>{setDimension(axis);setSelected([])}}>{axis==='functions'?c('用途分类','Purposes'):c('行业分类','Industries')}</button>)}
   <button type="button" disabled={busy||state.loading} onClick={()=>void api.refresh().catch(setError)}>{c('刷新','Refresh')}</button>
  </div>
  {!!(error||state.error)&&<p role="alert">{localizeWorkError(locale,error??state.error)}</p>}
  {message&&<p role="status">{message}</p>}
  {pending&&<div role="status"><p>{c('上次保存结果尚未核对，请重试原请求。','The previous save needs verification. Retry the original request.')}</p><button type="button" disabled={busy} onClick={()=>void run(()=>api.retry())}>{c('重试保存','Retry save')}</button></div>}
  {!state.loaded?<p role="status">{state.loading?c('正在读取分类…','Loading categories…'):c('分类暂不可用，请刷新重试。','Categories unavailable. Refresh to retry.')}</p>:<>
   <div className={css.actions}>
    <button type="button" disabled={busy||pending||!!editor} onClick={()=>setEditor({dimension,existing:false,revision:configuration.revision,category:{key:'',label:'',labels:{},description:'',order:Math.max(0,...rows.map(row=>row.order))+1,enabled:true}})}>{c('新增分类','Add category')}</button>
    {(['enable','disable','remove'] as const).map(kind=><button type="button" key={kind} disabled={busy||pending||!selected.length||!!editor} onClick={()=>batch(kind)}>{kind==='enable'?c('启用所选','Enable selected'):kind==='disable'?c('停用所选','Disable selected'):c('删除所选','Delete selected')}</button>)}
    <span>{c('修订','Revision')} {configuration.revision}</span>
   </div>
   {!editor&&<ul className={css.list}>
    {rows.map(row=><li key={row.key}>
     <label className={css.check}><input type="checkbox" aria-label={c('选择 ','Select ')+row.label} disabled={row.key==='other'||busy||pending||!!editor} checked={selected.includes(row.key)} onChange={event=>setSelected(keys=>event.target.checked?[...keys,row.key]:keys.filter(key=>key!==row.key))}/><span><strong>{getTaxonomyLabel(dimension==='functions'?'function':'industry',row.key,locale,configuration)}</strong><small>{row.key} · {row.enabled?c('已启用','Enabled'):c('已停用','Disabled')}</small>{row.description&&<small>{row.description}</small>}</span></label>
     <button type="button" disabled={busy||pending||!!editor} onClick={()=>setEditor({dimension,existing:true,revision:configuration.revision,category:structuredClone(row)})}>{c('编辑','Edit')}</button>
    </li>)}
   </ul>}
  </>}
  {editor&&<form className={css.form} onSubmit={event=>{event.preventDefault();void save([{dimension:editor.dimension,kind:'save',category:editor.category}],editor.revision)}}>
   <h3>{editor.existing?c('编辑分类','Edit category'):c('新增分类','Add category')}</h3>
   <label>{c('稳定标识','Stable key')}<input ref={editorKey} required value={editor.category.key} disabled={editor.existing||busy} maxLength={96} placeholder={dimension==='functions'?'incident-review':'technology/review'} onChange={event=>change({key:event.target.value})}/></label>
   <label>{c('显示名称','Display name')}<input ref={editorName} required value={editor.category.label} disabled={busy} maxLength={120} onChange={event=>change({label:event.target.value})}/></label>
   <label>{c('说明','Description')}<textarea value={editor.category.description} disabled={busy} maxLength={1000} onChange={event=>change({description:event.target.value})}/></label>
   <label>{c('排序（数值小的在前）','Order (lowest first)')}<input required type="number" min={0} max={100000} value={editor.category.order} disabled={busy} onChange={event=>change({order:Number(event.target.value)})}/></label>
   <label className={css.check}><input type="checkbox" checked={editor.category.enabled} disabled={busy||editor.category.key==='other'} onChange={event=>change({enabled:event.target.checked})}/>{c('启用','Enabled')}</label>
   <details><summary>{c('多语言名称','Localized names')}</summary>{['en','zh-CN','zh-Hant','ja','ko','vi','es','fr','de','pt'].map(language=><label key={language}>{language}<input value={editor.category.labels[language]??''} maxLength={120} disabled={busy} onChange={event=>{const labels={...editor.category.labels};if(event.target.value)labels[language]=event.target.value;else delete labels[language];change({labels})}}/></label>)}</details>
   <div className={css.actions}><button type="submit" disabled={busy||pending}>{busy?c('正在保存…','Saving…'):c('保存','Save')}</button><button type="button" disabled={busy} onClick={()=>setEditor(undefined)}>{c('取消','Cancel')}</button></div>
  </form>}
 </section>
}
