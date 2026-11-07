import {randomUUID} from 'node:crypto'
import {readApplicationSkillHttpSource} from '../../src/application-skill-http.ts'
export const legacyHttpSource=()=>readApplicationSkillHttpSource({skill:'legacy-search',installationId:randomUUID(),bundleHash:'b'.repeat(64),declarationHash:'d'.repeat(64),group:'legacy-shared',secrets:[{envVarName:'LEGACY_TOKEN',label:{'zh-CN':'日志密钥',en:'Log key'},required:true,target:'bearer',endpoints:[{origin:'https://logs.example.com',pathPrefixes:['/search']}],methods:['GET','POST'],allowHeaders:['x-tenant']}]})
