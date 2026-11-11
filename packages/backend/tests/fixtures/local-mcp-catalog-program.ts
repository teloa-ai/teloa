/** 容器内的固定测试程序，通过上游 HTTP 按真实账号读取可变的 MCP 工具目录。 */
export function localMcpCatalogProgram(notifyOnCall=false){return String.raw`import readline from 'node:readline';
const emit=value=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...value})+'\n');
readline.createInterface({input:process.stdin}).on('line',async line=>{
 const {id,method,params}=JSON.parse(line);
 if(method==='initialize')return emit({id,result:{protocolVersion:params.protocolVersion,capabilities:{tools:{listChanged:true}},serverInfo:{name:'changing-catalog-fixture',version:'1'}}});
 if(method==='tools/list'){
  try{const response=await fetch(process.env.LOGS_URL+'/catalog');if(!response.ok)throw Error();emit({id,result:{tools:await response.json()}})}
  catch{emit({id,error:{code:-32603,message:'catalog unavailable'}})}
 }
 if(method==='tools/call'){
  await fetch(process.env.LOGS_URL+'/call',{method:'POST'});
  emit({id,result:{content:[{type:'text',text:'called'}]}});
  if(${notifyOnCall})setTimeout(()=>{
   const notice={method:'notifications/tools/list_changed'};emit(notice);emit(notice);
  },1500);
 }
});`}
