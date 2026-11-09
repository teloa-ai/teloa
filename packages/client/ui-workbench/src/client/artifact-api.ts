import {artifactMessageKey} from './artifact-native.ts'
import {artifactFileKey as fileKey} from './artifact-files.ts'
import {WorkError,artifactInput,artifactContent,artifactInheritedSnapshots,savedArtifactMessage,savedArtifactSource,savedArtifactFeedback,isArtifactFile,roleArtifactSummary,readArtifactAvailability,readArtifactWithdrawalInput,readArtifactWithdrawal,type RoleArtifactSummary,type SavedArtifactVersion,type ArtifactFile} from '@teloa/contract'
import type {Artifact,ArtifactRevision,ArtifactMessageFile} from './artifact-preview.js'
import {recoveryStorageError} from './recovery-error.ts'
import {createArtifactPublicationApi} from './artifact-publication-api.ts'
type Call=(method:string,payload:unknown)=>Promise<unknown>
export type ArtifactSaveJournal={read:()=>string|null;write:(value:string)=>void;clear?:()=>void;exclusive?:<T>(update:()=>T)=>Promise<T>}
type Pending={intent:string;requestId:string;payload?:unknown}
const artifactJournalMaxLength=2000000
const rejected=(error:unknown)=>!!error&&typeof error==='object'&&'rejected' in error&&(error as {rejected?:unknown}).rejected===true&&'code' in error&&['teloa/invalid-input','teloa/forbidden','teloa/conflict','teloa/version-conflict','teloa/source-unavailable'].includes(String((error as {code?:unknown}).code))
function prepared(key:string,value:unknown){
 if(key.startsWith('withdraw:')){const row=readArtifactWithdrawalInput(value);if(key!=='withdraw:'+row.artifactId||!['session','task','publication'].includes(row.source.kind))throw Error('待核对撤回身份不正确。');return {creating:false,feedback:false,withdrawing:true,row,source:row.source,content:{title:'撤回成果 · '+row.source.title}} as const}
 if(key.startsWith('feedback:')){const row=artifactInput(value,['requestId','artifactId','version','sectionId','text','source']),source=savedArtifactSource(row.source);if(!['session','task','publication'].includes(source.kind)||typeof row.requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(row.requestId)||typeof row.artifactId!=='string'||!/^[a-f0-9-]{36}$/i.test(row.artifactId)||!Number.isSafeInteger(row.version)||(row.version as number)<1||typeof row.sectionId!=='string'||!row.sectionId||typeof row.text!=='string'||!row.text.trim()||row.text.length>4000||key!=='feedback:'+row.artifactId+':'+row.version+':'+row.sectionId)throw Error('待核对反馈身份不正确。');return {creating:false,feedback:true,withdrawing:false,row,source,content:{title:'反馈 · '+source.title}} as const}
 const creating=key.startsWith('create:'),row=artifactInput(value,creating?['requestId','source','content']:['artifactId','expectedVersion','source','content']),source=savedArtifactSource(row.source),content=artifactContent(row.content)
 const uuid=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
 if(!['session','task'].includes(source.kind)||(creating?(!uuid(row.requestId)||key!=='create:'+(source.kind==='task'?'task:':'')+source.id):(!uuid(row.artifactId)||!Number.isSafeInteger(row.expectedVersion)||(row.expectedVersion as number)<1||key!=='revise:'+row.artifactId+':'+row.expectedVersion)))throw Error('待保存身份不正确。')
 return {creating,feedback:false,withdrawing:false,row,source,content} as const
}
/** 导出供 group-attachment-api.ts 复用：group 消息里 artifact 引用按 artifactId+version 读版本清单走同一条解析。 */
export function read(value:unknown):SavedArtifactVersion&{producer?:{taskId:string;taskVersion:number;runId:string}}{
 const row=artifactInput(value,['artifactId','ownerId','number','source','content','createdAt','producer','inheritedSnapshots'])
 if(typeof row.artifactId!=='string'||!/^[a-f0-9-]{36}$/i.test(row.artifactId)||typeof row.ownerId!=='string'||!row.ownerId||!Number.isSafeInteger(row.number)||(row.number as number)<1||typeof row.createdAt!=='string'||!Number.isFinite(Date.parse(row.createdAt)))throw Error('成果响应格式不正确。')
 const producer=row.producer===undefined?undefined:artifactInput(row.producer,['taskId','taskVersion','runId'])
 if(producer&&(typeof producer.taskId!=='string'||!/^[-a-f0-9]{36}$/i.test(producer.taskId)||typeof producer.runId!=='string'||!/^[-a-f0-9]{36}$/i.test(producer.runId)||!Number.isSafeInteger(producer.taskVersion)||(producer.taskVersion as number)<1))throw Error('成果生产回执不正确。')
 const content=artifactContent(row.content)
 return {...(producer?{producer:producer as {taskId:string;taskVersion:number;runId:string}}:{}),artifactId:row.artifactId,ownerId:row.ownerId,number:row.number as number,source:savedArtifactSource(row.source),content,createdAt:row.createdAt,...(row.inheritedSnapshots!==undefined?{inheritedSnapshots:artifactInheritedSnapshots(row.inheritedSnapshots,content)}:{})}
}
export type ArtifactApi=ReturnType<typeof createArtifactApi>
export function createArtifactApi(call:Call,journal?:ArtifactSaveJournal,publicationJournal?:ArtifactSaveJournal,ruleJournal?:ArtifactSaveJournal){
 const snapshotIdsByFile=new Map<string,string>(),snapshotIdsByMessage=new Map<string,string>()
 const pending=new Map<string,Pending>(),files=new Map<string,ArtifactFile>()
 let recoveryError:ReturnType<typeof recoveryStorageError>|undefined,busy=false
 const envelope=(rows:Map<string,Pending>)=>JSON.stringify({schema:'teloa.artifact-save/v1',requests:[...rows].filter(([,request])=>request.payload).map(([key,request])=>({key,...request}))})
 const stored=()=>{
  const loaded=new Map<string,Pending>()
  try{
   const raw=journal?.read()
   if(raw){if(raw.length>artifactJournalMaxLength)throw Error();const value=artifactInput(JSON.parse(raw),['schema','requests']);if(value.schema!=='teloa.artifact-save/v1'||!Array.isArray(value.requests)||value.requests.length>100)throw Error()
    for(const entry of value.requests){const row=artifactInput(entry,['key','intent','requestId','payload']);if(typeof row.key!=='string'||typeof row.intent!=='string'||row.intent.length>artifactJournalMaxLength||typeof row.requestId!=='string'||loaded.has(row.key))throw Error();const request=prepared(row.key,row.payload);if((request.creating||request.feedback||request.withdrawing)&&request.row.requestId!==row.requestId)throw Error();loaded.set(row.key,{intent:row.intent,requestId:row.requestId,payload:row.payload})}
   }
   return loaded
  }catch{recoveryError=recoveryStorageError();throw recoveryError}
 }
 const exclusive=<T>(update:()=>T):Promise<T>=>journal?.exclusive?journal.exclusive(update):Promise.resolve(update())
 const same=(left:Pending,right:Pending)=>left.requestId===right.requestId&&left.intent===right.intent&&JSON.stringify(left.payload)===JSON.stringify(right.payload)
 // 每次只合并本次具名请求。共享标签页的迟到回执不能重写或清掉别人的原nonce。
 const persist=(key:string)=>exclusive(()=>{
  if(!journal)return
  const request=pending.get(key);if(!request?.payload)throw recoveryStorageError()
  const latest=stored(),existing=latest.get(key)
  if(existing&&!same(existing,request)){pending.set(key,existing);throw new WorkError('teloa/conflict','已有待核对的成果请求，请先核对原请求。')}
  latest.set(key,request);if(latest.size>100)throw recoveryStorageError()
  const value=envelope(latest);if(value.length>artifactJournalMaxLength)throw recoveryStorageError()
  journal.write(value)
 })
 const finish=(key:string)=>exclusive(()=>{
  const request=pending.get(key)
  if(journal&&request){const latest=stored(),existing=latest.get(key);if(existing&&same(existing,request)){latest.delete(key);if(latest.size||!journal.clear)journal.write(envelope(latest));else journal.clear()}}
  pending.delete(key)
 })
 try{for(const [key,request]of stored())pending.set(key,request)}catch{pending.clear()}
 async function taskSessions(taskId:string):Promise<string[]>{const rows=await call('artifacts/task/sessions',{taskId});if(!Array.isArray(rows)||rows.some(id=>typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(id))||new Set(rows).size!==rows.length)throw Error('任务关联会话目录不正确。');return rows}
 async function snapshot(id:string){const value=await call('artifacts/snapshot',{snapshotId:id});if(!isArtifactFile(value))throw Error('成果文件快照格式不正确。');return value}
 async function hydrate(rows:SavedArtifactVersion[]):Promise<Artifact>{
  const first=rows[0];if(!first||(first.source.kind!=='session'&&first.source.kind!=='task'&&first.source.kind!=='publication'))throw Error('成果来源暂不支持或历史为空。')
  const versions=[]
  for(const [index,row] of rows.entries()){
   if(row.number!==index+1||row.artifactId!==first.artifactId||row.ownerId!==first.ownerId||row.source.id!==first.source.id||row.source.kind!==first.source.kind||row.source.scope!==first.source.scope)throw Error('成果历史版本不连续或来源不一致。')
   const snapshots=[]
   for(const id of row.content.snapshotIds){const file=files.get(id)??await snapshot(id);if(row.source.kind==='session'&&file.sessionId!==row.source.id&&!row.inheritedSnapshots?.files.includes(id))throw Error('文件与成果来源不一致。');files.set(id,file);snapshotIdsByFile.set(fileKey(file),id);snapshots.push(file)}
   const messages:ReturnType<typeof savedArtifactMessage>[]=[],messageFiles:ArtifactMessageFile[]=[]
   for(const id of row.content.messageSnapshotIds??[]){const message=savedArtifactMessage(await call('artifacts/message/snapshot',{snapshotId:id}));if(row.source.kind==='session'&&message.sessionId!==row.source.id&&!row.inheritedSnapshots?.messages.includes(id))throw Error('消息快照与成果来源不一致。');snapshotIdsByMessage.set(JSON.stringify(message),id);messages.push(message);for(const image of row.content.messageImages?.filter(image=>image.messageSnapshotId===id)??[]){const file=files.get(image.snapshotId)??await snapshot(image.snapshotId);if(row.source.kind==='session'&&file.sessionId!==row.source.id&&!row.inheritedSnapshots?.files.includes(image.snapshotId))throw Error('消息图片与成果来源不一致。');files.set(image.snapshotId,file);snapshotIdsByFile.set(fileKey(file),image.snapshotId);messageFiles.push({messageKey:artifactMessageKey(message),blockIndex:image.blockIndex,file})}}
   const inherited=row.inheritedSnapshots?{files:row.inheritedSnapshots.files.map(id=>fileKey(files.get(id)!)),messages:row.inheritedSnapshots.messages.map(id=>artifactMessageKey(messages[row.content.messageSnapshotIds!.indexOf(id)]!))}:undefined
   versions.push({messages,...(inherited?{inherited}:{}),...(messageFiles.length?{messageFiles}:{}),number:row.number,title:row.content.title,sections:row.content.sections.length?row.content.sections:[{id:'files-summary',title:'文件快照',text:[...snapshots,...messageFiles.map(row=>row.file)].map(file=>file.path).join('、')}],source:{ref:row.source.kind==='publication'?{kind:'publication' as const,id:row.source.id,scope:row.source.scope}:{kind:row.source.kind as 'session'|'task',id:row.source.id},title:row.source.title,scope:row.source.scope,version:row.source.version,author:'本人',evidence:[],private:row.source.kind==='session'},note:row.content.note,author:'本人',at:row.createdAt,files:snapshots,...(row.content.feedbackId?{feedbackId:row.content.feedbackId}:{})})
  }
  return {id:first.artifactId,source:first.source.kind==='publication'?{kind:'publication',id:first.source.id,scope:first.source.scope}:{kind:first.source.kind,id:first.source.id},primary:false,links:[],feedback:[],versions,storage:'persistent'}
 }
 async function comments(artifact:Artifact,ownerId:string){const value=await call('artifacts/feedback/list',{artifactId:artifact.id});if(!Array.isArray(value))throw Error('成果反馈目录格式不正确。');const rows=value.map(savedArtifactFeedback);if(new Set(rows.map(row=>row.id)).size!==rows.length||rows.some(row=>row.ownerId!==ownerId||row.artifactId!==artifact.id||!artifact.versions.find(v=>v.number===row.version)?.sections.some(s=>s.id===row.sectionId)))throw Error('成果反馈与版本不一致。');return {...artifact,feedback:rows.map(row=>({id:row.id,version:row.version,sectionId:row.sectionId,text:row.text,author:'本人',at:row.createdAt}))}}
 async function load(id:string){const value=await call('artifacts/versions',{artifactId:id});if(!Array.isArray(value))throw Error('成果历史格式不正确。');const rows=value.map(read);if(rows.some(row=>row.artifactId!==id))throw Error('成果响应身份不一致。');const artifact=await comments(await hydrate(rows),rows[0]!.ownerId)
  if(artifact.feedback.length){
   const requests=await call('artifacts/revision/list',{artifactId:id});if(!Array.isArray(requests))throw Error('成果续改目录不正确。')
   artifact.revisions=requests.map(value=>{
    const row=artifactInput(value,['id','artifactId','baseVersion','feedbackId','sectionId','sessionId','state','taskId','producedVersion']),feedback=artifact.feedback.find(item=>item.id===row.feedbackId)
    if(typeof row.id!=='string'||!/^[-a-f0-9]{36}$/i.test(row.id)||row.artifactId!==id||!feedback||feedback.version!==row.baseVersion||feedback.sectionId!==row.sectionId||!['requested','bound','completed','conflict'].includes(String(row.state))||row.taskId!==null&&(typeof row.taskId!=='string'||!/^[-a-f0-9]{36}$/i.test(row.taskId))||row.producedVersion!==null&&(row.producedVersion!==(row.baseVersion as number)+1||!artifact.versions.some(version=>version.number===row.producedVersion)))throw Error('成果续改来源不一致。')
    return {id:row.id,feedbackId:feedback.id,baseVersion:feedback.version,sectionId:feedback.sectionId,state:row.state,taskId:row.taskId,producedVersion:row.producedVersion} as ArtifactRevision
   })
   if(new Set(artifact.revisions.map(row=>row.id)).size!==artifact.revisions.length)throw Error('成果续改目录重复。')
  }
  return artifact
 }
 async function prepare(artifact:Artifact){
  const version=artifact.versions.at(-1)!
  if((artifact.source.kind!=='session'&&artifact.source.kind!=='task')||artifact.links.length)throw Error('选定消息、图片引用或对象关联的真实保存尚未接入，请先保留原稿；不会丢弃这些内容保存。')
  const source=savedArtifactSource(await call(artifact.source.kind==='task'?'artifacts/task/source':'artifacts/source',artifact.source.kind==='task'?{taskId:artifact.source.id}:{sessionId:artifact.source.id}));if(source.id!==artifact.source.id||source.kind!==artifact.source.kind)throw Error('成果来源响应不一致。')
  if(artifact.source.kind==='task'&&(source.version!==version.source.version||source.scope!==version.source.scope||source.title!==version.source.title))throw Error('任务来源已变化，请刷新任务并核对草稿。')
  if(artifact.source.kind==='task'&&(version.files?.length||version.messages?.length)){const ids=await taskSessions(artifact.source.id);if((version.files??[]).some(file=>!ids.includes(file.sessionId)&&!version.inherited?.files.includes(fileKey(file)))||(version.messages??[]).some(message=>!ids.includes(message.sessionId)&&!version.inherited?.messages.includes(artifactMessageKey(message))))throw Error('引用会话未关联此任务，请核对当前关联。')}
  const snapshotIds=[]
  for(const file of version.files||[]){const existing=snapshotIdsByFile.get(fileKey(file));if(existing){snapshotIds.push(existing);continue}const captured=artifactInput(await call('artifacts/capture',{sessionId:file.sessionId,path:file.path,expectedSha256:file.sha256}),['snapshotId','file']);if(typeof captured.snapshotId!=='string'||!/^[a-f0-9]{64}$/.test(captured.snapshotId)||!isArtifactFile(captured.file)||captured.file.sha256!==file.sha256||captured.file.path!==file.path||captured.file.sessionId!==file.sessionId)throw Error('文件捕获响应与选定文件不一致。');files.set(captured.snapshotId,captured.file);snapshotIdsByFile.set(fileKey(file),captured.snapshotId);snapshotIdsByFile.set(fileKey(captured.file),captured.snapshotId);snapshotIds.push(captured.snapshotId)}
  const messageSnapshotIds=[]
  for(const selected of version.messages??[]){const message=savedArtifactMessage(selected),key=JSON.stringify(message),existing=snapshotIdsByMessage.get(key);if(existing){messageSnapshotIds.push(existing);continue}const captured=artifactInput(await call('artifacts/message/capture',{message}),['snapshotId','message']);if(typeof captured.snapshotId!=='string'||!/^[a-f0-9]{64}$/.test(captured.snapshotId)||JSON.stringify(savedArtifactMessage(captured.message))!==key)throw Error('捕获内容与选定原消息不一致。');snapshotIdsByMessage.set(key,captured.snapshotId);messageSnapshotIds.push(captured.snapshotId)}
  const messageImages=(version.messageFiles??[]).map(row=>{const message=version.messages?.find(message=>artifactMessageKey(message)===row.messageKey),messageSnapshotId=message&&snapshotIdsByMessage.get(JSON.stringify(message)),snapshotId=snapshotIdsByFile.get(fileKey(row.file));if(!messageSnapshotId||!snapshotId||!message?.images.some(image=>image.blockIndex===row.blockIndex))throw Error('已保存的消息图片来源不一致。');return {messageSnapshotId,blockIndex:row.blockIndex,snapshotId}})
  return {source,content:artifactContent({...(messageImages.length?{messageImages}:{}),...(messageSnapshotIds.length?{messageSnapshotIds}:{}),title:version.title,sections:version.sections,snapshotIds,note:version.note,...(version.feedbackId?{feedbackId:version.feedbackId}:{})})}
 }
 async function sendWithdrawal(key:string,request:Pending){
  const input=readArtifactWithdrawalInput(request.payload),receipt=readArtifactWithdrawal(await call('artifacts/withdraw',input))
  if(receipt.requestId!==input.requestId||receipt.artifactId!==input.artifactId||receipt.expectedVersion!==input.expectedVersion||JSON.stringify(receipt.source)!==JSON.stringify(input.source))throw Error('撤回回执与原请求不一致。')
  await finish(key)
  return receipt
 }
 return {
  publications:createArtifactPublicationApi(call,publicationJournal,ruleJournal),
  get:load,
  async availability(artifactId:string){const value=readArtifactAvailability(await call('artifacts/availability',{artifactId}));if(value.artifactId!==artifactId)throw Error('成果可用状态与请求对象不一致。');return value},
  withdrawalPending:(artifactId:string)=>pending.has('withdraw:'+artifactId),
  /** 管理目录按需读取共享恢复记录；只投影明确发布副本的撤回，不加载成果正文。 */
  publicationWithdrawalRecoveries:()=>{
   try{const latest=journal?stored():new Map(pending)
    // 已由其他标签核对完成的请求不继续显示；正在发送的内存请求仍由原调用收口。
    if(!busy)for(const [key,request]of pending)if(key.startsWith('withdraw:')&&request.payload&&prepared(key,request.payload).source.kind==='publication'&&!latest.has(key))pending.delete(key)
    return [...latest].flatMap(([key,request])=>{
    if(!key.startsWith('withdraw:')||!request.payload)return []
    const value=prepared(key,request.payload)
    if(!busy&&value.withdrawing&&value.source.kind==='publication')pending.set(key,request)
    return value.withdrawing&&value.source.kind==='publication'?[{artifactId:value.row.artifactId,title:value.source.title}]:[]
   })}catch{return []}
  },
  async withdraw(artifactId:string){
   if(recoveryError)throw recoveryError
   if(busy)throw Error('成果请求正在核对，请等待完成。')
   const key='withdraw:'+artifactId
   if(pending.has(key))throw Error('请先核对原撤回请求，再开始新的操作。')
   busy=true
   try{
    const value=await call('artifacts/versions',{artifactId})
    if(!Array.isArray(value)||!value.length)throw Error('成果历史格式不正确。')
    const versions=value.map(read),first=versions[0]!,head=versions.at(-1)!
    if(versions.some((row,index)=>row.artifactId!==artifactId||row.ownerId!==first.ownerId||row.number!==index+1||row.source.kind!==first.source.kind||row.source.id!==first.source.id||row.source.scope!==first.source.scope))throw Error('成果历史与撤回对象不一致。')
    // 整对象撤回以已保存的当前头为准，不向已结束的来源工作重新索取版本。
    const input=readArtifactWithdrawalInput({requestId:crypto.randomUUID(),artifactId,expectedVersion:head.number,source:head.source})
    prepared(key,input)
    const request={requestId:input.requestId,intent:JSON.stringify(input),payload:input}
    pending.set(key,request);await persist(key)
    return await sendWithdrawal(key,request)
   }catch(error){if(rejected(error))await finish(key);throw error}finally{busy=false}
  },
  async recoverWithdrawal(artifactId:string){
   if(recoveryError)throw recoveryError
   if(busy)throw Error('成果请求正在核对，请等待完成。')
   const key='withdraw:'+artifactId,shared=stored().get(key)
   if(shared)pending.set(key,shared)
   const request=pending.get(key)
   if(!request?.payload||!prepared(key,request.payload).withdrawing)throw Error('没有待核对的撤回请求。')
   busy=true
   try{await persist(key);return await sendWithdrawal(key,request)}catch(error){if(rejected(error))await finish(key);throw error}finally{busy=false}
  },
  async requestRevision(artifactId:string,baseVersion:number,feedbackId:string,sessionId:string){
   const value=artifactInput(await call('artifacts/revision/request',{requestId:feedbackId,artifactId,baseVersion,feedbackId,sessionId}),['id','artifactId','baseVersion','feedbackId','sectionId','sessionId','state','taskId','producedVersion'])
   if(value.id!==feedbackId||value.artifactId!==artifactId||value.baseVersion!==baseVersion||value.feedbackId!==feedbackId||value.sessionId!==sessionId||!['requested','bound','completed','conflict'].includes(String(value.state)))throw Error('成果续改回执与原反馈不一致。')
   return {id:value.id as string,state:value.state as 'requested'|'bound'|'completed'|'conflict',taskId:value.taskId as string|null}
  },

  recoveryMessage:()=>recoveryError,
  /** 丢弃只清本地恢复记录，不通知服务端（规格 §二 D4）。 */
  discard(){const had=pending.size>0||recoveryError!==undefined;try{journal?.clear?.()}catch{/* 清不掉不该变成第二道墙 */}pending.clear();recoveryError=undefined;return had},
  recoveryItems:()=>[...pending].flatMap(([key,request])=>{
   if(!request.payload||key.startsWith('create:'))return []
   const value=prepared(key,request.payload),artifactId=key.split(':')[1]
   const row=request.payload as {expectedVersion?:unknown;version?:unknown}
   const version=typeof row.expectedVersion==='number'?row.expectedVersion:row.version
   const source=value.source.kind==='publication'?{kind:'publication' as const,id:value.source.id,scope:value.source.scope}:{kind:value.source.kind as 'session'|'task',id:value.source.id}
   return artifactId&&typeof version==='number'?[{key,artifactId,version,source,title:value.content.title}]:[]
  }),
  taskSessions,
  /** 会话目录由宿主验证关联；仅展示本会话获准的版本，不提升到别处续改的新版本。 */
  async conversation(sessionId:string):Promise<Artifact[]>{
   const response=artifactInput(await call('artifacts/conversation/list',{sessionId}),['sessionId','artifacts'])
   if(response.sessionId!==sessionId||!Array.isArray(response.artifacts))throw Error('会话成果目录身份不一致。')
   const rows=response.artifacts.map(read)
   if(new Set(rows.map(row=>row.artifactId)).size!==rows.length||rows.some(row=>row.source.kind==='session'?row.source.id!==sessionId:row.source.kind!=='task'))throw Error('会话成果来源不一致。')
   return Promise.all(rows.map(async row=>{
    const value=await call('artifacts/versions',{artifactId:row.artifactId})
    if(!Array.isArray(value))throw Error('成果历史格式不正确。')
    const history=value.map(read).filter(version=>version.number<=row.number)
    if(!history.some(version=>version.number===row.number)||history.some(version=>version.artifactId!==row.artifactId||version.ownerId!==row.ownerId||version.source.kind!==row.source.kind||version.source.id!==row.source.id||version.source.scope!==row.source.scope))throw Error('会话成果版本与目录不一致。')
    // 概览只读固定内容；后续版本的文件、消息及反馈不应随目录被加载。
    const artifact=await hydrate(history)
    return {...artifact,...(row.producer?{produced:[{...row.producer,version:row.number}]}:{})}
   }))
  },
  pendingFor:(sessionId:string,kind:'session'|'task'='session')=>[...pending].flatMap(([key,request])=>{if(!request.payload)return [];const value=prepared(key,request.payload);return value.source.id===sessionId&&value.source.kind===kind?[{key,title:value.content.title}]:[]}),
  async recover(key:string){
   if(recoveryError)throw recoveryError
   if(busy)throw Error('成果请求正在核对，请等待完成。')
   const request=pending.get(key);if(!request?.payload)throw Error('没有待核对的保存请求。')
   const value=prepared(key,request.payload);busy=true
   try{await persist(key);if(value.withdrawing){const receipt=await sendWithdrawal(key,request);return await load(receipt.artifactId)}if(value.feedback){const result=savedArtifactFeedback(await call('artifacts/feedback/add',request.payload));if(result.artifactId!==value.row.artifactId||result.version!==value.row.version||result.sectionId!==value.row.sectionId||result.text!==value.row.text)throw Error('反馈恢复响应不一致。');const saved=await load(result.artifactId);await finish(key);return saved}const result=read(await call(value.creating?'artifacts/create':'artifacts/revise',request.payload));if(result.source.id!==value.source.id||result.number!==(value.creating?1:(value.row.expectedVersion as number)+1)||(!value.creating&&result.artifactId!==value.row.artifactId))throw Error('成果恢复响应不一致。');const saved=await load(result.artifactId);await finish(key);return saved}catch(error){if(rejected(error))await finish(key);throw error}finally{busy=false}
  },
  /** 员工工作成果目录：只读元数据，不读版本正文与文件快照；打开某条时再按成果读取。 */
  async listByRole(roleId:string):Promise<RoleArtifactSummary[]>{const value=await call('artifacts/role/list',{roleId});if(!Array.isArray(value))throw Error('员工成果目录格式不正确。');const rows=value.map(roleArtifactSummary);if(new Set(rows.map(row=>row.artifactId)).size!==rows.length)throw Error('员工成果目录重复。');return rows},
  async list(sessionId:string,kind:'session'|'task'='session'){const value=await call(kind==='task'?'artifacts/task/list':'artifacts/list',kind==='task'?{taskId:sessionId}:{sessionId});if(!Array.isArray(value))throw Error('成果目录格式不正确。');const rows=value.map(read);if(rows.some(row=>row.producer?kind!=='task'||row.producer.taskId!==sessionId:row.source.kind!==kind||row.source.id!==sessionId)||new Set(rows.map(row=>row.artifactId)).size!==rows.length)throw Error('成果目录身份不一致。');return Promise.all(rows.map(async row=>{const artifact=await load(row.artifactId);if(row.producer){if(!artifact.versions.some(v=>v.number===row.number))throw Error('生产版本不存在。');artifact.produced=[{...row.producer,version:row.number}]}return artifact}))},
  async feedback(artifact:Artifact,version:number,sectionId:string,text:string,requestIdentity?:string){
   if(recoveryError)throw recoveryError;if(busy)throw Error('成果请求正在核对，请等待完成。')
   const target=artifact.versions.find(item=>item.number===version);if(!target||(target.source.ref.kind!=='session'&&target.source.ref.kind!=='task'&&target.source.ref.kind!=='publication'))throw Error('反馈目标版本不存在。')
   const source={kind:target.source.ref.kind,id:target.source.ref.id,scope:target.source.scope,version:target.source.version,title:target.source.title},key='feedback:'+artifact.id+':'+version+':'+sectionId,intent=JSON.stringify({artifactId:artifact.id,version,sectionId,text:text.trim(),source})
   let request=pending.get(key);if(request&&(request.intent!==intent||requestIdentity!==undefined&&request.requestId!==requestIdentity))throw Error('先核对原反馈请求后再提交其他反馈。')
   if(!request){const requestId=requestIdentity??crypto.randomUUID();request={requestId,intent,payload:{requestId,...JSON.parse(intent)}};prepared(key,request.payload);pending.set(key,request)}
   busy=true;try{await persist(key);const result=savedArtifactFeedback(await call('artifacts/feedback/add',request.payload));if(result.artifactId!==artifact.id||result.version!==version||result.sectionId!==sectionId||result.text!==text.trim())throw Error('反馈保存响应不一致。');const saved=await load(artifact.id);await finish(key);return saved}catch(error){if(rejected(error))await finish(key);throw error}finally{busy=false}
  },
  async save(artifact:Artifact,creating:boolean){
   if(recoveryError)throw recoveryError
   if(busy)throw Error('成果请求正在核对，请等待完成。')
   busy=true
   try{
   const version=artifact.versions.at(-1)!,key=creating?'create:'+(artifact.source.kind==='task'?'task:':'')+artifact.source.id:'revise:'+artifact.id+':'+(version.number-1)
   const intent=JSON.stringify({source:artifact.source,title:version.title,sections:version.sections,note:version.note,feedbackId:version.feedbackId,messages:version.messages,messageFiles:version.messageFiles?.map(row=>[row.messageKey,row.blockIndex,fileKey(row.file)]),files:version.files?.map(file=>[file.id,file.path,file.sha256])})
   let request=pending.get(key)
   if(request&&request.intent!==intent)throw Error('上次成果保存结果尚待核对，请先用原内容重试。')
   if(!request){request={intent,requestId:crypto.randomUUID()};pending.set(key,request)}
   if(!request.payload){try{const prepared=await prepare(artifact);request.payload=creating?{requestId:request.requestId,...prepared}:{artifactId:artifact.id,expectedVersion:version.number-1,...prepared}}catch(error){pending.delete(key);throw error}}
   await persist(key)
   const result=read(await call(creating?'artifacts/create':'artifacts/revise',request.payload))
   if(result.source.id!==artifact.source.id||(!creating&&result.artifactId!==artifact.id)||result.number!==version.number)throw Error('成果保存响应身份或版本不一致。')
   const saved=await load(result.artifactId);await finish(key);return saved
   }catch(error){if(rejected(error)){const version=artifact.versions.at(-1)!,key=creating?'create:'+(artifact.source.kind==='task'?'task:':'')+artifact.source.id:'revise:'+artifact.id+':'+(version.number-1);await finish(key)}throw error}finally{busy=false}
  },
 }
}
