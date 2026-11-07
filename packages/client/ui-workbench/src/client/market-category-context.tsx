import {createContext,useContext,useSyncExternalStore,type ReactNode} from 'react'
import {defaultMarketCategoryConfiguration} from '@teloa/contract'
import type {MarketCategoryApi,MarketCategoryState} from './market-category-api.js'
const defaults=defaultMarketCategoryConfiguration()
const MarketCategoryContext=createContext<{api:MarketCategoryApi;openSettings?:(()=>void)|undefined}|undefined>(undefined)
export function MarketCategoryProvider({api,openSettings,children}:{api:MarketCategoryApi;openSettings?:()=>void;children?:ReactNode}){
 return <MarketCategoryContext.Provider value={{api,openSettings}}>{children}</MarketCategoryContext.Provider>
}
const emptySubscribe=()=>()=>{}
const emptyState:MarketCategoryState={configuration:defaults,loaded:false,loading:false}
const emptySnapshot=()=>emptyState
export function useMarketCategoryState(){
 const context=useContext(MarketCategoryContext),api=context?.api
 const state=useSyncExternalStore(api?.subscribe??emptySubscribe,api?.getSnapshot??emptySnapshot,api?.getSnapshot??emptySnapshot)
 return {...state,api,openSettings:context?.openSettings}
}
export function useMarketCategories(){return useMarketCategoryState().configuration}
