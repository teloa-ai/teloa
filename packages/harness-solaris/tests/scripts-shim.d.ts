declare module '../../../scripts/核对宿主就绪.mjs' {
  export function findStartupUrl(text: string, expectedHost?: string): string | undefined
  export function authorizeSession(
    startupUrl: string,
    options?: { fetch?: typeof fetch },
  ): Promise<string>
  export function probeTeloaChannel(
    origin: string,
    cookie: string,
    options?: { fetch?: typeof fetch; timeout?: number },
  ): Promise<void>
  export function waitForTeloaChannel(
    origin: string,
    cookie: string,
    options?: { fetch?: typeof fetch; mountTimeout?: number; timeout?: number; retryInterval?: number },
  ): Promise<void>
  export function assertTeloaReady(
    startupUrl: string,
    options?: { fetch?: typeof fetch; mountTimeout?: number; timeout?: number; retryInterval?: number },
  ): Promise<void>
}
