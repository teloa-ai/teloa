import {createServer} from 'node:https'
import {randomUUID} from 'node:crypto'

export async function applicationOAuthServer(tls:{key:string;cert:string}){
 const accounts=new Map<string,{secret:string;scopes:string[]}>(),requests:{clientId:string;method:string;body:string;authorization:string}[]=[],issued:{clientId:string;token:string}[]=[]
 const control:{beforeReply?:()=>Promise<void>;reply?:{status:number;body:unknown;headers?:Record<string,string>};onToken?:(clientId:string,token:string)=>void;expiresIn?:number}={expiresIn:3600}
 const server=createServer(tls,async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk.toString();const form=new URLSearchParams(body),authorization=req.headers.authorization??''
  let clientId=form.get('client_id')??'',secret=form.get('client_secret')??'',method='client_secret_post'
  if(authorization.startsWith('Basic ')){const raw=Buffer.from(authorization.slice(6),'base64').toString(),colon=raw.indexOf(':');clientId=new URLSearchParams('v='+raw.slice(0,colon)).get('v')??'';secret=new URLSearchParams('v='+raw.slice(colon+1)).get('v')??'';method='client_secret_basic'}
  requests.push({clientId,method,body,authorization});await control.beforeReply?.()
  if(control.reply){res.writeHead(control.reply.status,{'content-type':'application/json',...control.reply.headers});res.end(typeof control.reply.body==='string'?control.reply.body:JSON.stringify(control.reply.body));return}
  const account=accounts.get(clientId)
  if(req.method!=='POST'||req.url!=='/oauth/token'||form.get('grant_type')!=='client_credentials'||!account||account.secret!==secret||form.get('scope')!==account.scopes.join(' ')||method==='client_secret_basic'&&(form.has('client_id')||form.has('client_secret'))){res.writeHead(401,{'content-type':'application/json'});res.end(JSON.stringify({error:'invalid_client',error_description:secret}));return}
  const token='oauth-access-'+randomUUID();issued.push({clientId,token});control.onToken?.(clientId,token)
  res.writeHead(200,{'content-type':'application/json','cache-control':'no-store','pragma':'no-cache'});res.end(JSON.stringify({access_token:token,token_type:'Bearer',...(control.expiresIn===undefined?{}:{expires_in:control.expiresIn}),scope:account.scopes.join(' ')}))
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
 return {url:'https://127.0.0.1:'+(server.address() as {port:number}).port+'/oauth/token',accounts,requests,issued,control,async close(){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}}
}
