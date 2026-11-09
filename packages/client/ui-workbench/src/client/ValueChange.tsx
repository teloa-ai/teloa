import type {ReactNode} from 'react'
import {ArrowRight} from 'lucide-react'
import {useI18n} from './i18n/provider.js'
import css from './ValueChange.module.css'

/** 前后值保留文字与读屏含义，避免不同浏览器把箭头字符呈现为彩色图形。 */
export function ValueChange({before,after}:{before:ReactNode;after:ReactNode}){
 const {t}=useI18n()
 return <>{before} <ArrowRight size={12} role="img" aria-label={t('presentation.changeTo')} className={css.arrow}/> {after}</>
}
