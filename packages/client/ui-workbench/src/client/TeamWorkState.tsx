import {useI18n} from './i18n/provider.js'
import type {BusinessScopeLabel} from './business-directory.js'

/** 生命周期提示不隐藏历史，不把归档当作员工或凭据撤权。 */
export function TeamWorkState({state,detail=false}:{state:BusinessScopeLabel['workState'];detail?:boolean}){
 const {t}=useI18n()
 if(!state)return null
 const key=state==='draining'?(detail?'teamWork.draining.detail':'teamWork.draining'):(detail?'teamWork.archived.detail':'teamWork.archived')
 return <span role="status">{t(key)}</span>
}
