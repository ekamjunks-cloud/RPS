import { defineConfig, loadEnv, type Plugin } from 'vite';
import { resolve } from 'node:path';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

// base './' lets the built game run from any address, including a GitHub Pages sub-folder.
// Two pages: the game (index.html) and the admin page (admin.html).
// The guide pages live in public/<page>/index.html. GitHub Pages serves "/<page>/" from that file;
// the dev server would hand back the game instead, so point those addresses at the files here too.
const GUIDE_PAGES = /^\/(rock-paper-scissors|how-to-play|strategy)\/?(\?.*)?$/;
const guidePages = {
  name: 'guide-pages',
  configureServer(server: any) {
    server.middlewares.use((req: any, _res: any, next: any) => {
      const m = GUIDE_PAGES.exec(req.url || '');
      if (m) req.url = `/${m[1]}/index.html`;
      next();
    });
  },
};

// The itch.io and CrazyGames copies hold only the game: no admin page, website guides, search-engine files or
// app install. Their legal pages lose the links to the website, which wouldn't work inside those sites.
const WEB_FILES = ['how-to-play', 'rock-paper-scissors', 'strategy', 'media', 'sitemap.xml', 'robots.txt', 'sw.js',
  'manifest.webmanifest', 'og-image.png', 'site.css', 'icon-192.png', 'icon-512.png', 'version.json'];
const portalBuild = (platform: string, out: string): Plugin => ({
  name: 'portal-build',
  transformIndexHtml(html) {
    html = html
      .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>\s*/g, '')
      .replace(/<!-- Link previews[\s\S]*?-->\s*/g, '')
      .replace(/<(meta (property="og:|name="twitter:|name="apple-|name="mobile-)|link rel="(canonical|manifest)")[^>]*>\s*/g, '');
    // website-only parts of the page: the admin link and the guide link
    html = html.replace(/<div class="hide webOnly" id="setTeam">[\s\S]*?<\/a><\/div>\s*<\/div>\s*/, '').replace(/<a class="ri webOnly"[\s\S]*?<\/a>\s*/, '');
    return platform === 'crazygames'
      ? html.replace('<head>', '<head>\n<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>') : html;
  },
  closeBundle() {
    const css = readFileSync(resolve(out, 'site.css'), 'utf8');
    for (const page of ['privacy.html', 'terms.html']) {
      const f = resolve(out, page);
      writeFileSync(f, readFileSync(f, 'utf8')
        .replace(/<a class="back"[^>]*>.*?<\/a>\s*/g, '')
        .replace(/<p class="muted">More:.*?<\/p>\s*/g, '')
        .replace(/<link rel="stylesheet"[^>]*site\.css[^>]*>/g, () => `<style>${css}</style>`)
        .replace(/(href|src)="\/(?!\/)/g, '$1="./'));
    }
    for (const f of WEB_FILES) rmSync(resolve(out, f), { recursive: true, force: true });
  },
});

export default defineConfig(({ mode }) => {
  const platform = loadEnv(mode, __dirname).VITE_PLATFORM || '';
  const outDir = platform ? `dist-${platform}` : 'dist';
  const input: Record<string, string> = { main: resolve(__dirname, 'index.html') };
  if (!platform) input.admin = resolve(__dirname, 'admin.html');
  return {
    base: './',
    plugins: [guidePages, ...(platform ? [portalBuild(platform, resolve(__dirname, outDir))] : [])],
    server: { port: 5173 },
    build: { outDir, rollupOptions: { input } },
  };
});
