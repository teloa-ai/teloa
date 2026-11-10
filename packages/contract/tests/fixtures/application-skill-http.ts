import {randomUUID} from 'node:crypto'
import {readApplicationSkillHttpSource} from '../../src/application-skill-http.ts'
export const skillHttpSource=()=>readApplicationSkillHttpSource({skill:'log-search',installationId:randomUUID(),bundleHash:'b'.repeat(64)})
