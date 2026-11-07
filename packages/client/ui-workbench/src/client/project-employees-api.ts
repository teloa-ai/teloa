import {WorkError,readProjectEmployeeMutation,readProjectEmployeePage,readProjectEmployeeReceipt,type ProjectEmployeeMutation} from '@teloa/contract'
type Journal={read:()=>string|null;write:(value:string)=>void;clear:()=>void}
export function createProjectEmployeeApi(call:(endpoint:string,input:unknown)=>Promise<unknown>,journal?:Journal){
 let pending:ProjectEmployeeMutation|undefined,busy=false
 const recover=()=>{if(!pending){const raw=journal?.read();if(raw)pending=readProjectEmployeeMutation(JSON.parse(raw))}return pending}
 const send=async(request:ProjectEmployeeMutation)=>{
  if(busy)throw new WorkError('teloa/conflict','正在保存项目成员。')
  busy=true
  try{
   const receipt=readProjectEmployeeReceipt(await call('project-employees/change',request))
   if(receipt.requestId!==request.requestId||receipt.projectId!==request.projectId||receipt.revision!==request.expectedRevision+1||receipt.changed.length!==request.changes.length||request.changes.some(change=>!receipt.changed.some(item=>item.roleId===change.roleId&&item.state===change.state)))throw new WorkError('teloa/invalid-host-response','项目成员回执不一致，请核对原请求。')
   journal?.clear();pending=undefined;return receipt
  }catch(error){if(error&&typeof error==='object'&&'rejected' in error&&error.rejected===true&&'code' in error&&['teloa/invalid-input','teloa/forbidden','teloa/not-found','teloa/conflict','teloa/version-conflict'].includes(String(error.code))){journal?.clear();pending=undefined}throw error}finally{busy=false}
 }
 return {
  pending:recover,
  async list(projectId:string,cursor:string|null=null){const page=readProjectEmployeePage(await call('project-employees/list',{projectId,cursor,limit:50}));if(page.projectId!==projectId||cursor!==null&&page.rows.some(row=>row.roleId<=cursor))throw new WorkError('teloa/invalid-host-response','项目成员目录不一致。');return page},
  change(projectId:string,expectedRevision:number,changes:ProjectEmployeeMutation['changes']){if(recover())throw new WorkError('teloa/conflict','上次成员修改结果尚未核对，请先重试原请求。');const request=readProjectEmployeeMutation({requestId:crypto.randomUUID(),projectId,expectedRevision,changes});journal?.write(JSON.stringify(request));pending=request;return send(request)},
  retry(){const request=recover();if(!request)throw new WorkError('teloa/not-found','没有待核对的成员修改。');return send(request)},
 }
}
export type ProjectEmployeeApi=ReturnType<typeof createProjectEmployeeApi>
