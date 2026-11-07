import {isRecord} from './resources.ts'
import {WorkError} from './work-error.ts'

/** 发布者声明的稳定命名空间与资源名。不是已验证发布者、连接身份或权限证明。 */
export type MarketResourceIdentity={namespace:string;name:string}
/** 分发用途只决定目录入口，不授予能力，也不由包内员工数推断。 */
export const marketPackagePurposes=['team','employee','application','skill'] as const
export type MarketPackagePurpose=typeof marketPackagePurposes[number]
export function industryPackagePurpose(format:unknown,value:unknown):{purpose?:MarketPackagePurpose}{
 if(value===undefined)return {}
 if(format!=='teloa.business-package/v5'||!marketPackagePurposes.some(purpose=>purpose===value))throw new WorkError('teloa/invalid-input','分发用途需要 v5，且必须为 team、employee、application 或 skill。')
 return {purpose:value as MarketPackagePurpose}
}
const segment=/^[a-z0-9]+(?:-[a-z0-9]+)*$/
export function readMarketResourceIdentity(value:unknown):MarketResourceIdentity{
 const bad=()=>new WorkError('teloa/invalid-input','资源身份必须包含稳定的 namespace 和 name，不能用显示名称或文件路径代替。')
 if(!isRecord(value)||Object.keys(value).length!==2||!Object.hasOwn(value,'namespace')||!Object.hasOwn(value,'name'))throw bad()
 if(typeof value.namespace!=='string'||value.namespace.length>120||!value.namespace.split('.').every(part=>segment.test(part)))throw bad()
 if(typeof value.name!=='string'||value.name.length>120||!segment.test(value.name))throw bad()
 return {namespace:value.namespace,name:value.name}
}

/** 包内 localId 可以更换；抽取、引用和独立安装始终使用这两个字段。 */
export function marketResourceIdentityKey(value:MarketResourceIdentity):string{
 const identity=readMarketResourceIdentity(value)
 return identity.namespace+'/'+identity.name
}

export function industryResourceIdentity(format:unknown,value:unknown):{identity?:MarketResourceIdentity}{
 if(format==='teloa.business-package/v5')return {identity:readMarketResourceIdentity(value)}
 if(value!==undefined)throw new WorkError('teloa/invalid-input','稳定资源身份需要 teloa.business-package/v5，旧包不会根据名称自动合并身份。')
 return {}
}
