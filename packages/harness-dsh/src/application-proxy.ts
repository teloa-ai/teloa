import {Agent as HttpAgent,request as httpRequest,type RequestOptions} from 'node:http'
import {Agent as HttpsAgent,request as httpsRequest} from 'node:https'
import {isIP,type Socket} from 'node:net'
import {connect as tlsConnect,getCACertificates} from 'node:tls'
import {WorkError,type ApplicationTls} from '@teloa/contract'
import {validateApplicationTls} from '@teloa/backend'
import {applicationPinnedLookup,type ApplicationNetworkTarget} from './application-network.ts'
import type {PublicAddress} from './public-address.ts'

export const applicationTunnelContext=Symbol('application tunnel context')
export type ApplicationProxyPermit={authorization:string;materialId:string;recheck:()=>Promise<void>}
export type ApplicationTunnelContext={signal:AbortSignal;proxyAddresses:PublicAddress[];targetHost:string;permit?:ApplicationProxyPermit}
const trust=(tls:ApplicationTls|undefined)=>({rejectUnauthorized:true,...(tls?{ca:[...getCACertificates('default'),tls.caBundle]}:{})})
const unavailable=()=>new WorkError('teloa/dependency-unavailable','代理连接未建立，请核对代理地址、证书和 CONNECT 支持；未尝试直连。')

/** 只向代理发送固定目的地址，业务头和正文在隧道及授权复核完成之后发送。 */
export function createApplicationProxyAgent(connection:ApplicationNetworkTarget,options:{keepAlive:boolean;maxSockets:number;maxFreeSockets:number;timeout:number}):HttpAgent|HttpsAgent{
 const proxy=connection.proxy!,proxyUrl=new URL(proxy.url),proxyHost=proxyUrl.hostname.replace(/^\[|\]$/g,''),target=new URL(connection.baseUrl),host=target.hostname.replace(/^\[|\]$/g,''),secure=target.protocol==='https:'
 validateApplicationTls(connection.tls);validateApplicationTls(proxy.tls)
 const stopped=new AbortController(),agent=secure?new HttpsAgent(options):new HttpAgent(options),destroy=agent.destroy.bind(agent)
 return Object.assign(agent,{
  destroy(){stopped.abort(unavailable());destroy()},
  createConnection(requestOptions:RequestOptions&{[applicationTunnelContext]:ApplicationTunnelContext},callback:(error:Error|null,socket?:Socket)=>void){
   const context=requestOptions[applicationTunnelContext]
   if(!context){callback(unavailable());return}
   const signal=AbortSignal.any([context.signal,stopped.signal,AbortSignal.timeout(10000)])
   void(async()=>{
    signal.throwIfAborted()
    if(context.permit){
     let abort=()=>{}
     try{await Promise.race([context.permit.recheck(),new Promise<never>((_,reject)=>{abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()})])}
     finally{signal.removeEventListener('abort',abort)}
    }
    signal.throwIfAborted()
    const address=isIP(context.targetHost)===6?'['+context.targetHost+']':context.targetHost,authority=address+':'+(target.port||(secure?'443':'80'))
    const socket=await new Promise<Socket>((resolve,reject)=>{
     // CONNECT 的 Host 是最终目标；代理 TLS 的 SNI／主机名仍必须使用代理地址。
     const req=(proxyUrl.protocol==='https:'?httpsRequest:httpRequest)(proxyUrl,{method:'CONNECT',path:authority,headers:{host:authority,...(context.permit?{'proxy-authorization':context.permit.authorization}:{})},agent:false,signal,lookup:applicationPinnedLookup(context.proxyAddresses),maxHeaderSize:16384,...trust(proxy.tls),servername:isIP(proxyHost)?'':proxyHost})
     req.on('error',()=>reject(signal.aborted?signal.reason:unavailable()))
     req.once('connect',(response,tunnel,head)=>{
      if(response.statusCode!==200||head.length){tunnel.destroy();reject(unavailable());return}
      resolve(tunnel)
     })
     req.once('response',response=>{response.destroy();reject(unavailable())})
     req.end()
    })
    if(signal.aborted){socket.destroy();throw signal.reason}
    if(!secure)return socket
    return new Promise<Socket>((resolve,reject)=>{
     const secured=tlsConnect({socket,host,...(isIP(host)?{}:{servername:host}),...trust(connection.tls)})
     const abort=()=>secured.destroy(signal.reason instanceof Error?signal.reason:unavailable()),cleanup=()=>signal.removeEventListener('abort',abort)
     signal.addEventListener('abort',abort,{once:true})
     secured.once('error',error=>{cleanup();reject(error)})
     secured.once('secureConnect',()=>{cleanup();resolve(secured)})
    })
   })().then(socket=>callback(null,socket),error=>callback(error instanceof Error?error:unavailable()))
  },
 })
}
