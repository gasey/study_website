import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'in.hawayu.finna',
  appName: 'Finna',
  webDir: 'capacitor-shell',
  server: {
    url: 'https://study.hawayu.in',
    cleartext: false,
    errorPath: 'index.html',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#F3F5FA',
  },
  plugins: {
    SystemBars: {
      insetsHandling: 'disable',
      style: 'LIGHT',
    },
  },
}

export default config
