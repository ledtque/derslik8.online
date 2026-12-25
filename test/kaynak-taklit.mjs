// Ders kaynakları testleri için ortak taklitler: bellekte çalışan bir R2
// bucket'ı ve Google'ın securetoken anahtarlarını taklit eden, gerçekten
// RSA ile imzalanmış Firebase kimlik jetonları üreten yardımcılar.
// ------------------------------------------------------------ Taklit R2
export class SahteR2 {
  constructor() { this.n = new Map(); }
  nesne(key, v, govde) {
    const o = {
      key, size: v.veri.length, uploaded: v.tarih, httpEtag: '"' + v.etag + '"', etag: v.etag,
      httpMetadata: v.http, customMetadata: v.ozel,
    };
    if (govde) {
      o.range = govde.range;
      o.body = new Blob([govde.veri]).stream();
      o.text = async () => new TextDecoder().decode(govde.veri);
    }
    return o;
  }
  async put(key, body, ops = {}) {
    // R2 koşullu yazma: etagDoesNotMatch '*' → yalnız nesne yoksa
    if (ops.onlyIf && ops.onlyIf.etagDoesNotMatch === '*' && this.n.has(key)) return null;
    const veri = new Uint8Array(await new Response(body).arrayBuffer());
    const v = { veri, http: ops.httpMetadata || {}, ozel: ops.customMetadata || {}, tarih: new Date(), etag: 'e' + Math.random().toString(36).slice(2) };
    this.n.set(key, v);
    return this.nesne(key, v);
  }
  async head(key) { const v = this.n.get(key); return v ? this.nesne(key, v) : null; }
  async get(key, ops = {}) {
    const v = this.n.get(key);
    if (!v) return null;
    const h = ops.onlyIf instanceof Headers ? ops.onlyIf : null;
    if (h && h.get('If-None-Match') === '"' + v.etag + '"') return this.nesne(key, v);
    const r = ops.range instanceof Headers ? /^bytes=(\d+)-(\d*)$/.exec(ops.range.get('Range') || '') : null;
    if (r) {
      const bas = +r[1], son = r[2] ? +r[2] : v.veri.length - 1;
      return this.nesne(key, v, { veri: v.veri.slice(bas, son + 1), range: { offset: bas, length: son - bas + 1 } });
    }
    return this.nesne(key, v, { veri: v.veri, range: { offset: 0, length: v.veri.length } });
  }
  async delete(key) { for (const k of [].concat(key)) this.n.delete(k); }
  async list({ prefix = '', cursor, limit = 1000 } = {}) {
    const hepsi = [...this.n.keys()].filter((k) => k.startsWith(prefix)).sort();
    const bas = cursor ? +cursor : 0;
    const parca = hepsi.slice(bas, bas + limit);
    const truncated = bas + limit < hepsi.length;
    return { objects: parca.map((k) => this.nesne(k, this.n.get(k))), truncated, cursor: truncated ? String(bas + limit) : undefined };
  }
}

// --------------------------------------------- Taklit Google anahtarları
export const PROJE = 'derslik8-online';
const cift = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
export const yabanci = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const acik = await crypto.subtle.exportKey('jwk', cift.publicKey);
export const sayac = { anahtarIstegi: 0 };
// Google anahtar adresine giden istekleri yanıtlar; gerisini önceki fetch'e bırakır
const oncekiFetch = globalThis.fetch;
globalThis.fetch = async (url, ...geri) => {
  if (String(url).includes('securetoken@system.gserviceaccount.com')) {
    sayac.anahtarIstegi++;
    return new Response(JSON.stringify({ keys: [{ ...acik, kid: 'k1', alg: 'RS256', use: 'sig' }] }),
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } });
  }
  // YouTube oEmbed taklidi: "yokyokyokyo" bulunamaz, "agagagagaga" yanıt vermez
  if (String(url).startsWith('https://www.youtube.com/oembed')) {
    const v = decodeURIComponent(String(url)).split('v=')[1];
    if (v === 'yokyokyokyo') return new Response('Not Found', { status: 404 });
    if (v === 'agagagagaga') throw new Error('ağ yok');
    return new Response(JSON.stringify({ title: 'Etkin Dinleme 2.0 <b>' }));
  }
  return oncekiFetch(url, ...geri);
};

export const b64 = (b) => Buffer.from(b).toString('base64url');
export async function jeton(eposta, { ozel = cift.privateKey, kid = 'k1', ...ek } = {}) {
  const simdi = Math.floor(Date.now() / 1000);
  const y = { iss: 'https://securetoken.google.com/' + PROJE, aud: PROJE, auth_time: simdi - 10, iat: simdi - 10, exp: simdi + 3600, sub: 'u-' + eposta, email: eposta, email_verified: true, ...ek };
  const g = b64(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })) + '.' + b64(JSON.stringify(y));
  const imza = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', ozel, new TextEncoder().encode(g));
  return g + '.' + b64(imza);
}

