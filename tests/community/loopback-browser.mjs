import { firefox } from 'playwright'

// Loopback fixtures serve their own login, assets and API on the test machine.
export function launchLoopbackFirefox() {
  return firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
}
