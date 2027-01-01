// Docky, copyright (c) 2026-2027 bunnxr (https://bunnxr.com). All rights reserved, see LICENSE.
// Builds web/dist: small files with a hash in their name, already compressed. The Go program carries them.
import { build, context } from 'esbuild';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), dist = join(here, 'dist'), assets = join(dist, 'assets'), watch = process.argv.includes('--watch');
const credit = 'data-to="https://bunnxr.com">@bunnxr</a>', notice = '/*! Docky (c) bunnxr, https://bunnxr.com. All rights reserved. */';
const finish = {
  name: 'finish',
  setup(b) {
    b.onStart(async () => { for (const f of await readdir(assets).catch(() => [])) await rm(join(assets, f)); });
    b.onEnd(async (r) => {
      if (r.errors.length) return;
      const out = Object.entries(r.metafile.outputs);
      const name = (end) => basename(out.find(([, o]) => o.entryPoint?.endsWith(end))[0]);
      const font = (n) => basename(out.find(([f]) => f.includes(n) && f.endsWith('.woff2'))[0]);
      const entry = out.find(([, o]) => o.entryPoint?.endsWith('app.js'))[1];
      // the app always says who made it
      const made = await Promise.all((await readdir(assets)).filter((f) => f.endsWith('.js')).map((f) => readFile(join(assets, f), 'utf8')));
      if (!made.some((t) => t.includes(credit))) throw new Error('The line "Made by @bunnxr" in src/settings.js is missing. Docky may not be built without it, see LICENSE.');
      const html = (await readFile(join(here, 'index.html'), 'utf8')).replace('APP_JS', name('app.js')).replace('APP_CSS', name('style.css')).replace('FONT_TEXT', font('space-grotesk')).replace('FONT_MONO', font('roboto-mono'))
        .replace('<!--preload-->', entry.imports.filter((i) => i.kind === 'import-statement').map((i) => `<link rel="modulepreload" href="/assets/${basename(i.path)}">`).join(''));
      await writeFile(join(dist, 'index.html'), html);
      await cp(join(here, 'public/favicon.svg'), join(dist, 'favicon.svg'));
      let total = 0;
      for (const f of await readdir(assets)) {
        if (!/\.(js|css)$/.test(f)) continue;
        const z = gzipSync(await readFile(join(assets, f)), { level: 9 });
        await writeFile(join(assets, `${f}.gz`), z);
        if (!watch) await rm(join(assets, f)); // the program unpacks it for a browser without gzip
        total += z.length;
        console.log(`${(z.length / 1024).toFixed(1).padStart(7)} kB  ${f}`);
      }
      console.log(`${(total / 1024).toFixed(1).padStart(7)} kB  in total`);
    });
  },
};
await mkdir(assets, { recursive: true });
const options = {
  absWorkingDir: here, entryPoints: ['src/app.js', 'src/style.css'], outdir: assets, bundle: true, splitting: true, format: 'esm', target: ['es2022', 'chrome111', 'firefox114', 'safari16.4'],
  minify: !watch, entryNames: '[name]-[hash]', chunkNames: '[name]-[hash]', assetNames: '[name]-[hash]', loader: { '.woff2': 'file' }, metafile: true, legalComments: 'none', banner: { js: notice, css: notice }, plugins: [finish],
};
if (watch) await (await context(options)).watch(); else await build(options);
