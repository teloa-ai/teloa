import type {ApplicationHttpScope} from '../../src/application-restricted-http.ts'
export const httpScope=():ApplicationHttpScope=>({rules:[{paths:[{path:'/search',match:'prefix'}],methods:['POST'],headers:{allowed:['x-tenant'],required:{'x-tenant':['security']}},query:{allowed:['format'],required:{format:['json']}},body:{kind:'json',fields:{allowed:['index','query'],required:{index:['security']}}}}]})
export const httpInput=()=>({method:'POST',path:'/search/jobs',headers:{'X-Tenant':'security'},query:{format:'json'},body:{index:'security',query:'severity=high'}})
