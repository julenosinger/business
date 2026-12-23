import base from '../../../vite.config'
import { defineConfig, mergeConfig } from 'vite'
export default mergeConfig(
  base,
  defineConfig({ build: { rollupOptions: { input: 'tests/browser/persistence/index.html' } } }),
)
