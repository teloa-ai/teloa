import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {registerHooks} from 'node:module'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createIndustryLoadApi} from '../src/client/industry-load-api.ts'

registerHooks({resolve:(s,c,next)=>s.endsWith('.module.css')?{url:new URL(s,c.parentURL).href,shortCircuit:true}:next(s,c),load:(u,c,next)=>u.endsWith('.module.css')?{format:'module',shortCircuit:true,source:'export default new Proxy({},{get:(_,key)=>String(key)})'}:next(u,c)})
const {ApplicationReadinessDetails}=await import('../lib/types/client/ApplicationReadinessDetails.js')
const loadId=randomUUID(),itemInstanceId=randomUUID(),roleItemId=randomUUID(),connection={id:randomUUID(),name:'生产日志',selected:true,state:'binding'}
const preparation={application:'example.apps/logs',version:'2.0.0',definitionHash:'a'.repeat(64),local:true,checks:[{subject:{kind:'employee',id:randomUUID()},roleItemId,state:'configuration',connections:[connection]}]}
const row={itemInstanceId,kind:'application',title:'日志应用',state:'needs-user',step:null,entry:'application-preparation',application:preparation}
const sheet=()=>({loadId,status:'active',title:'日志团队',version:'1.0.0',digest:'b'.repeat(64),executor:{state:'ready'},counts:{ready:0,auto:0,needsUser:1,optional:0,pending:0},rows:[structuredClone(row)]})
test('客户端拒绝缺少当前应用缺项、错误资源类型和虚假的本地就绪',async()=>{
 let value:any=sheet();const api=createIndustryLoadApi(async()=>value)
 assert.deepEqual((await api.readiness(loadId)).rows[0]!.application,preparation)
 for(const patch of [
  {...sheet(),executor:undefined},
  {...sheet(),rows:[{...row,application:undefined}]},
  {...sheet(),rows:[{...row,kind:'skill'}]},
  {...sheet(),rows:[{...row,step:'role'}]},
  {...sheet(),rows:[{...row,state:'ready',entry:null}],counts:{ready:1,auto:0,needsUser:0,optional:0,pending:0}},
  {...sheet(),executor:{state:'unavailable'},rows:[{...row,state:'ready',entry:null,application:{...preparation,checks:[{...preparation.checks[0],state:'ready',connections:[{...connection,state:'ready'}]}]}}],counts:{ready:1,auto:0,needsUser:0,optional:0,pending:0}},
 ]){value=patch;await assert.rejects(api.readiness(loadId))}
})
test('应用缺项按实际员工显示，并精确进入应用和未创建员工；不提供隐式授权',()=>{
 const rows:any=[{itemInstanceId:roleItemId,kind:'role',title:'研判员'},row],opened:unknown[]=[]
 const props={rows,executor:{state:'unavailable' as const},locale:'zh-CN',onOpen:(...args:unknown[])=>opened.push(args)}
 const html=renderToStaticMarkup(createElement(ApplicationReadinessDetails,props))
 assert.match(html,/运行节点暂不可用/);assert.match(html,/研判员.*连接或授权尚未完成/);assert.match(html,/生产日志.*需要绑定调用账号/)
 assert.doesNotMatch(html,/一键授权|安装.*即.*就绪/)
 const nodes=(v:any):any[]=>Array.isArray(v)?v.flatMap(nodes):v&&typeof v==='object'&&'props'in v?[v,...nodes(v.props.children)]:[]
 const button=(label:string)=>nodes(ApplicationReadinessDetails(props)).find(n=>n.type==='button'&&n.props.children===label)
 button('配置此应用').props.onClick();assert.deepEqual(opened,[['applications',itemInstanceId]])
 rows[1]={...row,application:{...preparation,checks:[{subject:null,roleItemId,state:'employee',connections:[]}]}}
 button('查看员工').props.onClick();assert.deepEqual(opened.at(-1),['roles',roleItemId])
 assert.match(renderToStaticMarkup(createElement(ApplicationReadinessDetails,{...props,locale:'en'})),/Prepare the employee first/)
})
