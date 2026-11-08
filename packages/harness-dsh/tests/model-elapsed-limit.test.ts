import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {WorkError} from '@teloa/contract'
import {modelElapsedLimit} from '../src/model-elapsed-limit.ts'

test('静默流也按共享耗时中止；不合作的 next 不阻塞中止且迟到输出不再发布',async()=>{
 let cancelled=0,release!:()=>void,closed=false,reads=0
 const started=performance.now(),guard=await modelElapsedLimit({owner:'owner',reservationId:'reservation',cancel:()=>{cancelled++},budgets:{modelElapsedLimit:async()=>{reads++;return {remainingMs:Math.max(0,100-Math.ceil((performance.now()-started)*2)),maxConcurrent:2}}}})
 const source=async function*(){try{await new Promise<void>(resolve=>{release=resolve});yield '迟到输出'}finally{closed=true}}
 const reading=(async()=>{for await(const _chunk of guard.stream(source()))assert.fail('超时输出不得发布')})()
 try{await assert.rejects(reading,{code:'teloa/budget-exhausted',details:{reason:'elapsed',scope:'work'}});assert.equal(cancelled,1);assert.ok(reads>=2)}finally{guard.close();release()}
 await delay(0);assert.equal(closed,true)
 const finalReads=reads;await delay(280);assert.equal(reads,finalReads,'关闭后不遗留轮询')
})

test('监测故障停止原调用；普通工作不启动批次轮询，原取消也不产生预算取消',async()=>{
 let reads=0,cancelled=0
 const controller=new AbortController(),guard=await modelElapsedLimit({owner:'owner',reservationId:'reservation',signal:controller.signal,cancel:()=>{cancelled++},budgets:{modelElapsedLimit:async()=>{reads++;return null}}})
 try{const values=[];for await(const value of guard.stream((async function*(){yield 1;yield 2})()))values.push(value);assert.deepEqual(values,[1,2]);await delay(280);assert.equal(reads,1);controller.abort();assert.throws(guard.assertCurrent);assert.equal(cancelled,0)}finally{guard.close()}
 reads=0
 const failed=await modelElapsedLimit({owner:'owner',reservationId:'reservation',cancel:()=>{cancelled++},budgets:{modelElapsedLimit:async()=>{if(++reads>1)throw new WorkError('teloa/dependency-unavailable','存储暂不可读');return {remainingMs:20,maxConcurrent:1}}}})
 try{await assert.rejects(async()=>{for await(const _value of failed.stream((async function*(){await delay(100);yield 1})()))assert.fail()},{code:'teloa/dependency-unavailable'});assert.equal(cancelled,1)}finally{failed.close()}
})

test('流完成前重核共享用量，结束片段不能掩盖其它并行调用耗尽批次',async()=>{
 let remainingMs=10000,cancelled=0
 const guard=await modelElapsedLimit({owner:'owner',reservationId:'reservation',cancel:()=>{cancelled++},budgets:{modelElapsedLimit:async()=>({remainingMs,maxConcurrent:2})}})
 try{await assert.rejects(async()=>{for await(const value of guard.stream((async function*(){yield 'finish';remainingMs=0})()))assert.equal(value,'finish')},{code:'teloa/budget-exhausted'});assert.equal(cancelled,1)}finally{guard.close()}
})

test('额度存储无响应也会结束核验，不在不可确认的额度上无限等待',async()=>{
 let cancelled=0
 await assert.rejects(modelElapsedLimit({owner:'owner',reservationId:'reservation',cancel:()=>{cancelled++},budgets:{modelElapsedLimit:()=>new Promise(()=>{})}}),{code:'teloa/dependency-unavailable'})
 assert.equal(cancelled,1)
})
