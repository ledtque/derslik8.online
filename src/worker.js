// Ders kaynakları (sunum, materyal) için Cloudflare Worker.
//
// Site dist/ klasöründen statik olarak sunulmaya devam eder; bu Worker yalnız
// /api/* ve /dosya/* isteklerini karşılar (wrangler.jsonc: run_worker_first).
// Dosyalar R2'de (KAYNAK bağlaması) şu anahtarlarla durur:
//   ders/<ders kodu>/<tür>/<kimlik>     tür: sunum | materyal
//                                       (YouTube linki de aynı yerde küçük bir kayıttır: customMetadata.youtube)
//   ayar/sira/<ders kodu>.json          materyallerin elle verilen sırası (anahtar listesi)
//   ayar/yetkililer.json                yükleme izni verilen e-postalar
//   ayar/materyal-sifresi.json          materyalleri açan ortak şifre ve sürümü (yoksa materyaller herkese açık)
//   ayar/gizli.json                     imzalar için rastgele anahtar (ilk gerekişte üretilir)
//   havuz/<kimlik>                      geçici dosya havuzu (1 gün sonra silinir)
//
// Site sahibi bir materyal şifresi belirlediyse liste de dosyalar da yalnız şifreyi
// girmiş cihaza verilir: doğru şifre, sürümü ve bitişi imzalı bir HttpOnly çerez bırakır.
// Şifre değişince eski çerezler düşer. Yetkili hesap şifre girmez. Şifre yoksa okuma
// herkese açıktır. Yükleme ve silme, sitedeki Google girişinin verdiği
// Firebase kimlik jetonu (ID token) ile yapılır; jeton burada Google'ın açık
// anahtarlarıyla doğrulanır ve e-posta, site sahibi ya da yetkililer
// listesinde olmalıdır. Yetkililer listesini yalnız site sahibi değiştirir.
//
// Kilitli dosyalar listede görünür ama yalnız imzalı, kısa ömürlü bir adresle
// açılır; imzayı yalnız yetkili hesap alır.
//
// Kaldırılan "Önerilen Okumalar" (ders/<kod>/okuma/…) ve sınıf kodu
// (ayar/sinif-kodu.json) depoda kaldıysa saatlik görevde silinir.
//
// Dosya havuzu (/api/havuz): telefondan, bilgisayardan ya da akıllı tahtadan
// atılan dosyaların bir gün durduğu ortak klasör. Listeleme ve yükleme herkese
// açık (havuzun toplamı sınırlı); bir dosyayı yalnız onu atan cihaz (yüklemede
// verilen silme anahtarıyla) ya da site sahibi (admin) siler. Dosyalar imzalı adresle açılır.
// Süresi dolan dosyalar saatlik zamanlanmış görevle (wrangler.jsonc: triggers)
// ve listeleme sırasında silinir; o arada açılmak istenirse sunulmaz.

const TURLER = ['sunum', 'materyal'];
const DERS_KODU = /^[0-9A-Za-z_-]{1,16}$/;
const KIMLIK = /^[0-9a-z]{8,40}$/;
const YETKILI_ANAHTAR = 'ayar/yetkililer.json';
const AD_UZUNLUK = 200;
const EN_COK_HAFTA = 30;   // hafta 0 = belirli bir haftaya ait değil (genel)
// Haftalar dışındaki özel bölüm (ara sınav ve final için toplu notlar); index.html'deki NOT_BOLUMU ile aynı
const NOT_BOLUMU = 90;
const NOT_BOLUMU_ADI = 'M. Nazlıoğlu Notu';
const haftaGecerli = (s) => /^\d{1,2}$/.test(s) && (Number(s) <= EN_COK_HAFTA || Number(s) === NOT_BOLUMU);
const ESKI_KOD_ANAHTAR = 'ayar/sinif-kodu.json';   // kaldırılan sınıf kodu: saatlik görevde silinir
const GIZLI_ANAHTAR = 'ayar/gizli.json';
const IMZA_OMRU = 10 * 60;              // kilitli dosya bağlantısı: 10 dakika
const SIFRE_ANAHTAR = 'ayar/materyal-sifresi.json';
const CEREZ = '__Host-d8materyal';
const CEREZ_OMRU = 180 * 24 * 3600;     // cihaz şifreyi 180 gün hatırlar (şifre değişene dek)
const DENEME_SINIRI = 20;               // bir adresten 15 dakikada en çok yanlış şifre (okul ağı tek adres sayılır)
const DENEME_PENCERE = 15 * 60;
// R2'nin ücretsiz 10 GB'ının altında kalmak için yükleme sınırı (ondalık bayt);
// yarım GB pay ölçüm ve eşzamanlı yükleme farkları için. Testte env ile küçültülür.
const VARSAYILAN_SINIR = 9.5e9;
const sinir = (env) => Number(env.KAYNAK_SINIR_BAYT) || VARSAYILAN_SINIR;
// Havuz: dosya başına üst sınır (Cloudflare ücretsiz planında istek gövdesi en çok
// 100 MB) ve havuzun toplamı. Havuz yukarıdaki genel sınırın içinde sayılır.
const HAVUZ_DOSYA_SINIRI = 95e6;
const HAVUZ_VARSAYILAN_SINIR = 1e9;
const havuzSinir = (env) => Number(env.HAVUZ_SINIR_BAYT) || HAVUZ_VARSAYILAN_SINIR;
const HAVUZ_OMRU = 24 * 3600 * 1000;    // dosya 1 gün sonra silinir
const HAVUZ_KIMLIK = /^[0-9a-z]{8,40}$/;

// Tarayıcıda doğrudan açılmasında sakınca olmayan türler; geri kalan her şey
// indirme olarak verilir (yüklenen bir HTML/SVG sitenin adresinde çalışamaz).
const YERINDE_ACILIR = new Set([
  'application/pdf',
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif',
  'video/mp4', 'video/webm', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav',
  'text/plain',
]);
// Etkin içerik taşıyabilen türler, indirilirken bile genel türle gönderilir.
const TEHLIKELI_TUR = /html|svg|xml|javascript|ecmascript|x-sh|x-msdownload/i;

const GUVENLIK = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  // Bağlantı başka bir yerde paylaşılsa bile arama motorları dizine eklemesin
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

export default {
  async fetch(istek, env, ctx) {
    const url = new URL(istek.url);
    try {
      if (url.pathname.startsWith('/dosya/')) return await dosyaSun(istek, env, url);
      if (url.pathname === '/api/kaynak' || url.pathname.startsWith('/api/kaynak/')) return await api(istek, env, url);
      if (url.pathname === '/api/havuz') return await havuzApi(istek, env, url, ctx);
    } catch (e) {
      if (e instanceof Hata) return json({ hata: e.message }, e.durum);
      console.error('kaynak api', e && e.stack || e);
      return json({ hata: 'Sunucu hatası' }, 500);
    }
    if (env.ASSETS) return env.ASSETS.fetch(istek);
    return new Response('Bulunamadı', { status: 404 });
  },
  // Saatlik: süresi dolan havuz dosyalarını ve kaldırılan özelliklerden kalanları siler
  async scheduled(olay, env, ctx) {
    ctx.waitUntil(havuzTemizle(env));
    ctx.waitUntil(eskileriTemizle(env));
  },
};

class Hata extends Error {
  constructor(durum, mesaj) { super(mesaj); this.durum = durum; }
}

function json(veri, durum = 200, ek = {}) {
  return new Response(JSON.stringify(veri), {
    status: durum,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...GUVENLIK, ...ek },
  });
}

// ------------------------------------------------------------------ API

async function api(istek, env, url) {
  const yol = url.pathname.replace(/^\/api\/kaynak\/?/, '');
  const yontem = istek.method;

  if (yol === '' && yontem === 'GET') return listele(istek, env, url.searchParams.get('ders'));
  if (yol === '' && yontem === 'POST') return yukle(istek, env, url);
  if (yol === '' && yontem === 'DELETE') return sil(istek, env, url);
  if (yol === '' && yontem === 'PATCH') return guncelle(istek, env, url);
  if (yol === 'youtube' && yontem === 'POST') return youtubeEkle(istek, env, url);
  if (yol === 'sira' && yontem === 'PUT') return siraYaz(istek, env, url);
  if (yol === 'imza' && yontem === 'GET') return imzaVer(istek, env, url);
  if (yol === 'ben' && yontem === 'GET') {
    const k = await kullanici(istek, env, false);
    if (!k) return json({ giris: false, yukleyebilir: false, sahip: false });
    return json({ giris: true, eposta: k.eposta, yukleyebilir: await yetkiliMi(env, k.eposta), sahip: await sahipMi(env, k.eposta) });
  }
  if (yol === 'giris' && yontem === 'POST') return sifreGiris(istek, env);
  if (yol === 'sifre' && yontem === 'GET') {
    await sahipGerekli(istek, env);
    const s = await materyalSifresi(env);
    return json({ sifre: s ? s.sifre : null });
  }
  if (yol === 'sifre' && yontem === 'PUT') return sifreYaz(istek, env);
  if (yol === 'yetkililer' && yontem === 'GET') {
    await sahipGerekli(istek, env);
    return json({ epostalar: await yetkililer(env) });
  }
  if (yol === 'yetkililer' && yontem === 'PUT') {
    await sahipGerekli(istek, env);
    let govde;
    try { govde = await istek.json(); } catch { throw new Hata(400, 'Geçersiz istek'); }
    const liste = Array.isArray(govde && govde.epostalar) ? govde.epostalar : null;
    if (!liste) throw new Hata(400, 'epostalar listesi gerekli');
    const temiz = [...new Set(liste.map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
    const bozuk = temiz.filter((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 254);
    if (bozuk.length) throw new Hata(400, 'Geçersiz e-posta: ' + bozuk.join(', '));
    if (temiz.length > 200) throw new Hata(400, 'En fazla 200 yetkili eklenebilir');
    temiz.sort();
    await env.KAYNAK.put(YETKILI_ANAHTAR, JSON.stringify({ epostalar: temiz }), {
      httpMetadata: { contentType: 'application/json' },
    });
    return json({ epostalar: temiz });
  }
  if (yol === 'kullanim' && yontem === 'GET') {
    const k = await kullanici(istek, env, true);
    if (!(await yetkiliMi(env, k.eposta))) throw new Hata(403, 'Bu bilgi yalnız yetkililere açık');
    return json({ ...(await kullanim(env)), sinir: sinir(env) });
  }
  throw new Hata(404, 'Bulunamadı');
}

// Genel sınır ders kaynaklarıyla havuzu birlikte sayar (ikisi aynı R2 deposunda)
async function kullanim(env) {
  let boyut = 0, adet = 0;
  for (const onek of ['ders/', 'havuz/']) {
    for await (const o of hepsiniListele(env, onek)) { boyut += o.size; adet++; }
  }
  return { boyut, adet };
}

async function* hepsiniListele(env, onek, ekler) {
  let cursor;
  do {
    const r = await env.KAYNAK.list({ prefix: onek, cursor, limit: 1000, include: ekler });
    for (const o of r.objects) yield o;
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
}

function dosyaBilgisi(o) {
  const m = o.customMetadata || {};
  const [, ders, tur, kimlik] = o.key.split('/');
  const ad = cozAd(m.ad) || kimlik;
  const indirAd = indirmeAdi(m, kimlik);
  const youtube = YT_KIMLIK.test(m.youtube || '') ? m.youtube : '';
  return {
    anahtar: o.key,
    ders,
    tur,
    ad,
    boyut: o.size,
    tur_mime: (o.httpMetadata && o.httpMetadata.contentType) || '',
    kilitli: m.kilitli === '1',
    // Okumanın izlencedeki karşılığı (önerilen okumalar listesindeki madde metni)
    kitap: cozAd(m.kitap),
    hafta: haftaOku(m.hafta),
    tarih: m.tarih || (o.uploaded ? new Date(o.uploaded).toISOString() : ''),
    youtube,
    url: youtube ? 'https://www.youtube.com/watch?v=' + youtube : '/dosya/' + ders + '/' + tur + '/' + kimlik + '/' + encodeURIComponent(indirAd),
  };
}

async function listele(istek, env, ders) {
  if (!ders || !DERS_KODU.test(ders)) throw new Hata(400, 'Geçersiz ders kodu');
  const s = await materyalSifresi(env);
  const ek = { 'Cache-Control': s ? 'private, no-store' : 'public, max-age=30' };
  if (s && !(await cerezGecerli(istek, env, s))) {
    const k = await kullanici(istek, env, false).catch(() => null);
    if (!(k && (await yetkiliMi(env, k.eposta)))) return json({ hata: 'Materyaller şifreyle açılır', sifreGerekli: true }, 401);
    // Yetkilinin dosya bağlantıları jeton taşımaz; onlar da çerezle açılır
    ek['Set-Cookie'] = await cerezYaz(env, s);
  }
  const dosyalar = [];
  for await (const o of hepsiniListele(env, 'ders/' + ders + '/', ['customMetadata', 'httpMetadata'])) {
    const b = dosyaBilgisi(o);
    if (TURLER.includes(b.tur)) dosyalar.push(b);
  }
  // Elle sıralananlar verilen sırada; sonradan eklenenler (listede olmayanlar) üstte, yeniden eskiye
  const yer = new Map((await siraOku(env, ders)).map((a, i) => [a, i]));
  const no = (d) => (yer.has(d.anahtar) ? yer.get(d.anahtar) : -1);
  dosyalar.sort((a, b) => no(a) - no(b) || (a.tarih < b.tarih ? 1 : a.tarih > b.tarih ? -1 : 0));
  // Şifre yokken kısa süre önbellekte durabilir: yeni dosya en geç bir dakikada görünür
  return json({ dosyalar }, 200, ek);
}

// Sıra tek küçük dosyada durur; böylece sıralarken materyallerin kendisi yeniden yazılmaz
const siraAnahtari = (ders) => 'ayar/sira/' + ders + '.json';
async function siraOku(env, ders) {
  try {
    const o = await env.KAYNAK.get(siraAnahtari(ders));
    const v = o ? JSON.parse(await o.text()) : [];
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}
async function siraYaz(istek, env, url) {
  const k = await kullanici(istek, env, true);
  if (!(await yetkiliMi(env, k.eposta))) throw new Hata(403, 'Bu hesabın sıralama izni yok');
  const ders = url.searchParams.get('ders') || '';
  if (!DERS_KODU.test(ders)) throw new Hata(400, 'Geçersiz ders kodu');
  let v;
  try { v = await istek.json(); } catch { throw new Hata(400, 'Geçersiz istek'); }
  if (!v || !Array.isArray(v.sira) || v.sira.length > 2000) throw new Hata(400, 'Sıra listesi gerekli');
  const sira = [...new Set(v.sira.map(dosyaAnahtari))];
  if (sira.some((a) => a.split('/')[1] !== ders)) throw new Hata(400, 'Başka dersin dosyası sıralanamaz');
  await env.KAYNAK.put(siraAnahtari(ders), JSON.stringify(sira), { httpMetadata: { contentType: 'application/json' } });
  return json({ sira });
}

async function yukle(istek, env, url) {
  const k = await kullanici(istek, env, true);
  if (!(await yetkiliMi(env, k.eposta))) throw new Hata(403, 'Bu hesabın dosya yükleme izni yok');
  const ders = url.searchParams.get('ders') || '';
  const tur = url.searchParams.get('tur') || '';
  const ad = temizAd(url.searchParams.get('ad') || '');
  if (!DERS_KODU.test(ders)) throw new Hata(400, 'Geçersiz ders kodu');
  if (!TURLER.includes(tur)) throw new Hata(400, 'Geçersiz kaynak türü');
  if (!ad) throw new Hata(400, 'Dosya adı gerekli');
  const haftaYazi = url.searchParams.get('hafta') || '0';
  if (!haftaGecerli(haftaYazi)) throw new Hata(400, 'Geçersiz hafta');
  const hafta = String(Number(haftaYazi));
  const kilitli = url.searchParams.get('kilitli') === '1' ? '1' : '0';
  const kitap = temizKitap(url.searchParams.get('kitap'));
  if (!istek.body) throw new Hata(400, 'Dosya boş');
  const uzunluk = Number(istek.headers.get('Content-Length') || '0');
  if (!uzunluk) throw new Hata(411, 'Dosya boyutu bilinmiyor');
  const { boyut } = await kullanim(env);
  if (boyut + uzunluk > sinir(env)) {
    const bos = Math.max(0, sinir(env) - boyut);
    throw new Hata(413, 'Depo dolmak üzere (' + (bos / 1e9).toFixed(2).replace('.', ',') + ' GB boş yer kaldı). Yer açmak için eski dosyaları sil.');
  }

  const kimlik = Date.now().toString(36) + rastgele(8);
  const anahtar = 'ders/' + ders + '/' + tur + '/' + kimlik;
  const mime = (istek.headers.get('Content-Type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const tarih = new Date().toISOString();
  const o = await env.KAYNAK.put(anahtar, istek.body, {
    httpMetadata: { contentType: mime || 'application/octet-stream' },
    customMetadata: { ad: encodeURIComponent(ad), yukleyen: k.eposta, tarih, hafta, kilitli, kitap },
  });
  return json({ dosya: dosyaBilgisi({ key: anahtar, size: o.size, customMetadata: { ad: encodeURIComponent(ad), tarih, hafta, kilitli, kitap }, httpMetadata: { contentType: mime } }) }, 201);
}

// YouTube linki: video kimliği saklanır, adı YouTube'dan alınır. Dosyalarla aynı
// yerde durduğu için haftaya taşıma, ad değiştirme ve silme aynen çalışır.
const YT_KIMLIK = /^[\w-]{11}$/;
function youtubeKimligi(link) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(link) ? link : 'https://' + link); } catch { return ''; }
  const alan = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const p = u.pathname.split('/').filter(Boolean);
  let k = '';
  if (alan === 'youtu.be') k = p[0];
  else if (alan === 'youtube.com' || alan === 'youtube-nocookie.com') {
    k = p[0] === 'watch' ? u.searchParams.get('v') : ['shorts', 'live', 'embed'].includes(p[0]) ? p[1] : '';
  }
  return YT_KIMLIK.test(k || '') ? k : '';
}
async function youtubeEkle(istek, env, url) {
  const k = await kullanici(istek, env, true);
  if (!(await yetkiliMi(env, k.eposta))) throw new Hata(403, 'Bu hesabın materyal ekleme izni yok');
  const ders = url.searchParams.get('ders') || '';
  if (!DERS_KODU.test(ders)) throw new Hata(400, 'Geçersiz ders kodu');
  const youtube = youtubeKimligi((url.searchParams.get('link') || '').trim());
  if (!youtube) throw new Hata(400, 'Geçerli bir YouTube video linki değil');
  const adres = 'https://www.youtube.com/watch?v=' + youtube;
  let ad = '';
  try {
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(adres), { signal: AbortSignal.timeout(5000) });
    if (r.ok) ad = temizAd((await r.json()).title || '');
    else if (r.status === 400 || r.status === 404) throw new Hata(404, 'Bu video bulunamadı');
  } catch (e) {
    if (e instanceof Hata) throw e;   // YouTube yanıt vermezse genel adla eklenir
  }
  const anahtar = 'ders/' + ders + '/materyal/' + Date.now().toString(36) + rastgele(8);
  const m = { ad: encodeURIComponent(ad || 'YouTube videosu'), yukleyen: k.eposta, tarih: new Date().toISOString(), hafta: '0', kilitli: '0', youtube };
  const http = { contentType: 'text/plain' };
  const o = await env.KAYNAK.put(anahtar, adres, { httpMetadata: http, customMetadata: m });
  return json({ dosya: dosyaBilgisi({ key: anahtar, size: o.size, customMetadata: m, httpMetadata: http }) }, 201);
}

async function sil(istek, env, url) {
  const k = await kullanici(istek, env, true);
  if (!(await yetkiliMi(env, k.eposta))) throw new Hata(403, 'Bu hesabın dosya silme izni yok');
  const anahtar = dosyaAnahtari(url.searchParams.get('anahtar'));
  await env.KAYNAK.delete(anahtar);
  return json({ silindi: anahtar });
}

function dosyaAnahtari(anahtar) {
  const p = String(anahtar || '').split('/');
  if (p.length !== 4 || p[0] !== 'ders' || !DERS_KODU.test(p[1]) || !TURLER.includes(p[2]) || !KIMLIK.test(p[3])) {
    throw new Hata(400, 'Geçersiz dosya');
  }
  return p.join('/');
}

// Kilit ya da hafta değişikliği. R2'de üst veri yerinde değişmediği için nesne
// aynı anahtarla, gövdesi sunucu içinde aktarılarak yeniden yazılır.
async function guncelle(istek, env, url) {
  const k = await kullanici(istek, env, true);
  if (!(await yetkiliMi(env, k.eposta))) throw new Hata(403, 'Bu hesabın dosya düzenleme izni yok');
  const anahtar = dosyaAnahtari(url.searchParams.get('anahtar'));
  const o = await env.KAYNAK.get(anahtar);
  if (!o) throw new Hata(404, 'Dosya bulunamadı');
  const m = { ...(o.customMetadata || {}) };
  const kilit = url.searchParams.get('kilitli');
  if (kilit != null) m.kilitli = kilit === '1' ? '1' : '0';
  if (url.searchParams.has('kitap')) m.kitap = temizKitap(url.searchParams.get('kitap'));
  const hafta = url.searchParams.get('hafta');
  if (hafta != null) {
    if (!haftaGecerli(hafta)) throw new Hata(400, 'Geçersiz hafta');
    m.hafta = String(Number(hafta));
  }
  // Yeni ad: indirilen dosya da bu adla iner (uzantı korunur)
  if (url.searchParams.has('ad')) {
    if (m.youtube && !temizAd(url.searchParams.get('ad'))) throw new Hata(400, 'Ad boş olamaz');
    m.ad = encodeURIComponent(m.youtube ? temizAd(url.searchParams.get('ad')) : yeniAd(cozAd(m.ad) || anahtar.split('/')[3], url.searchParams.get('ad')));
    m.kitap = '';
  }
  const y = await yenidenYaz(env, anahtar, o, m);
  return json({ dosya: dosyaBilgisi({ key: anahtar, size: y.size, customMetadata: m, httpMetadata: o.httpMetadata, uploaded: o.uploaded }) });
}

// R2'de bilgi (customMetadata) yerinde değişmez: nesne aynı anahtarla yeniden yazılır.
// Akışla yazarken uzunluk bilinmeli; Workers'ta FixedLengthStream bunu taşır
async function yenidenYaz(env, anahtar, o, m) {
  let govde = o.body;
  if (typeof FixedLengthStream !== 'undefined') {
    const { readable, writable } = new FixedLengthStream(o.size);
    o.body.pipeTo(writable);
    govde = readable;
  }
  return env.KAYNAK.put(anahtar, govde, { httpMetadata: o.httpMetadata, customMetadata: m });
}

// Ad değiştirme: girilen ad temizlenir, dosyanın uzantısı korunur
// ("Hafta 3 sunumu" → "Hafta 3 sunumu.pdf"; uzantıyı yazmak da olur, ikinci kez eklenmez)
function yeniAd(eski, girilen) {
  const uz = (/\.[a-z0-9]{1,8}$/i.exec(eski) || [''])[0];
  let ad = temizAd(girilen || '');
  if (uz && ad.toLowerCase().endsWith(uz.toLowerCase())) ad = ad.slice(0, -uz.length);
  ad = ad.replace(/[\s.]+$/, '').slice(0, AD_UZUNLUK - uz.length);
  if (!ad) throw new Hata(400, 'Dosya adı boş olamaz');
  return ad + uz;
}

// -------------------------------------------------------- Materyal şifresi

// Kayıt yoksa null (herkese açık). Kayıt bozuksa hata fırlatır: materyaller açığa çıkmaz.
async function materyalSifresi(env) {
  const o = await env.KAYNAK.get(SIFRE_ANAHTAR);
  if (!o) return null;
  const v = JSON.parse(await o.text());
  if (!v || !v.sifre || !v.surum) throw new Error('materyal şifresi kaydı bozuk');
  return v;
}

async function sifreYaz(istek, env) {
  await sahipGerekli(istek, env);
  let govde;
  try { govde = await istek.json(); } catch { throw new Hata(400, 'Geçersiz istek'); }
  // Kaldırmak açıkça null ile olur; boş ya da eksik değer korumayı kapatmaz
  if (govde && govde.sifre === null) { await env.KAYNAK.delete(SIFRE_ANAHTAR); return json({ sifre: null }); }
  const sifre = govde && typeof govde.sifre === 'string' ? govde.sifre.normalize('NFC').trim() : '';
  if (sifre.length < 6 || sifre.length > 64) throw new Hata(400, 'Şifre 6-64 karakter olmalı');
  // Yeni sürüm: eski şifreyle alınmış bütün çerezler geçersiz olur
  const s = { sifre, surum: Date.now().toString(36) + rastgele(6) };
  await env.KAYNAK.put(SIFRE_ANAHTAR, JSON.stringify(s), { httpMetadata: { contentType: 'application/json' } });
  return json({ sifre }, 200, { 'Set-Cookie': await cerezYaz(env, s) });
}

// Telefon klavyesi ilk harfi büyütebilir: büyük/küçük harf ve baştaki/sondaki boşluk fark etmez
const sifreBicim = (x) => String(x == null ? '' : x).normalize('NFC').trim().toLocaleLowerCase('tr-TR');

async function sifreGiris(istek, env) {
  const ip = istek.headers.get('CF-Connecting-IP') || 'yerel';
  if ((await denemeler(ip, false)) >= DENEME_SINIRI) throw new Hata(429, 'Çok fazla yanlış deneme. 15 dakika sonra tekrar dene.');
  let govde;
  try { govde = await istek.json(); } catch { throw new Hata(400, 'Geçersiz istek'); }
  const s = await materyalSifresi(env);
  if (!s) return json({ tamam: true });
  if (!esit(await imzala(env, 'sifre|' + sifreBicim(govde && govde.sifre)), await imzala(env, 'sifre|' + sifreBicim(s.sifre)))) {
    await denemeler(ip, true);
    throw new Hata(403, 'Şifre yanlış');
  }
  return json({ tamam: true }, 200, { 'Set-Cookie': await cerezYaz(env, s) });
}

async function cerezYaz(env, s) {
  const son = Math.floor(Date.now() / 1000) + CEREZ_OMRU;
  const deger = s.surum + '.' + son + '.' + (await imzala(env, 'materyal|' + s.surum + '|' + son));
  return CEREZ + '=' + deger + '; Path=/; Max-Age=' + CEREZ_OMRU + '; Secure; HttpOnly; SameSite=Lax';
}
async function cerezGecerli(istek, env, s) {
  const c = (istek.headers.get('Cookie') || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(CEREZ + '='));
  const p = c ? c.slice(CEREZ.length + 1).split('.') : [];
  if (p.length !== 3 || p[0] !== s.surum || !/^\d+$/.test(p[1]) || Number(p[1]) < Date.now() / 1000) return false;
  return esit(p[2], await imzala(env, 'materyal|' + p[0] + '|' + p[1]));
}

// Yanlış denemeleri adres başına sayar (Cloudflare önbelleğinde; yoksa bellekte)
const denemeBellek = new Map();
async function denemeler(ip, artir) {
  const anahtar = 'https://derslik8.online/_deneme/' + encodeURIComponent(ip);
  const onbellek = typeof caches !== 'undefined' && caches.default;
  let n = 0;
  if (onbellek) { const r = await onbellek.match(anahtar); n = r ? Number(await r.text()) || 0 : 0; }
  else { const v = denemeBellek.get(ip); n = v && v.son > Date.now() ? v.n : 0; }
  if (!artir) return n;
  n++;
  if (onbellek) await onbellek.put(anahtar, new Response(String(n), { headers: { 'Cache-Control': 'max-age=' + DENEME_PENCERE } }));
  else denemeBellek.set(ip, { n, son: Date.now() + DENEME_PENCERE * 1000 });
  return n;
}

// ----------------------------------------------------------------- İmzalar

let gizliOnbellek = null;
async function gizli(env) {
  if (gizliOnbellek) return gizliOnbellek;
  let o = await env.KAYNAK.get(GIZLI_ANAHTAR);
  if (!o) {
    const b = new Uint8Array(32);
    crypto.getRandomValues(b);
    // Yalnız yoksa yaz: aynı anda iki istek gelirse ikisi de aynı anahtarı kullanır
    await env.KAYNAK.put(GIZLI_ANAHTAR, JSON.stringify({ anahtar: b64urlYaz(b) }), { onlyIf: { etagDoesNotMatch: '*' } });
    o = await env.KAYNAK.get(GIZLI_ANAHTAR);
  }
  const v = JSON.parse(await o.text());
  gizliOnbellek = await crypto.subtle.importKey('raw', b64url(v.anahtar), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return gizliOnbellek;
}
async function imzala(env, metin) {
  const s = await crypto.subtle.sign('HMAC', await gizli(env), new TextEncoder().encode(metin));
  return b64urlYaz(new Uint8Array(s));
}
function esit(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let f = 0;
  for (let i = 0; i < a.length; i++) f |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return f === 0;
}
// Kilitli bir dosya için kısa ömürlü adres: yalnız yetkili hesap alır
async function imzaVer(istek, env, url) {
  const anahtar = dosyaAnahtari(url.searchParams.get('anahtar'));
  const k = await kullanici(istek, env, false);
  if (!(k && (await yetkiliMi(env, k.eposta)))) throw new Hata(401, 'Bu dosya yalnız yetkili hesaplarla açılır');
  const o = await env.KAYNAK.head(anahtar);
  if (!o) throw new Hata(404, 'Dosya bulunamadı');
  const b = dosyaBilgisi(o);
  const son = Math.floor(Date.now() / 1000) + IMZA_OMRU;
  return json({ url: b.url + '?son=' + son + '&imza=' + (await imzala(env, 'dosya|' + anahtar + '|' + son)), son });
}

// ------------------------------------------------------------ Dosya sunma

async function dosyaSun(istek, env, url) {
  if (istek.method !== 'GET' && istek.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD', ...GUVENLIK } });
  // /dosya/<ders>/<tür>/<kimlik>/<ad>  (sondaki ad yalnız okunaklı adres için)
  const p = url.pathname.split('/').slice(2);
  if (p[0] === 'havuz') return havuzSun(istek, env, url, p);
  if (p.length < 3 || !DERS_KODU.test(p[0]) || !TURLER.includes(p[1]) || !KIMLIK.test(p[2])) {
    return new Response('Bulunamadı', { status: 404, headers: GUVENLIK });
  }
  const anahtar = 'ders/' + p[0] + '/' + p[1] + '/' + p[2];
  const o = istek.method === 'HEAD'
    ? await env.KAYNAK.head(anahtar)
    : await env.KAYNAK.get(anahtar, { range: istek.headers, onlyIf: istek.headers });
  if (!o) return new Response('Dosya bulunamadı ya da silinmiş', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...GUVENLIK } });
  const kilitli = o.customMetadata && o.customMetadata.kilitli === '1';
  if (kilitli) {
    const son = url.searchParams.get('son') || '';
    const gecerli = /^\d+$/.test(son) && Number(son) >= Date.now() / 1000 &&
      esit(url.searchParams.get('imza') || '', await imzala(env, 'dosya|' + anahtar + '|' + son));
    if (!gecerli) {
      if (o.body) await o.body.cancel();
      return new Response('Bu dosya kilitli; yalnız yetkili hesaplarla açılır.',
        { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...GUVENLIK } });
    }
  }

  // Kilitli dosyanın imzası zaten yetkiliye verilir; ötekiler şifre varsa çerez ister
  const sifre = kilitli ? null : await materyalSifresi(env);
  if (sifre && !(await cerezGecerli(istek, env, sifre))) {
    if (o.body) await o.body.cancel();
    return new Response('Bu materyal şifreyle açılır. Derslik 8\'de dersin materyaller bölümünde şifreyi girdikten sonra tekrar dene.',
      { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...GUVENLIK } });
  }

  const mime = ((o.httpMetadata && o.httpMetadata.contentType) || 'application/octet-stream').toLowerCase();
  const ad = await dersliAd(env, p[0], o.customMetadata || {}, p[2]);
  return govdeYaniti(istek, url, o, mime, ad, kilitli ? 'private, max-age=' + IMZA_OMRU : sifre ? 'private, no-cache' : 'public, max-age=86400');
}

// Nesneyi indirme ya da tarayıcıda açma yanıtına çevirir (aralık ve koşullu istekler dahil)
function govdeYaniti(istek, url, o, mime, ad, onbellek) {
  const yerinde = YERINDE_ACILIR.has(mime);
  const h = new Headers(GUVENLIK);
  h.set('Content-Type', TEHLIKELI_TUR.test(mime) ? 'application/octet-stream' : mime + (mime === 'text/plain' ? '; charset=utf-8' : ''));
  // ?indir=1: tarayıcıda açmak yerine indir
  const indir = url.searchParams.get('indir') === '1';
  h.set('Content-Disposition', (yerinde && !indir ? 'inline' : 'attachment') + '; ' + dispositionAdi(ad));
  h.set('Cache-Control', onbellek);
  h.set('ETag', o.httpEtag);
  h.set('Last-Modified', new Date(o.uploaded).toUTCString());
  h.set('Accept-Ranges', 'bytes');

  // onlyIf koşulu tutmadıysa gövde gelmez: 304 (değişmedi) ya da 412
  if (istek.method === 'GET' && !('body' in o)) {
    const durum = istek.headers.has('If-None-Match') || istek.headers.has('If-Modified-Since') ? 304 : 412;
    return new Response(null, { status: durum, headers: h });
  }
  if (istek.method === 'HEAD') {
    h.set('Content-Length', String(o.size));
    return new Response(null, { status: 200, headers: h });
  }
  let durum = 200;
  if (o.range && istek.headers.has('Range')) {
    const r = o.range;
    const bas = 'suffix' in r ? o.size - r.suffix : (r.offset || 0);
    const uz = 'suffix' in r ? r.suffix : (r.length != null ? r.length : o.size - bas);
    h.set('Content-Range', 'bytes ' + bas + '-' + (bas + uz - 1) + '/' + o.size);
    h.set('Content-Length', String(uz));
    durum = 206;
  } else {
    h.set('Content-Length', String(o.size));
  }
  return new Response(o.body, { status: durum, headers: h });
}

// Asıl ad filename* ile gider. encodeURIComponent'in kaçırmadığı ' ( ) * burada ayraçtır;
// kaçırılmazsa tarayıcı bu alanı atlayıp yedek ada düşer. Yedek ad da okunaklı kalsın
// diye Türkçe harfler alt çizgiye değil en yakın harfe çevrilir.
const YEDEK_HARF = { 'ı': 'i', 'æ': 'ae', 'ø': 'o', 'ß': 'ss', '–': '-', '—': '-', '’': "'", '‘': "'", '“': "'", '”': "'", '"': "'", '\\': '-' };
function dispositionAdi(ad) {
  const ascii = ad.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/["\\]|[^\x20-\x7e]/g, (c) => YEDEK_HARF[c] || '_');
  const tam = encodeURIComponent(ad).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return 'filename="' + ascii + '"; filename*=UTF-8\'\'' + tam;
}

// ------------------------------------------------------------ Dosya havuzu

async function havuzApi(istek, env, url, ctx) {
  const y = istek.method;
  if (y === 'GET') return havuzListele(env, ctx, await havuzYonetici(istek, env));
  if (y === 'POST') return havuzYukle(istek, env, url);
  if (y !== 'DELETE' && y !== 'PATCH') throw new Hata(405, 'Desteklenmeyen istek');
  // Silme ve ad değiştirme: yalnız dosyayı atan cihaz (silme anahtarıyla) ya da admin
  const kimlik = url.searchParams.get('kimlik') || '';
  if (!HAVUZ_KIMLIK.test(kimlik)) throw new Hata(400, 'Geçersiz dosya');
  const anahtar = url.searchParams.get('anahtar') || '';
  const sahibi = anahtar && esit(anahtar, await havuzSilAnahtari(env, kimlik));
  if (!sahibi && !(await havuzYonetici(istek, env))) {
    throw new Hata(403, 'Bu dosyayı yalnız onu atan cihaz ya da site yöneticisi (admin) ' + (y === 'PATCH' ? 'yeniden adlandırabilir' : 'silebilir'));
  }
  if (y === 'DELETE') {
    await env.KAYNAK.delete('havuz/' + kimlik);
    return json({ silindi: kimlik });
  }
  const o = await env.KAYNAK.get('havuz/' + kimlik);
  if (!o || havuzSon(o) <= Date.now()) { if (o && o.body) await o.body.cancel(); throw new Hata(404, 'Dosya bulunamadı ya da süresi dolup silinmiş'); }
  const m = { ...(o.customMetadata || {}) };
  m.ad = encodeURIComponent(yeniAd(cozAd(m.ad) || kimlik, url.searchParams.get('ad')));
  const yeni = await yenidenYaz(env, 'havuz/' + kimlik, o, m);
  return json({ dosya: await havuzBilgisi(env, { key: 'havuz/' + kimlik, size: yeni.size, customMetadata: m, httpMetadata: o.httpMetadata, uploaded: o.uploaded }) });
}

// Havuzdaki her dosyayı yalnız site sahibi (admin) silebilir; ders kaynağı
// yükleme izni olan yetkililer de havuzda ancak kendi attıklarını siler
async function havuzYonetici(istek, env) {
  const k = await kullanici(istek, env, false).catch(() => null);
  return !!(k && (await sahipMi(env, k.eposta)));
}
// Dosyayı atan cihaza bir kez verilen anahtar: sunucuda saklanmaz, imzadan yeniden üretilir
const havuzSilAnahtari = (env, kimlik) => imzala(env, 'havuz-sil|' + kimlik);

const havuzSon = (o) => {
  const s = Date.parse((o.customMetadata || {}).son || '');
  return Number.isFinite(s) ? s : new Date(o.uploaded).getTime() + HAVUZ_OMRU;
};

async function havuzBilgisi(env, o) {
  const kimlik = o.key.slice('havuz/'.length);
  const m = o.customMetadata || {};
  const ad = cozAd(m.ad) || kimlik;
  const son = havuzSon(o);
  const s = Math.floor(son / 1000);
  const yol = '/dosya/havuz/' + kimlik + '/' + encodeURIComponent(ad);
  return {
    kimlik,
    ad,
    boyut: o.size,
    tur_mime: (o.httpMetadata && o.httpMetadata.contentType) || '',
    tarih: m.tarih || new Date(o.uploaded).toISOString(),
    son: new Date(son).toISOString(),
    // İmza dosyanın ömrü kadar geçerli: liste zaten sınıfa açık
    url: yol + '?son=' + s + '&imza=' + (await imzala(env, 'havuz|' + kimlik + '|' + s)),
  };
}

async function havuzListele(env, ctx, yonetici) {
  const simdi = Date.now(), dosyalar = [], silinecek = [];
  let boyut = 0;
  for await (const o of hepsiniListele(env, 'havuz/', ['customMetadata', 'httpMetadata'])) {
    if (havuzSon(o) <= simdi) { silinecek.push(o.key); continue; }
    boyut += o.size;
    dosyalar.push(await havuzBilgisi(env, o));
  }
  if (silinecek.length) {
    const is = env.KAYNAK.delete(silinecek);
    if (ctx && ctx.waitUntil) ctx.waitUntil(is); else await is;
  }
  dosyalar.sort((a, b) => (a.tarih < b.tarih ? 1 : a.tarih > b.tarih ? -1 : 0));
  return json({ dosyalar, boyut, sinir: havuzSinir(env), dosyaSiniri: HAVUZ_DOSYA_SINIRI, omur: HAVUZ_OMRU, yonetici: !!yonetici });
}

async function havuzYukle(istek, env, url) {
  const ad = temizAd(url.searchParams.get('ad') || '');
  if (!ad) throw new Hata(400, 'Dosya adı gerekli');
  if (!istek.body) throw new Hata(400, 'Dosya boş');
  const uzunluk = Number(istek.headers.get('Content-Length') || '0');
  if (!uzunluk) throw new Hata(411, 'Dosya boyutu bilinmiyor');
  if (uzunluk > HAVUZ_DOSYA_SINIRI) throw new Hata(413, 'Dosya çok büyük: havuza en çok ' + Math.round(HAVUZ_DOSYA_SINIRI / 1e6) + ' MB atılabilir');
  let havuz = 0;
  const simdi = Date.now();
  for await (const o of hepsiniListele(env, 'havuz/', ['customMetadata'])) if (havuzSon(o) > simdi) havuz += o.size;
  if (havuz + uzunluk > havuzSinir(env)) {
    throw new Hata(413, 'Havuz dolu (' + (Math.max(0, havuzSinir(env) - havuz) / 1e6).toFixed(0) + ' MB boş yer kaldı). Gerekmeyen dosyaları sil ya da süresinin dolmasını bekle.');
  }
  const { boyut } = await kullanim(env);
  if (boyut + uzunluk > sinir(env)) throw new Hata(413, 'Sitenin deposu dolu. Havuza şu an dosya atılamıyor.');

  const kimlik = simdi.toString(36) + rastgele(8);
  const mime = (istek.headers.get('Content-Type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const tarih = new Date(simdi).toISOString();
  const son = new Date(simdi + HAVUZ_OMRU).toISOString();
  const m = { ad: encodeURIComponent(ad), tarih, son };
  const o = await env.KAYNAK.put('havuz/' + kimlik, istek.body, {
    httpMetadata: { contentType: mime || 'application/octet-stream' },
    customMetadata: m,
  });
  const dosya = await havuzBilgisi(env, { key: 'havuz/' + kimlik, size: o.size, customMetadata: m, httpMetadata: { contentType: mime }, uploaded: new Date(simdi) });
  return json({ dosya, silAnahtari: await havuzSilAnahtari(env, kimlik) }, 201);
}

// Kaldırılan "Önerilen Okumalar" dosyaları ve sınıf kodu: depoda kaldıysa siler (bulamazsa iş yapmaz)
async function eskileriTemizle(env) {
  const sil = [];
  for await (const o of hepsiniListele(env, 'ders/')) if (o.key.split('/')[2] === 'okuma') sil.push(o.key);
  for (let i = 0; i < sil.length; i += 1000) await env.KAYNAK.delete(sil.slice(i, i + 1000));
  await env.KAYNAK.delete(ESKI_KOD_ANAHTAR);
  return sil.length;
}

async function havuzTemizle(env) {
  const simdi = Date.now(), sil = [];
  for await (const o of hepsiniListele(env, 'havuz/', ['customMetadata'])) if (havuzSon(o) <= simdi) sil.push(o.key);
  // R2 tek çağrıda en çok 1000 anahtar siler
  for (let i = 0; i < sil.length; i += 1000) await env.KAYNAK.delete(sil.slice(i, i + 1000));
  return sil.length;
}

// /dosya/havuz/<kimlik>/<ad>?son=&imza=
async function havuzSun(istek, env, url, p) {
  const kimlik = p[1] || '';
  const son = url.searchParams.get('son') || '';
  const yok = () => new Response('Dosya bulunamadı ya da süresi dolup silinmiş', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...GUVENLIK } });
  if (!HAVUZ_KIMLIK.test(kimlik)) return yok();
  const gecerli = /^\d+$/.test(son) && Number(son) * 1000 > Date.now() &&
    esit(url.searchParams.get('imza') || '', await imzala(env, 'havuz|' + kimlik + '|' + son));
  if (!gecerli) {
    return new Response('Bu bağlantı geçersiz ya da süresi dolmuş. Dosyayı Derslik 8\'de Dosya havuzundan açabilirsin.',
      { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...GUVENLIK } });
  }
  const anahtar = 'havuz/' + kimlik;
  const o = istek.method === 'HEAD'
    ? await env.KAYNAK.head(anahtar)
    : await env.KAYNAK.get(anahtar, { range: istek.headers, onlyIf: istek.headers });
  if (!o) return yok();
  if (havuzSon(o) <= Date.now()) { if (o.body) await o.body.cancel(); return yok(); }
  const mime = ((o.httpMetadata && o.httpMetadata.contentType) || 'application/octet-stream').toLowerCase();
  const ad = cozAd((o.customMetadata || {}).ad) || kimlik;
  return govdeYaniti(istek, url, o, mime, ad, 'private, max-age=600');
}

// ----------------------------------------------------------- Kimlik/izin

// Sahip adresi yapılandırmada düz yazılmaz; e-postanın SHA-256 özeti karşılaştırılır
async function sahipMi(env, eposta) {
  const ozetler = String(env.KAYNAK_SAHIP_OZET || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
  if (!eposta || !ozetler.length) return false;
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(eposta));
  return ozetler.includes([...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join(''));
}

async function yetkililer(env) {
  const o = await env.KAYNAK.get(YETKILI_ANAHTAR);
  if (!o) return [];
  try { const v = JSON.parse(await o.text()); return Array.isArray(v.epostalar) ? v.epostalar : []; } catch { return []; }
}

async function yetkiliMi(env, eposta) {
  if (!eposta) return false;
  if (await sahipMi(env, eposta)) return true;
  return (await yetkililer(env)).includes(eposta);
}

async function sahipGerekli(istek, env) {
  const k = await kullanici(istek, env, true);
  if (!(await sahipMi(env, k.eposta))) throw new Hata(403, 'Bu işlemi yalnız site sahibi yapabilir');
  return k;
}

// Authorization: Bearer <Firebase ID token>. zorunlu değilse jeton yokken null döner.
async function kullanici(istek, env, zorunlu) {
  const m = /^Bearer\s+(\S+)$/i.exec(istek.headers.get('Authorization') || '');
  if (!m) { if (zorunlu) throw new Hata(401, 'Giriş gerekli'); return null; }
  const p = await jetonDogrula(m[1], env);
  if (!p) throw new Hata(401, 'Oturum geçersiz ya da süresi dolmuş; sayfayı yenileyip tekrar dene');
  return { eposta: p.email, uid: p.sub };
}

// Firebase ID token doğrulaması (RS256, Google'ın securetoken anahtarları):
// https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
const ANAHTAR_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let anahtarOnbellek = { bitis: 0, anahtarlar: null };

async function googleAnahtarlari(yenile) {
  if (!yenile && anahtarOnbellek.anahtarlar && Date.now() < anahtarOnbellek.bitis) return anahtarOnbellek.anahtarlar;
  const r = await fetch(ANAHTAR_URL);
  if (!r.ok) throw new Error('Google anahtarları alınamadı: ' + r.status);
  const v = await r.json();
  const yas = Number((/max-age=(\d+)/.exec(r.headers.get('Cache-Control') || '') || [])[1] || 3600);
  anahtarOnbellek = { bitis: Date.now() + Math.min(yas, 6 * 3600) * 1000, anahtarlar: v.keys || [] };
  return anahtarOnbellek.anahtarlar;
}

function b64urlYaz(u) {
  let s = '';
  for (const x of u) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64url(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const b = atob(s);
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}

async function jetonDogrula(jeton, env) {
  const proje = env.FIREBASE_PROJE;
  if (!proje) throw new Error('FIREBASE_PROJE tanımlı değil');
  const parca = jeton.split('.');
  if (parca.length !== 3) return null;
  let baslik, yuk;
  try {
    baslik = JSON.parse(new TextDecoder().decode(b64url(parca[0])));
    yuk = JSON.parse(new TextDecoder().decode(b64url(parca[1])));
  } catch { return null; }
  if (baslik.alg !== 'RS256' || !baslik.kid) return null;

  let jwk = (await googleAnahtarlari(false)).find((k) => k.kid === baslik.kid);
  if (!jwk) jwk = (await googleAnahtarlari(true)).find((k) => k.kid === baslik.kid);
  if (!jwk) return null;
  const anahtar = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const gecerli = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', anahtar, b64url(parca[2]),
    new TextEncoder().encode(parca[0] + '.' + parca[1]));
  if (!gecerli) return null;

  const simdi = Math.floor(Date.now() / 1000), pay = 60;
  if (yuk.aud !== proje || yuk.iss !== 'https://securetoken.google.com/' + proje) return null;
  if (!(yuk.exp > simdi - pay) || !(yuk.iat <= simdi + pay) || !(yuk.auth_time <= simdi + pay)) return null;
  if (typeof yuk.sub !== 'string' || !yuk.sub) return null;
  if (typeof yuk.email !== 'string' || yuk.email_verified !== true) return null;
  return { ...yuk, email: yuk.email.toLowerCase() };
}

// --------------------------------------------------------------- Yardımcı

function temizAd(ad) {
  return String(ad).normalize('NFC').replace(/[\u0000-\u001f\u007f/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, AD_UZUNLUK);
}
// İndirilen dosyanın adı: listedeki bir okumaya bağlıysa okumanın adı + dosyanın uzantısı
// ("Eğitimde Program Geliştirme – Özcan Demirel.pdf"), değilse yüklenen dosyanın adı.
function indirmeAdi(m, yedek) {
  const ad = cozAd(m.ad) || yedek;
  const kitap = cozAd(m.kitap);
  if (!kitap) return ad;
  const uzanti = (/\.[a-z0-9]{1,5}$/i.exec(ad) || [''])[0];
  const temiz = kitap.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
  return temiz ? temiz + uzanti.toLowerCase() : ad;
}

// İnen dosyanın adı dersin ve haftanın adını da taşır: "Kapsayıcı Eğitim - 3. hafta - Sunum.pdf".
// Sitede dosya yalnız kendi adıyla görünür (zaten dersin ve haftanın altında durur).
async function dersliAd(env, ders, m, kimlik) {
  const ad = indirmeAdi(m, kimlik);
  const dersAd = (await dersAdlari(env))[ders];
  if (!dersAd) return ad;
  const temiz = (s) => String(s).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const hafta = haftaOku(m.hafta);
  return [temiz(dersAd), hafta === NOT_BOLUMU ? NOT_BOLUMU_ADI : hafta ? hafta + '. hafta' : '', ad].filter(Boolean).join(' - ');
}
// Ders adları (kod → ad) yayında dist/ders-adlari.json olarak durur (build.mjs yazar);
// bir saat bellekte tutulur. Alınamazsa dosya yalnız kendi adıyla iner.
let dersAdlariBellek = null, dersAdlariAn = 0;
async function dersAdlari(env) {
  if (dersAdlariBellek && Date.now() - dersAdlariAn < 3600e3) return dersAdlariBellek;
  try {
    const r = env.ASSETS && (await env.ASSETS.fetch(new Request('https://derslik8.online/ders-adlari.json')));
    const v = r && r.ok ? await r.json() : null;
    if (v && typeof v === 'object') { dersAdlariBellek = v; dersAdlariAn = Date.now(); return v; }
  } catch {}
  return dersAdlariBellek || {};
}

function temizKitap(k) {
  const t = String(k || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 300);
  return t ? encodeURIComponent(t) : '';
}
function haftaOku(s) {
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 && (n <= EN_COK_HAFTA || n === NOT_BOLUMU) ? n : 0;
}
function cozAd(s) {
  if (!s) return '';
  try { return decodeURIComponent(s); } catch { return s; }
}
function rastgele(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return [...b].map((x) => (x % 36).toString(36)).join('');
}
