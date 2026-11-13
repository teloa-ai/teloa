import {createServer,type RequestListener} from 'node:http'
import {createServer as createHttpsServer} from 'node:https'
import {randomUUID} from 'node:crypto'
import {Server} from '@modelcontextprotocol/sdk/server/index.js'
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {ListToolsRequestSchema,CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js'
import type {ApplicationMcpToolDefinition} from '@teloa/contract'

export type McpTestAccount={identity?:string;tools:ApplicationMcpToolDefinition[];failList?:boolean;repeatCursor?:boolean;hangCalls?:boolean;pageSize?:number;beforeList?:()=>Promise<void>;beforeCall?:()=>Promise<void>;structuredContent?:Record<string,unknown>}
/** 使用实际 SDK 协商和 Streamable HTTP；每个账号有自己的目录及协议会话。 */
export async function applicationMcpServer(tls?:{key:string;cert:string}){
 const accounts=new Map<string,McpTestAccount>(),sessions=new Map<string,{server:Server;transport:StreamableHTTPServerTransport;token:string}>(),all:Server[]=[],counts={authorization:[] as string[],initialize:0,list:0,calls:[] as {token:string;name:string;arguments:unknown}[],sse:0}
 const handle:RequestListener=async(req,res)=>{
  const token=(req.headers.authorization??'').replace(/^Bearer /,''),account=accounts.get(token)
  if(!account){res.writeHead(401);res.end('authentication rejected');return}
  counts.authorization.push(token)
  let body:unknown
  if(req.method==='POST'){let text='';for await(const chunk of req)text+=chunk.toString();try{body=JSON.parse(text)}catch{res.writeHead(400);res.end();return}}
  let session=sessions.get(String(req.headers['mcp-session-id']??''))
  if(!session&&req.method==='POST'&&(body as {method?:string})?.method==='initialize'){
   counts.initialize++;const server=new Server({name:'teloa-test-mcp',version:'1.0.0'},{capabilities:{tools:{listChanged:true}}})
   const transport=new StreamableHTTPServerTransport({sessionIdGenerator:randomUUID,onsessioninitialized:id=>{sessions.set(id,{server,transport,token})}})
   server.setRequestHandler(ListToolsRequestSchema,async request=>{counts.list++;const current=accounts.get(token)!;await current.beforeList?.();if(current.failList)throw Error('upstream-private-'+token);const offset=request.params?.cursor?Number(request.params.cursor):0,size=current.pageSize??1,tools=current.tools.slice(offset,offset+size);return {tools,...(offset+size<current.tools.length?{nextCursor:current.repeatCursor?'1':String(offset+size)}:{})}})
   server.setRequestHandler(CallToolRequestSchema,async request=>{
    counts.calls.push({token,name:request.params.name,arguments:request.params.arguments})
    const current=accounts.get(token)
    await current?.beforeCall?.()
    if(current?.hangCalls)await new Promise<void>(resolve=>setTimeout(resolve,1500))
    return {content:[{type:'text' as const,text:JSON.stringify({ok:true,token,arguments:request.params.arguments})}],structuredContent:accounts.get(token)?.structuredContent??{ok:true}}
   })
   await server.connect(transport as Parameters<Server['connect']>[0]);all.push(server);session={server,transport,token}
  }
  if(!session||(accounts.get(session.token)?.identity??session.token)!==(account.identity??token)){res.writeHead(404);res.end();return}
  if(req.method==='GET')counts.sse++
  try{await session.transport.handleRequest(req,res,body)}catch{if(!res.headersSent)res.writeHead(500);res.end()}
 }
 const http=tls?createHttpsServer(tls,handle):createServer(handle)
 await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve))
 return {url:(tls?'https':'http')+'://127.0.0.1:'+(http.address() as {port:number}).port+'/mcp',accounts,counts,
  async notify(token:string){await Promise.all([...sessions.values()].filter(value=>value.token===token).map(value=>value.server.sendToolListChanged()))},
  async close(){await Promise.all(all.map(server=>server.close()));http.closeAllConnections();await new Promise<void>(resolve=>http.close(()=>resolve()))},
 }
}
export const applicationMcpTool=(name='search_logs'):ApplicationMcpToolDefinition=>({name,title:'搜索日志',description:'查询获准的日志',annotations:{readOnlyHint:true},inputSchema:{type:'object',properties:{tenant:{type:'string'},filter:{type:'object',properties:{severity:{type:'string',enum:['high','low']}},required:['severity'],additionalProperties:false},ids:{type:'array',items:{type:'string'}}},required:['tenant','filter'],additionalProperties:false},outputSchema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok']}})
