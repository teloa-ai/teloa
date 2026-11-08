import {createHash} from 'node:crypto'

/** 名称摘要只属于这份固定内容及资源版本，不能从别的包移植。 */
export function industrySkillNameDigest(contentId:string,contentHash:string,resourceId:string,version:string,name:string):string{
 return createHash('sha256').update(JSON.stringify([contentId,contentHash,resourceId,version,name])).digest('hex')
}

/**
 * 未安装资源只需要占住其声明的方法名，阻止全局同名方法接管。
 * 这里只接受无歧义的标量写法；复杂 YAML 留待原生安装器解析，不能猜名字。
 * 此摘要不表示资源已安装，也不授予执行权限。
 */
export function industrySkillName(bytes:Uint8Array):string|undefined{
 let text:string
 try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{return undefined}
 const header=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1]
 if(header===undefined||header.includes('\t'))return undefined
 const keys=new Set<string>();let name:string|undefined,lastKey:string|undefined
 for(const line of header.split(/\r?\n/)){
  if(!line.trim()||/^\s*#/.test(line))continue
  if(/^ /.test(line)){if(lastKey==='name')return undefined;continue}
  const entry=/^([a-zA-Z][a-zA-Z0-9_-]*):(?:\s+(.*))?$/.exec(line)
  if(!entry||keys.has(entry[1]!))return undefined
  lastKey=entry[1]!;keys.add(lastKey)
  if(lastKey!=='name')continue
  const value=entry[2]?.trim(),match=value&&/^(?:([a-z0-9]+(?:-[a-z0-9]+)*)|'([a-z0-9]+(?:-[a-z0-9]+)*)'|"([a-z0-9]+(?:-[a-z0-9]+)*)")$/.exec(value)
  if(!match)return undefined
  name=match[1]??match[2]??match[3]
 }
 return name
}
