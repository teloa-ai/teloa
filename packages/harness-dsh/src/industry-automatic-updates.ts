import {industryAutomaticUpdateEndpoints,WorkError} from '@teloa/contract'
import type {IndustryAutomaticUpdateService,WorkAccessLease} from '@teloa/backend'

export function createIndustryAutomaticUpdatesHandler(owner:string,get:()=>Promise<Pick<IndustryAutomaticUpdateService,'get'|'set'>>){
 return async(endpoint:string,payload:unknown,seal:WorkAccessLease)=>{
  if(!seal||typeof seal.assertCurrent!=='function')throw new WorkError('teloa/forbidden','自动采用仅供本人浏览器配置。')
  if(!(industryAutomaticUpdateEndpoints as readonly string[]).includes(endpoint))throw new WorkError('teloa/not-found','未提供此自动采用接口。')
  seal.assertCurrent()
  const service=await get()
  seal.assertCurrent()
  const result=endpoint==='industry-automatic-updates/get'?await service.get(owner,payload):await service.set(owner,payload,()=>seal.assertCurrent())
  seal.assertCurrent()
  return result
 }
}
