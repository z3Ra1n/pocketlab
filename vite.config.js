import { defineConfig } from 'vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cspPlugin } from './tools/csp.mjs';
import { engineVersion, localMark, sharePlugin } from './tools/网页插件.mjs';
const here = dirname(fileURLToPath(import.meta.url));
// 把播放器打包成静态页面，打开时不用现场编译
// 两个页面：index.html 首页（题库、放题、我的题目、设置），play.html 播放器
export default defineConfig({ plugins: [engineVersion(here), localMark(), sharePlugin(), cspPlugin()], server: { proxy: { '/api': process.env.NANTI_API ?? 'http://127.0.0.1:5180' } }, root: resolve(here, 'player'), base: './', build: { outDir: resolve(here, 'dist'), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 4000, rollupOptions: { input: { home: resolve(here, 'player/index.html'), play: resolve(here, 'player/play.html') } } }, worker: { format: 'es', plugins: () => [engineVersion(here)] } });
