import {isIndustryManifest} from './industry-manifest.ts'
import type { MarketItem } from './market-preview.ts'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js/lib/zip-core-custom.js'
import { INDUSTRY_TOTAL_LIMIT, readIndustryDirectory } from './industry-directory.ts'
import {inspectBusinessShareContent,WorkError} from '@teloa/contract'

export type IndustryExportReview={digest:string;purpose:string}

/** 导出原始模板内容，不混入空间实例或已选公共引用的其他来源文件。 */
export async function exportIndustryArchive(item:MarketItem,review?:IndustryExportReview):Promise<{bytes:Uint8Array;name:string}>{
 const content=item.packageContent
 if(!isIndustryManifest(item.manifest)||!content)throw Error('请先读取完整行业模板内容。')
 const snapshot=structuredClone(content.files),manifestPath=content.manifestPath,expectedHash=content.baseHash||content.hash,title=item.title,fixedReview=review?{...review}:undefined
 const checked=await readIndustryDirectory(snapshot.map(file=>({path:file.path,size:file.bytes.length,read:async()=>file.bytes})),manifestPath,title)
 if(checked.packageContent!.hash!==expectedHash)throw Error('模板内容已变化，请重新读取后再导出。')
 const verifiedFiles=checked.packageContent!.files
 if(verifiedFiles.length!==snapshot.length)throw Error('模板文件集合与固定内容不一致，请重新读取后再导出。')
 // 原包下载和重新组合的业务分享共用最终出口；检查实际 ZIP 字节，不能靠页面预览或标题宣称安全。
 const inspection=await inspectBusinessShareContent({files:verifiedFiles,purpose:fixedReview?.purpose??checked.manifest!.description},{allowBinaryAssets:true})
 if(inspection.findings.length)throw new WorkError('teloa/invalid-input','业务包包含疑似凭据，请修改来源后重新导出。',{reason:'business-export-sensitive'})
 if(fixedReview&&(!/^[a-f0-9]{64}$/.test(fixedReview.digest)||inspection.digest!==fixedReview.digest))throw new WorkError('teloa/version-conflict','分享内容或用途已变化，请重新预览。')
 const writer=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false,useCompressionStream:true,level:6})
 let bytes:Uint8Array
 try{
  for(const file of verifiedFiles)await writer.add(file.path,new Uint8ArrayReader(file.bytes))
  bytes=await writer.close()
 }catch(error){throw Error('模板 ZIP 导出失败：'+(error instanceof Error?error.message:'无法生成压缩文件。'))}
 if(bytes.length>INDUSTRY_TOTAL_LIMIT)throw Error('生成的 ZIP 超出 20 MiB 导入限制，请缩小模板目录后重试。')
 return {bytes,name:checked.manifest!.id+'-'+checked.manifest!.version+'.zip'}
}
