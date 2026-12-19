export type SolarisActivityHost = Readonly<{
  activeTurns: () => number | Promise<number>
  activeBackgroundTasks?: () => number | Promise<number>
}>

export async function readRuntimeActivity(host: SolarisActivityHost) {
  const turns = await host.activeTurns()
  const background = host.activeBackgroundTasks ? await host.activeBackgroundTasks() : 0
  if (!Number.isInteger(turns) || turns < 0 || !Number.isInteger(background) || background < 0) {
    throw Error('无法确认完整运行状态。')
  }
  return { turns, background, active: turns + background }
}

export function assertClientReady(assets: { appEntryPresent: boolean }): void {
  if (!assets.appEntryPresent) {
    throw Error('工作台客户端尚未完整注册。')
  }
}
