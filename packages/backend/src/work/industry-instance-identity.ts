import {createHash} from 'node:crypto'
import type {IndustryInstanceIdentity} from './industry-instance-kit.ts'

/** 与实例写入共用指纹；组合读取不导入可写服务，避免依赖环。 */
export const industryInstanceMapping=(value:IndustryInstanceIdentity)=>createHash('sha256').update(JSON.stringify([value.id.toLowerCase(),value.ownerId,value.loadId.toLowerCase(),value.itemInstanceId.toLowerCase(),value.itemLocalId,value.contentId.toLowerCase(),value.contentHash,value.itemVersion,value.scope])).digest('hex')
