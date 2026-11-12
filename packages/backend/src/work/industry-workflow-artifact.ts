import type {PoolClient} from 'pg'
import {
 readIndustryPlanTemplateDefinition,readIndustryWorkTemplateDefinition,resolveIndustryWorkflowReferences,
 type IndustryWorkflowDefinition,
} from '@teloa/contract'
import {validateManifest,type MarketContentStore} from '../market/content-store.ts'
import {readIndustryDefinitionArtifact,readIndustryDefinitionContent} from './industry-definition-artifact.ts'
import type {IndustryLoadItem,IndustryLoadRecord} from './industry-loads.ts'

export function readIndustryWorkflowArtifact(artifact:ReturnType<typeof readIndustryDefinitionArtifact>,scope:string):IndustryWorkflowDefinition{
 return artifact.resource.kind==='work-template'
  ?readIndustryWorkTemplateDefinition(artifact.body,artifact.resource,scope)
  :readIndustryPlanTemplateDefinition(artifact.body,artifact.resource.version)
}

export async function readLoadedIndustryWorkflowArtifact(
 market:Pick<MarketContentStore,'get'|'getInTransaction'>,owner:string,
 load:IndustryLoadRecord,item:IndustryLoadItem,db?:PoolClient,
){
 const source=item.definitionSource??{contentId:load.contentId,contentHash:load.contentHash}
 const content=await readIndustryDefinitionContent(market,owner,source,db)
 const manifest=validateManifest(content.metadata)
 const artifact=readIndustryDefinitionArtifact(content,{...source,...item,...item.definitionSource?{templateId:load.templateId,scope:load.scope}:{}},manifest)
 const definition=readIndustryWorkflowArtifact(artifact,load.scope)
 const resolved=source.resourceId
  ?resolveIndustryWorkflowReferences(definition,manifest.resources,validateManifest((await readIndustryDefinitionContent(market,owner,load,db)).metadata).resources)
  :definition
 return {contentId:source.contentId,contentHash:source.contentHash,fileHash:artifact.fileHash,resource:artifact.resource,definition:resolved}
}
