import { firefox } from 'playwright'

/** A dedicated Firefox can supply a software audio device on a headless test host. */
export function openVoiceFirefox(origin) {
  const endpoint = process.env.TELOA_TEST_VOICE_FIREFOX_WS
  if (endpoint) return firefox.connect(endpoint, { exposeNetwork: new URL(origin).host })
  return firefox.launch({ firefoxUserPrefs: { 'media.autoplay.default': 0 } })
}
