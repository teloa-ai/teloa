import { useEffect, useState } from 'react'
import {
  desktopChallengeOffer,
  desktopLaunchOffer,
  desktopLaunchPath,
  desktopProof,
  desktopProofPath,
  desktopVerification,
  type DesktopOperatingSystem,
  type DesktopPathIntent,
} from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { teamRequest } from '../../teams-client.ts'
import { OpenTargetButton } from './OpenTargetButton.tsx'
import { en, zh } from './locales.ts'

async function local(port: number, path: string, body: object): Promise<unknown> {
  const response = await fetch('http://127.0.0.1:' + port + path, {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw Error('desktop_unavailable')
  return response.json()
}

type LocalDesktop = {
  operatingSystem: DesktopOperatingSystem
  proof: ReturnType<typeof desktopProof.parse>
}
const recent = new Map<string, { started: number; result: Promise<LocalDesktop | undefined> }>()
const endpoint = (environment: string) =>
  '/api/environments/' + encodeURIComponent(environment) + '/desktop'
function findDesktop(environment: string, session: string) {
  const key = session + ':' + environment
  const previous = recent.get(key)
  if (previous && Date.now() - previous.started < 3500) return previous.result
  if (recent.size >= 12) recent.delete(recent.keys().next().value!)
  const result = (async () => {
    const { port, operatingSystem, ...ticket } = desktopChallengeOffer.parse(
      await teamRequest(
        endpoint(environment) + '/challenge',
        'POST',
        {},
        AbortSignal.timeout(7000),
      ),
    )
    if (
      ticket.challenge.environmentId !== environment ||
      ticket.challenge.origin !== location.origin
    )
      throw Error('desktop_unavailable')
    const proof = desktopProof.parse(await local(port, desktopProofPath, ticket))
    const verified = desktopVerification.parse(
      await teamRequest(
        endpoint(environment) + '/verify',
        'POST',
        proof,
        AbortSignal.timeout(7000),
      ),
    )
    if (verified.port !== port || verified.operatingSystem !== operatingSystem)
      throw Error('desktop_unavailable')
    return { proof, operatingSystem }
  })().catch(() => undefined)
  recent.set(key, { result, started: Date.now() })
  return result
}

export function DesktopOpenAction({
  environment,
  session,
  path,
  kind,
  prominent = false,
  visible = true,
}: {
  environment: string
  session: string
  path: string
  kind: DesktopPathIntent['kind']
  prominent?: boolean
  visible?: boolean
}) {
  const { locale } = useI18n(),
    chinese = locale.startsWith('zh')
  const [active, setActive] = useState<{
    environment: string
    session: string
    desktop: LocalDesktop
  }>()
  useEffect(() => {
    if (!visible) return
    let current = true
    void findDesktop(environment, session).then((desktop) => {
      if (current) setActive(desktop && { environment, session, desktop })
    })
    return () => {
      current = false
    }
  }, [environment, session, visible])
  if (!visible || active?.session !== session || active.environment !== environment) return null
  const { desktop } = active
  const dictionary = chinese ? zh : en
  const name =
    kind === 'file'
      ? chinese
        ? '系统默认应用'
        : 'the system default app'
      : desktop.operatingSystem === 'macos'
        ? dictionary['app.finder']
        : desktop.operatingSystem === 'windows'
          ? dictionary['app.explorer']
          : dictionary['app.filemanager']
  return (
    <OpenTargetButton
      kind={kind}
      prominent={prominent}
      applications={[{ id: 'system', name, icon: null }]}
      defaultId="system"
      failed={false}
      t={(key, values) => dictionary[key].replace('{app}', values?.app ?? '')}
      execute={async (choice) => {
        const operation = choice.kind === 'reveal' ? 'reveal' : 'default'
        try {
          const authorized =
            desktop.proof.challenge.expiry > Date.now() + 1000
              ? desktop
              : await findDesktop(environment, session)
          if (!authorized) throw Error('desktop_unavailable')
          const { port, ticket } = desktopLaunchOffer.parse(
            await teamRequest(endpoint(environment) + '/open', 'POST', {
              target: { path, kind, operation },
              proof: authorized.proof,
            }),
          )
          const opened = await local(port, desktopLaunchPath, ticket)
          if (
            !opened ||
            typeof opened !== 'object' ||
            !('opened' in opened) ||
            opened.opened !== true
          )
            throw Error('desktop_unavailable')
          return null
        } catch {
          return operation === 'reveal' ? 'revealError' : 'openError'
        }
      }}
    />
  )
}
