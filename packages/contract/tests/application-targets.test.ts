import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readProjectApplicationTargetChange,readProjectApplicationTargets,readTaskApplicationTargetChange,readTaskApplicationTargets,readTaskApplicationTargetView} from '../src/application-targets.ts'
test('项目默认目标只包含明确连接，不接受主体或账号参数，删除仍保留版本',()=>{
 const input={requestId:randomUUID(),projectId:randomUUID(),expectedVersion:0,targets:[{application:'example/logs',connectionId:randomUUID()}]}
 assert.deepEqual(readProjectApplicationTargetChange(input),input)
 for(const row of [{...input,subject:{kind:'owner'}},{...input,targets:[{...input.targets[0],credentialId:randomUUID()}]},{...input,targets:[...input.targets,...input.targets]},{...input,expectedVersion:2147483647}])assert.throws(()=>readProjectApplicationTargetChange(row))
 assert.equal(readProjectApplicationTargets({projectId:input.projectId,version:4,targets:[]}).version,4)
})
test('任务目标绑定任务及配置两个版本，拒绝伪造执行人和账号；清空保留配置代次',()=>{
 const input={requestId:randomUUID(),taskId:randomUUID(),expectedTaskVersion:3,expectedVersion:0,targets:[{application:'example/logs',connectionId:randomUUID()}]}
 assert.deepEqual(readTaskApplicationTargetChange(input),input)
 for(const row of [{...input,expectedTaskVersion:0},{...input,expectedTaskVersion:undefined},{...input,subject:{kind:'owner'}},{...input,projectId:randomUUID()},{...input,targets:[{...input.targets[0],credentialId:randomUUID()}]},{...input,targets:[...input.targets,...input.targets]}])assert.throws(()=>readTaskApplicationTargetChange(row))
 const configuration={taskId:input.taskId,version:2,targets:[]}
 assert.deepEqual(readTaskApplicationTargets(configuration),configuration)
 assert.deepEqual(readTaskApplicationTargetView({configuration,taskVersion:4,candidates:[]}),{configuration,taskVersion:4,candidates:[]})
 assert.throws(()=>readTaskApplicationTargetView({configuration,taskVersion:0,candidates:[]}))
})
