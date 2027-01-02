// Duman testi: derlenmiş siteyi (dist/) yerel bir sunucuda açar ve temel
// şeylerin çalıştığını denetler. Çalıştırma: npm test  (önce derler)
//
// Tarayıcı: Playwright'ın Chromium'u (npx playwright install chromium) ya da
// CHROME_PATH ortam değişkeniyle verilen bir Chrome.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';
import worker from '../src/worker.js';
import { SahteR2, jeton } from './kaynak-taklit.mjs';

const KOK = 'dist';
const TUR = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

let hata = 0;
const tamam = (m) => console.log('  ✓ ' + m);
const kotu = (m) => { hata++; console.log('  ✗ ' + m); };
const denetle = (kosul, m) => (kosul ? tamam(m) : kotu(m));

// ---------------------------------------------------------------- 1. Dosyalar
console.log('Dosyalar');
const html = await readFile(join(KOK, 'index.html'), 'utf8');
denetle(!/data-gom>/.test(html), 'stil dosyaları sayfaya gömülmüş');
denetle((html.match(/<style data-kaynak=/g) || []).length === 2, 'iki stil katmanı (temel, katmanlar) yerinde');
// Sürüm kaynaktan okunur: dist/ küçültülürken yerel değişken adları değişir
const surum = ((await readFile('index.html', 'utf8')).match(/var KISAYOL_TABAN = '([^']+)'/) || [])[1];
// Her temanın kendi manifesti ve simge seti var; start_url "<taban>.<tema>"
for (const tema of ['deniz', 'guz', 'kis']) {
  const manifest = JSON.parse(await readFile(join(KOK, `manifest-${tema}.webmanifest`), 'utf8'));
  denetle(surum && manifest.start_url === `./?kisayol=${surum}.${tema}`, `${tema}: manifest start_url kısayol sürümüyle aynı (${surum}.${tema})`);
  const notlar = (manifest.shortcuts || []).find((k) => /[?&]ac=notlar\b/.test(k.url));
  denetle(!!notlar && notlar.url.includes(`kisayol=${surum}.${tema}`), `${tema}: "Ders Notları" kısayolu var ve sürüm işaretini taşıyor`);
  for (const ic of [...manifest.icons, ...(manifest.shortcuts || []).flatMap((k) => k.icons || [])]) {
    try { await stat(join(KOK, ic.src)); tamam('manifest simgesi var: ' + ic.src); } catch { kotu('manifest simgesi eksik: ' + ic.src); }
  }
}
for (const m of html.matchAll(/(?:href|content)="(?:https:\/\/derslik8\.online\/)?((?:simgeler|formlar)\/[^"]+)"/g)) {
  try { await stat(join(KOK, m[1])); } catch { kotu('bağlantılı dosya eksik: ' + m[1]); }
}
denetle(/property="og:image" content="https:\/\/derslik8\.online\/simgeler\/paylasim\.png"/.test(html), 'paylaşım görseli etiketi var');
// Uwufufu (/uwufufu): sayfa, betikler ve 16 kartın görseli yayında olmalı
try {
  await stat(join(KOK, 'uwufufu', 'index.html'));
  await stat(join(KOK, 'uwufufu', 'qr.js'));
  const uw = await readFile(join(KOK, 'uwufufu', 'app.js'), 'utf8');
  const kart = (uw.match(/const KARTLAR = \[([\s\S]*?)\n\];/) || [])[1] || '';
  const adet = (kart.match(/^\s*'/gm) || []).length;
  denetle(adet === 16, `uwufufu 16 kart içeriyor (${adet})`);
  const eksik = [];
  for (let i = 1; i <= 16; i++) {
    try { await stat(join(KOK, 'uwufufu', 'gorseller', String(i).padStart(2, '0') + '.jpg')); } catch { eksik.push(i); }
  }
  denetle(!eksik.length, 'uwufufu görselleri tam' + (eksik.length ? ' (eksik: ' + eksik.join(', ') + ')' : ''));
  denetle(/id="panel-uwufufu"/.test(html) && /href="uwufufu\/\?tahta"/.test(html), 'ana sayfada Uwufufu sekmesi var');
} catch (e) { kotu('uwufufu eksik: ' + e.message); }

// ---------------------------------------------------------------- 2. Sunucu
const sunucu = createServer(async (req, res) => {
  try {
    let yol = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (yol.endsWith('/')) yol += 'index.html';
    const dosya = normalize(join(KOK, yol));
    if (!dosya.startsWith(KOK)) throw new Error('dışarı');
    const veri = await readFile(dosya);
    res.writeHead(200, { 'content-type': TUR[extname(dosya)] || 'application/octet-stream' });
    res.end(veri);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => sunucu.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${sunucu.address().port}/`;

// ---------------------------------------------------------------- 3. Tarayıcı
const tarayici = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});

// Kullanıcı verisine gömülen bu yük çalışırsa window.__xss dolar
const YUK = '<img src=x onerror="window.__xss=(window.__xss||0)+1">';
const PROGRAM = {
  okul: 'Test Lisesi ' + YUK, danisman: 'Hoca ' + YUK, kademe: 'Lise',
  saatler: [{ bas: '08:30', bit: '09:10' }, { bas: '09:20', bit: '10:00' }],
  siniflar: [{ id: 's1', ad: '9-A ' + YUK, ders: 'İngilizce' }],
  hucre: { 1: { 0: { s: 's1', t: 'ders' } }, 3: { 1: { s: 's1', t: 'ders' } } },
  notlar: { s1: [{ id: 'n1', metin: 'Not ' + YUK, t: 1, u: 1, g: 1, i: 0 }] }, gunler: {}, guncel: 1,
};

async function sayfaAc(ad, secenek, veri, hazirla) {
  const ctx = await tarayici.newContext({ locale: 'tr-TR', timezoneId: 'Europe/Istanbul', ...secenek });
  // Dış adresler (Firebase, yazı tipleri) kapalı: site bunlarsız da açılmalı
  await ctx.route('**/*', (r) => (r.request().url().startsWith(URL_) ? r.continue() : r.abort()));
  await ctx.addInitScript((v) => {
    try { if (!sessionStorage.__t) { for (const k in v) localStorage.setItem(k, v[k]); sessionStorage.__t = 1; } } catch (e) {}
  }, { d8KisayolKart: JSON.stringify({ v: surum, d: 'eklendi', t: 0 }), ...veri });
  if (hazirla) await hazirla(ctx);
  const pg = await ctx.newPage();
  const hatalar = [];
  pg.on('pageerror', (e) => hatalar.push(String(e).slice(0, 200)));
  pg.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) hatalar.push('console: ' + m.text().slice(0, 200));
  });
  await pg.goto(URL_);
  await pg.waitForTimeout(1500);
  console.log(ad);
  return { ctx, pg, hatalar };
}

async function sekmeler(pg, mobil) {
  for (const s of ['program', 'takvim', 'sinav', 'gorev', 'uwufufu']) {
    // Uwufufu'nun alt menüde düğmesi yok; telefonda Menü'deki satırdan açılır
    if (mobil && s === 'uwufufu') await pg.evaluate(() => window.showMain('uwufufu', document.getElementById('mtab-uwufufu')));
    else if (mobil) await pg.click(`#mob-btn-${s}`);
    else await pg.evaluate((x) => window.showMain(x, document.querySelector(`.mtab[onclick*="'${x}'"]`)), s);
    await pg.waitForTimeout(300);
    const gorunur = await pg.evaluate((x) => {
      const p = document.getElementById('panel-' + x);
      return !!(p && p.getClientRects().length && p.innerText.trim().length > 20);
    }, s);
    denetle(gorunur, `"${s}" sekmesi açılıyor ve içerik var`);
  }
}

// Telefon, boş kullanıcı
{
  const { ctx, pg, hatalar } = await sayfaAc('Telefon (yeni kullanıcı)',
    { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, {});
  denetle(await pg.isVisible('#mobile-bottom-nav'), 'alt menü görünür');
  await sekmeler(pg, true);
  denetle(hatalar.length === 0, 'JavaScript hatası yok' + (hatalar.length ? ': ' + hatalar.join(' | ') : ''));
  await ctx.close();
}

// Yöneticinin seçtiği açılış sekmesi (sahte Firebase, yanıt gecikmeli)
{
  const taklit = (gecikme) => (ctx) => ctx.route('https://www.gstatic.com/firebasejs/**', (r) => r.fulfill({
    contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' },
    body: `const bos = () => {}, soz = async () => ({ exists: () => false, data: () => null, docs: [], forEach: bos });
      export const initializeApp = () => ({}), getAuth = () => ({}), signInWithPopup = soz, signInWithRedirect = soz,
        getRedirectResult = async () => null, signOut = soz, onAuthStateChanged = bos, signInAnonymously = soz,
        getFirestore = () => ({}), doc = (d, ...y) => y.join('/'), getDoc = soz, getDocs = soz, setDoc = soz,
        collection = (d, ...y) => y.join('/'), deleteDoc = soz, query = (x) => x, orderBy = bos, limit = bos;
      export class GoogleAuthProvider { setCustomParameters() {} addScope() {} }
      export const onSnapshot = (yol, f) => { if (yol === 'siteConfig/landing') setTimeout(() => { window.__yanit = 1;
        f({ exists: () => true, data: () => ({ tab: 'sinav' }), metadata: { fromCache: false } }); }, ${gecikme}); return bos; };`,
  }));
  const acik = (pg) => pg.evaluate(() => ['program', 'takvim', 'sinav'].filter((x) => document.getElementById('panel-' + x).getClientRects().length).join());
  // Açılış ekranı kalktığı anda hangi sekme görünüyor?
  const izle = (ctx) => ctx.addInitScript(() => {
    const g = new MutationObserver(() => {
      if (!document.documentElement.classList.contains('d8-hazir')) return;
      g.disconnect();
      window.__ilk = ['program', 'takvim', 'sinav'].filter((x) => document.getElementById('panel-' + x).getClientRects().length).join();
    });
    g.observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  for (const [ad, secenek] of [['telefon', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ['masaüstü', { viewport: { width: 1366, height: 900 } }]]) {
    const { ctx, pg, hatalar } = await sayfaAc(`Açılış sekmesi (${ad}, ilk ziyaret)`, secenek, {}, async (c) => { await taklit(1200)(c); await izle(c); });
    await pg.waitForFunction(() => window.__ilk, null, { timeout: 5000 }).catch(() => {});
    denetle(await pg.evaluate(() => window.__ilk) === 'sinav', 'ilk kez açan doğrudan seçilen sekmeyi görüyor');
    denetle(hatalar.length === 0, 'JavaScript hatası yok' + (hatalar.length ? ': ' + hatalar.join(' | ') : ''));
    await ctx.close();
  }
  {
    const { ctx, pg } = await sayfaAc('Açılış sekmesi (önbellekte eski ayar)', { viewport: { width: 1366, height: 900 } }, { d8GlobalDefaultTab: 'takvim' }, taklit(1800));
    await pg.waitForFunction(() => window.__yanit, null, { timeout: 5000 }); await pg.waitForTimeout(200);
    denetle(await acik(pg) === 'sinav', 'eski ayar yenilemeden düzeliyor');
    await ctx.close();
  }
  {
    const { ctx, pg } = await sayfaAc('Açılış sekmesi (yanıt geç)', { viewport: { width: 1366, height: 900 } }, { d8GlobalDefaultTab: 'program' }, taklit(4000));
    await pg.click('.mtab[onclick*="takvim"]');
    await pg.waitForFunction(() => window.__yanit, null, { timeout: 8000 }); await pg.waitForTimeout(200);
    denetle(await acik(pg) === 'takvim', 'kullanıcının açtığı sekme geç gelen yanıtla değişmiyor');
    await ctx.close();
  }
}

// Telefon, ders programı olan kullanıcı
{
  const { ctx, pg, hatalar } = await sayfaAc('Telefon (ders programı dolu)',
    { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    { d8StajProgram: JSON.stringify(PROGRAM), d8DonemMode: 'd3' });
  const liste = () => pg.evaluate(() => document.querySelectorAll('#program-d3 .mob-day-header').length);
  denetle((await liste()) > 0, 'III. Dönem haftalık listesi çizildi');
  // Takvimde başka döneme geçip geri dönünce liste kaybolmamalı (düzeltilen hata)
  await pg.click('#mob-btn-takvim'); await pg.waitForTimeout(300);
  for (const d of ['d1', 'd2', 'd4']) {
    await pg.click(`[data-act=donem][data-v=${d}]:visible`); await pg.waitForTimeout(200);
    await pg.click('[data-act=donem][data-v=d3]:visible'); await pg.waitForTimeout(200);
  }
  await pg.click('#mob-btn-program'); await pg.waitForTimeout(400);
  denetle((await liste()) > 0, 'dönem değişip geri gelince liste hâlâ yerinde');
  await sekmeler(pg, true);
  denetle(!(await pg.evaluate(() => window.__xss)), 'kullanıcı verisindeki HTML çalışmıyor (kaçışlı)');
  denetle(hatalar.length === 0, 'JavaScript hatası yok' + (hatalar.length ? ': ' + hatalar.join(' | ') : ''));
  await ctx.close();
}

// Masaüstü
{
  const { ctx, pg, hatalar } = await sayfaAc('Masaüstü', { viewport: { width: 1366, height: 900 } },
    { d8StajProgram: JSON.stringify(PROGRAM) });
  await sekmeler(pg, false);
  for (const f of ['d8CarkOpenOverlay', 'd8ActOpenOverlay', 'openScreensaver']) {
    const acildi = await pg.evaluate((fn) => {
      try { window[fn](); } catch (e) { return 'hata: ' + e.message; }
      return true;
    }, f);
    denetle(acildi === true, `${f} açılıyor`);
    await pg.keyboard.press('Escape'); await pg.waitForTimeout(200);
    await pg.goto(URL_); await pg.waitForTimeout(1000);
  }
  // Duyuru bağlantısı tırnakla özniteliğin dışına taşamamalı
  const duyuru = await pg.evaluate(() => {
    window._d8Announcement = { active: true, updatedAt: 1, text: 'bak www.ornek.com/"onmouseover="window.__xss=1' };
    window.d8RenderAnnouncement();
    const a = document.querySelector('#d8-announce-text a');
    return a ? a.getAttributeNames().join(',') : 'bağlantı yok';
  });
  denetle(!/onmouseover/.test(duyuru), 'duyurudaki bağlantı yeni öznitelik açamıyor');
  denetle(hatalar.length === 0, 'JavaScript hatası yok' + (hatalar.length ? ': ' + hatalar.join(' | ') : ''));
  await ctx.close();
}

// Ders kaynakları: /api ve /dosya istekleri gerçek Worker koduna (src/worker.js),
// Worker da bellekteki taklit R2'ye bağlanır. Giriş, test içinde imzalanan jetonla taklit edilir.
{
  const env = { KAYNAK: new SahteR2(), FIREBASE_PROJE: 'derslik8-online', KAYNAK_SAHIP_OZET: '72b65a12ae47b05c918343452be5ff0f43f01e13dfbb6ffe7b7552ed5528967e' /* sahip@ornek.com */ };
  await env.KAYNAK.put('ders/101/sunum/aaaaaaaa1111', new TextEncoder().encode('%PDF-1.4'), {
    httpMetadata: { contentType: 'application/pdf' }, customMetadata: { ad: encodeURIComponent('1. Hafta <img src=x onerror="window.__xss=1">.pdf'), tarih: new Date().toISOString(), hafta: '2' } });
  await env.KAYNAK.put('ders/101/materyal/bbbbbbbb3333', new TextEncoder().encode('%PDF-ek'), {
    httpMetadata: { contentType: 'application/pdf' }, customMetadata: { ad: encodeURIComponent('Hafta 2 ek okuma.pdf'), tarih: new Date(Date.now() - 1000).toISOString(), hafta: '2' } });
  await env.KAYNAK.put('ders/101/materyal/kkkkkkkk2222', new TextEncoder().encode('kitap icerigi'), {
    httpMetadata: { contentType: 'text/plain' }, customMetadata: { ad: encodeURIComponent('Telifli Kitap.txt'), tarih: new Date().toISOString(), hafta: '2', kilitli: '1' } });
  // Kaldırılan "Önerilen Okumalar"dan kalan eski bir okuma dosyası: sitede listelenmemeli
  await env.KAYNAK.put('ders/101/okuma/oooooooo9999', new TextEncoder().encode('eski okuma'), {
    httpMetadata: { contentType: 'application/pdf' }, customMetadata: { ad: encodeURIComponent('Eski okuma.pdf'), tarih: new Date().toISOString(), hafta: '0' } });
  const sahip = await jeton('sahip@ornek.com');
  const apiyeBagla = (girisli) => async (ctx) => {
    await ctx.route(/\/(api|dosya)\//, async (r) => { try {
      const q = r.request(), u = new URL(q.url()), govde = q.postDataBuffer();
      const h = await q.allHeaders();
      if (govde) h['content-length'] = String(govde.length);
      const y = await worker.fetch(new Request('https://derslik8.online' + u.pathname + u.search,
        { method: q.method(), headers: h, body: govde && q.method() !== 'GET' ? govde : undefined }), env, {});
      await r.fulfill({ status: y.status, headers: Object.fromEntries(y.headers), body: Buffer.from(await y.arrayBuffer()) });
    } catch (e) { kotu('API taklidi: ' + e.message); await r.abort(); } });
    if (girisli) await ctx.addInitScript((j) => { window.d8KimlikJetonu = () => Promise.resolve(j); }, sahip);
  };
  const kaynaklar = (pg) => pg.evaluate(() => [...document.querySelectorAll('#dk-kaynak .dk-dosya .dk-ad')].map((x) => x.textContent));

  {
    const { ctx, pg, hatalar } = await sayfaAc('Ders kaynakları (öğrenci)', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, {}, apiyeBagla(false));
    await pg.evaluate(() => window.d8KaynaklaraGit('101'));
    await pg.waitForSelector('#dk-kaynak .dk-dosya', { timeout: 5000 }).catch(() => {});
    const adlar = await kaynaklar(pg);
    denetle(adlar.length === 3 && /^1\. Hafta/.test(adlar[1]) && adlar[2] === 'Hafta 2 ek okuma.pdf', 'aynı haftadaki dosyalar kendi adlarıyla listeleniyor');
    denetle(!(await pg.isVisible('#dk-kaynak button.dk-sekme')) && !adlar.includes('Eski okuma.pdf') && !/Okuma/.test(await pg.textContent('#dk-kaynak .dk-sekmeler')), '"Önerilen Okumalar" bölümü yok, eski okuma dosyası listelenmiyor');
    denetle(!(await pg.evaluate(() => window.__xss)), 'dosya adındaki HTML çalışmıyor (kaçışlı)');
    const indirA = await pg.evaluate(() => { const a = document.querySelector('#dk-kaynak .dk-dosya a.dk-indir'); return a ? a.getAttribute('href') : ''; });
    denetle(/\?indir=1$/.test(indirA), 'her dosyada indirme düğmesi var');
    denetle(await pg.evaluate(() => !/Ara|Oca|Şub/.test(document.querySelector('#dk-kaynak .dk-dosya .dk-bilgi').textContent)), 'satırda tarih yok, yalnız boyut');
    denetle(await pg.evaluate(() => !document.querySelector('#dk-kaynak .dk-bos-hafta')), 'öğrenci boş haftaları görmüyor');
    denetle(!(await pg.$('#dk-hafta-90')), 'boş M. Nazlıoğlu Notu başlığını öğrenci görmüyor');
    denetle(!(await pg.isVisible('#dk-kaynak .dk-yukle')) && !(await pg.isVisible('#dk-kaynak .dk-sil')), 'öğrenci yükleme/silme düğmesi görmüyor');
    denetle(await pg.evaluate(() => !document.querySelector('#modal a[href*="drive.google.com"]')), 'ders penceresinde Drive bağlantısı yok');
    denetle(await pg.evaluate(() => {
      const d = [...document.querySelectorAll('#content-izlence details.dp-hakkinda')].find((x) => /Ders hakkında/.test(x.querySelector('summary').textContent));
      const son = d && [...d.querySelectorAll(':scope > .dp-alt')].pop();
      const alt = d ? [...d.querySelectorAll(':scope > .dp-alt')] : [];
      const kaynak = alt.find((x) => x.querySelector('h3') && x.querySelector('h3').textContent.trim() === 'Önerilen Kaynaklar');
      return !!kaynak && kaynak.querySelectorAll('li').length > 0 && alt.indexOf(kaynak) === alt.length - 2;
    }), 'izlencenin kaynak listesi "Ders hakkında"da, Değerlendirme\'den hemen önce');
    denetle(await pg.evaluate(() => document.querySelectorAll('#dk-kaynak .dk-sekme').length === 1 && /Ders Materyalleri/.test(document.querySelector('#dk-kaynak .dk-sekmeler').textContent)), 'Kaynaklar yalnız "Ders Materyalleri" başlığını gösteriyor');
    denetle(await pg.evaluate(() => {
      const d = [...document.querySelectorAll('#content-izlence details.dp-hakkinda')].find((x) => x.querySelector('summary span').textContent === 'Ders hakkında');
      const son = d && [...d.querySelectorAll(':scope > .dp-alt')].pop();
      return !!son && son.querySelector('h3').textContent.trim() === 'Değerlendirme' && son.querySelectorAll('.dp-cip').length === 2 &&
        !document.querySelector('#content-izlence > .modal-section:not(details) .dp-sinavlar');
    }), 'sınavlar "Ders hakkında" içinde, en altta "Değerlendirme" başlığıyla');
    denetle(await pg.evaluate(() => (document.querySelector('#dk-kaynak .dk-hafta') || {}).textContent === '2. hafta'), 'materyal listesinde hafta çizgisi var');
    const ek = await pg.evaluate(() => [...document.querySelectorAll('.hafta-table tbody tr')].map((tr) => !!tr.querySelector('.dk-ek')));
    denetle(ek[1] === true && ek.filter(Boolean).length === 1, 'konu tablosunda yalnız 2. haftada ataş var');
    denetle(await pg.evaluate(() => !!document.querySelectorAll('.hafta-table tbody tr')[1].children[0].querySelector('.dk-ek')), 'ataş hafta numarasının yanında');
    // Kilitli materyal: öğrenci açamaz, kod sorulmaz; düz adres 403
    denetle(await pg.isVisible('#dk-kaynak .dk-kilitli .dk-kilitli-isaret'), 'kilitli dosya kilit simgesiyle listeleniyor');
    await pg.click('#dk-kaynak .dk-kilitli a');
    await pg.waitForTimeout(300);
    denetle(!(await pg.$('#dk-kod-perde')) && /yetkili/.test(await pg.textContent('body')), 'kilitli dosyaya dokununca kod sorulmuyor, yalnız yetkililerin açabildiği söyleniyor');
    const dogrudan = await pg.evaluate(async () => (await fetch(document.querySelector('#dk-kaynak .dk-kilitli a').getAttribute('href'))).status);
    denetle(dogrudan === 403, 'kilitli dosyanın düz adresi açılmıyor (403)');
    denetle(hatalar.length === 0, 'JavaScript hatası yok' + (hatalar.length ? ': ' + hatalar.join(' | ') : ''));
    await ctx.close();
  }
  {
    await env.KAYNAK.put('ayar/materyal-sifresi.json', JSON.stringify({ sifre: 'Sinif 8D', surum: 'v1' }));
    const { ctx, pg, hatalar } = await sayfaAc('Materyal şifresi (öğrenci)', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, {}, apiyeBagla(false));
    await pg.evaluate(() => window.d8KaynaklaraGit('101'));
    await pg.waitForSelector('#dk-kaynak .dk-sifre-giris', { timeout: 5000 }).catch(() => {});
    denetle(await pg.isVisible('#dk-kaynak .dk-sifre-giris') && (await kaynaklar(pg)).length === 0, 'materyaller yerine şifre kutusu çıkıyor');
    if (process.env.SIFRE_RESIM) { await pg.waitForTimeout(1500); await pg.screenshot({ path: process.env.SIFRE_RESIM + '1.png' }); }
    await pg.fill('#dk-kaynak .dk-sifre-giris', 'yanlis');
    await pg.press('#dk-kaynak .dk-sifre-giris', 'Enter');
    await pg.waitForSelector('#dk-kaynak .dk-sifre-hata', { timeout: 5000 }).catch(() => {});
    denetle(/yanlış/.test(await pg.textContent('#dk-kaynak .dk-sifre-hata').catch(() => '')), 'yanlış şifrede uyarı çıkıyor');
    await pg.fill('#dk-kaynak .dk-sifre-giris', 'sinif 8d');
    await pg.click('#dk-kaynak .dk-sifre-form button');
    await pg.waitForSelector('#dk-kaynak .dk-dosya', { timeout: 5000 }).catch(() => {});
    denetle((await kaynaklar(pg)).length === 3 && !(await pg.$('#dk-kaynak .dk-sifre-form')), 'doğru şifreyle liste açılıyor');
    denetle(await pg.evaluate(async () => (await fetch(document.querySelector('#dk-kaynak .dk-dosya:not(.dk-kilitli) a').getAttribute('href'))).status) === 200, 'şifreden sonra dosya açılıyor');
    await pg.reload();
    await pg.waitForFunction(() => typeof window.d8KaynaklaraGit === 'function');
    await pg.evaluate(() => window.d8KaynaklaraGit('101'));
    await pg.waitForSelector('#dk-kaynak .dk-dosya', { timeout: 5000 }).catch(() => {});
    denetle((await kaynaklar(pg)).length === 3, 'sayfa yenilenince şifre yeniden sorulmuyor');
    denetle(hatalar.length === 0, 'JavaScript hatası yok' + (hatalar.length ? ': ' + hatalar.join(' | ') : ''));
    await ctx.close();
    await env.KAYNAK.delete('ayar/materyal-sifresi.json');
  }
  {
    const { ctx, pg, hatalar } = await sayfaAc('Materyal şifresi (site sahibi)', { viewport: { width: 1366, height: 900 } }, {}, apiyeBagla(true));
    await pg.evaluate(() => { if (!document.getElementById('d8-admin-controls')) { const d = document.createElement('div'); d.id = 'd8-admin-controls'; d.style.cssText = 'position:fixed;inset:20px auto auto 20px;width:420px;z-index:99999;background:var(--bg)'; document.body.appendChild(d); } window.dispatchEvent(new Event('d8-oturum')); });
    await pg.waitForFunction(() => /Şifre yok/.test((document.querySelector('.dk-sifre-durum') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    denetle(/herkes görebiliyor/.test(await pg.textContent('.dk-sifre-durum').catch(() => '')), 'şifre yokken yönetimde herkese açık olduğu yazıyor');
    const gonder = (v) => pg.evaluate((x) => { const f = document.querySelector('.dk-sifre-ayar'); f.querySelector('input').value = x; f.requestSubmit(); }, v);
    await gonder('Sinif 8D');
    await pg.waitForSelector('.dk-sifre-kaldir', { state: 'attached', timeout: 5000 }).catch(() => {});
    denetle(await env.KAYNAK.head('ayar/materyal-sifresi.json') && (await env.KAYNAK.head('ayar/yetkililer.json')) === null, 'yönetimden kaydedilen şifre etkin, yetkililer listesine karışmıyor');
    await pg.evaluate(() => window.d8KaynaklaraGit('101'));
    await pg.waitForSelector('#dk-kaynak .dk-dosya', { timeout: 5000 }).catch(() => {});
    denetle((await kaynaklar(pg)).length === 3 && !(await pg.$('#dk-kaynak .dk-sifre-form')), 'sahibe şifre sorulmuyor');
    await pg.evaluate(() => document.querySelector('.dk-sifre-kaldir').click());
    denetle(!!(await env.KAYNAK.head('ayar/materyal-sifresi.json')), 'kaldırmak için ilk dokunuş yalnız soruyor');
    await pg.evaluate(() => document.querySelector('.dk-sifre-kaldir').click());
    await pg.waitForFunction(() => !document.querySelector('.dk-sifre-kaldir'), null, { timeout: 5000 }).catch(() => {});
    denetle(!(await env.KAYNAK.head('ayar/materyal-sifresi.json')), 'ikinci dokunuş şifreyi kaldırıyor');
    denetle(hatalar.length === 0, 'JavaScript hatası yok' + (hatalar.length ? ': ' + hatalar.join(' | ') : ''));
    await ctx.close();
  }
  {
    const { ctx, pg, hatalar } = await sayfaAc('Ders kaynakları (site sahibi)', { viewport: { width: 1366, height: 900 } }, {}, apiyeBagla(true));
    await pg.evaluate(() => window.dispatchEvent(new Event('d8-oturum')));
    await pg.evaluate(() => window.d8KaynaklaraGit('101'));
    await pg.waitForSelector('#dk-kaynak .dk-yukle', { timeout: 5000 }).catch(() => {});
    denetle(await pg.isVisible('#dk-kaynak .dk-yukle'), 'sahip yükleme alanını görüyor');
    const [secim] = await Promise.all([pg.waitForEvent('filechooser'), pg.click('#dk-kaynak .dk-sec')]);
    // Seçim penceresi açıkken liste yeniden çizilse de seçim kaybolmamalı
    await pg.evaluate(() => window.renderIzlenceContent('101'));
    await secim.setFiles([{ name: 'Makale – Öğrenme.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 makale') }]);
    await pg.waitForFunction(() => [...document.querySelectorAll('#dk-kaynak .dk-dosya .dk-ad')].some((x) => x.textContent === 'Makale – Öğrenme.pdf'), null, { timeout: 5000 }).catch(() => {});
    const adlar = await kaynaklar(pg);
    denetle(adlar.includes('Makale – Öğrenme.pdf'), 'yüklenen dosya listeye eklendi');
    denetle(await pg.evaluate(() => { const w = [...document.querySelectorAll('#dk-kaynak .dk-hafta')].map((x) => Number(x.dataset.hafta)); const h = w.slice(1); return w[0] === 90 && h[0] === 0 && h[1] === 1 && h.join() === [...h].sort((a, b) => a - b).join(); }), 'en üstte M. Nazlıoğlu Notu, sonra Genel ve sırayla haftalar');
    denetle(await pg.isVisible('#dk-hafta-90') && !(await pg.isVisible('#dk-hafta-7')) && /^M\. Nazlıoğlu Notu/.test(await pg.textContent('#dk-hafta-90')), 'M. Nazlıoğlu Notu başlığı boşken de yetkiliye görünüyor');
    const altinda = (w, ad) => pg.evaluate(([w, ad]) => { let x = document.getElementById('dk-hafta-' + w); while ((x = x && x.nextElementSibling) && !x.classList.contains('dk-hafta')) if (x.textContent.includes(ad)) return true; return false; }, [w, ad]);
    denetle(await altinda(0, 'Makale – Öğrenme.pdf'), 'hafta seçmeden yüklenen dosya Genel\'e düşüyor');
    denetle(await pg.evaluate(() => document.querySelectorAll('#dk-kaynak .dk-hafta[data-hafta]').length === 2 + izlenceler['101'].haftalar.length), 'yetkiliye bütün haftalar bırakma yeri olarak görünüyor');
    // Satırı sürükleyip 4. haftanın başlığına bırak
    const tasi = await pg.evaluateHandle(() => new DataTransfer());
    const satir = pg.locator('#dk-kaynak li.dk-dosya', { hasText: 'Makale – Öğrenme.pdf' });
    await satir.dispatchEvent('dragstart', { dataTransfer: tasi });
    for (const ev of ['dragenter', 'dragover', 'drop']) await pg.dispatchEvent('#dk-hafta-4', ev, { dataTransfer: tasi });
    await satir.dispatchEvent('dragend', { dataTransfer: tasi }).catch(() => {});
    await pg.waitForFunction(() => { const h = document.getElementById('dk-hafta-4'); return h && /Makale/.test(h.nextElementSibling ? h.nextElementSibling.textContent : ''); }, null, { timeout: 5000 }).catch(() => {});
    denetle(await altinda(4, 'Makale – Öğrenme.pdf'), 'sürüklenen dosya 4. haftaya taşındı');
    denetle(await pg.evaluate(() => !!document.querySelectorAll('.hafta-table tbody tr')[3].querySelector('.dk-ek')), 'konu tablosunda 4. haftaya ataş geldi');
    // Bilgisayardan dosyayı doğrudan 3. haftanın başlığına bırak
    const dosyaDT = await pg.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['%PDF hafta3'], 'Hafta3 notu.pdf', { type: 'application/pdf' })); return d; });
    for (const ev of ['dragenter', 'dragover', 'drop']) await pg.dispatchEvent('#dk-hafta-3', ev, { dataTransfer: dosyaDT });
    await pg.waitForFunction(() => { const h = document.getElementById('dk-hafta-3'); return h && /Hafta3 notu/.test(h.nextElementSibling ? h.nextElementSibling.textContent : ''); }, null, { timeout: 5000 }).catch(() => {});
    denetle(await altinda(3, 'Hafta3 notu.pdf'), 'haftanın başlığına bırakılan dosya o haftaya yükleniyor');
    const notDT = await pg.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['%PDF not'], 'Final notu.pdf', { type: 'application/pdf' })); return d; });
    for (const ev of ['dragenter', 'dragover', 'drop']) await pg.dispatchEvent('#dk-hafta-90', ev, { dataTransfer: notDT });
    await pg.waitForFunction(() => { const h = document.getElementById('dk-hafta-90'); return h && /Final notu/.test(h.nextElementSibling ? h.nextElementSibling.textContent : ''); }, null, { timeout: 5000 }).catch(() => {});
    denetle(await altinda(90, 'Final notu.pdf'), 'başlığa bırakılan dosya M. Nazlıoğlu Notu\'na yükleniyor');
    if (process.env.NOT_RESIM) { await pg.waitForTimeout(3000); await pg.locator('#dk-kaynak').screenshot({ path: process.env.NOT_RESIM }); }
    const href = await pg.evaluate(() => [...document.querySelectorAll('#dk-kaynak .dk-dosya a')].find((a) => /Makale/.test(a.textContent)).getAttribute('href'));
    const acilis = await pg.evaluate(async (h) => { const r = await fetch(h); return r.status + ' ' + r.headers.get('content-type') + ' ' + (await r.text()); }, href);
    denetle(acilis === '200 application/pdf %PDF-1.4 makale', 'yüklenen dosya açılıyor');
    const once = (await kaynaklar(pg)).length;
    await pg.click('#dk-kaynak .dk-dosya:not(.dk-kilitli) .dk-sil >> nth=0');
    denetle((await kaynaklar(pg)).length === once && await pg.isVisible('#dk-kaynak .dk-sil.dk-emin'), 'ilk dokunuş silmeden "Sil?" diye soruyor');
    await pg.click('#dk-kaynak .dk-sil.dk-emin');
    await pg.waitForFunction((n) => document.querySelectorAll('#dk-kaynak .dk-dosya').length === n - 1, once, { timeout: 5000 }).catch(() => {});
    denetle((await kaynaklar(pg)).length === once - 1, 'iki dokunuşla dosya silindi');
    // Ad değiştirme: kalem → kutu (uzantısız) → Enter; indirme bağlantısı yeni adla biter
    await pg.click('#dk-kaynak .dk-dosya:not(.dk-kilitli) .dk-adla >> nth=0');
    denetle(await pg.isVisible('#dk-kaynak .dk-ad-giris') && !/\.[a-z]{2,4}$/i.test(await pg.inputValue('#dk-kaynak .dk-ad-giris')), 'kalem simgesi ad kutusunu uzantısız açıyor');
    await pg.keyboard.press('Escape');
    denetle(!(await pg.isVisible('#dk-kaynak .dk-ad-giris')) && await pg.isVisible('#dk-kaynak'), 'Esc yalnız ad düzenlemeyi kapatıyor, pencere açık kalıyor');
    await pg.click('#dk-kaynak .dk-dosya:not(.dk-kilitli) .dk-adla >> nth=0');
    await pg.fill('#dk-kaynak .dk-ad-giris', 'Hafta 3 – Yeni ad');
    await pg.press('#dk-kaynak .dk-ad-giris', 'Enter');
    await pg.waitForFunction(() => [...document.querySelectorAll('#dk-kaynak .dk-ad')].some((x) => /^Hafta 3 – Yeni ad\./.test(x.textContent)), null, { timeout: 5000 }).catch(() => {});
    const yeniAdli = await pg.evaluate(() => { const a = [...document.querySelectorAll('#dk-kaynak .dk-dosya')].find((x) => /Hafta 3 – Yeni ad\./.test(x.textContent)); return a && decodeURIComponent(a.querySelector('a.dk-indir').getAttribute('href')); });
    denetle(!!yeniAdli && /\/Hafta 3 – Yeni ad\.[a-z0-9]+\?indir=1$/.test(yeniAdli), 'yeni ad listede görünüyor, indirme bağlantısı yeni adla bitiyor');
    // Hafta içinde sıralama: satırı başka satırın üstüne/altına bırak; dokunmatikte seçiciyle
    for (const n of ['x', 'y', 'z']) await env.KAYNAK.put('ders/102/materyal/' + n.repeat(10), new TextEncoder().encode(n), {
      httpMetadata: { contentType: 'application/pdf' }, customMetadata: { ad: n.toUpperCase() + '.pdf', tarih: '2026-01-0' + ('xyz'.indexOf(n) + 1), hafta: n === 'x' ? '5' : '2' } });
    await pg.evaluate(() => window.d8KaynaklaraGit('102'));
    await pg.evaluate(() => { document.getElementById('modal-overlay').classList.contains('open') && openModal('102'); });
    await pg.waitForFunction(() => /Z\.pdf/.test((document.getElementById('dk-kaynak') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    const dizi = () => pg.evaluate(() => [...document.querySelectorAll('#dk-kaynak .dk-hafta,#dk-kaynak .dk-dosya')].filter((x) => !x.classList.contains('dk-bos-hafta')).map((x) => x.dataset.hafta || x.querySelector('.dk-ad').textContent[0]).join(''));
    const birak = async (ad, hedefAd, oran) => {
      const dt = await pg.evaluateHandle(() => new DataTransfer());
      const kay = pg.locator('#dk-kaynak li.dk-dosya', { hasText: ad }), hed = pg.locator('#dk-kaynak li.dk-dosya', { hasText: hedefAd });
      const k = await hed.boundingBox();
      await kay.dispatchEvent('dragstart', { dataTransfer: dt });
      for (const ev of ['dragenter', 'dragover', 'drop']) await hed.dispatchEvent(ev, { dataTransfer: dt, clientX: k.x + 20, clientY: k.y + k.height * oran });
      await pg.waitForTimeout(400);
    };
    const s0 = await dizi();
    await birak('Z.pdf', 'Y.pdf', 0.8);
    const s1 = await dizi();
    await birak('X.pdf', 'Y.pdf', 0.2);
    const s2 = await dizi();
    denetle(s0 === '2ZY5X' && s1 === '2YZ5X' && s2 === '2XYZ', 'satır sürüklenerek hafta içinde sıralanıyor, başka haftanın istenen yerine giriyor (' + [s0, s1, s2] + ')');
    await pg.evaluate(() => { const s = document.querySelectorAll('#dk-kaynak .dk-hafta-tasi')[0]; s.value = 'alt'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await pg.waitForTimeout(400);
    const kayitli = await pg.evaluate(async () => (await (await fetch('/api/kaynak?ders=102', { cache: 'no-store' })).json()).dosyalar.map((d) => d.ad[0] + d.hafta).join(''));
    denetle((await dizi()) === '2YXZ' && kayitli === 'Y2X2Z2', 'seçicideki "Aşağı al" sırayı değiştiriyor ve kaydediyor (' + kayitli + ')');
    if (process.env.YT_RESIM) {
      const dt = await pg.evaluateHandle(() => new DataTransfer());
      await pg.locator('#dk-kaynak li.dk-dosya', { hasText: 'Z.pdf' }).dispatchEvent('dragstart', { dataTransfer: dt });
      const hed = pg.locator('#dk-kaynak li.dk-dosya', { hasText: 'X.pdf' }), k = await hed.boundingBox();
      await hed.dispatchEvent('dragover', { dataTransfer: dt, clientX: k.x + 20, clientY: k.y + 2 });
      await pg.locator('#dk-kaynak').screenshot({ path: process.env.YT_RESIM + 's.png' });
      await pg.locator('#dk-kaynak li.dk-dosya', { hasText: 'Z.pdf' }).dispatchEvent('dragend', { dataTransfer: dt });
    }
    await pg.evaluate(() => openModal('101'));
    await pg.waitForFunction(() => /Hafta 3 – Yeni ad/.test((document.getElementById('dk-kaynak') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    // YouTube linki: düğme → kutu → yapıştır (kendiliğinden eklenir)
    await pg.click('#dk-kaynak .dk-yt');
    await pg.keyboard.press('Escape');
    denetle(await pg.isVisible('#dk-kaynak .dk-yt') && await pg.isVisible('#dk-kaynak'), 'Esc yalnız YouTube kutusunu kapatıyor');
    await pg.click('#dk-kaynak .dk-yt');
    await pg.evaluate(() => {
      const g = document.querySelector('.dk-yt-giris'); g.value = 'https://youtu.be/dQw4w9WgXcQ';
      g.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }));
    });
    await pg.waitForSelector('#dk-kaynak .dk-yt-rozet', { timeout: 5000 }).catch(() => {});
    const video = await pg.evaluate(() => { const l = [...document.querySelectorAll('#dk-kaynak .dk-dosya')].find((x) => x.querySelector('.dk-yt-rozet')); return l && [l.querySelector('.dk-ad').textContent, l.querySelector('a').getAttribute('href'), !!l.querySelector('.dk-indir'), !!l.querySelector('.dk-sil')].join('|'); });
    denetle(video === 'Etkin Dinleme 2.0 <b>|https://www.youtube.com/watch?v=dQw4w9WgXcQ|false|true', 'yapıştırılan YouTube linki adıyla listeye ekleniyor, YouTube\'da açılıyor');
    if (process.env.YT_RESIM) {
      await pg.evaluate(() => document.getElementById('dk-kaynak').scrollIntoView()); await pg.waitForTimeout(3500);
      await pg.locator('#dk-kaynak').screenshot({ path: process.env.YT_RESIM + '1.png' });
      await pg.click('#dk-kaynak .dk-yt'); await pg.locator('#dk-kaynak').screenshot({ path: process.env.YT_RESIM + '2.png' });
      await pg.setViewportSize({ width: 390, height: 844 }); await pg.waitForTimeout(500);
      await pg.locator('#dk-kaynak').screenshot({ path: process.env.YT_RESIM + '3.png' });
      await pg.setViewportSize({ width: 1366, height: 900 }); await pg.focus('.dk-yt-giris'); await pg.keyboard.press('Escape');
    }
    const kilitliSay = () => pg.evaluate(() => document.querySelectorAll('#dk-kaynak .dk-kilitli').length);
    const kilitOnce = await kilitliSay();
    await pg.click('#dk-kaynak .dk-kilit.on >> nth=0');
    await pg.waitForFunction((n) => document.querySelectorAll('#dk-kaynak .dk-kilitli').length === n - 1, kilitOnce, { timeout: 5000 }).catch(() => {});
    denetle(kilitOnce > 0 && (await kilitliSay()) === kilitOnce - 1, 'sahip kilidi tek dokunuşla kaldırıyor');
    // Depo sınırına yaklaşınca uyarı; sınırı aşan yükleme sunucuda reddedilir
    let toplam = 0;
    for await (const o of (async function* () { const r = await env.KAYNAK.list({ prefix: 'ders/' }); yield* r.objects; })()) toplam += o.size;
    env.KAYNAK_SINIR_BAYT = String(Math.ceil(toplam * 1.02));
    await pg.evaluate(() => window.dispatchEvent(new Event('d8-oturum')));
    await pg.waitForSelector('#dk-kaynak .dk-depo-not.dolu', { timeout: 5000 }).catch(() => {});
    denetle(await pg.isVisible('#dk-kaynak .dk-depo-not.dolu'), 'depo dolmak üzereyken yükleme alanında uyarı var');
    const [secim2] = await Promise.all([pg.waitForEvent('filechooser'), pg.click('#dk-kaynak .dk-sec')]);
    await secim2.setFiles([{ name: 'Buyuk.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(4096) }]);
    await pg.waitForSelector('#dk-kaynak .dk-surec .dk-hata', { timeout: 5000 }).catch(() => {});
    denetle(/Depo dolmak üzere/.test(await pg.textContent('#dk-kaynak .dk-surec').catch(() => '')), 'sınırı aşan yükleme reddedilip nedeni gösteriliyor');
    delete env.KAYNAK_SINIR_BAYT;
    denetle(hatalar.length === 0, 'JavaScript hatası yok' + (hatalar.length ? ': ' + hatalar.join(' | ') : ''));
    await ctx.close();
  }
  {
    // Üst üste iki grup yükleme: ilk grup bitince ikincinin süren yüklemeleri listeden düşmemeli
    const yavasBagla = async (ctx) => {
      await apiyeBagla(true)(ctx);
      await ctx.route(/\/api\/kaynak\?/, async (r) => {
        if (r.request().method() === 'POST') await new Promise((z) => setTimeout(z, 700));
        await r.fallback();
      });
    };
    const { ctx, pg, hatalar } = await sayfaAc('Ders kaynakları (üst üste yükleme)', { viewport: { width: 1280, height: 900 } }, {}, yavasBagla);
    await pg.evaluate(() => window.d8KaynaklaraGit('101'));
    await pg.waitForSelector('#dk-kaynak .dk-sec', { timeout: 6000 }).catch(() => {});
    const pdf = (ad) => ({ name: ad, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-' + ad) });
    let [sec] = await Promise.all([pg.waitForEvent('filechooser'), pg.click('#dk-kaynak .dk-sec')]);
    await sec.setFiles([pdf('ust-A1.pdf'), pdf('ust-A2.pdf')]);
    [sec] = await Promise.all([pg.waitForEvent('filechooser'), pg.click('#dk-kaynak .dk-sec')]);
    await sec.setFiles([pdf('ust-B1.pdf')]);
    const satirlar = () => pg.$$eval('#dk-kaynak .dk-surec li:not(.dk-surec-ust) .dk-ad', (a) => a.map((x) => x.textContent));
    denetle((await satirlar()).length === 3, 'iki gruptaki üç dosya da kuyrukta görünüyor');
    await pg.waitForFunction(() => /2 \/ 3/.test((document.querySelector('#dk-kaynak .dk-surec-ust') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    denetle((await satirlar()).length === 3, 'ilk grup bitince ikinci grubun dosyası listeden düşmüyor');
    await pg.waitForFunction(() => !document.querySelector('#dk-kaynak .dk-surec'), null, { timeout: 8000 }).catch(() => {});
    const adlar = await pg.$$eval('#dk-kaynak .dk-dosya .dk-ad', (a) => a.map((x) => x.textContent));
    denetle(['ust-A1.pdf', 'ust-A2.pdf', 'ust-B1.pdf'].every((x) => adlar.includes(x)), 'üç dosyanın hepsi yükleniyor ve listeye düşüyor');
    denetle(hatalar.length === 0, 'JavaScript hatası yok' + (hatalar.length ? ': ' + hatalar.join(' | ') : ''));
    await ctx.close();
  }
  {
    // Dosya havuzu: kodsuz açılır; 24 saat kuralı görünür; telefondan atılan dosya tahtadaki listeye düşer
    const { ctx, pg, hatalar } = await sayfaAc('Dosya havuzu (telefon)', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, {}, apiyeBagla(false));
    await pg.evaluate(() => window.d8HavuzAc());
    await pg.waitForSelector('.dh-sec', { timeout: 4000 }).catch(() => {});
    denetle(await pg.isVisible('.dh-sec') && await pg.isVisible('.dh-kam'), 'havuz kod istemeden açılıyor; dosya seçme ve fotoğraf çekme düğmeleri var');
    denetle(/24 saat sonra kendiliğinden silinir/.test(await pg.textContent('.dh-sure').catch(() => '')), 'silinme kuralı pencerenin başında yazıyor');
    const [sec] = await Promise.all([pg.waitForEvent('filechooser'), pg.tap('.dh-sec')]);
    const adi = 'Ünite 4 <img src=x onerror="window.__xssH=1">.pdf';
    await sec.setFiles([{ name: adi, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-havuz') }]);
    await pg.waitForSelector('.dh-liste .dh-ad', { timeout: 5000 }).catch(() => {});
    denetle((await pg.textContent('.dh-liste .dh-ad').catch(() => '')) === adi && !(await pg.evaluate(() => window.__xssH)), 'atılan dosya listede adıyla görünüyor, addaki HTML çalışmıyor');
    denetle(/2[34] saat sonra silinecek/.test(await pg.textContent('.dh-liste .dh-kalan').catch(() => '')), 'her satırda silinmeye kalan süre yazıyor');
    denetle(await pg.isVisible('.dh-liste .dh-sil'), 'atan cihaz kendi dosyasında silme düğmesini görüyor');
    const baska = await tarayici.newContext({ locale: 'tr-TR' });
    await apiyeBagla(false)(baska);
    const bp = await baska.newPage();
    await bp.goto(URL_ + '?havuz=1');
    await bp.waitForSelector('.dh-liste .dh-ad', { timeout: 6000 }).catch(() => {});
    denetle(await bp.isVisible('.dh-liste .dh-ad') && !(await bp.isVisible('.dh-liste .dh-sil')), '?havuz adresi başka cihazda kodsuz açılıyor; başkasının dosyasında silme düğmesi yok');
    await baska.close();
    const tahta = await ctx.newPage();
    tahta.on('pageerror', (e) => hatalar.push(String(e).slice(0, 200)));
    await tahta.goto(URL_ + '?havuz=1');
    await tahta.waitForSelector('.dh-liste .dh-ad', { timeout: 6000 }).catch(() => {});
    denetle(await tahta.isVisible('.dh-liste .dh-ad'), 'aynı cihazın başka sekmesinde de liste ve silme anahtarı geçerli');
    const href = await tahta.getAttribute('.dh-liste a.dh-dosya', 'href');
    denetle(await tahta.evaluate(async (h) => (await fetch(h)).status === 200, href), 'listedeki bağlantı dosyayı açıyor');
    await tahta.click('.dh-liste .dh-adla');
    await tahta.fill('.dh-ad-giris', 'Tahtadan yeni ad');
    await tahta.press('.dh-ad-giris', 'Enter');
    await tahta.waitForFunction(() => /^Tahtadan yeni ad\./.test((document.querySelector('.dh-liste .dh-ad') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    denetle(/^Tahtadan yeni ad\./.test(await tahta.textContent('.dh-liste .dh-ad')), 'havuzda kendi dosyasının adını değiştiriyor');
    await tahta.click('.dh-liste .dh-sil'); await tahta.click('.dh-liste .dh-sil');
    await tahta.waitForSelector('.dh-bos-liste', { timeout: 4000 }).catch(() => {});
    denetle(await tahta.isVisible('.dh-bos-liste'), 'iki dokunuşla silinen dosya listeden kalkıyor');
    denetle(hatalar.length === 0, 'JavaScript hatası yok' + (hatalar.length ? ': ' + hatalar.join(' | ') : ''));
    await ctx.close();
  }
}

await tarayici.close();
sunucu.close();
console.log(hata ? `\n${hata} denetim başarısız` : '\nBütün denetimler geçti');
process.exit(hata ? 1 : 0);
