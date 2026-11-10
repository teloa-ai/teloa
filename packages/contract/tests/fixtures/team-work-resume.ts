import {createHash} from 'node:crypto'
import {industryUpdateCanonical,type TeamWorkResumePreview,type TeamWorkResumeConfirm,type TeamWorkResumeReceipt} from '../../src/index.ts'
export const resumeId=(n:number)=>'00000000-0000-4000-8000-'+n.toString(16).padStart(12,'0')
export const resumeHash=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
export function resumeFixture(scope='SOC',blocked=0){
 const body={ownerId:'owner',scope,archiveRequestId:resumeId(1),archiveLoadId:resumeId(2),archivedAt:'2030-01-01T00:00:00.000Z',configurationHash:'a'.repeat(64),evidenceHash:'b'.repeat(64),loadIds:[resumeId(3)],employees:[{id:resumeId(4),name:'分析员',version:5,state:'paused' as const}],plans:[{id:resumeId(5),title:'每日核对',version:3,state:'paused' as const}],blockers:Array.from({length:blocked},(_,i)=>({kind:'resource' as const,id:resumeId(100+i),title:'日志应用 '+i,message:'请重新绑定可用账号并核对工具授权。'}))}
 const preview:TeamWorkResumePreview={...body,previewHash:resumeHash(body)},request:TeamWorkResumeConfirm={scope,requestId:resumeId(10),previewHash:preview.previewHash}
 const receipt=(command=request):TeamWorkResumeReceipt=>{const value={request:command,preview,resumedAt:'2030-01-03T00:00:00.000Z'};return {...value,receiptHash:resumeHash(value)}}
 return {preview,request,receipt}
}
