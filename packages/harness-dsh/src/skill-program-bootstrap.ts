/** 平台固定入口：标准输出专用于有界协议；Skill 的日志只进不落盘的 stderr。 */
export const skillProgramBootstrap=String.raw`
'use strict';
const {pathToFileURL}=require('node:url'),{Console}=require('node:console');
const write=process.stdout.write.bind(process.stdout),LIMIT=2*1024*1024;
global.console=new Console({stdout:process.stderr,stderr:process.stderr});
let started=false,finished=false,buffer=Buffer.alloc(0),sequence=0,pending;
function emit(value){const text=JSON.stringify(value);if(Buffer.byteLength(text)>LIMIT)throw Error('skill-message-too-large');write(text+'\n');}
function resultJson(value){
 let nodes=0;
 function visit(item,depth){
  if(++nodes>32768||depth>32)throw Error();
  if(item===null||typeof item==='boolean'||typeof item==='string')return;
  if(typeof item==='number'){if(!Number.isFinite(item))throw Error();return;}
  if(Array.isArray(item)){for(const part of item)visit(part,depth+1);return;}
  if(!item||typeof item!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(item)))throw Error();
  for(const part of Object.values(item))visit(part,depth+1);
 }
 visit(value,0);if(Buffer.byteLength(JSON.stringify(value))>256*1024)throw Error();
}
function fail(){if(finished)return;finished=true;try{emit({kind:'failed'});}catch{process.exit(1);}}
function application(application,operation,parameters){
 if(finished||pending)return Promise.reject(Error('skill-call-not-available'));
 const id=++sequence;
 return new Promise((resolve,reject)=>{pending={id,resolve,reject};try{emit({kind:'application',id,call:{application,operation,parameters:JSON.stringify(parameters)}});}catch{pending=undefined;reject(Error('skill-call-not-available'));}});
}
async function start(input){
 try{
  const module=await import(pathToFileURL('/bundle/skill/'+process.argv[2]).href);
  if(typeof module.default!=='function')throw Error();
  const result=await module.default(input,Object.freeze({callApplication:application}));
  if(pending)throw Error();resultJson(result);
  emit({kind:'result',value:result});finished=true;
 }catch{fail();}
}
function accept(value){
 if(value.kind==='start'&&!started){started=true;void start(value.input);return;}
 if(value.kind==='application-result'&&pending&&value.id===pending.id&&typeof value.value==='string'){
  const item=pending;pending=undefined;item.resolve(value.value);return;
 }
 fail();
}
process.stdin.on('data',chunk=>{buffer=Buffer.concat([buffer,chunk]);let i;while((i=buffer.indexOf(10))>=0){const line=buffer.subarray(0,i);buffer=buffer.subarray(i+1);if(line.length>LIMIT)return fail();try{accept(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(line)));}catch{fail();}}if(buffer.length>LIMIT)fail();});
process.stdin.on('end',()=>process.exit(0));
process.on('uncaughtException',fail);process.on('unhandledRejection',fail);
`;
