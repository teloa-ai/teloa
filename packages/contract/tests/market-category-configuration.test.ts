import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readMarketTaxonomy} from '../src/market-taxonomy.ts'
import {defaultMarketCategoryConfiguration,readMarketCategoryMutation,applyMarketCategoryChanges,projectMarketTaxonomy,type MarketCategoryDefinition} from '../src/market-category-configuration.ts'
const custom:MarketCategoryDefinition={key:'incident-review',label:'事件复盘',labels:{en:'Incident review'},description:'',order:2,enabled:true}
test('未知分类保留原声明，配置新增、停用、删除均实时投影，混合键不丢失',()=>{
 const raw=readMarketTaxonomy({functions:['security','incident-review'],industries:[]}),original=structuredClone(raw)
 const defaults=defaultMarketCategoryConfiguration()
 assert.deepEqual(projectMarketTaxonomy(raw,defaults),{functions:['security','other'],industries:['other']})
 const apply=(configuration:ReturnType<typeof defaultMarketCategoryConfiguration>,changes:unknown[])=>applyMarketCategoryChanges(configuration,readMarketCategoryMutation({requestId:randomUUID(),expectedRevision:configuration.revision,changes}))
 const saved=apply(defaults,[{dimension:'functions',kind:'save',category:custom}])
 assert.deepEqual(projectMarketTaxonomy(raw,saved).functions,['security','incident-review'])
 const disabled=apply(saved,[{dimension:'functions',kind:'save',category:{...custom,enabled:false}}])
 assert.deepEqual(projectMarketTaxonomy(raw,disabled).functions,['security','other'])
 const removed=apply(disabled,[{dimension:'functions',kind:'remove',key:custom.key}])
 assert.deepEqual(projectMarketTaxonomy(raw,removed).functions,['security','other'])
 assert.deepEqual(raw,original)
 assert.deepEqual(projectMarketTaxonomy(readMarketTaxonomy(undefined),saved),{functions:['other'],industries:['other']})
})
test('批次格式和保留分类受验证，不允许重复键、隐藏字段或过量分类',()=>{
 const read=(changes:unknown[])=>readMarketCategoryMutation({requestId:randomUUID(),expectedRevision:0,changes})
 const save={dimension:'functions',kind:'save',category:custom}
 for(const changes of [[save,save],[{dimension:'functions',kind:'remove',key:'other'}],[{...save,category:{...custom,key:'other',enabled:false}}],[{...save,owner:'other-user'}],[{...save,category:{...custom,key:'not a key'}}]])assert.throws(()=>read(changes),{code:'teloa/invalid-input'})
 assert.throws(()=>readMarketCategoryMutation({requestId:randomUUID(),expectedRevision:0,changes:[save],scope:'team'}),{code:'teloa/invalid-input'})
 assert.throws(()=>applyMarketCategoryChanges(defaultMarketCategoryConfiguration(),readMarketCategoryMutation({requestId:randomUUID(),expectedRevision:1,changes:[save]})),{code:'teloa/version-conflict'})
})
