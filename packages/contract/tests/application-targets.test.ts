import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readProjectApplicationTargetChange,readProjectApplicationTargets} from '../src/application-targets.ts'
test('项目默认目标只包含明确连接，不接受主体或账号参数，删除仍保留版本',()=>{
 const input={requestId:randomUUID(),projectId:randomUUID(),expectedVersion:0,targets:[{application:'example/logs',connectionId:randomUUID()}]}
 assert.deepEqual(readProjectApplicationTargetChange(input),input)
 for(const row of [{...input,subject:{kind:'owner'}},{...input,targets:[{...input.targets[0],credentialId:randomUUID()}]},{...input,targets:[...input.targets,...input.targets]},{...input,expectedVersion:2147483647}])assert.throws(()=>readProjectApplicationTargetChange(row))
 assert.equal(readProjectApplicationTargets({projectId:input.projectId,version:4,targets:[]}).version,4)
})
