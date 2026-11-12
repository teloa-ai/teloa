import {ArrowRight} from 'lucide-react'
import {useEffect,useRef,useState} from 'react'
import {isRecord} from '@teloa/contract'
import type {IndustryUpgradePreview,IndustryUpdateResourceChoice} from '@teloa/contract'
import {industryEmployeeTemplateSuccessors,industryEmployeeUpgradeFromError,industryUpdateResourceOptions,industrySkillUpgradeFromError,industryApplicationUpgradeFromError,industryConfigurationUpgradeFromError,isIndustryPinnedDefinitionKind,type IndustryApplicationUpgradePreview,type IndustrySkillUpgradePreview,type IndustryEmployeeUpgradePreview,type IndustryUpdateChoices,type IndustryConfigurationUpgradePreview,type IndustryConfigurationChoices} from '@teloa/contract'
import {industryUpdateSubmission} from './industry-update-plan.js'
import type {IndustryLocalRole,IndustryUpdateContext,IndustryUpdateDiff} from './industry-update.js'
import type {IndustryLoadRecord,IndustryLoadUpgrade,IndustryLoadUpgradeInput} from './industry-load-api.js'
import type {MarketItem} from './market-preview.js'
import {isIndustryManifest} from './industry-manifest.js'
import css from './MarketPage.module.css'
import base from './TaskPage.module.css'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {knowledgeResetFromError,type KnowledgeResetPreview} from './knowledge-reset.js'
import {KnowledgeResetConfirmation} from './KnowledgeResetConfirmation.js'
import {IndustrySkillUpgradeReview} from './IndustrySkillUpgradeReview.js'
import {IndustryApplicationUpgradeReview} from './IndustryApplicationUpgradeReview.js'
import {IndustryConfigurationUpgradeReview} from './IndustryConfigurationUpgradeReview.js'
import {IndustryEmployeeUpgradeReview} from './IndustryEmployeeUpgradeReview.js'

const sections=[['relations','market.industry.update.relations'],['entrypoints','market.industry.update.entrypoints'],['positioning','market.industry.update.positioning']] as const
/**
 * 能不能按模板重放：岗位已离开目录无从重放；运行中的岗位要先暂停（宿主的既有判据，硬提交会整笔回滚）；
 * 候选模板改了岗位身份类型时同样不允许——已建立的岗位不能变更身份类型。
 */
const templateReplayable=(role:IndustryLocalRole)=>role.state!=='missing'&&role.state!=='active'&&!role.kindChanged
/**
 * 升级方案交给宿主持久化：保存即建立继任加载并固定这份选择，页面不再保留内存方案。
 * 已保存的方案从继任加载的升级血缘上读回，因此刷新后仍然可见，也不再提供撤回。
 * `record` 是宿主里的持久化加载记录，提交所需的加载身份与映射指纹一律取自它。
 */
export function IndustryUpdateForm({context,record,baseline,candidate,diff,saved,upgrade,comparison,refreshComparison}:{context:IndustryUpdateContext;record:IndustryLoadRecord;baseline:MarketItem;candidate:MarketItem;diff:IndustryUpdateDiff;saved:IndustryLoadUpgrade|undefined;upgrade:(input:IndustryLoadUpgradeInput)=>Promise<void>;comparison?:IndustryUpgradePreview|undefined;refreshComparison?:()=>void}){
 const {locale,t}=useI18n(),labels={keep:t('market.industry.update.keepResource'),candidate:t('market.industry.update.useCandidate'),detach:t('market.industry.update.detach'),skip:t('market.industry.update.skip'),'keep-local':t('market.industry.update.keepLocal'),'use-template':t('market.industry.update.useTemplate')}
 const targetManifest=candidate.manifest,employeeReview=isIndustryManifest(targetManifest)&&targetManifest.format==='teloa.business-package/v5'
 const employeeSuccessors=employeeReview&&isIndustryManifest(baseline.manifest)?industryEmployeeTemplateSuccessors(baseline.manifest,targetManifest):undefined
 const adoptions=new Map(comparison?.resources.map(resource=>[resource.id,resource]))
 const [choices,setChoices]=useState<IndustryUpdateChoices>(()=>({resources:Object.fromEntries(diff.resources.flatMap<readonly [string,IndustryUpdateResourceChoice]>(row=>{
  if(row.change==='unchanged')return []
  const adoption=adoptions.get(row.id)
  if(adoption){
   if(adoption.change==='conflict')return []
   if(row.change==='removed')return [[row.id,'skip'] as const]
   const preserve=adoption.change==='local-only'||adoption.change==='converged'
   const choice=preserve?'keep':'candidate'
   if(!preserve&&adoption.candidate===null||!industryUpdateResourceOptions(row.change,row.kind,row.reasons,employeeReview).includes(choice))return []
   return [[row.id,choice] as const]
  }
  if(row.kind==='knowledge')return [[row.id,row.change==='removed'?'skip':'candidate'] as const]
  if(employeeReview&&row.kind==='role'&&(row.change!=='removed'||employeeSuccessors?.has(row.id)))return [[row.id,row.change==='removed'?'skip':'candidate'] as const]
  return []
 })),roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'}))
 const [error,setError]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[comparisonStale,setComparisonStale]=useState(false)
 const [review,setReview]=useState<{key:string;input:IndustryLoadUpgradeInput}&({kind:'knowledge';preview:KnowledgeResetPreview}|{kind:'skills';preview:IndustrySkillUpgradePreview}|{kind:'applications';preview:IndustryApplicationUpgradePreview}|{kind:'configuration';preview:IndustryConfigurationUpgradePreview}|{kind:'employees';preview:IndustryEmployeeUpgradePreview})>()
 const selectionKey=JSON.stringify([record.id,record.mappingHash,candidate.contentStorage?.contentId,candidate.packageContent?.hash,candidate.packageContent?.manifestPath,choices]),selection=useRef(selectionKey);selection.current=selectionKey
 useEffect(()=>{setReview(undefined)},[selectionKey])
 const change=(next:IndustryUpdateChoices)=>{setChoices(next);setConfirmed(false);setError('');setReview(undefined)}
 const local=employeeReview?[]:diff.localRoles.filter(row=>row.fields.length)
 // 未变化的资源一律沿用旧实例，不需要也不接受选择。
 const decided=diff.resources.filter(row=>row.change!=='unchanged')
 const summary=(value:IndustryUpdateChoices)=><ul>{sections.map(([key,title])=><li key={key}>{t(title)}：{value[key]==='keep'?t('market.industry.update.keepCurrent'):t('market.industry.update.useCandidate')}</li>)}{(employeeReview?diff.localRoles.filter(role=>value.roles[role.id]):local).map(role=><li key={role.id}>{t('market.industry.update.localChange',{name:role.name})}：{value.roles[role.id]?labels[value.roles[role.id]! ]:t('market.industry.update.unselected')}</li>)}</ul>
 const upgradeError=(reason:unknown)=>{
  const zh=locale.startsWith('zh')
  if(isRecord(reason)&&reason.code==='teloa/conflict'&&isRecord(reason.details)){
   const {details}=reason
   const name=(id:unknown)=>typeof id==='string'&&id.length<=120?diff.resources.find(row=>row.id===id)?.title??id:''
   if(details.reason==='industry-upgrade-definition-dependency'){
    const resource=name(details.resourceId),dependency=name(details.dependencyId)
    if(resource&&dependency)return zh?`「${resource}」和「${dependency}」无法按所选版本一起使用，请调整采用方式。`:
     `“${resource}” and “${dependency}” cannot use the selected versions together. Change the selections.`
   }
   if(details.reason==='industry-upgrade-plan-employee'){
    const plan=name(details.resourceId)
    if(plan)return zh?`请为「${plan}」选择一位负责员工，或调整关联的采用方式。`:
     `Select one employee for “${plan}” or change the selected relationships.`
   }
   if(details.reason==='industry-upgrade-data-impact')return zh?'所选对象定义与已有记录不兼容。请保留当前定义，或先处理受影响的记录。':
    'The selected object definitions conflict with existing records. Keep the current definitions or resolve the affected records first.'
   if(details.reason==='business-action-object-dependency'&&typeof details.action==='string'&&details.action.length<=120){
    const required=typeof details.field==='string'?details.field:details.objectType
    if(typeof required==='string'&&required.length<=120)return zh?`业务动作「${details.action}」需要「${required}」，请调整对象定义的采用方式。`:
     `The action “${details.action}” requires “${required}”. Change the selected object definition.`
   }
  }
  return localizeWorkError(locale,reason)||t('market.industry.update.saveFailed')
 }
 const showError=(reason:unknown)=>{
  if(isRecord(reason)&&isRecord(reason.details)&&reason.details.reason==='industry-upgrade-preview-stale')setComparisonStale(true)
  setError(upgradeError(reason))
 }
 const send=async(input:IndustryLoadUpgradeInput,key:string)=>{
  try{await upgrade(input);if(selection.current===key)setError('')}
  catch(reason){
   if(selection.current!==key)return
   const knowledge=knowledgeResetFromError(reason)
   if(knowledge){setReview({key,input,kind:'knowledge',preview:knowledge});setError('');return}
   const skills=industrySkillUpgradeFromError(reason)
   if(skills&&skills.loadId===input.loadId&&skills.candidateContentId===input.candidateContentId){setReview({key,input,kind:'skills',preview:skills});setError('');return}
   const applications=industryApplicationUpgradeFromError(reason)
   if(applications&&applications.loadId===input.loadId&&applications.candidateContentId===input.candidateContentId){setReview({key,input,kind:'applications',preview:applications});setError('');return}
   const employees=industryEmployeeUpgradeFromError(reason)
   if(employees&&employees.loadId===input.loadId&&employees.candidateContentId===input.candidateContentId){setReview({key,input,kind:'employees',preview:employees});setError('');return}
   const configuration=industryConfigurationUpgradeFromError(reason)
   if(configuration&&configuration.loadId===input.loadId&&configuration.candidateContentId===input.candidateContentId){setReview({key,input,kind:'configuration',preview:configuration});setError('');return}
   throw reason
  }
 }
 const submit=async()=>{
  setBusy(true)
  try{
   if(!confirmed)throw Error()
   const input=industryUpdateSubmission(context,record,baseline,candidate,choices,crypto.randomUUID())
   if(comparison)input.comparisonDigest=comparison.digest
   await send(input,selectionKey)
  }catch(reason){showError(reason)}
  finally{setBusy(false)}
 }
 const confirmReview=async(configurationChoices?:IndustryConfigurationChoices,employeeChoices?:IndustryUpdateChoices['roles'])=>{
  const fixed=review;if(!fixed||fixed.key!==selection.current||busy)return
  setBusy(true);setReview(undefined);setError('')
  // 宿主已确定拒绝原载荷。新的核对或确认携带不同载荷，登记新的请求身份。
  const input={...fixed.input,requestId:crypto.randomUUID()}
  switch(fixed.kind){
   case 'configuration':input.configurationReview={basis:fixed.preview.basis,choices:configurationChoices??fixed.preview.choices,...configurationChoices===undefined?{digest:fixed.preview.digest}:{}};break
   case 'skills':input.skillAdoptionDigest=fixed.preview.digest;break
   case 'applications':input.applicationAdoptionDigest=fixed.preview.digest;break
   case 'knowledge':input.knowledgeResetDigest=fixed.preview.digest;break
   case 'employees':input.employeeTemplateDigest=fixed.preview.digest;input.choices={...input.choices,roles:employeeChoices??{}};break
  }
  try{await send(input,fixed.key)}catch(reason){showError(reason)}finally{setBusy(false)}
 }
 return <section className={css.sheet} aria-label={t('market.industry.update.aria')}><h3>{t('market.industry.update.title')}</h3><p>{t('market.industry.update.help')}</p>
 {saved?<><p role="status">{t('market.industry.update.saved')}</p><p>{saved.templateVersion} <ArrowRight size={12} role="img" aria-label={t('presentation.changeTo')} className={css.changeArrow}/> {candidate.version}</p>{summary(saved.choices)}<ul>{Object.entries(saved.choices.resources).map(([resourceId,choice])=><li key={resourceId}>{diff.resources.find(row=>row.id===resourceId)?.title||resourceId}：{labels[choice]}</li>)}</ul>{saved.skillAdoptions&&<IndustrySkillUpgradeReview preview={saved.skillAdoptions.preview}/>}{saved.applicationAdoptions&&<IndustryApplicationUpgradeReview preview={saved.applicationAdoptions}/>}</>:<form className={base.form} onSubmit={event=>{event.preventDefault();void submit()}}>
 {decided.map(row=>{
  const definition=employeeReview&&isIndustryPinnedDefinitionKind(row.kind)
  const required=isIndustryManifest(targetManifest)&&targetManifest.resources.some(item=>item.id===row.id&&item.required)
  const keepVersion=adoptions.get(row.id)?.current??(definition?record.items.find(item=>item.localId===row.id&&item.status!=='skipped')?.version:undefined)
  const canSkip=!required||!employeeReview&&!['skill','knowledge','application','business-configuration'].includes(row.kind)
  const options=industryUpdateResourceOptions(row.change,row.kind,row.reasons,employeeReview).filter(value=>value!=='skip'||canSkip)
  return <label key={row.id}>{row.title}<select aria-label={t('market.industry.update.actionAria',{title:row.title})} value={choices.resources[row.id]||''} onChange={event=>change({...choices,resources:{...choices.resources,[row.id]:event.target.value as IndustryUpdateChoices['resources'][string]}})}>
   <option value="">{t('market.industry.update.choose')}</option>
   {options.map(value=><option key={value} value={value}>{labels[value]}{value==='keep'&&keepVersion?' · '+keepVersion:''}</option>)}
  </select></label>
 })}
 {local.map(role=><label key={role.id}>{t('market.industry.update.localChange',{name:role.name})}<select aria-label={t('market.industry.update.localActionAria',{name:role.name})} value={choices.roles[role.id]||''} onChange={event=>change({...choices,roles:{...choices.roles,[role.id]:event.target.value as IndustryUpdateChoices['roles'][string]}})}><option value="">{t('market.industry.update.choose')}</option><option value="keep-local">{labels['keep-local']}</option><option value="use-template" disabled={!templateReplayable(role)}>{labels['use-template']}</option></select></label>)}
 {local.some(role=>role.state==='active')&&<p role="status">{t('market.industry.update.pauseRoleFirst')}</p>}
 {sections.map(([key,title])=><label key={key}>{t(title)}<select aria-label={t('market.industry.update.actionAria',{title:t(title)})} value={choices[key]} onChange={event=>change({...choices,[key]:event.target.value})}><option value="keep">{t('market.industry.update.keepCurrent')}</option><option value="candidate">{t('market.industry.update.useCandidate')}</option></select></label>)}
 <h4>{t('market.industry.update.selection')}</h4>{summary(choices)}<ul>{decided.map(row=><li key={row.id}>{row.title}：{choices.resources[row.id]?labels[choices.resources[row.id]! ]:t('market.industry.update.unselected')}</li>)}</ul>
 <label className={css.check}><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>{t('market.industry.update.confirm')}</label>
 {review?.key===selectionKey&&(review.kind==='configuration'?<IndustryConfigurationUpgradeReview key={review.preview.digest} preview={review.preview} busy={busy} review={choices=>void confirmReview(choices)} confirm={()=>void confirmReview()} cancel={()=>setReview(undefined)}/>:review.kind==='knowledge'?<KnowledgeResetConfirmation preview={review.preview} busy={busy} confirm={()=>void confirmReview()} cancel={()=>setReview(undefined)}/>:review.kind==='applications'?<IndustryApplicationUpgradeReview preview={review.preview} busy={busy} confirm={()=>void confirmReview()} cancel={()=>setReview(undefined)}/>:review.kind==='employees'?<IndustryEmployeeUpgradeReview key={review.preview.digest} preview={review.preview} busy={busy} confirm={choices=>void confirmReview(undefined,choices)} cancel={()=>setReview(undefined)}/>:<IndustrySkillUpgradeReview preview={review.preview} busy={busy} confirm={()=>void confirmReview()} cancel={()=>setReview(undefined)}/>)}
 {error&&<p role="alert">{error}</p>}
 {comparisonStale&&refreshComparison&&<button type="button" onClick={refreshComparison}>{t('market.industry.updatePreview.adoptionRetry')}</button>}
 <button type="submit" disabled={!confirmed||busy||!!review||diff.sameContent||!!diff.blockers.length||comparisonStale||
  !!comparison&&decided.some(row=>!choices.resources[row.id])}>{t('market.industry.update.save')}</button>
 </form>}<p className={css.notice}>{t('market.industry.update.boundary')}</p></section>
}
