import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {readTeamConfigurationPlans,type TeamConfigurationPlan} from './team-configuration-plans.ts'
import {readPlanTriggerRetirement,type PlanTriggerRetirement} from './plan-trigger-retirement.ts'

/** 已采用的恢复意图；不包含历史授权、运行控制或执行进度。 */
export type PlanConfigurationRestoration={revision:number;retirement:Extract<PlanTriggerRetirement,{reason:'configuration-restore'}>;configuration:TeamConfigurationPlan|null}
export function readPlanConfigurationRestoration(value:unknown):PlanConfigurationRestoration{
 try{
  if(!isRecord(value)||Object.keys(value).length!==3||!Number.isSafeInteger(value.revision)||Number(value.revision)<1||!Object.hasOwn(value,'configuration'))throw Error()
  const retirement=readPlanTriggerRetirement(value.retirement)
  if(retirement.reason!=='configuration-restore')throw Error()
  return {revision:Number(value.revision),retirement,configuration:value.configuration===null?null:readTeamConfigurationPlans([value.configuration])[0]!}
 }catch{throw new WorkError('teloa/invalid-input','计划恢复配置不完整。')}
}
