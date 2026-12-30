// Ders kaynakları Worker'ının (src/worker.js) birim testi.
// Gerçek R2 ve Google yerine bellekte çalışan taklitler kullanılır; kimlik
// jetonları test içinde üretilen bir RSA anahtarıyla gerçekten imzalanır.
// Çalıştırma: node test/kaynak.mjs  (npm test bunu da çalıştırır)
import worker from '../src/worker.js';

let hata = 0;
const tamam = (m) => console.log('  ✓ ' + m);
const kotu = (m) => { hata++; console.log('  ✗ ' + m); };
const denetle = (kosul, m) => (kosul ? tamam(m) : kotu(m));

import { SahteR2, PROJE, yabanci, jeton, sayac, b64 } from './kaynak-taklit.mjs';

const env = { KAYNAK: new SahteR2(), FIREBASE_PROJE: PROJE, KAYNAK_SAHIP_OZET: '72b65a12ae47b05c918343452be5ff0f43f01e13dfbb6ffe7b7552ed5528967e' /* sahip@ornek.com */, ASSETS: { fetch: async () => new Response('statik') } };
const SITE = 'https://derslik8.online';
const istek = (yol, ops = {}) => worker.fetch(new Request(SITE + yol, ops), env, {});
const yetki = async (e, ek) => ({ Authorization: 'Bearer ' + (await jeton(e, ek)) });

// ---------------------------------------------------------------- Testler
console.log('Okuma (herkese açık)');
let r = await istek('/api/kaynak?ders=101');
denetle(r.status === 200 && (await r.json()).dosyalar.length === 0, 'boş ders listesi döner');
r = await istek('/api/kaynak?ders=../x');
denetle(r.status === 400, 'geçersiz ders kodu reddedilir');
r = await istek('/api/kaynak/ben');
denetle((await r.json()).giris === false, 'girişsiz kullanıcı: giris=false');
r = await istek('/index.html');
denetle((await r.text()) === 'statik', 'API dışı istekler statik siteye gider');

console.log('Kimlik doğrulama');
const pdf = new TextEncoder().encode('%PDF-1.4 deneme içerik 0123456789');
const yukle = async (h, ders = '101', tur = 'sunum', ad = 'Hafta 1 Sunumu.pdf', govde = pdf, tip = 'application/pdf') =>
  istek(`/api/kaynak?ders=${ders}&tur=${tur}&ad=${encodeURIComponent(ad)}`, { method: 'POST', headers: { ...h, 'Content-Type': tip, 'Content-Length': String(govde.length) }, body: govde });
r = await yukle({});
denetle(r.status === 401, 'jetonsuz yükleme 401');
r = await yukle(await yetki('ogrenci@ornek.com'));
denetle(r.status === 403, 'yetkisiz hesapla yükleme 403');
r = await yukle(await yetki('sahip@ornek.com', { ozel: yabanci.privateKey }));
denetle(r.status === 401, 'başka anahtarla imzalı jeton reddedilir');
r = await yukle(await yetki('sahip@ornek.com', { aud: 'baska-proje' }));
denetle(r.status === 401, 'başka projenin jetonu reddedilir');
r = await yukle(await yetki('sahip@ornek.com', { exp: Math.floor(Date.now() / 1000) - 600 }));
denetle(r.status === 401, 'süresi dolmuş jeton reddedilir');
r = await yukle(await yetki('sahip@ornek.com', { email_verified: false }));
denetle(r.status === 401, 'doğrulanmamış e-posta reddedilir');
r = await yukle(await yetki('sahip@ornek.com', { kid: 'yok' }));
denetle(r.status === 401, 'bilinmeyen anahtar kimliği reddedilir');
{
  const j = await jeton('sahip@ornek.com');
  const [a, , c] = j.split('.');
  const sahte = b64(JSON.stringify({ iss: 'https://securetoken.google.com/' + PROJE, aud: PROJE, sub: 'x', email: 'sahip@ornek.com', email_verified: true, iat: 1, auth_time: 1, exp: 9e9 }));
  r = await yukle({ Authorization: 'Bearer ' + a + '.' + sahte + '.' + c });
  denetle(r.status === 401, 'içeriği değiştirilmiş jeton reddedilir');
}
r = await istek('/api/kaynak/ben', { headers: await yetki('Sahip@Ornek.com') });
let b = await r.json();
denetle(b.sahip === true && b.yukleyebilir === true, 'sahip tanınır (büyük/küçük harf fark etmez)');

console.log('Yükleme ve listeleme');
const sahip = await yetki('sahip@ornek.com');
r = await yukle(sahip);
b = await r.json();
denetle(r.status === 201 && b.dosya && b.dosya.ad === 'Hafta 1 Sunumu.pdf', 'sahip dosya yükler');
const ilk = b.dosya;
r = await istek('/api/kaynak?ders=101&tur=materyal&hafta=3&ad=x.pdf', { method: 'POST', headers: { ...sahip, 'Content-Type': 'application/pdf', 'Content-Length': '4' }, body: 'abcd' });
b = await r.json();
denetle(r.status === 201 && b.dosya.hafta === 3, 'hafta bilgisi kaydedilir');
const haftali = b.dosya;
r = await istek('/api/kaynak?ders=101&tur=materyal&hafta=99&ad=x.pdf', { method: 'POST', headers: { ...sahip, 'Content-Type': 'application/pdf', 'Content-Length': '4' }, body: 'abcd' });
denetle(r.status === 400, 'geçersiz hafta reddedilir');
r = await istek('/api/kaynak?ders=101&tur=materyal&hafta=-1&ad=x.pdf', { method: 'POST', headers: { ...sahip, 'Content-Type': 'application/pdf', 'Content-Length': '4' }, body: 'abcd' });
denetle(r.status === 400, 'eksi hafta reddedilir');
await istek('/api/kaynak?anahtar=' + encodeURIComponent(haftali.anahtar), { method: 'DELETE', headers: sahip });
r = await yukle(sahip, '101', 'gizli');
denetle(r.status === 400, 'bilinmeyen tür reddedilir');
r = await yukle(sahip, '101', 'okuma', 'Okuma.pdf');
denetle(r.status === 400, 'kaldırılan okuma türü artık kabul edilmez');
r = await yukle(sahip, '101', 'materyal', 'Makale – Öğrenme.pdf');
denetle(r.status === 201, 'Türkçe adlı materyal yüklenir');
r = await yukle(sahip, '101', 'materyal', 'kotu.html', new TextEncoder().encode('<script>alert(1)</script>'), 'text/html');
const html = (await r.json()).dosya;
r = await istek('/api/kaynak?ders=101');
b = await r.json();
denetle(b.dosyalar.length === 3, 'listede üç dosya var');
denetle(b.dosyalar.every((d) => d.hafta === 0), 'hafta verilmeyen dosya genel (0) sayılır');
denetle(b.dosyalar.every((d) => d.url.startsWith('/dosya/101/')), 'dosya adresleri /dosya/ altında');
r = await istek('/api/kaynak?ders=102');
denetle((await r.json()).dosyalar.length === 0, 'başka dersin listesi ayrı');

console.log('Dosya sunma');
r = await istek(ilk.url);
denetle(r.status === 200 && r.headers.get('Content-Type') === 'application/pdf', 'PDF 200 ve doğru türle döner');
denetle(/^inline; filename="Hafta 1 Sunumu.pdf"/.test(r.headers.get('Content-Disposition')), 'PDF tarayıcıda açılır (inline)');
denetle(r.headers.get('X-Content-Type-Options') === 'nosniff', 'nosniff başlığı var');
denetle((await r.text()).startsWith('%PDF'), 'içerik doğru');
const etag = r.headers.get('ETag');
r = await istek(ilk.url, { headers: { Range: 'bytes=0-3' } });
denetle(r.status === 206 && (await r.text()) === '%PDF' && /^bytes 0-3\/\d+$/.test(r.headers.get('Content-Range')), 'aralıklı istek (Range) 206 döner');
r = await istek(ilk.url, { headers: { 'If-None-Match': etag } });
denetle(r.status === 304, 'değişmemiş dosya 304 döner');
r = await istek(html.url);
denetle(r.headers.get('Content-Type') === 'application/octet-stream' && /^attachment/.test(r.headers.get('Content-Disposition')), 'HTML dosyası indirme olarak, genel türle verilir');
r = await istek('/dosya/101/sunum/olmayan1234/x.pdf');
denetle(r.status === 404, 'olmayan dosya 404');
r = await istek('/dosya/ayar/yetkililer.json/x');
denetle(r.status === 404, 'ayar dosyasına /dosya/ üzerinden erişilemez');

console.log('Yetkililer');
const hoca = await yetki('hoca@ornek.com');
r = await istek('/api/kaynak/yetkililer', { headers: hoca });
denetle(r.status === 403, 'sahip olmayan yetkili listesini göremez');
r = await istek('/api/kaynak/yetkililer', { method: 'PUT', headers: { ...sahip, 'Content-Type': 'application/json' }, body: JSON.stringify({ epostalar: ['Hoca@Ornek.com', 'hoca@ornek.com', ' '] }) });
b = await r.json();
denetle(r.status === 200 && b.epostalar.length === 1 && b.epostalar[0] === 'hoca@ornek.com', 'sahip yetkili ekler (tekrar ve boşluk temizlenir)');
r = await istek('/api/kaynak/yetkililer', { method: 'PUT', headers: { ...sahip, 'Content-Type': 'application/json' }, body: JSON.stringify({ epostalar: ['bozuk'] }) });
denetle(r.status === 400, 'geçersiz e-posta reddedilir');
r = await istek('/api/kaynak/yetkililer', { method: 'PUT', headers: { ...hoca, 'Content-Type': 'application/json' }, body: JSON.stringify({ epostalar: ['hoca@ornek.com', 'baska@ornek.com'] }) });
denetle(r.status === 403, 'yetkili hoca listeyi değiştiremez');
r = await istek('/api/kaynak/ben', { headers: hoca });
b = await r.json();
denetle(b.yukleyebilir === true && b.sahip === false, 'eklenen hoca yükleyebilir ama sahip değil');
r = await yukle(hoca, '205', 'materyal', 'Etkinlik.docx', new TextEncoder().encode('docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
const docx = (await r.json()).dosya;
denetle(r.status === 201, 'yetkili hoca dosya yükler');
r = await istek(docx.url);
denetle(/^attachment/.test(r.headers.get('Content-Disposition')), 'Word dosyası indirme olarak verilir');
r = await istek('/api/kaynak/kullanim', { headers: sahip });
b = await r.json();
denetle(b.adet === 4 && b.boyut > 0, 'sahip toplam kullanımı görür (ayar dosyası sayılmaz)');

console.log('Silme');
r = await istek('/api/kaynak?anahtar=' + encodeURIComponent(ilk.anahtar), { method: 'DELETE' });
denetle(r.status === 401, 'jetonsuz silme 401');
r = await istek('/api/kaynak?anahtar=' + encodeURIComponent('ayar/yetkililer.json'), { method: 'DELETE', headers: sahip });
denetle(r.status === 400, 'ayar dosyası API ile silinemez');
r = await istek('/api/kaynak?anahtar=' + encodeURIComponent(ilk.anahtar), { method: 'DELETE', headers: hoca });
denetle(r.status === 200, 'yetkili dosya siler');
r = await istek(ilk.url);
denetle(r.status === 404, 'silinen dosya artık açılmaz');
r = await istek('/api/kaynak/yetkililer', { method: 'PUT', headers: { ...sahip, 'Content-Type': 'application/json' }, body: JSON.stringify({ epostalar: [] }) });
r = await yukle(hoca);
denetle(r.status === 403, 'listeden çıkarılan hoca artık yükleyemez');
// İlk istek + bilinmeyen kid testinin zorladığı bir yenileme; gerisi önbellekten
denetle(sayac.anahtarIstegi === 2, 'Google anahtarları önbellekten kullanılır (' + sayac.anahtarIstegi + ' istek)');

console.log('Kilitli dosyalar');
r = await istek(`/api/kaynak?ders=101&tur=materyal&kilitli=1&ad=${encodeURIComponent('Kitap.pdf')}`,
  { method: 'POST', headers: { ...sahip, 'Content-Type': 'application/pdf', 'Content-Length': '8' }, body: '%PDF-kit' });
b = await r.json();
const kitap = b.dosya;
denetle(r.status === 201 && kitap.kilitli === true, 'dosya kilitli olarak yüklenir');
r = await istek('/api/kaynak?ders=101');
denetle((await r.json()).dosyalar.find((d) => d.anahtar === kitap.anahtar).kilitli === true, 'listede kilitli işaretli görünür');
r = await istek(kitap.url);
denetle(r.status === 403 && /yetkili/.test(await r.text()), 'kilitli dosya imzasız açılmaz (403)');
denetle(r.headers.get('X-Robots-Tag') === 'noindex, nofollow, noarchive', 'dosya yanıtlarında noindex başlığı var');
r = await istek(kitap.url + '?son=9999999999&imza=sahte');
denetle(r.status === 403, 'sahte imza reddedilir');
r = await istek('/api/kaynak/imza?anahtar=' + encodeURIComponent(kitap.anahtar));
denetle(r.status === 401, 'girişsiz imza istenemez');
r = await istek('/api/kaynak/imza?anahtar=' + encodeURIComponent(kitap.anahtar), { headers: { 'X-Sinif-Jetonu': 'eski.9999999999.jeton' } });
denetle(r.status === 401, 'eski sınıf jetonu artık imza almaz');
r = await istek('/api/kaynak/sinif-giris', { method: 'POST', body: JSON.stringify({ kod: 'herhangi' }) });
denetle(r.status === 404, 'sınıf kodu girişi kaldırıldı');
r = await istek('/api/kaynak/sinif-kodu', { method: 'PUT', headers: { ...sahip, 'Content-Type': 'application/json' }, body: JSON.stringify({ kod: 'Maarif2026' }) });
denetle(r.status === 404, 'sınıf kodu ayarı kaldırıldı');
r = await istek('/api/kaynak/imza?anahtar=' + encodeURIComponent(kitap.anahtar), { headers: sahip });
b = await r.json();
denetle(r.status === 200 && /\?son=\d+&imza=/.test(b.url), 'yetkili hesap imzalı adres alır');
r = await istek(b.url);
denetle(r.status === 200 && (await r.text()) === '%PDF-kit' && /^private/.test(r.headers.get('Cache-Control')), 'imzalı adresle dosya açılır (önbellek özel)');
r = await istek(b.url + '&indir=1');
denetle(r.status === 200 && /^attachment/.test(r.headers.get('Content-Disposition')), 'imzalı adres indir=1 ile indirme olarak verilir');
{
  const u = new URL('https://x' + b.url);
  r = await istek(u.pathname + '?son=' + (Number(u.searchParams.get('son')) + 1) + '&imza=' + u.searchParams.get('imza'));
  denetle(r.status === 403, 'süresi uzatılmış imza reddedilir');
  r = await istek(u.pathname + '?son=' + (Math.floor(Date.now() / 1000) - 5) + '&imza=' + u.searchParams.get('imza'));
  denetle(r.status === 403, 'süresi geçmiş adres reddedilir');
}
r = await istek('/api/kaynak/imza?anahtar=' + encodeURIComponent(kitap.anahtar), { headers: hoca });
denetle(r.status === 403 || r.status === 401, 'listeden çıkarılmış hoca imza alamaz');
r = await istek('/api/kaynak?anahtar=' + encodeURIComponent(kitap.anahtar) + '&kilitli=0', { method: 'PATCH', headers: sahip });
b = await r.json();
denetle(r.status === 200 && b.dosya.kilitli === false, 'yetkili kilidi kaldırır');
r = await istek(kitap.url);
denetle(r.status === 200 && (await r.text()) === '%PDF-kit', 'kilidi kalkan dosya içeriği korunarak açılır');
r = await istek('/api/kaynak?anahtar=' + encodeURIComponent(kitap.anahtar) + '&kilitli=1&hafta=5', { method: 'PATCH', headers: sahip });
b = await r.json();
denetle(b.dosya.kilitli === true && b.dosya.hafta === 5, 'kilit ve hafta birlikte güncellenir');
r = await istek('/api/kaynak?anahtar=' + encodeURIComponent(kitap.anahtar) + '&kilitli=0', { method: 'PATCH' });
denetle(r.status === 401, 'girişsiz güncelleme 401');
r = await istek('/api/kaynak?ders=101');
denetle(r.headers.get('X-Robots-Tag') === 'noindex, nofollow, noarchive', 'API yanıtlarında noindex başlığı var');

console.log('Ad değiştirme');
{
  r = await yukle(sahip, '101', 'materyal', 'IMG_2041.pdf');
  const f = (await r.json()).dosya;
  const adla = (ad, h = sahip) => istek('/api/kaynak?anahtar=' + encodeURIComponent(f.anahtar) + '&ad=' + encodeURIComponent(ad), { method: 'PATCH', headers: h });
  r = await istek('/api/kaynak?anahtar=' + encodeURIComponent(f.anahtar) + '&ad=x', { method: 'PATCH' });
  denetle(r.status === 401, 'girişsiz ad değiştirilemez');
  r = await adla('Hafta 3 – Öğrenme kuramları');
  b = await r.json();
  denetle(r.status === 200 && b.dosya.ad === 'Hafta 3 – Öğrenme kuramları.pdf', 'yetkili adı değiştirir, uzantı korunur');
  denetle(decodeURIComponent(b.dosya.url.split('/').pop()) === 'Hafta 3 – Öğrenme kuramları.pdf', 'dosya adresi yeni adla biter');
  r = await istek(b.dosya.url + '?indir=1');
  denetle(r.status === 200 && r.headers.get('Content-Disposition').endsWith("filename*=UTF-8''" + encodeURIComponent('Hafta 3 – Öğrenme kuramları.pdf')) && (await r.text()).startsWith('%PDF'), 'indirilen dosya yeni adla ve aynı içerikle iner');
  r = await adla('Sunum.PDF');
  denetle((await r.json()).dosya.ad === 'Sunum.pdf', 'uzantı yazılırsa ikinci kez eklenmez');
  r = await adla('a/b\\c');
  denetle((await r.json()).dosya.ad === 'a b c.pdf', 'ad içindeki eğik çizgiler temizlenir');
  r = await adla(' . ');
  denetle(r.status === 400, 'boş ad reddedilir');
  r = await istek('/api/kaynak?ders=101');
  denetle((await r.json()).dosyalar.find((d) => d.anahtar === f.anahtar).ad === 'a b c.pdf', 'listede yeni ad görünür');
  await istek('/api/kaynak?anahtar=' + encodeURIComponent(f.anahtar), { method: 'DELETE', headers: sahip });
}

console.log('YouTube linki');
{
  const h = await yetki('sahip@ornek.com');
  const ekle = (link, b = h) => istek('/api/kaynak/youtube?ders=409&link=' + encodeURIComponent(link), { method: 'POST', headers: b });
  denetle((await ekle('https://youtu.be/dQw4w9WgXcQ', {})).status === 401, 'girişsiz eklenemez');
  denetle((await ekle('https://youtu.be/dQw4w9WgXcQ', await yetki('ogrenci@ornek.com'))).status === 403, 'yetkisiz hesap ekleyemez');
  let y = await ekle('https://youtu.be/dQw4w9WgXcQ?si=abc');
  const d = (await y.json()).dosya;
  denetle(y.status === 201 && d.ad === 'Etkin Dinleme 2.0 <b>' && d.url === 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'ad YouTube\'dan gelir, adres sade');
  const iyi = ['https://www.youtube.com/watch?app=desktop&v=dQw4w9WgXcQ&t=9', 'm.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/live/dQw4w9WgXcQ?x=1'];
  denetle((await Promise.all(iyi.map(async (l) => (await ekle(l)).status))).every((s) => s === 201), 'watch, mobil, shorts ve canlı yayın linkleri tanınır');
  const kotuler = ['https://evil.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', 'https://www.youtube.com/@kanal', 'https://youtu.be/kisa', ''];
  denetle((await Promise.all(kotuler.map(async (l) => (await ekle(l)).status))).every((s) => s === 400), 'YouTube videosu olmayan adresler reddedilir');
  denetle((await ekle('https://youtu.be/yokyokyokyo')).status === 404, 'olmayan video eklenmez');
  y = await ekle('https://youtu.be/agagagagaga');
  denetle(y.status === 201 && (await y.json()).dosya.ad === 'YouTube videosu', 'YouTube yanıt vermezse genel adla eklenir');
  y = await istek('/api/kaynak?anahtar=' + encodeURIComponent(d.anahtar) + '&hafta=3&ad=' + encodeURIComponent('Yeni ad'), { method: 'PATCH', headers: h });
  const e = (await y.json()).dosya;
  denetle(e.ad === 'Yeni ad' && e.hafta === 3 && e.url === d.url, 'haftaya taşınır ve adı değişir, link korunur');
}

console.log('Sıralama');
{
  const h = await yetki('sahip@ornek.com');
  const a = [];
  for (const n of ['A.pdf', 'B.pdf', 'C.pdf']) { a.push((await (await yukle(h, '410', 'materyal', n)).json()).dosya.anahtar); await new Promise((t) => setTimeout(t, 5)); }
  const adlar = async () => (await (await istek('/api/kaynak?ders=410')).json()).dosyalar.map((d) => d.ad[0]).join('');
  const yaz = (sira, b = h, ders = '410') => istek('/api/kaynak/sira?ders=' + ders, { method: 'PUT', headers: b, body: JSON.stringify({ sira }) });
  denetle((await adlar()) === 'CBA', 'sıra verilmemişken en yeni üstte');
  denetle((await yaz(a, {})).status === 401 && (await yaz(a, await yetki('ogrenci@ornek.com'))).status === 403, 'yalnız yetkili sıralar');
  denetle((await yaz([a[1], a[0], a[2]])).status === 200 && (await adlar()) === 'BAC', 'verilen sıra listeye yansır');
  await yukle(h, '410', 'materyal', 'D.pdf');
  denetle((await adlar()) === 'DBAC', 'sonradan eklenen dosya üstte, elle verilen sıra korunur');
  denetle((await yaz(['ayar/gizli.json'])).status === 400 && (await yaz(a, h, '411')).status === 400 && (await yaz('x')).status === 400, 'geçersiz ya da başka derse ait anahtarlar reddedilir');
}

console.log('İndirme adı: ders ve hafta');
{
  const eskiAssets = env.ASSETS;
  r = await yukle(sahip, '101', 'materyal', 'Sunum.pdf');
  const genel = (await r.json()).dosya;
  r = await istek(genel.url + '?indir=1');
  denetle(r.headers.get('Content-Disposition').endsWith("filename*=UTF-8''Sunum.pdf"), 'ders adları alınamazsa dosya kendi adıyla iner');
  env.ASSETS = { fetch: async (q) => (new URL(q.url).pathname === '/ders-adlari.json' ? Response.json({ 101: 'Eğitimde Hak / Sorumluluklar' }) : new Response('statik')) };
  r = await istek(genel.url + '?indir=1');
  denetle(r.headers.get('Content-Disposition').endsWith("filename*=UTF-8''" + encodeURIComponent('Eğitimde Hak Sorumluluklar - Sunum.pdf')), 'haftasız dosya "Ders adı - Ad" olarak iner (ders adındaki / temizlenir)');
  r = await istek('/api/kaynak?anahtar=' + encodeURIComponent(genel.anahtar) + '&hafta=3', { method: 'PATCH', headers: sahip });
  r = await istek(genel.url + '?indir=1');
  denetle(r.headers.get('Content-Disposition').endsWith("filename*=UTF-8''" + encodeURIComponent('Eğitimde Hak Sorumluluklar - 3. hafta - Sunum.pdf')), 'haftası olan dosya "Ders adı - 3. hafta - Ad" olarak iner');
  r = await istek('/api/kaynak?anahtar=' + encodeURIComponent(genel.anahtar) + '&hafta=90', { method: 'PATCH', headers: sahip });
  denetle(r.status === 200 && (await r.json()).dosya.hafta === 90, 'dosya M. Nazlıoğlu Notu bölümüne taşınır');
  r = await istek(genel.url + '?indir=1');
  denetle(r.headers.get('Content-Disposition').endsWith("filename*=UTF-8''" + encodeURIComponent('Eğitimde Hak Sorumluluklar - M. Nazlıoğlu Notu - Sunum.pdf')), 'o bölümdeki dosya hafta yerine bölüm adıyla iner');
  denetle((await istek('/api/kaynak?anahtar=' + encodeURIComponent(genel.anahtar) + '&hafta=31', { method: 'PATCH', headers: sahip })).status === 400, 'aradaki geçersiz haftalar yine reddedilir');
  r = await istek('/api/kaynak?ders=101');
  denetle((await r.json()).dosyalar.find((d) => d.anahtar === genel.anahtar).ad === 'Sunum.pdf', 'sitede dosya yalnız kendi adıyla görünür');
  r = await yukle(sahip, '101', 'materyal', 'Dahl\'a Göre (Işık).pdf');
  r = await istek((await r.json()).dosya.url + '?indir=1');
  const cd = r.headers.get('Content-Disposition');
  denetle(cd.endsWith("filename*=UTF-8''" + encodeURIComponent('Eğitimde Hak Sorumluluklar - Dahl').replace(/'/g, '') + '%27a%20G%C3%B6re%20%28I%C5%9F%C4%B1k%29.pdf'), 'kesme işareti ve parantez kaçırılır (yoksa tarayıcı yedek ada düşer)');
  denetle(cd.includes('filename="Egitimde Hak Sorumluluklar - Dahl\'a Gore (Isik).pdf"'), 'yedek adda Türkçe harfler alt çizgi değil, en yakın harf olur');
  env.ASSETS = eskiAssets;
  await istek('/api/kaynak?anahtar=' + encodeURIComponent(genel.anahtar), { method: 'DELETE', headers: sahip });
}

console.log('Eski okumalar ve sınıf kodu temizliği');
{
  await env.KAYNAK.put('ders/101/okuma/eskiokuma111', new TextEncoder().encode('%PDF-eski'), { httpMetadata: { contentType: 'application/pdf' }, customMetadata: { ad: 'eski.pdf' } });
  await env.KAYNAK.put('ders/205/okuma/eskiokuma222', new TextEncoder().encode('%PDF-eski'), { httpMetadata: { contentType: 'application/pdf' }, customMetadata: { ad: 'eski2.pdf' } });
  await env.KAYNAK.put('ayar/sinif-kodu.json', JSON.stringify({ kod: 'Eski', surum: 'v1' }));
  r = await istek('/api/kaynak?ders=101');
  denetle(!(await r.json()).dosyalar.some((d) => d.tur === 'okuma'), 'depoda kalan okuma dosyası listelenmez');
  r = await istek('/dosya/101/okuma/eskiokuma111/eski.pdf');
  denetle(r.status === 404, 'depoda kalan okuma dosyası açılmaz');
  const bek = [];
  await worker.scheduled({}, env, { waitUntil: (p) => bek.push(p) });
  await Promise.all(bek);
  denetle(!(await env.KAYNAK.head('ders/101/okuma/eskiokuma111')) && !(await env.KAYNAK.head('ders/205/okuma/eskiokuma222')), 'saatlik görev bütün derslerdeki okuma dosyalarını siler');
  denetle(!(await env.KAYNAK.head('ayar/sinif-kodu.json')), 'saatlik görev kayıtlı sınıf kodunu siler');
  denetle(!!(await env.KAYNAK.head(kitap.anahtar)), 'materyaller silinmez');
}

console.log('Materyal şifresi');
{
  const J = { 'Content-Type': 'application/json' };
  const yaz = (sifre, h = sahip) => istek('/api/kaynak/sifre', { method: 'PUT', headers: { ...h, ...J }, body: JSON.stringify({ sifre }) });
  const giris = (sifre, ip = '1.1.1.1') => istek('/api/kaynak/giris', { method: 'POST', headers: { ...J, 'CF-Connecting-IP': ip }, body: JSON.stringify({ sifre }) });
  const cerez = (y) => (y.headers.get('Set-Cookie') || '').split(';')[0];
  const f = (await (await yukle(sahip, '101', 'materyal', 'Gizli.pdf')).json()).dosya;
  denetle((await istek(f.url)).status === 200, 'şifre yokken materyal herkese açık');
  denetle((await yaz('Işık 2026', await yetki('ogrenci@ornek.com'))).status === 403 && (await yaz('Işık 2026', {})).status === 401, 'şifreyi yalnız sahip belirler');
  denetle((await yaz('kisa')).status === 400 && (await yaz('')).status === 400 && (await yaz(undefined)).status === 400, 'kısa, boş ya da eksik şifre reddedilir');
  r = await yaz('Işık 2026');
  denetle(r.status === 200 && /^__Host-/.test(cerez(r)) && /; Secure; HttpOnly; SameSite=Lax$/.test(r.headers.get('Set-Cookie')), 'sahip şifreyi belirler, çerez HttpOnly ve Secure');
  r = await istek('/api/kaynak?ders=101');
  b = await r.json();
  denetle(r.status === 401 && b.sifreGerekli === true && !b.dosyalar, 'şifresiz liste (dosya adları dahil) verilmez');
  denetle((await istek(f.url)).status === 403 && (await istek(f.url, { method: 'HEAD' })).status === 403 && (await istek(f.url + '?indir=1', { headers: { Range: 'bytes=0-3' } })).status === 403, 'şifresiz dosya adresi açılmaz');
  denetle((await istek('/api/kaynak/sifre')).status === 401 && (await istek('/api/kaynak/sifre', { headers: await yetki('ogrenci@ornek.com') })).status === 403, 'şifreyi sahipten başkası okuyamaz');
  denetle((await (await istek('/api/kaynak/sifre', { headers: sahip })).json()).sifre === 'Işık 2026', 'sahip kayıtlı şifreyi görür');
  denetle((await istek('/api/kaynak?ders=101', { headers: await yetki('ogrenci@ornek.com') })).status === 401, 'yetkisiz Google hesabı şifre yerine geçmez');
  r = await giris('yanlış şifre');
  denetle(r.status === 403 && !cerez(r), 'yanlış şifre çerez vermez');
  r = await giris(' ışık 2026 ');
  const c = cerez(r);
  denetle(r.status === 200 && c, 'doğru şifre (harf büyüklüğü ve kenar boşluğu fark etmez) çerez verir');
  r = await istek('/api/kaynak?ders=101', { headers: { Cookie: 'x=1; ' + c } });
  denetle(r.status === 200 && r.headers.get('Cache-Control') === 'private, no-store' && (await r.json()).dosyalar.some((d) => d.anahtar === f.anahtar), 'çerezle liste gelir, önbelleğe yazılmaz');
  r = await istek(f.url, { headers: { Cookie: c } });
  denetle(r.status === 200 && r.headers.get('Cache-Control') === 'private, no-cache', 'çerezle dosya açılır, ortak önbelleğe girmez');
  const p = c.split('.');
  denetle((await istek(f.url, { headers: { Cookie: p[0] + '.' + (Number(p[1]) + 9) + '.' + p[2] } })).status === 403, 'süresi değiştirilmiş çerez reddedilir');
  r = await istek('/api/kaynak?ders=101', { headers: sahip });
  denetle(r.status === 200 && (await istek(f.url, { headers: { Cookie: cerez(r) } })).status === 200, 'yetkili şifre girmeden listeyi ve dosyayı açar');
  denetle((await istek('/api/havuz')).status === 200, 'dosya havuzu şifreden etkilenmez');
  await yaz('Yeni Sifre 27');
  denetle((await istek(f.url, { headers: { Cookie: c } })).status === 403, 'şifre değişince eski çerez düşer');
  for (let i = 0; i < 20; i++) await giris('tahmin' + i, '9.9.9.9');
  denetle((await giris('Yeni Sifre 27', '9.9.9.9')).status === 429 && (await giris('Yeni Sifre 27', '2.2.2.2')).status === 200, 'çok yanlış deneme yapan adres bekletilir, başkası etkilenmez');
  const kayit = env.KAYNAK.n.get('ayar/materyal-sifresi.json'), veri = kayit.veri;
  kayit.veri = new TextEncoder().encode('{}');
  const log = console.error; console.error = () => {};
  denetle((await istek(f.url)).status === 500 && (await istek('/api/kaynak?ders=101')).status === 500, 'şifre kaydı bozulursa materyaller açığa çıkmaz');
  console.error = log; kayit.veri = veri;
  denetle((await yaz(null)).status === 200 && (await istek(f.url)).status === 200, 'şifre kaldırılınca materyaller yeniden açık');
  await istek('/api/kaynak?anahtar=' + encodeURIComponent(f.anahtar), { method: 'DELETE', headers: sahip });
}

console.log('Depo sınırı');
{
  const k = await istek('/api/kaynak/kullanim', { headers: sahip });
  const v = await k.json();
  denetle(v.sinir === 9.5e9, 'varsayılan sınır 9,5 GB');
  env.KAYNAK_SINIR_BAYT = String(v.boyut + 10);
  r = await yukle(sahip, '101', 'materyal', 'kucuk.pdf', new TextEncoder().encode('12345'), 'application/pdf');
  denetle(r.status === 201, 'sınırın altındaki dosya yüklenir');
  r = await yukle(sahip, '101', 'materyal', 'buyuk.pdf', new TextEncoder().encode('123456789'), 'application/pdf');
  b = await r.json();
  denetle(r.status === 413 && /Depo dolmak üzere/.test(b.hata), 'sınırı aşacak dosya reddedilir (413)');
  r = await istek('/api/kaynak/kullanim');
  denetle(r.status === 401, 'kullanım bilgisi girişsiz görülemez');
  delete env.KAYNAK_SINIR_BAYT;
}

console.log('Dosya havuzu');
{
  const at = (h, ad, govde, tip = 'application/pdf') => istek('/api/havuz?ad=' + encodeURIComponent(ad),
    { method: 'POST', headers: { ...h, 'Content-Type': tip, 'Content-Length': String(govde.length) }, body: govde });
  r = await istek('/api/havuz');
  b = await r.json();
  denetle(r.status === 200 && b.dosyalar.length === 0 && b.sinir === 1e9 && b.omur === 864e5 && b.yonetici === false, 'kodsuz herkes havuzu görür; 1 GB sınır ve 1 günlük ömür döner');
  r = await at({}, 'Ünite 4 sunum.pdf', new TextEncoder().encode('%PDF-havuz'));
  b = await r.json();
  const hd = b.dosya, hdAnahtar = b.silAnahtari;
  denetle(r.status === 201 && hd.ad === 'Ünite 4 sunum.pdf' && hd.boyut === 10 && hdAnahtar, 'kodsuz herkes dosya atar, atana silme anahtarı verilir');
  const kalan = Date.parse(hd.son) - Date.now();
  denetle(kalan > 23.9 * 3600e3 && kalan <= 24 * 3600e3, 'dosyanın ömrü 1 gün');
  r = await istek('/api/havuz', { headers: sahip });
  b = await r.json();
  denetle(b.yonetici === true && b.dosyalar.some((d) => d.kimlik === hd.kimlik), 'site sahibi admin olarak tanınır');
  r = await istek('/api/havuz', { headers: await yetki('ogrenci@ornek.com') });
  denetle((await r.json()).yonetici === false, 'yetkisiz Google hesabı yönetici sayılmaz');
  // Ders kaynağı yükleme yetkisi olan hesap havuzda admin sayılmaz
  await istek('/api/kaynak/yetkililer', { method: 'PUT', headers: { ...sahip, 'Content-Type': 'application/json' }, body: JSON.stringify({ epostalar: ['hoca@ornek.com'] }) });
  r = await istek('/api/havuz', { headers: await yetki('hoca@ornek.com') });
  denetle((await r.json()).yonetici === false, 'ders kaynağı yetkilisi havuzda admin sayılmaz');
  r = await istek(hd.url);
  denetle(r.status === 200 && (await r.text()) === '%PDF-havuz' && /^inline/.test(r.headers.get('Content-Disposition')), 'imzalı adresle dosya tarayıcıda açılır');
  r = await istek(hd.url + '&indir=1');
  denetle(/^attachment/.test(r.headers.get('Content-Disposition')) && r.headers.get('Content-Disposition').includes(encodeURIComponent('Ünite 4 sunum.pdf')), 'indir=1 dosyayı kendi adıyla indirir');
  r = await istek(hd.url.split('?')[0]);
  denetle(r.status === 403, 'imzasız havuz adresi açılmaz');
  r = await istek(hd.url.replace(/imza=[^&]+/, 'imza=AAAA'));
  denetle(r.status === 403, 'imzası bozuk adres açılmaz');
  r = await at({}, 'zararli.html', new TextEncoder().encode('<script>1</script>'), 'text/html');
  b = await r.json();
  const zh = b.dosya;
  r = await istek(zh.url);
  denetle(r.headers.get('Content-Type') === 'application/octet-stream' && /^attachment/.test(r.headers.get('Content-Disposition')), 'HTML dosyası sitede çalışmaz, indirme olarak verilir');
  // Silme: yalnız atan cihaz (anahtarla) ya da yetkili
  r = await istek('/api/havuz?kimlik=' + zh.kimlik, { method: 'DELETE' });
  denetle(r.status === 403 && env.KAYNAK.n.has('havuz/' + zh.kimlik), 'anahtarsız başkası dosyayı silemez');
  r = await istek('/api/havuz?kimlik=' + zh.kimlik + '&anahtar=' + encodeURIComponent(hdAnahtar), { method: 'DELETE' });
  denetle(r.status === 403, 'başka dosyanın anahtarı işe yaramaz');
  r = await istek('/api/havuz?kimlik=' + zh.kimlik, { method: 'DELETE', headers: await yetki('ogrenci@ornek.com') });
  denetle(r.status === 403, 'yetkisiz Google hesabı da silemez');
  r = await istek('/api/havuz?kimlik=' + zh.kimlik, { method: 'DELETE', headers: await yetki('hoca@ornek.com') });
  denetle(r.status === 403 && env.KAYNAK.n.has('havuz/' + zh.kimlik), 'ders kaynağı yetkilisi başkasının dosyasını silemez');
  // Ad değiştirme: silmeyle aynı izin; uzantı korunur, indirme yeni adla
  const adla = (k, ad, ops = {}) => istek('/api/havuz?kimlik=' + zh.kimlik + (k ? '&anahtar=' + encodeURIComponent(k) : '') + '&ad=' + encodeURIComponent(ad), { method: 'PATCH', ...ops });
  r = await adla('', 'baskasi');
  denetle(r.status === 403, 'anahtarsız başkası havuzdaki dosyanın adını değiştiremez');
  r = await adla(b.silAnahtari, '  Ders notu  ');
  const adli = (await r.json()).dosya;
  denetle(r.status === 200 && adli.ad === 'Ders notu.html', 'atan cihaz adı değiştirir, uzantı korunur');
  r = await istek(adli.url);
  denetle(r.status === 200 && /filename="Ders notu\.html"/.test(r.headers.get('Content-Disposition')) && Date.parse(adli.son) === Date.parse(zh.son), 'yeni adla iner, silinme zamanı değişmez');
  r = await adla('', 'Yönetici adı', { headers: sahip });
  denetle(r.status === 200 && (await r.json()).dosya.ad === 'Yönetici adı.html', 'admin her dosyanın adını değiştirir');
  r = await adla(b.silAnahtari, '   ');
  denetle(r.status === 400, 'boş ad reddedilir');
  r = await istek('/api/havuz?kimlik=' + zh.kimlik + '&anahtar=' + encodeURIComponent(b.silAnahtari), { method: 'DELETE' });
  denetle(r.status === 200 && !env.KAYNAK.n.has('havuz/' + zh.kimlik), 'atan cihaz kendi dosyasını siler');
  // Sınırlar
  r = await istek('/api/havuz?ad=buyuk.mp4', { method: 'POST', headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(96e6) }, body: 'x' });
  denetle(r.status === 413 && /95 MB/.test((await r.json()).hata), '95 MB üstü dosya reddedilir');
  env.HAVUZ_SINIR_BAYT = '15';
  r = await at({}, 'fazla.txt', new TextEncoder().encode('123456'), 'text/plain');
  denetle(r.status === 413 && /Havuz dolu/.test((await r.json()).hata), 'havuz dolunca yeni dosya reddedilir');
  delete env.HAVUZ_SINIR_BAYT;
  {
    const k = await istek('/api/kaynak/kullanim', { headers: sahip });
    const v = await k.json();
    denetle(v.adet >= 1 && v.boyut >= 10, 'genel depo kullanımı havuzu da sayar');
    env.KAYNAK_SINIR_BAYT = String(v.boyut + 3);
    r = await at({}, 'genel.txt', new TextEncoder().encode('123456'), 'text/plain');
    denetle(r.status === 413 && /deposu dolu/.test((await r.json()).hata), 'sitenin genel sınırı havuz için de geçerli');
    delete env.KAYNAK_SINIR_BAYT;
  }
  // Süre dolumu
  const eski = env.KAYNAK.n.get('havuz/' + hd.kimlik);
  eski.ozel = { ...eski.ozel, son: new Date(Date.now() - 1000).toISOString() };
  r = await istek(hd.url);
  denetle(r.status === 404, 'süresi dolan dosya imzası geçerli olsa da sunulmaz');
  r = await at({}, 'yeni.txt', new TextEncoder().encode('yeni'), 'text/plain');
  const yeni = (await r.json()).dosya;
  r = await istek('/api/havuz');
  b = await r.json();
  denetle(b.dosyalar.length === 1 && b.dosyalar[0].kimlik === yeni.kimlik && !env.KAYNAK.n.has('havuz/' + hd.kimlik), 'listeleme süresi dolanı siler, kalanı gösterir');
  const eski2 = await at({}, 'eski2.txt', new TextEncoder().encode('e'), 'text/plain').then((x) => x.json());
  const n2 = env.KAYNAK.n.get('havuz/' + eski2.dosya.kimlik);
  n2.ozel = { ...n2.ozel, son: new Date(Date.now() - 1).toISOString() };
  const bekleyen = [];
  await worker.scheduled({}, env, { waitUntil: (p) => bekleyen.push(p) });
  await Promise.all(bekleyen);
  denetle(!env.KAYNAK.n.has('havuz/' + eski2.dosya.kimlik) && env.KAYNAK.n.has('havuz/' + yeni.kimlik), 'saatlik görev yalnız süresi dolanları siler');
  r = await istek('/api/havuz?kimlik=' + yeni.kimlik, { method: 'DELETE', headers: sahip });
  denetle(r.status === 200 && !env.KAYNAK.n.has('havuz/' + yeni.kimlik), 'site sahibi herkesin dosyasını silebilir');
  r = await istek('/api/havuz?kimlik=../ders', { method: 'DELETE', headers: sahip });
  denetle(r.status === 400, 'havuz dışına silme isteği reddedilir');
}

console.log(hata ? `\n${hata} denetim başarısız` : '\nHepsi geçti');
process.exit(hata ? 1 : 0);
