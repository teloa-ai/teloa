import {createHash} from 'node:crypto'
import {industryUpdateCanonical,teamPurgeAreas,teamPurgeRetainedAreas,type TeamPurgeImpact} from '../../src/index.ts'
export const purgeHash=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
export function purgeImpactFixture(scope='SOC',recoveries=23):TeamPurgeImpact{
 const body:Omit<TeamPurgeImpact,'impactHash'>={ownerId:'owner',scope,title:'归档团队',archiveRequestId:'00000000-0000-4000-8000-000000000001',archivedAt:'2030-01-01T00:00:00.000Z',
  affected:teamPurgeAreas.map(kind=>({kind,count:kind==='tasks'?3:kind==='security-actions'?0:1})),retained:teamPurgeRetainedAreas.map(kind=>({kind,count:kind==='method-references'||kind==='security-references'?0:1})),
  recoveryPoints:{total:recoveries,items:Array.from({length:Math.min(recoveries,20)},(_,i)=>({version:recoveries-i,hash:'a'.repeat(64),createdAt:'2030-01-01T00:00:00.000Z'}))},
  references:{projectShares:2,otherTeamRecoveryPoints:3},pending:{activeLoads:0,openTasks:0,openRuns:0,nativeInputs:0,dataSyncs:0,securityActions:0},externalChecks:['native-store','managed-files'],native:{state:'unavailable',reason:'not-connected'},evidenceHash:'b'.repeat(64)}
 return {...body,impactHash:purgeHash(body)}
}
