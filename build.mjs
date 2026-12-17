// Build step run by Wrangler before each deploy (see "build" in wrangler.jsonc).
// Copies the site into dist/ and serves a minified index.html; the source in
// the repository stays readable.
import { minify } from 'html-minifier-terser';
import { minify as minifyJs } from 'terser';
import { cp, mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises';

const OUT = 'dist';
const STATIC = ['manifest.webmanifest', 'sw.js', 'simgeler', 'yazitipleri', 'formlar', 'name-wheel-app.html', 'uwufufu'];

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

for (const p of STATIC) {
  try {
    await stat(p);
    await cp(p, `${OUT}/${p}`, { recursive: true });
  } catch {
    /* optional file missing: skip */
  }
}

// Stylesheets live in stil/ for editing; <link ... data-gom> tags are
// replaced with their file's contents at the same position, so the published
// page stays a single file and the cascade order is unchanged.
let src = await readFile('index.html', 'utf8');
for (const m of [...src.matchAll(/<link rel="stylesheet" href="([^"]+)" data-gom>/g)]) {
  const css = await readFile(m[1], 'utf8');
  if (/<\/style/i.test(css)) throw new Error(`${m[1]} contains </style`);
  src = src.replace(m[0], () => `<style data-kaynak="${m[1]}">\n${css}</style>`);
}
if (/data-gom>/.test(src)) throw new Error('a data-gom stylesheet was not inlined');

// Shortcut version: the install card (d8-kisayol-js) and the manifest's
// start_url must carry the same ?kisayol= value. The code is the single
// source; the published manifest is written from it.
// Each theme has its own icon set (simgeler/<tema>/) and manifest, chosen in
// the page by the active theme; start_url carries "<base>.<tema>" so a
// shortcut added under another theme is recognised as outdated.
const surum = (src.match(/var KISAYOL_TABAN = '([^']+)'/) || [])[1];
if (!surum) throw new Error('KISAYOL_TABAN not found in index.html');
const manifest = JSON.parse(await readFile('manifest.webmanifest', 'utf8'));
const TEMALAR = {
  deniz: { theme_color: '#0E7490', background_color: '#FFFBF0' },
  guz: { theme_color: '#9A3412', background_color: '#FDF7EF' },
  kis: { theme_color: '#1E3A8A', background_color: '#F4F7FC' },
};
// Simgeye uzun basınca çıkan Android kısayolları. Adres uygulamanın içinde kalmalı;
// ?ac= değerini sayfa başındaki betik okuyup ilgili yere yönlendirir.
const kisayollar = (t) => [
  {
    name: 'Ders Notları',
    short_name: 'Ders Notları',
    description: 'MEB AKBİS sınav puan listesi',
    url: `./?kisayol=${surum}.${t}&ac=notlar`,
    icons: [{ src: `simgeler/${t}/ikon-192.png`, sizes: '192x192', type: 'image/png' }],
  },
];
for (const [t, renk] of Object.entries(TEMALAR)) {
  const m = {
    ...manifest,
    ...renk,
    start_url: `./?kisayol=${surum}.${t}`,
    shortcuts: kisayollar(t),
    icons: manifest.icons.map((i) => ({ ...i, src: i.src.replace('simgeler/', `simgeler/${t}/`) })),
  };
  for (const i of m.icons) await stat(i.src);   // fail the build if an icon is missing
  await writeFile(`${OUT}/manifest-${t}.webmanifest`, JSON.stringify(m, null, 2) + '\n');
}
// manifest.webmanifest stays as the default (autumn) for pages that load before the theme script
manifest.start_url = `./?kisayol=${surum}.guz`;
manifest.shortcuts = kisayollar('guz');
await writeFile(`${OUT}/manifest.webmanifest`, JSON.stringify(manifest, null, 2) + '\n');

// Scripts are minified here (module scripts need terser's module mode);
// a script that fails to minify is kept as it is.
const parts = [];
let last = 0;
for (const m of src.matchAll(/<script(\b[^>]*)>([\s\S]*?)<\/script>/g)) {
  const [all, attrs, code] = m;
  parts.push(src.slice(last, m.index));
  last = m.index + all.length;
  const typ = (attrs.match(/type\s*=\s*["']([^"']*)["']/) || [])[1] || '';
  const isJs = !/\bsrc\s*=/.test(attrs) && (typ === '' || /javascript|module/.test(typ));
  if (!isJs || !code.trim()) { parts.push(all); continue; }
  const module = typ === 'module';
  try {
    const r = await minifyJs(code, {
      module,
      compress: { passes: 1 },
      // top-level names stay: inline handlers and other scripts use them
      mangle: { toplevel: module },
      format: { comments: false },
    });
    parts.push(`<script${attrs}>${r.code.replace(/<\/script/gi, '<\\/script')}</script>`);
  } catch (e) {
    console.warn('script kept unminified:', e.message);
    parts.push(all);
  }
}
parts.push(src.slice(last));
const pre = parts.join('');

const out = await minify(pre, {
  // HTML: conservative so inline layout never changes
  collapseWhitespace: true,
  conservativeCollapse: true,
  removeComments: true,
  keepClosingSlash: true,
  // CSS: level 1 only (no rule merging or reordering, cascade untouched)
  minifyCSS: { level: 1 },
  // scripts were minified above
  minifyJS: false,
});

await writeFile(`${OUT}/index.html`, out);

// Ders adları (kod → ad): Worker indirilen ders materyalinin adını
// "Ders adı - 3. hafta - Dosya adı.pdf" diye bununla kurar (src/worker.js).
// İki kaynak: 1.-2. dönemin izlenceler nesnesi ve sonraki dönemlerin JSON biçimli verisi.
{
  const adlar = {};
  const i = src.indexOf('const izlenceler={');
  if (i < 0) throw new Error('izlenceler not found for ders-adlari.json');
  const blok = src.slice(i, src.indexOf('</script>', i));
  for (const m of blok.matchAll(/[{,]'([0-9A-Za-z_-]{1,16})':\{ad:'((?:[^'\\]|\\.)*)'/g)) adlar[m[1]] = m[2].replace(/\\(.)/g, '$1');
  for (const m of src.matchAll(/"kod":\s*"([0-9A-Za-z_-]{1,16})"[^{}]*?"ad":\s*"((?:[^"\\]|\\.)*)"/g)) if (!adlar[m[1]]) adlar[m[1]] = JSON.parse('"' + m[2] + '"');
  if (Object.keys(adlar).length < 10) throw new Error('too few course names for ders-adlari.json');
  await writeFile(`${OUT}/ders-adlari.json`, JSON.stringify(adlar) + '\n');
}

// Güvenlik başlıkları (Cloudflare _headers dosyasını okuyup her yanıta ekler):
// site başka sitelerin çerçevesine gömülemez, tarayıcı dosya türünü tahmin etmez,
// başka sitelere giden bağlantılarda tam adres paylaşılmaz.
await writeFile(`${OUT}/_headers`, `/*
  X-Frame-Options: SAMEORIGIN
  Content-Security-Policy: frame-ancestors 'self'
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()

/yazitipleri/*
  Cache-Control: public, max-age=31536000, immutable
`);
const kb = (n) => (n / 1024).toFixed(0) + ' KB';
console.log(`index.html ${kb(Buffer.byteLength(src))} -> ${kb(Buffer.byteLength(out))}`);
