import {detectSecrets,encodedForms,redactSecrets} from '@teloa/contract'

const maxBody=256*1024,readMargin=16*1024
export async function readCapped(response:Response):Promise<{data:Buffer;over:boolean;bytes:number}>{
 const reader=response.body?.getReader()
 if(!reader)return {data:Buffer.alloc(0),over:false,bytes:0}
 const chunks:Uint8Array[]=[],cap=maxBody+readMargin;let size=0,finished=false
 try{
  for(;;){
   const {done,value}=await reader.read()
   if(done){finished=true;break}
   if(size+value.byteLength>cap){chunks.push(value.subarray(0,cap-size));size=cap+1;break}
   chunks.push(value);size+=value.byteLength
  }
 }finally{
  if(!finished)await reader.cancel().catch(()=>{})
  reader.releaseLock()
 }
 return {data:Buffer.concat(chunks),over:size>maxBody,bytes:Math.min(size,cap)}
}
const utf8Label=/^(utf-?8|us-ascii|ascii)$/i
/** UTF-16/UTF-32 BOM（FF FE 也覆盖 UTF-32LE 的 FF FE 00 00）。 */
const wideBom=(b:Buffer)=>(b[0]===0xff&&b[1]===0xfe)||(b[0]===0xfe&&b[1]===0xff)||(b[0]===0&&b[1]===0&&b[2]===0xfe&&b[3]===0xff)
/**
 * 解码正文（审查 R1 M-2 裁定）：只接受 UTF-8（含 ASCII）文本，不做任何编码猜测——声明 charset 非 utf-8、带 UTF-16/UTF-32 BOM、或出现 NUL 字节即回 undefined（按非文本响应处理）；
 * UTF-8 fatal 解码失败同样拒绝。脱敏在原始字节的 UTF-8 解码结果上进行。切点字符下标由前 maxBody 字节流式解码得到：按原文字节定位且不切开多字节字符（跨界字符归入切点之后）。
 */
export function decodeBody(data:Buffer,over:boolean,rawContentType:string):{text:string;cut:number}|undefined{
 const declared=/;\s*charset\s*=\s*"?([A-Za-z0-9._:-]+)"?/i.exec(rawContentType)?.[1]
 if((declared!==undefined&&!utf8Label.test(declared))||wideBom(data)||data.includes(0))return undefined
 try{
  const decoder=new TextDecoder('utf-8',{fatal:true})
  const head=decoder.decode(data.subarray(0,maxBody),{stream:true}),tail=decoder.decode(data.subarray(maxBody),{stream:over})
  return {text:head+tail,cut:over?head.length:head.length+tail.length}
 }catch{return undefined}
}
/**
 * 先脱敏后截断（规格 §5.4）：切点按原文字节定在 maxBody；跨切点的完整命中整段保留后替换，切点之后（含读取上限处被切开的残片）一律丢弃。
 * 余量 16 KiB ≥ 最长编码形态（4096 字符值 URL 编码 ≤ 12 KiB），跨 maxBody 的命中必然完整落在读取窗口内。
 */
export function redactThenCut(text:string,cut:number,secretValues:readonly string[]):string{
 let end=cut
 for(const finding of detectSecrets(text,secretValues.flatMap(encodedForms)))if(finding.start<cut&&finding.end>end)end=finding.end
 return redactSecrets(text.slice(0,end),secretValues)
}
const previewChars=200
const fenceLike=new Map([['【','['],['〖','['],['】',']'],['〗',']'],['「','"'],['」','"'],['『','"'],['』','"']])
/**
 * 请求体预览（审查 R1 M1/L2，复审 LOW-1）：模型可控文本不得在卡片上冒充宿主口吻——先脱敏，再把 C0/C1、零宽、双向与行/段分隔符换成空格并折叠空白，
 * 方头括号【】与形近的〖〗一律换成 []（中和「【Teloa】」等宿主前缀），围栏字符「」及其近形 『』 一律换成 ASCII 引号 "（不能提前闭合或视觉上冒充闭合围栏）；按码点截断，超出以 … 结尾。
 * 判定按字符先 NFKC 归一（审查 R1 L4）：半角 ｢｣、竖排表现形式 ﹁﹂﹃﹄ ︻︼ ︗︘ 等兼容字符归一后落在上述括号里即一并替换，不逐个列举近形；
 * 其余字符保留原形（不把全角标点等改成半角，预览仍如实反映请求体）。
 */
export function bodyPreview(body:string):string{
 const text=redactSecrets(body,[]).replace(/[\x00-\x1f\x7f-\x9f\xad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g,' ').replace(/\s+/g,' ').trim()
  .replace(/[^\x00-\x7f]/gu,ch=>fenceLike.get(ch.normalize('NFKC'))??ch)
 const chars=Array.from(text)
 return chars.length>previewChars?chars.slice(0,previewChars).join('')+'…':text
}
