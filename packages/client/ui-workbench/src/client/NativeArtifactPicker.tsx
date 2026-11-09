import {ArtifactAssetPreview,ArtifactAssetDownload} from './ArtifactAssetPreview.tsx'
import type {ArtifactMessageFile} from './artifact-preview.ts'
import {ToolbarIconButton} from './ToolbarIconButton.js'
import {RefreshCw} from 'lucide-react'
import { useEffect,useRef,useState } from 'react'
import { artifactMessageKey,nativeImagePreviewControl,type ArtifactMessage,type ArtifactImage,type NativeArtifactApi,type NativeArtifactPage } from './artifact-native.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import base from './TaskPage.module.css'
import css from './NativeArtifactPicker.module.css'
import {MarkdownPreview} from './knowledge-markdown.js'
import {artifactMessageCopy} from './artifact-message-copy.js'

export function NativeArtifactPicker({sessionId,api,selected,select,assistantName}:{sessionId:string;api:NativeArtifactApi;selected:ArtifactMessage[];select:(message:ArtifactMessage)=>void;assistantName?:string|undefined}){
  const {locale,t,dateTime}=useI18n()
  const [page,setPage]=useState<NativeArtifactPage>(),[loading,setLoading]=useState(false),[error,setError]=useState(''),generation=useRef(0)
  const read=async(beforeSeq?:number)=>{
    const current=++generation.current;setLoading(true);setError('')
    try{
      const next=await api.read(sessionId,beforeSeq)
      if(current!==generation.current)return
      if(next.sessionId!==sessionId){setError(t('nativeArtifact.wrongSession'));return}
      setPage(previous=>beforeSeq===undefined||!previous?next:{...next,items:[...previous.items,...next.items.filter(item=>!previous.items.some(old=>artifactMessageKey(old)===artifactMessageKey(item)))]})
    }catch(cause){if(current===generation.current)setError(localizeWorkError(locale,cause))}
    finally{if(current===generation.current)setLoading(false)}
  }
  useEffect(()=>{void read();return()=>{generation.current++}},[sessionId,api])
  return <section className={css.picker} aria-label={t('nativeArtifact.pickerAria')} aria-busy={loading}>
    <p>{t('nativeArtifact.description')}</p>
    {error&&<p role="alert" className={base.error}>{error}</p>}{loading&&<p role="status">{t('nativeArtifact.loading')}</p>}
    {page?.items.map(message=><section className={css.choice} key={artifactMessageKey(message)}>
      <strong>{message.role==='user'?t('nativeArtifact.userMessage'):assistantName||artifactMessageCopy(locale,'reply')} · {dateTime(message.at)}</strong>
      <div className={css.messagePreview}><MarkdownPreview markdown={message.text.slice(0,220)+(message.text.length>220?'…':'')} empty={t('nativeArtifact.imageMessage')} images={false}/></div>
      {(message.images.length>0||message.interrupted)&&<small>{message.images.length>0&&artifactMessageCopy(locale,'images').replace('{count}',String(message.images.length))}{message.interrupted&&t('nativeArtifact.interruptedSuffix')}</small>}
      <details><summary>{artifactMessageCopy(locale,'original')}</summary><div className={css.original}><MarkdownPreview markdown={message.text} empty={t('nativeArtifact.noText')} images={false}/></div></details>
      <button type="button" aria-label={`${t('nativeArtifact.select')} · ${message.role==='user'?t('nativeArtifact.userMessage'):assistantName||artifactMessageCopy(locale,'reply')} · ${message.text.slice(0,60)} · ${dateTime(message.at)}`} disabled={selected.some(item=>artifactMessageKey(item)===artifactMessageKey(message))||message.text.length>16000} onClick={()=>select(message)}>{t(selected.some(item=>artifactMessageKey(item)===artifactMessageKey(message))?'nativeArtifact.selected':'nativeArtifact.select')}</button>
      {message.text.length>16000&&<p>{t('nativeArtifact.tooLong')}</p>}
    </section>)}
    {!loading&&page&&!page.items.length&&<p>{t('nativeArtifact.empty')} {t(page.nextBeforeSeq!==null?'nativeArtifact.emptyOlder':'nativeArtifact.emptyReturn')}</p>}
    <div className={base.buttons}><ToolbarIconButton label={t('nativeArtifact.refresh')} icon={RefreshCw} disabled={loading} onClick={()=>void read()}/>{page?.nextBeforeSeq!==null&&page?.nextBeforeSeq!==undefined&&<button type="button" disabled={loading} onClick={()=>void read(page.nextBeforeSeq!)}>{t('nativeArtifact.older')}</button>}</div>
  </section>
}

export function ArtifactMessages({messages,api,enabled,remove,append,messageFiles}:{messageFiles?:ArtifactMessageFile[]|undefined;messages:ArtifactMessage[];api:NativeArtifactApi;enabled:boolean;remove?:(message:ArtifactMessage)=>void;append?:(text:string)=>void}){
  const {t,dateTime}=useI18n()
  if(!messages.length)return null
  return <section className={css.references} aria-label={t('nativeArtifact.referencesAria')}><h3>{t('nativeArtifact.referencesCount',{count:messages.length})}</h3>
    <p>{t('nativeArtifact.referencesDescription')}</p>
    {!enabled&&messages.some(message=>message.images.some(image=>!messageFiles?.some(file=>file.messageKey===artifactMessageKey(message)&&file.blockIndex===image.blockIndex)))&&<p role="status">{t('nativeArtifact.imageSourceUnavailable')}</p>}
    {messages.map(message=><section key={artifactMessageKey(message)} className={css.choice}>
      <strong>{t(message.role==='user'?'nativeArtifact.userMessage':'nativeArtifact.modelReply')} · {dateTime(message.at)}</strong>
      {message.interrupted&&<p>{t('nativeArtifact.interrupted')}</p>}
      <details><summary>{t('nativeArtifact.identity')}</summary><p className={css.identity}>{t('nativeArtifact.identityMeta',{session:message.sessionId,message:message.messageId,seq:message.seq})}</p><p className={css.original}>{message.text||t('nativeArtifact.noText')}</p>{message.omittedBlocks>0&&<p>{t('nativeArtifact.omitted',{count:message.omittedBlocks})}</p>}</details>
      {message.images.map(image=>{const saved=messageFiles?.find(file=>file.messageKey===artifactMessageKey(message)&&file.blockIndex===image.blockIndex);return saved?<div key={image.blockIndex} className={css.image}><ArtifactAssetPreview file={saved.file}/><ArtifactAssetDownload file={saved.file}/></div>:<NativeImage key={image.blockIndex} message={message} image={image} api={api} enabled={enabled}/>})}
      <div className={base.buttons}>{append&&message.text.trim()&&<button type="button" onClick={()=>append(message.text)}>{t('nativeArtifact.append')}</button>}{remove&&<button type="button" onClick={()=>remove(message)}>{t('nativeArtifact.remove')}</button>}</div>
    </section>)}
  </section>
}
function NativeImage({message,image,api,enabled}:{message:ArtifactMessage;image:ArtifactImage;api:NativeArtifactApi;enabled:boolean}){
  const {locale,t}=useI18n()
  const [url,setUrl]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState(''),[decoded,setDecoded]=useState(false),[expanded,setExpanded]=useState(false),generation=useRef(0)
  useEffect(()=>{generation.current++;setUrl('');setLoading(false);setDecoded(false);setExpanded(false);setError('');return()=>{generation.current++}},[enabled,message.sessionId,image.attachment.attachmentId])
  const load=async()=>{
    const current=++generation.current;setLoading(true);setError('');setDecoded(false);setExpanded(false);setUrl('')
    try{const value=await api.imageUrl(message,image);if(current===generation.current){if(!value.startsWith('blob:')){setError(t('nativeArtifact.imageInvalid'));return}setUrl(value)}}
    catch(cause){if(current===generation.current)setError(localizeWorkError(locale,cause))}
    finally{if(current===generation.current)setLoading(false)}
  }
  const ref=image.attachment,filename=(ref.name||'teloa-image.'+ref.mediaType.split('/')[1]).replace(/[\\/:*?"<>|]/g,'_')
  const previewControl=nativeImagePreviewControl(decoded,expanded)
  return <div className={css.image}>
    <strong>{ref.name||t('nativeArtifact.unnamedImage')}</strong><small>{ref.width}×{ref.height} · {ref.bytes} bytes · {ref.mediaType}</small>
    <details><summary>{t('nativeArtifact.imageIdentity')}</summary><p className={css.identity}>{t('nativeArtifact.imageIdentityMeta',{id:ref.attachmentId,index:image.blockIndex})}</p></details>
    {error&&<p role="alert" className={base.error}>{error}</p>}
    {url&&enabled&&<img className={expanded?css.expandedImage:css.thumbnail} src={url} alt={t('nativeArtifact.imageAlt',{name:ref.name||t('nativeArtifact.unnamedImage')})} onLoad={()=>setDecoded(true)} onError={()=>{setUrl('');setDecoded(false);setExpanded(false);setError(t('nativeArtifact.imageDecodeFailed'))}}/>}
    <div className={base.buttons}><button type="button" disabled={!enabled||loading} onClick={()=>void load()}>{t(loading?'nativeArtifact.imageLoading':url?'nativeArtifact.imageReload':'nativeArtifact.imageView')}</button>{previewControl&&url&&enabled&&<button type="button" aria-expanded={expanded} onClick={()=>setExpanded(previewControl.expanded)}>{t(previewControl.expanded?'nativeArtifact.imageExpand':'nativeArtifact.imageCollapse')}</button>}{decoded&&url&&enabled&&<a href={url} download={filename}>{t('nativeArtifact.imageDownload')}</a>}{url&&<button type="button" onClick={()=>{generation.current++;setUrl('');setDecoded(false);setExpanded(false)}}>{t('nativeArtifact.imageHide')}</button>}</div>
  </div>
}
