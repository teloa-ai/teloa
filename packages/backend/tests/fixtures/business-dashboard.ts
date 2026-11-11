import type {BusinessDashboardResourceDefinition} from '@teloa/contract'
export const dashboardBody=(scope='SOC'):BusinessDashboardResourceDefinition=>({format:'teloa.business-dashboard-resource/v1',id:'soc-overview',version:'1.0.0',configuration:{format:'teloa.business-configuration/v2',scope,title:'安全运营',sources:[{sourceId:'records',kind:'local-records'}],definitions:[
 {kind:'object-type',definition:{format:'teloa.business-object-type/v2',id:'alert',version:'1.0.0',domain:scope,title:'告警',unit:'条',lead:'核对告警',sourceId:'records',fields:[{name:'state',label:'状态',type:'enum',required:true,from:'状态',values:['待核对','已处理']}]}},
 {kind:'view',definition:{format:'teloa.business-view/v1',id:'states',version:'1.0.0',domain:scope,title:'状态',kind:'distribution',chart:'bar',objectType:'alert',dimension:{field:'state',limit:10},measures:[{id:'count',label:'数量',aggregation:'count'}],filters:[],sort:{by:'dimension',direction:'asc'},limit:10}},
 {kind:'widget',definition:{format:'teloa.business-widget/v1',id:'state-widget',version:'1.0.0',domain:scope,title:'状态',kind:'view-ref',viewRef:'states'}},
 {kind:'dashboard',definition:{format:'teloa.business-dashboard/v1',id:'overview',version:'1.0.0',domain:scope,title:'告警总览',widgets:['state-widget'],layout:[{widget:'state-widget',x:0,y:0,w:12,h:3}],refresh:{kind:'every',seconds:300},acknowledgeShortInterval:false}},
 ],pages:[{id:'alerts',title:'告警记录',kind:'records',objectType:'alert',fields:['state'],allowCreate:true,allowEdit:true,allowArchive:false},{id:'home',title:'总览',kind:'dashboard',dashboardId:'overview'}],homePageId:'home'}})
export const dashboardManifest=(scope='SOC')=>({format:'teloa.business-package/v4',id:'soc-dashboard',title:'安全运营看板',version:'1.0.0',domain:'security',scope,description:'固定业务配置',resources:[{id:'soc-overview',kind:'business-configuration',title:'告警总览',version:'1.0.0',required:true,source:{kind:'local',path:'configuration.json'}}],relations:[],entrypoints:[]})
export function dashboardManifestV5(scope='SOC'){
 const manifest=dashboardManifest(scope),namespace='example.dashboards'
 return {...manifest,format:'teloa.business-package/v5',identity:{namespace,name:manifest.id},
  resources:manifest.resources.map(resource=>({...resource,identity:{namespace,name:resource.id}})),
 }
}
