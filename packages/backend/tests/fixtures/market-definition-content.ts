import {dashboardBody} from './business-dashboard.ts'

export function marketDefinitionContent(version='1.0.0'){
 const {definitions}=dashboardBody('template').configuration
 const originalObject=definitions.find(item=>item.kind==='object-type')!.definition
 const originalView=definitions.find(item=>item.kind==='view')!.definition
 const objectId=version==='1.0.0'?'incident':'incident-renamed'
 const object={...originalObject,id:objectId,version,title:'事件记录',
  fields:version==='3.0.0'?originalObject.fields.map(field=>({...field,values:['已处理','复核中']})):originalObject.fields,
 }
 const view={...originalView,id:'incident-status',version,objectType:objectId,title:'事件状态'}
 const namespace='example.business-definitions',id='incident-definitions'
 const manifest={
  format:'teloa.business-package/v5',id,version,identity:{namespace,name:id},purpose:'team',
  title:'事件定义',scope:'template',domain:'security',description:'事件对象及状态视图',
  resources:[
   {id:object.id,kind:'object-type',title:object.title,version,required:true,identity:{namespace,name:'incident'},source:{kind:'local',path:'object.json'}},
   {id:view.id,kind:'business-view',title:view.title,version,required:true,identity:{namespace,name:'incident-status'},source:{kind:'local',path:'view.json'}},
  ],relations:[],entrypoints:[],
 }
 return {manifest,contents:{'teloa.json':JSON.stringify(manifest),'object.json':JSON.stringify(object),'view.json':JSON.stringify(view),LICENSE:'Apache-2.0'}}
}
