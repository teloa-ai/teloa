/** 固定平台启动器。密钥只经附着的 stdin 收到，不放进镜像、Docker Env、命令行或日志。 */
export const containerBootstrap=String.raw`
'use strict';
const {spawn}=require('node:child_process'),http=require('node:http');
const LIMIT=2*1024*1024,BODY=1024*1024;
let child,started=false,buffer=Buffer.alloc(0),stopping=false,sequence=0;
const pending=new Map();
function emit(value){const line=JSON.stringify(value)+'\n';if(Buffer.byteLength(line)>LIMIT)return die();if(process.stdout.writableLength>4*LIMIT)return die();process.stdout.write(line);}
function die(){if(stopping)return;stopping=true;for(const item of pending.values()){clearTimeout(item.timer);item.response.destroy();}pending.clear();child?.kill('SIGKILL');process.exit(1);}
process.stdin.on('error',die);process.stdout.on('error',die);process.stdin.on('end',die);
const server=http.createServer({maxHeaderSize:16384,requestTimeout:15000,headersTimeout:10000},(req,res)=>{
 if(pending.size>=4||!['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(req.method)||!req.url?.startsWith('/')||req.url.startsWith('//')){res.writeHead(403).end();req.resume();return;}
 const id=String(++sequence),chunks=[];let size=0;
 const timer=setTimeout(()=>{pending.delete(id);res.destroy();emit({kind:'cancel-network',id});},15000);
 pending.set(id,{response:res,timer});
 res.on('close',()=>{const item=pending.get(id);if(item){clearTimeout(item.timer);pending.delete(id);emit({kind:'cancel-network',id});}});
 req.on('error',()=>res.destroy());
 req.on('data',chunk=>{size+=chunk.length;if(size>BODY){req.destroy();return;}chunks.push(chunk);});
 req.on('end',()=>{if(!pending.has(id))return;const headers={};for(const [key,value] of Object.entries(req.headers))if(typeof value==='string')headers[key]=value;emit({kind:'network',id,request:{method:req.method,path:req.url,headers,body:Buffer.concat(chunks).toString('base64')}});});
});
server.on('connect',(req,socket)=>socket.destroy());server.on('upgrade',(req,socket)=>socket.destroy());server.on('error',die);
function launch(config){
 if(started)return die();started=true;
 server.listen(0,'127.0.0.1',()=>{
  const env={PATH:'/usr/local/bin:/usr/bin:/bin',HOME:'/work',TMPDIR:'/tmp',LANG:'C.UTF-8',...config.environment};
  if(config.baseUrlVariable)env[config.baseUrlVariable]='http://127.0.0.1:'+server.address().port;
  child=spawn('/usr/local/bin/node',['/bundle/'+config.entry,...config.args],{cwd:'/work',env,stdio:['pipe','pipe','pipe']});
  let output=Buffer.alloc(0),stderr=0;
  child.on('error',die);child.on('exit',die);child.stdin.on('error',die);
  child.stdout.on('data',chunk=>{output=Buffer.concat([output,chunk]);let i;while((i=output.indexOf(10))>=0){const line=output.subarray(0,i);output=output.subarray(i+1);if(line.length>LIMIT)return die();try{emit({kind:'message',message:JSON.parse(line.toString('utf8'))});}catch{return die();}}if(output.length>LIMIT)die();});
  child.stderr.on('data',chunk=>{stderr+=chunk.length;if(stderr>LIMIT)die();});
  child.on('spawn',()=>emit({kind:'ready'}));
 });
}
function accept(value){
 if(value.kind==='init')return launch(value);
 if(!started)return die();
 if(value.kind==='message'){if(!child||child.stdin.writableLength>4*LIMIT)return die();child.stdin.write(JSON.stringify(value.message)+'\n');return;}
 if(value.kind==='network-response'){
  const item=pending.get(value.id);if(!item)return;pending.delete(value.id);clearTimeout(item.timer);
  if(value.failed){item.response.writeHead(502).end();return;}
  try{const body=Buffer.from(value.body,'base64');if(body.length>BODY)return die();item.response.writeHead(value.status,value.headers);item.response.end(body);}catch{item.response.destroy();}return;
 }
 die();
}
process.stdin.on('data',chunk=>{buffer=Buffer.concat([buffer,chunk]);let i;while((i=buffer.indexOf(10))>=0){const line=buffer.subarray(0,i);buffer=buffer.subarray(i+1);if(line.length>LIMIT)return die();try{accept(JSON.parse(line.toString('utf8')));}catch{return die();}}if(buffer.length>LIMIT)die();});
`;
