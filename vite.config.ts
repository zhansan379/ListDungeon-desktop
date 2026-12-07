import { rmSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';

/**
 * 雕像素材只在本地开发用（未获再分发授权），
 * public/statues 已被 gitignore，构建后也把它从 dist 里删掉。
 */
function dropLocalStatues(): Plugin {
  return {
    name: 'drop-local-statues',
    apply: 'build',
    closeBundle() {
      rmSync(fileURLToPath(new URL('./dist/statues', import.meta.url)), {
        recursive: true,
        force: true,
      });
    },
  };
}

export default defineConfig({
  plugins: [vue(), dropLocalStatues()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    target: ['chrome110', 'safari13'],
    minify: 'esbuild',
    sourcemap: false,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        widget: fileURLToPath(new URL('./widget.html', import.meta.url)),
        note: fileURLToPath(new URL('./note.html', import.meta.url)),
        switcher: fileURLToPath(new URL('./switcher.html', import.meta.url)),
      },
    },
  },
});
