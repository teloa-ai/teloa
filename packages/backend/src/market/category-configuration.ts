import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {WorkError,taskInput,defaultMarketCategoryConfiguration,readMarketCategoryConfiguration,readMarketCategoryMutation,applyMarketCategoryChanges,type MarketCategoryConfiguration} from '@teloa/contract'

export async function initializeMarketCategoryConfiguration(pool:Pool){await pool.query(`
 create table if not exists teloa_market_category_configuration(
  owner_id text primary key,revision integer not null check(revision>0),configuration jsonb not null,updated_at timestamptz not null
 );
 create table if not exists teloa_market_category_changes(
  owner_id text not null,request_id uuid not null,revision integer not null check(revision>0),request_spec jsonb not null,
  configuration jsonb not null,created_at timestamptz not null,primary key(owner_id,request_id),unique(owner_id,revision)
 );
`)}

/** 工作空间本人设置，独立于业务域、资源工件、授权与包回滚。 */
export class MarketCategoryConfigurationService{
 private pool:Pool;private now:()=>string
 constructor(pool:Pool,now:()=>string=()=>new Date().toISOString()){this.pool=pool;this.now=now}
 private owner(owner:string){if(typeof owner!=='string'||!owner.trim()||owner.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')}
 private async current(db:Pool|PoolClient,owner:string):Promise<MarketCategoryConfiguration>{
  const row=(await db.query('select revision,configuration from teloa_market_category_configuration where owner_id=$1',[owner])).rows[0]
  if(!row)return defaultMarketCategoryConfiguration()
  const configuration=readMarketCategoryConfiguration(row.configuration)
  if(configuration.revision!==row.revision)throw new WorkError('teloa/storage-corrupt','分类配置修订不一致。')
  return configuration
 }
 async read(owner:string,input:unknown={}){this.owner(owner);taskInput(input,[]);return this.current(this.pool,owner)}
 async configure(owner:string,input:unknown,signal?:AbortSignal):Promise<MarketCategoryConfiguration>{
  this.owner(owner);const request=readMarketCategoryMutation(input);signal?.throwIfAborted()
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/market-categories',owner])])
   signal?.throwIfAborted()
   const prior=(await db.query('select request_spec,configuration from teloa_market_category_changes where owner_id=$1 and request_id=$2',[owner,request.requestId])).rows[0]
   if(prior){
    if(!isDeepStrictEqual(prior.request_spec,request))throw new WorkError('teloa/conflict','同一分类请求不能提交不同内容。')
    await db.query('commit');return readMarketCategoryConfiguration(prior.configuration)
   }
   const result=applyMarketCategoryChanges(await this.current(db,owner),request),now=this.now()
   await db.query('insert into teloa_market_category_configuration(owner_id,revision,configuration,updated_at) values($1,$2,$3,$4) on conflict(owner_id) do update set revision=excluded.revision,configuration=excluded.configuration,updated_at=excluded.updated_at',[owner,result.revision,JSON.stringify(result),now])
   await db.query('insert into teloa_market_category_changes(owner_id,request_id,revision,request_spec,configuration,created_at) values($1,$2,$3,$4,$5,$6)',[owner,request.requestId,result.revision,JSON.stringify(request),JSON.stringify(result),now])
   signal?.throwIfAborted();await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async history(owner:string,input:unknown={}){
  this.owner(owner);const value=taskInput(input,['beforeRevision','limit']),limit=value.limit??50,before=value.beforeRevision??2147483647
  if(!Number.isSafeInteger(limit)||Number(limit)<1||Number(limit)>100||!Number.isSafeInteger(before)||Number(before)<1||Number(before)>2147483647)throw new WorkError('teloa/invalid-input','分类历史分页参数不正确。')
  const rows=(await this.pool.query('select request_id,revision,request_spec,configuration,created_at from teloa_market_category_changes where owner_id=$1 and revision<$2 order by revision desc limit $3',[owner,before,Number(limit)+1])).rows
  const items=rows.slice(0,Number(limit)).map(row=>({requestId:row.request_id,revision:row.revision,changes:readMarketCategoryMutation(row.request_spec).changes,configuration:readMarketCategoryConfiguration(row.configuration),createdAt:new Date(row.created_at).toISOString()}))
  return {items,nextBeforeRevision:rows.length>Number(limit)?items.at(-1)!.revision:null}
 }
}
