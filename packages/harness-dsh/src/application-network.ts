import {lookup} from 'node:dns/promises'
import {isIP,type LookupFunction} from 'node:net'
import {WorkError,type ApplicationConnection} from '@teloa/contract'
import {resolvePublicAddresses,type PublicAddress} from './public-address.ts'

export type ApplicationNetworkTarget=Pick<ApplicationConnection,'id'|'version'|'baseUrl'|'network'|'tls'|'proxy'>

export async function applicationAddresses(host:string,network:'public'|'private',signal:AbortSignal):Promise<PublicAddress[]>{
 signal.throwIfAborted()
 if(network==='public')return resolvePublicAddresses(host,signal)
 const family=isIP(host);let abort=()=>{}
 try{
  const cancelled=new Promise<never>((_,reject)=>{abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true})})
  const addresses=family?[{address:host,family:family as 4|6}]:(await Promise.race([lookup(host,{all:true}),cancelled])).map(row=>({address:row.address,family:row.family as 4|6}))
  signal.throwIfAborted()
  if(!addresses.length||addresses.some(row=>!isIP(row.address)||![4,6].includes(row.family)))throw new WorkError('teloa/dependency-unavailable','无法解析固定应用连接。')
  return addresses
 }finally{signal.removeEventListener('abort',abort)}
}
export function applicationPinnedLookup(addresses:PublicAddress[]):LookupFunction{
 return ((_hostname:string,options:{all?:boolean},callback:(error:Error|null,...rest:unknown[])=>void)=>options.all?callback(null,addresses):callback(null,addresses[0]!.address,addresses[0]!.family)) as LookupFunction
}
