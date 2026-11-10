import {createServer as httpServer,type IncomingHttpHeaders} from 'node:http'
import {createServer as httpsServer} from 'node:https'
import {connect,type Socket} from 'node:net'

/** 临时回环代理；只转发显式登记的验收地址，不代理外网。 */
export async function applicationProxyServer(certificate?:{key:string;cert:string}){
 const targets=new Map<string,{host:string;port:number}>(),requests:{authority:string;headers:IncomingHttpHeaders}[]=[],sockets=new Set<Socket>()
 let status=200,hold=false,authorization:string|undefined
 const server=certificate?httpsServer(certificate):httpServer()
 server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket))})
 server.on('request',(_req,res)=>{res.writeHead(405);res.end()})
 server.on('connect',(req,socket,head)=>{
  requests.push({authority:req.url!,headers:req.headers})
  socket.once('end',()=>socket.destroy())
  if(authorization&&req.headers['proxy-authorization']!==authorization){socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n');return}
  if(hold)return
  const target=targets.get(req.url!)
  if(status!==200||!target){socket.end('HTTP/1.1 '+(status!==200?status:502)+' Proxy response\r\nContent-Length: 0\r\n\r\n');return}
  if(target.host!=='127.0.0.1'&&target.host!=='::1')throw Error('代理夹具仅支持回环目标')
  const upstream=connect(target.port,target.host,()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);socket.pipe(upstream);upstream.pipe(socket)})
  sockets.add(upstream);upstream.once('close',()=>{sockets.delete(upstream);socket.destroy()});socket.once('close',()=>upstream.destroy())
  upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy())
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
 return {url:(certificate?'https':'http')+'://127.0.0.1:'+(server.address() as {port:number}).port,targets,requests,requireAuthorization:(value:string|undefined)=>{authorization=value},setStatus:(value:number)=>{status=value},setHold:(value:boolean)=>{hold=value},get socketCount(){return sockets.size},close:async()=>{for(const socket of sockets)socket.destroy();await new Promise<void>(resolve=>server.close(()=>resolve()))}}
}
