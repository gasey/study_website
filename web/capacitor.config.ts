import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'in.hawayu.finna',
  appName: 'Finna',
  webDir: 'capacitor-shell',
  server: {
    url: 'https://study.hawayu.in',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
  },
}

export default config
