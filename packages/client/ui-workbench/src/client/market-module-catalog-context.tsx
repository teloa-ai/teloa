import {createContext,useContext,type ReactNode} from 'react'
import type {MarketModuleCatalogApi} from './market-module-catalog-api.js'
const Context=createContext<MarketModuleCatalogApi|undefined>(undefined)
export const useMarketModuleCatalog=()=>useContext(Context)
export function MarketModuleCatalogProvider({api,children}:{api:MarketModuleCatalogApi;children?:ReactNode}){return <Context.Provider value={api}>{children}</Context.Provider>}
