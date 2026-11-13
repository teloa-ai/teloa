import type {ApplicationDefinition,ApplicationAdoptionResource} from '@teloa/contract'
import {marketResourceIdentityKey} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import {ApplicationAccessPanel,type ApplicationPresetSource} from './ApplicationAccessPanel.js'

/** 预览固定的应用契约；连接、账号和授权状态由运行配置另行提供。 */
export function ApplicationDefinitionPreview({definition,source,configure=false,presetSource}:{definition:ApplicationDefinition;source?:ApplicationAdoptionResource;configure?:boolean;presetSource?:ApplicationPresetSource}){
 const {t}=useI18n(),auth=definition.authentication,capabilities=definition.capabilities
 const authentication=auth.kind==='api-key'?t('market.application.auth.apiKey',{location:auth.in,name:auth.name}):auth.kind==='adapter'?t('market.application.auth.adapter',{identity:marketResourceIdentityKey(auth.adapter.identity),version:auth.adapter.version}):t(`market.application.auth.${auth.kind}`)
 return <section aria-label={t('market.application.definition')}>
  <p>{definition.description}</p>
  <dl><dt>{t('market.application.authentication')}</dt><dd>{authentication}</dd>
   {auth.kind==='oauth2'&&auth.scopes.length>0&&<><dt>{t('market.application.scopes')}</dt><dd>{auth.scopes.join(' · ')}</dd></>}
  </dl>
  {capabilities.kind!=='mcp'?<>
   <h4>{t('market.application.operations')}</h4>
   <ul>{capabilities.operations.map(operation=><li key={operation.id}>
    <strong>{operation.title}</strong> · {t(`market.application.effect.${operation.effect}`)}
    <p>{operation.description}</p>
    <details><summary>{t('market.application.contract')}</summary>
     <p><code>{operation.id}{'method'in operation?` · ${operation.method} ${operation.path}`:operation.args.length?` · ${operation.args.join(' ')}`:''}</code></p>
     <ul>{operation.parameters.map(parameter=><li key={parameter.name}>{parameter.title} · {parameter.type} · {t(parameter.required?'market.trust.required':'market.trust.optional')}{'flag'in parameter&&<> · <code>{parameter.flag}</code></>}</li>)}</ul>
    </details>
   </li>)}</ul>
   {capabilities.kind==='http'&&capabilities.restrictedHttp&&<p>{t('market.application.restrictedHttp')}</p>}
  </>:<>
   <h4>{t('market.application.mcp')}</h4><p>{t('market.application.discovery')}</p>
   {capabilities.requiredTools.length>0&&<><h4>{t('market.application.requiredTools')}</h4><ul>{capabilities.requiredTools.map(name=><li key={name}>{name}</li>)}</ul></>}
  </>}
  {definition.companionSkills.length>0&&<><h4>{t('market.application.companionSkills')}</h4><p>{t('market.application.companionHint')}</p><ul>{definition.companionSkills.map(skill=><li key={marketResourceIdentityKey(skill.identity)}>{marketResourceIdentityKey(skill.identity)} · v{skill.version}</li>)}</ul></>}
  <p>{t('market.application.installBoundary')}</p>
  <ApplicationAccessPanel definition={definition} initialOpen={configure} {...(source?{source}:{})} {...(presetSource?{presetSource}:{})}/>
 </section>
}
