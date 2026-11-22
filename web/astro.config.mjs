import { defineConfig } from 'astro/config';
import svelte from '@astrojs/svelte';

// 静的サイトとして Cloudflare Pages にデプロイする。API は別 Worker (api/)。
export default defineConfig({
  output: 'static',
  integrations: [svelte()],
});
