import type {IncomingMessage,ServerResponse} from 'node:http'

export function readCookie(req:IncomingMessage,name:string):string|undefined{
 for(const part of (req.headers.cookie??'').split(';')){
  const at=part.indexOf('=')
  if(at>0&&part.slice(0,at).trim()===name)return part.slice(at+1).trim()
 }
 return undefined
}

/** 仅传入固定文案，不渲染 URL 或授权服务器的响应。 */
export function sendCallbackPage(res:ServerResponse,status:number,message:string,extraHeaders:Record<string,string>={}):void{
 res.writeHead(status,{
  'Content-Type':'text/html; charset=utf-8',
  'Cache-Control':'no-store',
  'Pragma':'no-cache',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  ...extraHeaders,
 })
 res.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Teloa</title></head><body><p>${message}</p></body></html>`)
}
