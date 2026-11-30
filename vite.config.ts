import path from 'node:path'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import dts from 'unplugin-dts/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    lib: {
      entry: path.resolve(__dirname, 'src/main.ts'),
      name: 'vue',
      formats: ['es'],
      fileName: () => 'vue.js',
    },
    cssCodeSplit: false,
    rollupOptions: {
      external: [
        '@endge/core',
        '@endge/utils',
        '@raphy-js/raph',
        '@nova-lab/core',
        '@nova-lab/timeline',
        '@nova-lab/timeline/marker-label',
        'vue',
      ],
      output: {
        assetFileNames: (assetInfo) => {
          if (assetInfo.name && assetInfo.name.endsWith('.css')) {
            return 'vue.css'
          }
          return 'assets/[name]-[hash][extname]'
        },
      },
    },
  },
  plugins: [
    vue(),
    vueJsx(),
    dts({
      bundleTypes: false,
      tsconfigPath: path.resolve(__dirname, 'tsconfig.json'),
      include: ['src'],
      exclude: ['vite.config.ts', 'vitest.config.*'],
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    setupFiles: [
      path.resolve(__dirname, 'src/test/setup-raph.ts'),
      path.resolve(__dirname, 'src/test/setup.ts'),
    ],
  },
})
