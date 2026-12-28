// Eş Durumu yönetim paneli.
//   Bugün    → bekleyen işler ve önemli sayılar
//   İncele   → başvurular, şikâyetler, yeni fotoğraflar, kurum önerileri
//   Üyeler   → liste ve üye sayfası
//   Ayarlar  → açılış, test üyeleri, güvenlik
// Kullanıcı verisi hiçbir yerde innerHTML ile basılmaz (yalnızca textContent).

// İnternetteki sürüm: şifre yalnızca şifreli bağlantıda yazılsın, sayfa başka bir sitenin içine gömülemesin
const yerel = ['localhost', '127.0.0.1'].includes(location.hostname);
if (!yerel && location.protocol !== 'https:') {
  location.replace(location.href.replace(/^http:/, 'https:'));
  throw new Error('https sürümüne geçiliyor');
}
if (window.top !== window.self) {
  document.body.replaceChildren();
  throw new Error('Panel başka bir sayfanın içinde açılamaz.');
}

const { url, anahtar } = window.AYARLAR;
const sb = window.supabase.createClient(url, anahtar, {
  auth: { persistSession: true, storageKey: 'ask-yonetim-oturum' },
});

// ---------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------
const $ = (id) => document.getElementById(id);

/** Küçük DOM yardımcısı: el('div', { class: 'x', onclick }, 'metin', çocuk) */
function el(tag, ozellik = {}, ...cocuklar) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(ozellik)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of cocuklar.flat()) {
    if (c == null || c === false || c === '') continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

const sayi = (n) => Number(n).toLocaleString('tr-TR');
const yuzde = (x) => `%${Math.round(Number(x) * 100)}`;
const tarih = (t) => (t ? new Date(t).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const kisaTarih = (t) => new Date(t).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
const gunTarihi = (t) => (t ? t.split('-').reverse().join('.') : '—');
const telefon = (p) => (p ? `+${String(p).replace(/^\+/, '')}` : '—');
const adres = (u) => u.eposta || telefon(u.telefon);

function neZaman(t) {
  const dk = Math.floor((Date.now() - new Date(t)) / 60000);
  if (dk < 1) return 'az önce';
  if (dk < 60) return `${dk} dk önce`;
  if (dk < 60 * 24) return `${Math.floor(dk / 60)} saat önce`;
  if (dk < 60 * 24 * 7) return `${Math.floor(dk / 1440)} gün önce`;
  return kisaTarih(t);
}
function yasi(dogum) {
  if (!dogum) return null;
  const [y, a, g] = dogum.split('-').map(Number);
  const b = new Date();
  return b.getFullYear() - y - (b.getMonth() + 1 < a || (b.getMonth() + 1 === a && b.getDate() < g) ? 1 : 0);
}

const CINSIYET_ADI = { kadin: 'Kadın', erkek: 'Erkek' };
const TIP_ADI = { memur: 'Kamu çalışanı', davetli: 'Davetli' };
const ARAYIS_ADI = { ciddi_iliski: 'Ciddi ilişki', evlilik: 'Evlilik', arkadaslik: 'Arkadaşlık' };
const DURUM_ADI = { onayli: 'Onaylı', inceleme: 'Onay bekliyor', eksik: 'Başvurmadı', ret: 'Reddedildi', banli: 'Banlı' };
const GRUP_ADI = { test: 'Test üyesi', demo: 'Demo hesap' };
const TUR_ADI = { hizmet_dokumu: 'Hizmet dökümü', kimlik: 'Kimlik', selfie: 'Selfie' };
const YONTEM_ADI = { barkod: 'Belge barkodu', posta: 'Kurum postası' };
const paketAdi = (urun) => {
  const x = (urun ?? '').toLowerCase();
  if (/hafta|week/.test(x)) return 'Haftalık';
  if (/yil|year|annual/.test(x)) return 'Yıllık';
  if (/aylik|month/.test(x)) return 'Aylık';
  return urun || 'Paketi bilinmiyor';
};

let bildiriZaman;
function bildir(metin, kotu = false) {
  const b = $('bildiri');
  clearTimeout(bildiriZaman);
  b.textContent = metin;
  b.className = kotu ? 'kotu' : '';
  b.hidden = !metin;
  if (!kotu) bildiriZaman = setTimeout(() => (b.hidden = true), 5000);
}
$('bildiri').addEventListener('click', () => ($('bildiri').hidden = true)); // dokununca kapanır

/** Sunucu işlevi: hata olursa açık bir metinle fırlatır */
async function cagir(islev, veri) {
  const { data, error } = await sb.rpc(islev, veri);
  if (error) throw new Error(error.message);
  return data;
}

/** Düğmeyi iş bitene kadar kilitler, hatayı ekranda gösterir */
const is = (yap) => async (e) => {
  const d = e.currentTarget;
  d.disabled = true;
  try {
    await yap(d);
  } catch (h) {
    bildir(h.message, true);
  } finally {
    d.disabled = false;
  }
};

/**
 * Soru penceresi. Vazgeçilirse null, onaylanırsa alanların değerleri döner.
 * alanlar: DOM parçaları (name özellikli girişler)
 */
function sor({ baslik, metin, alanlar = [], onay, vazgec = 'Vazgeç', kontrol }) {
  return new Promise((bitti) => {
    const hata = el('p', { class: 'hata', role: 'alert' });
    let sonuc = null;
    const form = el('form', {
      method: 'dialog',
      onsubmit: (e) => {
        e.preventDefault();
        const degerler = Object.fromEntries(new FormData(form));
        const sorun = kontrol?.(degerler);
        if (sorun) return (hata.textContent = sorun);
        sonuc = degerler;
        d.close();
      },
    },
      el('h2', {}, baslik), metin ? el('p', {}, metin) : null, alanlar, hata,
      el('div', { class: 'pencere-alt' },
        el('button', { type: 'button', class: 'dugme', onclick: () => d.close() }, vazgec),
        el('button', { type: 'submit', class: 'dugme ana' }, onay)));
    const d = el('dialog', { onclose: () => { d.remove(); bitti(sonuc); } }, form);
    document.body.append(d);
    d.showModal();
  });
}

function resmiBuyut(src, alt) {
  const d = el('dialog', { class: 'resim', onclick: () => d.close(), onclose: () => d.remove() }, el('img', { src, alt }));
  document.body.append(d);
  d.showModal();
}

/** Dosyaların 5 dakikalık bağlantıları */
async function baglantilar(kova, yollar) {
  if (!yollar.length) return [];
  const { data, error } = await sb.storage.from(kova).createSignedUrls(yollar, 300);
  if (error) throw new Error('Dosyalar açılamadı: ' + error.message);
  return data.map((x) => x.signedUrl);
}
async function dosyaSil(kova, yollar) {
  for (let i = 0; i < yollar.length; i += 100) {
    const { error } = await sb.storage.from(kova).remove(yollar.slice(i, i + 100));
    if (error) throw new Error('Dosyalar silinemedi: ' + error.message);
  }
}
const resim = (src, alt) => src
  ? el('button', { type: 'button', class: 'buyut', 'aria-label': `${alt}, büyüt`, onclick: () => resmiBuyut(src, alt) }, el('img', { src, alt, loading: 'lazy' }))
  : el('div', { class: 'yok' }, 'Dosya bulunamadı');

/** Kutu ekrana girince bir kez çalışır: uzun listede bütün dosyalar baştan yüklenmez */
function gorununce(kutu, yap) {
  const g = new IntersectionObserver((k) => {
    if (!k.some((x) => x.isIntersecting)) return;
    g.disconnect();
    yap();
  }, { rootMargin: '300px' });
  g.observe(kutu);
  return kutu;
}

const bilgi = (ciftler) => el('dl', { class: 'bilgi' }, ciftler.filter(Boolean).flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)]));
const bos = (baslik, metin) => el('div', { class: 'kart bos' }, el('strong', {}, baslik), metin);
const basliklar = (ad, alt, sag) => el('header', { class: 'baslik' }, el('div', {}, el('h1', {}, ad), alt ? el('p', { class: 'soluk' }, alt) : null), sag);
const yenileDugmesi = () => el('button', { class: 'dugme yazi', onclick: is(async () => { await yukle(); await ciz(); }) }, 'Yenile');

// ---------------------------------------------------------------------
// Oturum
// ---------------------------------------------------------------------
async function oturumuKontrolEt() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return goster('giris');

  // İki adımlı giriş kuruluysa önce kod istenir
  const { data: seviye } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (seviye?.nextLevel === 'aal2' && seviye.currentLevel !== 'aal2') {
    goster('kod-ekrani');
    $('kod').focus();
    return;
  }

  const { data: yonetici, error } = await sb.rpc('yonetici_mi');
  if (error) {
    $('giris-hata').textContent = 'Bağlantı kurulamadı. İnternetini kontrol edip sayfayı yenile.';
    return goster('giris');
  }
  if (!yonetici) {
    await sb.auth.signOut();
    $('giris-hata').textContent = 'Bu hesap yönetici değil.';
    return goster('giris');
  }
  goster('panel');
  try {
    await yukle();
  } catch (h) {
    bildir(h.message, true);
  }
  ciz();
}

function goster(ekran) {
  for (const x of ['giris', 'kod-ekrani', 'panel']) $(x).hidden = x !== ekran;
}

$('giris-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('giris-hata').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: $('giris-eposta').value.trim(), password: $('giris-sifre').value });
  $('giris-sifre').value = '';
  if (error) {
    $('giris-hata').textContent = error.status === 400 ? 'E-posta ya da şifre hatalı.' : 'Giriş yapılamadı: ' + error.message;
    return;
  }
  oturumuKontrolEt();
});

$('kod-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('kod-hata').textContent = '';
  const { data } = await sb.auth.mfa.listFactors();
  const { error } = data?.totp?.[0]
    ? await sb.auth.mfa.challengeAndVerify({ factorId: data.totp[0].id, code: $('kod').value.replace(/\s/g, '') })
    : { error: true };
  $('kod').value = '';
  if (error) {
    $('kod-hata').textContent = 'Kod kabul edilmedi. Uygulamadaki yeni kodu dene.';
    return;
  }
  oturumuKontrolEt();
});

async function cikis() {
  await sb.auth.signOut();
  location.hash = '';
  location.reload(); // ekranda üye bilgisi kalmasın
}
$('kod-vazgec').addEventListener('click', cikis);

// ---------------------------------------------------------------------
// Veri: bekleyen işler ve özet
// ---------------------------------------------------------------------
let veri = null;
let sonYukleme = 0;

async function yukle() {
  const [basvurular, sikayetler, fotograflar, kurumlar, ozet, acilis] = await Promise.all([
    cagir('yonetim_basvurular'), cagir('yonetim_sikayetler'), cagir('yonetim_yeni_fotograflar'),
    cagir('yonetim_kurum_onerileri'), cagir('yonetim_ozet'), cagir('yonetim_acilis'),
  ]).catch((h) => {
    throw new Error('Bilgiler yüklenemedi: ' + h.message);
  });
  veri = { basvurular, sikayetler, fotograflar, kurumlar, ozet, acilis };
  sonYukleme = Date.now();
  const n = basvurular.length + sikayetler.length + fotograflar.length + kurumlar.length;
  $('is-sayisi').textContent = n > 99 ? '99+' : n;
  $('is-sayisi').hidden = !n;
}

// Panele geri dönünce (özellikle telefonda) sayılar eski kalmasın
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !veri || Date.now() - sonYukleme < 60000) return;
  try {
    await yukle();
    if (yol()[0] === 'bugun' && !document.querySelector('dialog')) ciz();
  } catch { /* bağlantı yoksa eski sayılar kalır */ }
});

// ---------------------------------------------------------------------
// Ekranlar arası geçiş: adres çubuğundaki #/bölüm/alt. Tarayıcının geri düğmesi çalışır.
// ---------------------------------------------------------------------
const yol = () => (location.hash.replace(/^#\/?/, '') || 'bugun').split('/');
let cizim = 0;

async function ciz() {
  if ($('panel').hidden) return;
  const sira = ++cizim;
  const [bolum, alt] = yol();
  const EKRAN = { bugun: bugunEkrani, incele: inceleEkrani, uyeler: uyelerEkrani, uye: uyeEkrani, ayarlar: ayarlarEkrani };
  const secili = EKRAN[bolum] ? bolum : 'bugun';
  document.querySelectorAll('.menu a').forEach((a) => {
    if (a.dataset.bolum === (secili === 'uye' ? 'uyeler' : secili)) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  let ekran;
  try {
    if (!veri) await yukle();
    ekran = await EKRAN[secili](alt);
  } catch (h) {
    ekran = el('div', { class: 'ekran' }, bos('Bu ekran açılamadı', h.message), yenileDugmesi());
  }
  if (sira !== cizim) return; // bu arada başka ekrana geçildi
  $('icerik').replaceChildren(ekran);
  if (secili === 'uyeler') scrollTo(0, uyeListesi.kaydirma);
}
addEventListener('hashchange', async () => {
  $('bildiri').hidden = true;
  await ciz();
  if (yol()[0] !== 'uyeler') scrollTo(0, 0);
  $('icerik').focus({ preventScroll: true });
});
/** Bir işlemden sonra sayıları ve ekranı tazeler */
async function tazele(metin) {
  await yukle();
  await ciz();
  if (metin) bildir(metin);
}

const secici = (ad, secenekler) => el('nav', { class: 'secici', 'aria-label': ad }, secenekler.map((s) =>
  el('a', { href: s.adres, 'aria-current': s.secili ? 'page' : null }, s.ad, s.n != null ? el('span', { class: s.n && s.dikkat ? 'dikkat' : null }, sayi(s.n)) : null)));

// ---------------------------------------------------------------------
// Bugün
// ---------------------------------------------------------------------
function bugunEkrani() {
  const o = veri.ozet;
  const a = veri.acilis;
  const enEski = (l, alan) => l.reduce((x, y) => (!x || y[alan] < x ? y[alan] : x), null);
  const isler = [
    { n: veri.sikayetler.length, ad: 'şikâyet', alt: 'incele/sikayetler', t: enEski(veri.sikayetler, 'tarih'), ne: 'Oku, gerekirse banla' },
    { n: veri.basvurular.length, ad: 'başvuru', alt: 'incele/basvurular', t: enEski(veri.basvurular, 'ilk_tarih'), ne: 'Onayla ya da reddet' },
    { n: veri.fotograflar.length, ad: 'üyenin yeni fotoğrafı', alt: 'incele/fotograflar', ne: 'Uygun mu, bak' },
    { n: veri.kurumlar.length, ad: 'kurum önerisi', alt: 'incele/kurumlar', t: enEski(veri.kurumlar, 'eklenme'), ne: 'Listeye ekle ya da reddet' },
  ].filter((x) => x.n);

  const fark = o.hafta - o.onceki_hafta;
  const paketler = {};
  for (const [urun, n] of Object.entries(o.paketler)) paketler[paketAdi(urun)] = (paketler[paketAdi(urun)] ?? 0) + n;
  const uyeSatir = (ad, n, s) => el('a', { href: '#/uyeler', onclick: () => suzgeciKur(s) }, el('span', {}, ad), el('b', {}, sayi(n)));

  return el('div', { class: 'ekran' },
    basliklar('Bugün', new Date().toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' }), yenileDugmesi()),

    isler.length
      ? el('section', { class: 'kart isler', 'aria-label': 'Bekleyen işler' }, isler.map((x) =>
          el('a', { class: 'is', href: `#/${x.alt}` }, el('b', {}, sayi(x.n)),
            el('span', {}, el('strong', {}, `${x.ad} bekliyor`), el('span', { class: 'soluk kucuk' }, x.t ? `${x.ne}. En eskisi ${neZaman(x.t)}.` : `${x.ne}.`)),
            el('span', { class: 'ok', 'aria-hidden': 'true' }, '›'))))
      : bos('Bekleyen iş yok', 'Yeni başvuru, şikâyet ya da fotoğraf gelince burada görünür.'),

    el('div', { class: 'izgara' },
      el('section', { class: 'kart' },
        el('h2', {}, 'Üyeler'),
        el('div', { class: 'buyuk-sira' }, el('span', { class: 'buyuk' }, sayi(o.toplam)),
          el('span', { class: 'soluk' }, `Bu hafta ${sayi(o.hafta)} yeni kayıt${o.onceki_hafta || o.hafta ? `, geçen haftadan ${fark === 0 ? 'farkı yok' : `${sayi(Math.abs(fark))} ${fark > 0 ? 'fazla' : 'az'}`}` : ''}`)),
        el('div', { class: 'satirlar' },
          uyeSatir('Onaylı', o.onayli, { durum: 'onayli' }),
          uyeSatir('Kaydoldu, başvurmadı', o.eksik, { durum: 'eksik' }),
          o.ret ? uyeSatir('Reddedildi', o.ret, { durum: 'ret' }) : null,
          o.banli ? uyeSatir('Banlı', o.banli, { durum: 'banli' }) : null,
          uyeSatir('Onaylı kadın', o.kadin, { durum: 'onayli', cinsiyet: 'kadin' }),
          uyeSatir('Onaylı erkek', o.erkek, { durum: 'onayli', cinsiyet: 'erkek' }),
          uyeSatir('Davetle gelen, onaylı', o.davetli, { durum: 'onayli', tip: 'davetli' }))),

      el('section', { class: 'kart' },
        el('h2', {}, 'Plus'),
        el('div', { class: 'buyuk-sira' }, el('span', { class: 'buyuk' }, sayi(o.abone)),
          el('span', { class: 'soluk' }, o.onayli ? `abone, onaylı üyelere oranı ${yuzde(o.abone / o.onayli)}` : 'abone')),
        el('div', { class: 'satirlar' },
          ['Haftalık', 'Aylık', 'Yıllık', ...Object.keys(paketler).filter((x) => !['Haftalık', 'Aylık', 'Yıllık'].includes(x))].map((p) =>
            el('div', {}, el('span', {}, p), el('b', {}, sayi(paketler[p] ?? 0)))),
          uyeSatir('Aboneliği bitti', o.abonelik_bitti, { plus: 'bitti' }),
          uyeSatir('Ücretsiz Plus günü olan', o.ucretsiz_plus, { plus: 'gun' }))),

      el('section', { class: 'kart' }, el('div', { class: 'kart-ust' }, el('h2', {}, 'Yeni kayıtlar, son 30 gün'),
        el('span', { class: 'soluk' }, `${sayi(o.gunler.reduce((t, g) => t + g.n, 0))} kayıt`)), kayitGrafigi(o.gunler)),

      el('section', { class: 'kart' },
        el('div', { class: 'kart-ust' }, el('h2', {}, 'Açılış'), el('a', { class: 'soluk', href: '#/ayarlar/acilis' }, 'Ayarla')),
        a.eslesmeler_acik
          ? el('p', {}, `Eşleşmeler ${tarih(a.acilis_tarihi)} tarihinden beri açık.`)
          : [olcu('Doğrulanmış üye', `${sayi(a.dogrulanmis)} / ${sayi(a.hedef_uye)}`, a.dogrulanmis / a.hedef_uye),
             olcu('Kadın oranı', `${yuzde(a.kadin_orani)}, hedef en az ${yuzde(a.hedef_kadin_orani)}`, a.hedef_kadin_orani > 0 ? a.kadin_orani / a.hedef_kadin_orani : 1)])),

    el('p', { class: 'soluk kucuk' }, `Bu sayılar yalnızca gerçek üyelerin. Ayrıca ${sayi(o.test)} test üyesi ve ${sayi(o.demo)} demo hesap var.`));
}

function olcu(ad, deger, oran) {
  const dolu = el('i');
  dolu.style.width = `${Math.max(0, Math.min(1, oran)) * 100}%`;
  return el('div', { class: 'olcu' }, el('div', {}, el('span', {}, ad), el('strong', {}, deger)), el('div', { class: 'cubuk', 'aria-hidden': 'true' }, dolu));
}

function kayitGrafigi(gunler) {
  const enCok = Math.max(1, ...gunler.map((g) => g.n));
  const ipucu = el('div', { class: 'ipucu', hidden: true });
  const goster = (e, metin) => {
    const s = e.currentTarget;
    ipucu.textContent = metin;
    ipucu.hidden = false;
    const yari = ipucu.offsetWidth / 2;
    ipucu.style.left = `${Math.min(Math.max(s.offsetLeft + s.offsetWidth / 2, yari), s.parentElement.offsetWidth - yari)}px`;
  };
  const gizle = () => (ipucu.hidden = true);
  const gunAdi = (g) => new Date(`${g}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
  return el('div', { class: 'grafik' }, ipucu,
    el('div', { class: 'sutunlar', onmouseleave: gizle }, gunler.map((g) => {
      const metin = `${gunAdi(g.gun)}: ${g.n} kayıt`;
      const sutun = el('i');
      sutun.style.height = g.n ? `${Math.max(4, (g.n / enCok) * 100)}%` : '0';
      const ac = (e) => goster(e, metin);
      return el('button', { type: 'button', 'aria-label': metin, onmouseenter: ac, onfocus: ac, onclick: ac, onblur: gizle }, sutun);
    })),
    el('div', { class: 'eksen' }, el('span', {}, gunAdi(gunler[0].gun)), el('span', {}, `en çok ${sayi(Math.max(...gunler.map((g) => g.n)))} / gün`), el('span', {}, 'bugün')));
}

// ---------------------------------------------------------------------
// İncele
// ---------------------------------------------------------------------
function inceleEkrani(alt) {
  const TUR = {
    basvurular: ['Başvurular', basvuruKarti, 'Bekleyen başvuru yok', 'Biri doğrulama gönderince burada görünür.'],
    sikayetler: ['Şikâyetler', sikayetKarti, 'Açık şikâyet yok', 'Üyeler birini şikâyet edince burada görünür.'],
    fotograflar: ['Yeni fotoğraflar', fotoKarti, 'İncelenecek fotoğraf yok', 'Onaylı üyelerin sonradan eklediği fotoğraflar burada görünür.'],
    kurumlar: ['Kurum önerileri', kurumKarti, 'Bekleyen kurum önerisi yok', 'Üyelerin listede bulamayıp eklediği kurumlar burada görünür.'],
  };
  const secili = TUR[alt] ? alt : Object.keys(TUR).find((x) => veri[x].length) ?? 'basvurular';
  const [, kart, bosBaslik, bosMetin] = TUR[secili];
  return el('div', { class: 'ekran' },
    basliklar('İncele', null, yenileDugmesi()),
    secici('İnceleme türü', Object.entries(TUR).map(([k, [ad]]) => ({ ad, adres: `#/incele/${k}`, secili: k === secili, n: veri[k].length, dikkat: true }))),
    veri[secili].length ? veri[secili].map(kart) : bos(bosBaslik, bosMetin));
}

const inceleUst = (ad, sag, id) => el('div', { class: 'incelenen-ust' },
  id ? el('a', { href: `#/uye/${id}` }, el('strong', {}, ad)) : el('strong', {}, ad), el('span', { class: 'soluk kucuk' }, sag));

// --- Başvurular
function basvuruKarti(b) {
  const belgeler = b.belgeler.filter((x) => x.dosya_yolu || x.deger);
  // Eksik profil onaylanamaz: bilgiler belgeyle karşılaştırılamaz (sunucu da reddeder)
  const eksik = [!b.ad && 'ad', !b.dogum_tarihi && 'doğum tarihi', !b.cinsiyet && 'cinsiyet', !b.fotograflar.length && 'fotoğraf'].filter(Boolean);
  const tekrar = belgeler.some((x) => x.tekrar);
  const fotolar = el('div', { class: 'fotolar' }, el('p', { class: 'soluk' }, 'Fotoğraflar yükleniyor…'));
  gorununce(fotolar, () => basvuruDosyalari(b, fotolar));

  return el('article', { class: 'kart incelenen' },
    inceleUst(b.ad || 'Adını yazmamış', `${TIP_ADI[b.uye_tipi] ?? 'Üye'} · ${neZaman(b.ilk_tarih)}`, b.id),
    b.benzer > 0 ? el('p', { class: 'uyari' }, `Aynı ad ve doğum tarihiyle ${b.benzer} hesap daha var. Aynı kişi ikinci hesap açıyor olabilir.`) : null,
    tekrar ? el('p', { class: 'uyari' }, 'Bu barkod ya da kurum postası daha önce kullanılmış, onaylanamaz. Başvurana nedenini yazma; yoksa başka birinin üye olduğunu öğrenir.') : null,
    el('div', { class: 'iki' }, fotolar, bilgi([
      ['Doğum tarihi', b.dogum_tarihi ? `${gunTarihi(b.dogum_tarihi)} (${yasi(b.dogum_tarihi)} yaşında)` : '—'],
      ['Cinsiyet', CINSIYET_ADI[b.cinsiyet] ?? '—'], ['Kurum', b.kurum ?? '—'], ['Meslek grubu', b.meslek_grubu ?? '—'],
      ['İl', b.il ?? '—'], ['E-posta', adres(b)],
    ])),
    belgeler.filter((x) => x.deger).map(kanitKutusu),
    eksik.length ? el('p', { class: 'soluk' }, `Üye profilini tamamlayınca onaylayabilirsin. Eksik: ${eksik.join(', ')}.`) : null,
    el('div', { class: 'karar' },
      el('button', { class: 'dugme ana', disabled: eksik.length > 0 || tekrar, onclick: is(() => basvuruKarari(b, true)) }, 'Onayla'),
      el('button', { class: 'dugme', onclick: is(() => basvuruKarari(b, false)) }, 'Reddet')));
}

async function basvuruDosyalari(b, kap) {
  try {
    const belgeler = b.belgeler.filter((x) => x.dosya_yolu);
    const [bel, fot] = await Promise.all([baglantilar('belgeler', belgeler.map((x) => x.dosya_yolu)), baglantilar('fotograflar', b.fotograflar)]);
    const parcalar = belgeler.map((x, i) => {
      const dosya = x.dosya_yolu.toLowerCase();
      const ad = TUR_ADI[x.tur];
      return el('figure', { class: dosya.endsWith('.pdf') ? 'pdf' : null },
        !bel[i] ? resim(null, ad)
          : dosya.endsWith('.pdf') ? el('iframe', { src: bel[i], title: ad })
            : /\.(mp4|mov)$/.test(dosya) ? el('video', { src: bel[i], controls: true, playsinline: true }) : resim(bel[i], ad),
        el('figcaption', {}, ad));
    });
    parcalar.push(...fot.map((s, i) => el('figure', {}, resim(s, `Profil fotoğrafı ${i + 1}`), el('figcaption', {}, 'Profil fotoğrafı'))));
    kap.replaceChildren(...(parcalar.length ? parcalar : [el('p', { class: 'soluk' }, 'Henüz profil fotoğrafı yok.')]));
  } catch (h) {
    kap.replaceChildren(el('p', { class: 'hata' }, h.message));
  }
}

/** Barkod ya da kurum postası: neyin nasıl kontrol edileceği adım adım yazar */
function kanitKutusu(x) {
  const satir = (ad, deger) => {
    const d = el('button', { class: 'dugme', onclick: is(async () => {
      await navigator.clipboard.writeText(deger);
      d.textContent = 'Kopyalandı';
      setTimeout(() => (d.textContent = 'Kopyala'), 2000);
    }) }, 'Kopyala');
    return el('div', { class: 'kanit-satir' }, el('div', {}, el('span', { class: 'soluk kucuk' }, ad), el('strong', {}, deger)), d);
  };
  const adimlar = x.yontem === 'barkod'
    ? [
        ['Barkodu ', el('a', { href: 'https://www.turkiye.gov.tr/belge-dogrulama', target: '_blank', rel: 'noopener noreferrer' }, 'e-Devlet doğrulama'),
          ' ya da belgenin altında yazan SGK sayfasında aç. SGK sayfası T.C. kimlik no sormaz.'],
        ['Belgedeki ad, yukarıdaki adla aynı mı?'],
        ['"4/1-c" başlığının altında "Aktif Çalışan Sigortalı" yazıyor mu? Yalnızca 4/1-a varsa onaylama: kamu işçisi ya da sözleşmeli olabilir, belge bunu ayırmaz. Sözleşmeliyse kurum postasıyla başvurabilir.'],
        ['Belge tarihi son birkaç gün mü?'],
        ['Belgeyi indirme, ekran görüntüsü alma.'],
      ]
    : [
        ['Posta kutusunda bu adresten gelen ve konusunda yukarıdaki kod olan iletiyi bul.'],
        ['Gönderen adres harfi harfine aynı mı? İleti ayrıntısında "imzalayan" ya da "gönderen sunucu" kurumun alan adı olmalı; değilse adres taklit edilmiş olabilir.'],
        ['Adresteki ad, yukarıdaki adla uyuşuyor mu?'],
        ['Vakıf üniversitesi, belediye şirketi ya da öğrenci adresi mi? Öyleyse onaylama.'],
        ['Karardan sonra iletiyi posta kutusundan ve çöp kutusundan sil.'],
      ];
  return el('div', { class: 'kanit' },
    satir(YONTEM_ADI[x.yontem], x.deger), x.kod ? satir('Beklenen kod', x.kod) : null, el('ol', {}, adimlar.map((a) => el('li', {}, a))));
}

async function basvuruKarari(b, onay) {
  const ad = b.ad || 'Bu başvuru';
  const evet = await sor({
    baslik: onay ? `${ad} onaylansın mı?` : `${ad} reddedilsin mi?`,
    metin: onay ? 'Doğrulama bilgileri kalıcı olarak silinir ve üyelik başlar.' : 'Doğrulama bilgileri kalıcı olarak silinir. Kişi yeniden başvurabilir.',
    onay: onay ? 'Onayla' : 'Reddet',
  });
  if (!evet) return;
  // Önce dosyalar silinir; silinemezse karar verilmez
  await dosyaSil('belgeler', b.belgeler.map((x) => x.dosya_yolu).filter(Boolean));
  const s = await cagir('yonetim_karar', { kisi: b.id, onay });
  await tazele(`${ad} ${onay ? 'onaylandı' : 'reddedildi'}.${s?.eslesmeler_acildi ? ' Açılış koşulu sağlandı: eşleşmeler herkes için açıldı!' : ''}`);
}

// --- Şikâyetler
function sikayetKarti(s) {
  const eden = s.sikayet_eden;
  const edilen = s.sikayet_edilen;
  const sohbet = el('div', {});
  const kim = (x) => (x.silindi ? `${x.ad ?? 'Üye'} (hesabını sildi)` : el('a', { href: `#/uye/${x.id}` }, x.ad ?? 'Adsız üye'));
  const durum = async (yeni, metin) => {
    await cagir('yonetim_sikayet_durumu', { sikayet: s.id, yeni });
    await tazele(metin);
  };
  return el('article', { class: 'kart incelenen' },
    inceleUst(s.sebep, `${s.durum === 'inceleniyor' ? 'İnceliyorsun · ' : ''}${neZaman(s.tarih)}`),
    s.aciklama ? el('p', { class: 'alinti' }, s.aciklama) : null,
    bilgi([
      ['Şikâyet edilen', el('span', {}, kim(edilen), edilen.banli ? ' (banlı)' : '', edilen.sikayet_sayisi > 1 ? `, hakkında toplam ${edilen.sikayet_sayisi} şikâyet var` : '')],
      ['Şikâyet eden', kim(eden)],
    ]),
    sohbet,
    el('div', { class: 'karar' },
      !eden.silindi && !edilen.silindi ? el('button', { class: 'dugme ana', onclick: is(() => sohbetiAc(s, sohbet)) }, 'Sohbeti oku') : null,
      !edilen.banli ? el('button', { class: 'dugme', onclick: is(() => banla(edilen, s)) }, 'Banla') : null,
      s.durum !== 'inceleniyor' ? el('button', { class: 'dugme', onclick: is(() => durum('inceleniyor', 'Şikâyet incelemeye alındı.')) }, 'İncelemeye al') : null,
      el('button', { class: 'dugme', onclick: is(async () => {
        if (await sor({ baslik: 'Şikâyet kapatılsın mı?', metin: 'Listeden kalkar. Kapattıktan sonra sohbeti okuyamazsın.', onay: 'Kapat' })) await durum('kapandi', 'Şikâyet kapatıldı.');
      }) }, 'Şikâyeti kapat')));
}

async function sohbetiAc(s, kap) {
  if (!await sor({ baslik: 'Sohbeti okumak istiyor musun?', metin: 'Yalnızca bu şikâyeti incelemek için açılır ve açtığın kayda geçer.', onay: 'Sohbeti aç' })) return;
  const data = await cagir('yonetim_sikayet_sohbeti', { sikayet: s.id });
  kap.replaceChildren(!data?.length
    ? el('p', { class: 'soluk' }, data ? 'Eşleşmişler ama hiç mesaj yok.' : 'Bu iki kişi eşleşmemiş, sohbetleri yok.')
    : el('div', { class: 'sohbet', tabindex: 0 }, data.map((m) => el('div', { class: `balon${m.eden ? '' : ' edilen'}` },
        el('span', { class: 'soluk kucuk' }, m.eden ? `${s.sikayet_eden.ad ?? '—'} (şikâyet eden)` : `${s.sikayet_edilen.ad ?? '—'} (şikâyet edilen)`),
        el('p', {}, m.metin),
        (m.onceki ?? []).map((o) => el('p', { class: 'soluk kucuk' }, `Düzenlemeden önce: ${o}`)),
        el('span', { class: 'soluk kucuk' }, tarih(m.tarih))))));
}

const BAN_SEBEPLERI = ['Sahte profil', 'Uygunsuz fotoğraf', 'Rahatsız edici mesaj', 'Para isteme ya da dolandırıcılık', '18 yaşından küçük', 'Diğer'];

/** Banlar; şikâyetten geldiyse şikâyeti de kapatır */
async function banla(kisi, sikayet) {
  const ad = kisi.ad ?? 'Bu üye';
  const c = await sor({
    baslik: `${ad} banlansın mı?`,
    metin: `${kisi.silindi ? 'Hesabını silmiş; aynı adresle yeniden üye olamaz.' : 'Kimseye görünmez, beğenemez ve mesaj atamaz. Banı sonra kaldırabilirsin.'}${
      kisi.grup === 'demo' ? '\n\nDikkat: bu demo hesabı mağaza incelemesi kullanıyor. Banlarsan uygulama reddedilebilir.' : ''}`,
    alanlar: [
      el('fieldset', { class: 'secenekler' }, el('legend', {}, 'Sebep (yalnızca yönetim görür)'),
        BAN_SEBEPLERI.map((x) => el('label', {}, el('input', { type: 'radio', name: 'sebep', value: x }), x))),
      el('label', {}, 'Not (isteğe bağlı)', el('input', { name: 'not', maxlength: 200, autocomplete: 'off' })),
    ],
    onay: 'Banla',
    kontrol: (v) => (!v.sebep ? 'Bir sebep seç.' : v.sebep === 'Diğer' && !v.not.trim() ? 'Sebebi nota yaz.' : null),
  });
  if (!c) return;
  const sebep = c.not.trim() ? `${c.sebep}: ${c.not.trim()}` : c.sebep;
  if (kisi.silindi) await cagir('yonetim_silinen_banla', { sikayet: sikayet.id, sebep });
  else await cagir('yonetim_ban', { kisi: kisi.id, sebep });
  if (sikayet) await cagir('yonetim_sikayet_durumu', { sikayet: sikayet.id, yeni: 'kapandi' });
  await tazele(`${ad} banlandı${sikayet ? ', şikâyet kapatıldı' : ''}.`);
}

// --- Yeni fotoğraflar
function fotoKarti(u) {
  const kap = el('div', { class: 'fotolar' }, el('p', { class: 'soluk' }, 'Fotoğraflar yükleniyor…'));
  gorununce(kap, async () => {
    try {
      const src = await baglantilar('fotograflar', u.fotograflar.map((f) => f.yol));
      kap.replaceChildren(...u.fotograflar.map((f, i) => el('figure', {}, resim(src[i], f.yeni ? 'Yeni fotoğraf' : 'Eski fotoğraf'),
        el('figcaption', {}, f.yeni ? 'Yeni' : 'Daha önce incelendi'),
        f.yeni ? el('button', { class: 'dugme', onclick: is(() => fotoKaldir(f)) }, 'Kaldır') : null)));
    } catch (h) {
      kap.replaceChildren(el('p', { class: 'hata' }, h.message));
    }
  });
  const yeniler = u.fotograflar.filter((f) => f.yeni);
  return el('article', { class: 'kart incelenen' },
    inceleUst(`${u.ad || 'Adsız üye'}${u.yas != null ? `, ${u.yas}` : ''}`, [CINSIYET_ADI[u.cinsiyet], u.il, u.test ? 'Test üyesi' : null].filter(Boolean).join(' · '), u.id),
    kap,
    el('div', { class: 'karar' }, el('button', { class: 'dugme ana', onclick: is(async () => {
      for (const f of yeniler) await cagir('yonetim_foto_karar', { foto: f.id, uygun: true });
      await tazele('Fotoğraflar uygun olarak işaretlendi.');
    }) }, yeniler.length > 1 ? `${yeniler.length} yeni fotoğraf da uygun` : 'Uygun')));
}

async function fotoKaldir(f) {
  if (!await sor({ baslik: 'Fotoğraf kaldırılsın mı?', metin: 'Profilden kalıcı olarak silinir ve üyeye bildirim gider.', onay: 'Kaldır' })) return;
  // Önce dosyalar silinir; silinemezse kayıt da silinmez, fotoğraf listede kalır
  await dosyaSil('fotograflar', [f.yol]);
  if (f.bulanik_yol) await dosyaSil('fotograflar-bulanik', [f.bulanik_yol]);
  await cagir('yonetim_foto_karar', { foto: f.id, uygun: false });
  await tazele('Fotoğraf kaldırıldı.');
}

// --- Kurum önerileri
function kurumKarti(k) {
  const karar = async (onay, yeniAd, metin) => {
    await cagir('yonetim_kurum_karar', { kurum_id: k.id, onay, yeni_ad: yeniAd ?? null });
    await tazele(metin);
  };
  return el('article', { class: 'kart incelenen' },
    inceleUst(k.ad, neZaman(k.eklenme)),
    el('p', { class: 'soluk' }, `${[k.ilce, k.il].filter(Boolean).join(', ') || 'İl belirtilmemiş'} · ${k.kullanan ?? 0} üye kullanıyor`),
    el('div', { class: 'karar' },
      el('button', { class: 'dugme ana', onclick: is(() => karar(true, null, 'Kurum listeye eklendi.')) }, 'Listeye ekle'),
      el('button', { class: 'dugme', onclick: is(async () => {
        const c = await sor({
          baslik: 'Adını düzelterek ekle', metin: 'Bu kurumu seçmiş üyelerin profili de güncellenir. Listede olan bir ad yazarsan ikisi birleşir.',
          alanlar: [el('label', {}, 'Doğru yazımı', el('input', { name: 'ad', value: k.ad, maxlength: 120, required: true, autocomplete: 'off' }))],
          onay: 'Listeye ekle', kontrol: (v) => (v.ad.trim() ? null : 'Kurum adını yaz.'),
        });
        if (c) await karar(true, c.ad.trim(), 'Kurum düzeltilip eklendi.');
      }) }, 'Düzelterek ekle'),
      el('button', { class: 'dugme', onclick: is(async () => {
        if (await sor({ baslik: 'Öneri reddedilsin mi?', metin: 'Öneren üye bu adı kullanmaya devam eder, başkaları listede görmez.', onay: 'Reddet' })) await karar(false, null, 'Öneri reddedildi.');
      }) }, 'Reddet')));
}

// ---------------------------------------------------------------------
// Üyeler
// ---------------------------------------------------------------------
const BOS_SUZGEC = { arama: '', durum: '', plus: '', cinsiyet: '', tip: '', grup: 'gercek' };
const SUZGECLER = {
  plus: ['Plus', [['', 'Plus: hepsi'], ['var', "Plus'ı var"], ['abone', 'Plus abonesi'], ['gun', 'Ücretsiz Plus'], ['bitti', 'Aboneliği bitti'], ['yok', "Plus'ı yok"]]],
  cinsiyet: ['Cinsiyet', [['', 'Cinsiyet: hepsi'], ['kadin', 'Kadın'], ['erkek', 'Erkek']]],
  tip: ['Üye tipi', [['', 'Üye tipi: hepsi'], ['memur', 'Kamu çalışanı'], ['davetli', 'Davetli']]],
  grup: ['Hesap türü', [['gercek', 'Gerçek üyeler'], ['test', 'Test üyeleri'], ['demo', 'Demo hesaplar'], ['', 'Bütün hesaplar']]],
};
let suzgec = { ...BOS_SUZGEC };
const uyeListesi = { kaydirma: 0, sorgu: 0, gosterilen: 0 };
addEventListener('scroll', () => {
  if (yol()[0] === 'uyeler' && $('uye-tablo')) uyeListesi.kaydirma = scrollY;
}, { passive: true });

/** Bugün ekranındaki sayılardan listeye geçerken */
function suzgeciKur(s) {
  suzgec = { ...BOS_SUZGEC, ...s };
  uyeListesi.kaydirma = 0;
}

async function uyelerEkrani() {
  let bekle;
  const ara = el('input', { type: 'search', 'aria-label': 'Üye ara', placeholder: 'Ad, e-posta, il ya da kurum ara', autocomplete: 'off', oninput: () => {
    clearTimeout(bekle);
    bekle = setTimeout(() => degisti({ arama: ara.value }), 350);
  } });
  ara.value = suzgec.arama;
  const secimler = Object.entries(SUZGECLER).map(([ad, [baslik, secenekler]]) => {
    const s = el('select', { 'aria-label': baslik, onchange: () => degisti({ [ad]: s.value }) }, secenekler.map(([d, m]) => el('option', { value: d }, m)));
    s.value = suzgec[ad];
    s.dataset.ad = ad;
    return s;
  });
  const ac = el('button', { id: 'suzgec-ac', class: 'dugme', 'aria-expanded': 'false', onclick: () => {
    ac.setAttribute('aria-expanded', String(arama.classList.toggle('acik')));
  } }, 'Filtre');
  const arama = el('div', { class: 'arama', role: 'search' }, ara, ac, secimler);
  const durumlar = el('div', { class: 'secici', role: 'group', 'aria-label': 'Üyelik durumu' });
  const sonuc = el('div', { class: 'ekran' });

  const boya = () => {
    const dolu = secimler.filter((s) => s.value !== BOS_SUZGEC[s.dataset.ad]);
    secimler.forEach((s) => s.classList.toggle('dolu', dolu.includes(s)));
    ac.textContent = dolu.length ? `Filtre (${dolu.length})` : 'Filtre';
  };
  const degisti = async (s) => {
    Object.assign(suzgec, s);
    uyeListesi.kaydirma = 0;
    boya();
    try {
      await getir();
    } catch (h) {
      bildir(h.message, true);
    }
  };
  const getir = async (devam = false) => {
    const sira = ++uyeListesi.sorgu;
    const d = await cagir('yonetim_uyeler', {
      ...Object.fromEntries(Object.entries(suzgec).map(([k, v]) => [k, k === 'arama' ? v : v || null])), atla: devam ? uyeListesi.gosterilen : 0,
    });
    if (sira !== uyeListesi.sorgu) return; // yenisi istendi
    durumlar.replaceChildren(...Object.entries({ hepsi: 'Hepsi', ...DURUM_ADI }).map(([k, ad]) => {
      const deger = k === 'hepsi' ? '' : k;
      return el('button', { type: 'button', 'aria-pressed': String(suzgec.durum === deger), onclick: () => degisti({ durum: deger }) }, ad, el('span', {}, sayi(d.durumlar[k])));
    }));
    if (devam) $('uye-tablo').append(...d.uyeler.map(uyeSatiri));
    else sonuc.replaceChildren(d.uyeler.length
      ? el('div', { id: 'uye-tablo', class: 'kart tablo' },
          el('div', { class: 'uye bas', 'aria-hidden': 'true' }, ['', 'Üye', 'İl ve kurum', 'Durum', 'Plus', 'Kayıt'].map((x, i) => el('span', { class: i === 5 ? 'kayit' : i === 2 ? 'yer' : null }, x))),
          d.uyeler.map(uyeSatiri))
      : el('div', { class: 'kart bos' }, el('strong', {}, 'Bu filtreye uyan üye yok'),
          el('button', { class: 'dugme yazi', onclick: () => { suzgeciKur({}); ciz(); } }, 'Filtreleri temizle')));
    uyeListesi.gosterilen = (devam ? uyeListesi.gosterilen : 0) + d.uyeler.length;
    sonuc.querySelector('.devam')?.remove();
    if (uyeListesi.gosterilen < d.bulunan) sonuc.append(el('button', { class: 'dugme devam', onclick: is(() => getir(true)) }, `Devamını göster (${sayi(d.bulunan - uyeListesi.gosterilen)} kişi daha)`));
  };
  boya();
  await getir();
  return el('div', { class: 'ekran' }, basliklar('Üyeler', null, yenileDugmesi()), arama, durumlar, sonuc);
}

const durumEtiketi = (d) => el('span', { class: `durum ${d}` }, DURUM_ADI[d] ?? d);
const plusEtiketi = (p) => (p ? el('span', { class: `et ${p === 'abone' ? 'plus' : 'gun'}` }, p === 'abone' ? 'Plus abonesi' : 'Ücretsiz Plus') : null);

function uyeSatiri(u) {
  const ek = [GRUP_ADI[u.grup], u.sikayet ? `${u.sikayet} şikâyet` : null].filter(Boolean).join(' · ');
  return el('a', { class: 'uye', href: `#/uye/${u.id}` },
    el('span', { class: 'harf', 'aria-hidden': 'true' }, (u.ad ?? '?').trim().charAt(0).toLocaleUpperCase('tr')),
    el('span', { class: 'kim' }, el('strong', {}, `${u.ad || 'Adını yazmamış'}${u.yas != null ? `, ${u.yas}` : ''}`),
      el('small', {}, ek ? `${ek} · ${adres(u)}` : adres(u)),
      el('small', { class: 'dar' }, [u.il, u.kurum].filter(Boolean).join(' · ') || `Kayıt: ${neZaman(u.kayit)}`)),
    el('span', { class: 'yer' }, u.il ?? '—', u.kurum ? el('small', {}, ` · ${u.kurum}`) : null),
    el('span', { class: 'durumu' }, durumEtiketi(u.durum)),
    el('span', { class: 'plusu' }, plusEtiketi(u.plus)),
    el('small', { class: 'kayit' }, neZaman(u.kayit)));
}

// --- Üye sayfası
async function uyeEkrani(id) {
  const u = await cagir('yonetim_uye', { kisi: id });
  const geri = el('a', { class: 'geri', href: '#/uyeler' }, '‹ Üyeler');
  if (!u) return el('div', { class: 'ekran' }, geri, bos('Bu üye artık yok', 'Hesap silinmiş.'));
  const ad = u.ad ?? 'Bu üye';

  let fotolar;
  try {
    const src = await baglantilar('fotograflar', u.fotograflar.map((f) => f.yol));
    fotolar = u.fotograflar.length
      ? el('div', { class: 'fotolar' }, u.fotograflar.map((f, i) => el('figure', {}, resim(src[i], `Fotoğraf ${i + 1}`),
          el('button', { class: 'dugme yazi', onclick: is(() => fotoKaldir(f)) }, 'Kaldır'))))
      : el('p', { class: 'soluk' }, 'Fotoğraf eklememiş.');
  } catch (h) {
    fotolar = el('p', { class: 'hata' }, h.message);
  }

  return el('div', { class: 'ekran' }, geri,
    el('header', { class: 'uye-bas' },
      el('div', {}, el('h1', {}, `${u.ad || 'Adını yazmamış'}${u.dogum_tarihi ? `, ${yasi(u.dogum_tarihi)}` : ''}`),
        el('div', { class: 'etler' }, durumEtiketi(u.durum), plusEtiketi(u.plus), GRUP_ADI[u.grup] ? el('span', { class: 'et' }, GRUP_ADI[u.grup]) : null)),
      el('div', { class: 'islemler' },
        u.durum === 'inceleme' ? el('a', { class: 'dugme ana', href: '#/incele/basvurular' }, 'Başvuruya git') : null,
        el('button', { class: 'dugme', onclick: is(() => uyeDuzelt(u)) }, 'Bilgileri düzelt'),
        u.banli_tarih
          ? el('button', { class: 'dugme', onclick: is(async () => {
              if (!await sor({ baslik: `${ad} için ban kaldırılsın mı?`, metin: 'Üye uygulamayı eskisi gibi kullanabilir.', onay: 'Banı kaldır' })) return;
              await cagir('yonetim_ban_kaldir', { kisi: u.id });
              await tazele('Ban kaldırıldı.');
            }) }, 'Banı kaldır')
          : el('button', { class: 'dugme', onclick: is(() => banla(u)) }, 'Banla'))),

    u.banli_tarih ? el('p', { class: 'uyari' }, `${tarih(u.banli_tarih)} tarihinde banlandı. Sebep: ${u.ban_sebebi ?? '—'}`) : null,

    el('div', { class: 'iki' },
      el('div', {},
        el('section', { class: 'kart' }, el('h2', {}, 'Fotoğraflar'), fotolar,
          u.fotograflari_gizle ? el('p', { class: 'soluk kucuk' }, 'Fotoğraflarını gizlemiş: eşleşmediği üyeler buğulu görüyor.') : null),
        u.hakkinda ? el('section', { class: 'kart' }, el('h2', {}, 'Kendinden bahsetmiş'), el('p', { class: 'alinti' }, u.hakkinda)) : null),
      el('div', {},
        u.sikayetler.length ? el('section', { class: 'kart' }, el('h2', {}, `Hakkında ${u.sikayetler.length} şikâyet`),
          el('ul', { class: 'liste' }, u.sikayetler.map((s) => el('li', {},
            el('div', {}, s.sebep, s.aciklama ? el('small', {}, s.aciklama) : null, el('small', {}, tarih(s.tarih))),
            s.durum === 'kapandi' ? el('span', { class: 'soluk kucuk' }, 'Kapandı') : el('a', { href: '#/incele/sikayetler' }, 'İncele'))))) : null,
        el('section', { class: 'kart' }, el('h2', {}, 'Bilgiler'), bilgi([
          ['E-posta', adres(u)],
          ['Doğum tarihi', gunTarihi(u.dogum_tarihi)],
          ['Cinsiyet', CINSIYET_ADI[u.cinsiyet] ?? '—'],
          ['Boy', u.boy_cm ? `${u.boy_cm} cm` : '—'],
          ['Üye tipi', TIP_ADI[u.uye_tipi] ?? '—'],
          ['Meslek grubu', u.meslek_grubu ?? '—'],
          ['Kurum', u.kurum ? el('span', {}, u.kurum, el('span', { class: 'soluk' }, u.kurum_goster ? ' (profilinde görünüyor)' : ' (diğer üyelerden gizli)')) : '—'],
          ['İl', u.il ?? '—'],
          ['Arayış', ARAYIS_ADI[u.arayis] ?? '—'],
          ['Kayıt', tarih(u.kayit)],
        ])),
        el('section', { class: 'kart' }, el('h2', {}, 'Plus, davet ve güvenlik'), bilgi([
          ['Plus', u.plus === 'abone'
            ? `${paketAdi(u.abonelik?.urun)} abonelik${u.abonelik?.bitis ? `, dönem sonu ${tarih(u.abonelik.bitis)}` : ''}`
            : u.plus === 'gun' ? `Ücretsiz, ${tarih(u.plus_bitis)} tarihine kadar` : u.abonelik ? 'Aboneliği bitti' : 'Yok'],
          ['Davet eden', u.davet_eden ?? '—'],
          ['Davet ettikleri', u.davet_ettikleri.join(', ') || '—'],
          u.davet_askida ? ['Davet hakkı', el('span', {}, 'Askıda: davet ettiği biri banlandı. ', el('button', { class: 'dugme', onclick: is(async () => {
            if (!await sor({ baslik: 'Davet hakkı geri verilsin mi?', metin: `${ad} yeniden davet gönderebilir.`, onay: 'Geri ver' })) return;
            await cagir('yonetim_davet_hakki_ac', { kisi: u.id });
            await tazele('Davet hakkı geri verildi.');
          }) }, 'Geri ver'))] : null,
          ['Onu engelleyen', u.engelleyen ? `${u.engelleyen} kişi` : 'Yok'],
          ['Yaptığı şikâyet', u.ettigi_sikayet ? `${u.ettigi_sikayet} adet` : 'Yok'],
        ])),
        el('section', { class: 'kart' }, el('h2', {}, 'Hesabı sil'),
          el('p', { class: 'soluk' }, 'Yalnızca üye kendi e-postasından isterse. Kural ihlalinde silme, banla: banlı kişi yeniden kaydolamaz.'),
          el('button', { class: 'dugme yazi', onclick: is(() => hesapSil(u)) }, 'Hesabı kalıcı olarak sil')))));
}

async function uyeDuzelt(u) {
  const secenek = (deger, metin, secili) => el('option', { value: deger, selected: secili }, metin);
  const c = await sor({
    baslik: 'Bilgileri düzelt',
    metin: 'Bu bilgiler onaydan sonra üyeye kilitlidir. İsteğin üyenin kendi e-postasından geldiğini kontrol et.',
    alanlar: [
      el('label', {}, 'Ad', el('input', { name: 'ad', value: u.ad ?? '', maxlength: 40, autocomplete: 'off', required: true })),
      el('label', {}, 'Doğum tarihi', el('input', { name: 'dogum', type: 'date', value: u.dogum_tarihi ?? '', required: true })),
      el('label', {}, 'Cinsiyet', el('select', { name: 'cinsiyet', required: true }, secenek('', 'Seç', !u.cinsiyet),
        Object.entries(CINSIYET_ADI).map(([k, v]) => secenek(k, v, k === u.cinsiyet)))),
      el('label', {}, 'İl', el('select', { name: 'il' }, u.il ? null : secenek('', 'Seçilmemiş', true),
        [...u.iller].sort((a, b) => a.localeCompare(b, 'tr')).map((x) => secenek(x, x, x === u.il)))),
    ],
    onay: 'Kaydet', kontrol: (v) => (v.ad.trim() ? null : 'Adı yaz.'),
  });
  if (!c) return;
  await cagir('yonetim_uye_duzelt', { kisi: u.id, yeni_ad: c.ad.trim(), yeni_dogum: c.dogum, yeni_cinsiyet: c.cinsiyet, yeni_il: c.il || null });
  await tazele('Bilgiler düzeltildi.');
}

async function hesapSil(u) {
  const kimlik = adres(u);
  const c = await sor({
    baslik: `${u.ad ?? 'Bu üyenin'} hesabı kalıcı olarak silinsin mi?`,
    metin: `Profili, fotoğrafları, eşleşmeleri ve mesajları silinir. Geri alınamaz.\n\nOnaylamak için adresini yaz:\n${kimlik}`,
    alanlar: [el('label', {}, 'Üyenin adresi', el('input', { name: 'adres', autocomplete: 'off', autocapitalize: 'none', required: true }))],
    onay: 'Kalıcı olarak sil', kontrol: (v) => (v.adres.trim().toLowerCase() === kimlik.toLowerCase() ? null : 'Yazdığın adres uyuşmuyor.'),
  });
  if (!c) return;
  const kovalar = {};
  for (const d of await cagir('yonetim_hesap_dosyalari', { kisi: u.id })) (kovalar[d.kova] ??= []).push(d.yol);
  for (const [kova, yollar] of Object.entries(kovalar)) await dosyaSil(kova, yollar);
  await cagir('yonetim_hesap_sil', { kisi: u.id });
  await yukle();
  history.replaceState(null, '', '#/uyeler');
  await ciz();
  bildir('Hesap kalıcı olarak silindi.');
}

// ---------------------------------------------------------------------
// Ayarlar
// ---------------------------------------------------------------------
async function ayarlarEkrani(alt) {
  const BOLUM = { acilis: ['Açılış', acilisAyari], test: ['Test üyeleri', testAyari], guvenlik: ['Güvenlik', guvenlikAyari] };
  const secili = BOLUM[alt] ? alt : 'acilis';
  return el('div', { class: 'ekran' },
    basliklar('Ayarlar', null, el('button', { class: 'dugme yazi', onclick: is(cikis) }, 'Çıkış yap')),
    secici('Ayar bölümü', Object.entries(BOLUM).map(([k, [ad]]) => ({ ad, adres: `#/ayarlar/${k}`, secili: k === secili }))),
    await BOLUM[secili][1]());
}

function acilisAyari() {
  const a = veri.acilis;
  if (a.eslesmeler_acik) return bos('Eşleşmeler açık', `${tarih(a.acilis_tarihi)} tarihinde açıldı.`);
  const uye = el('input', { type: 'number', inputmode: 'numeric', min: 1, step: 1, required: true, value: a.hedef_uye });
  const oran = el('input', { type: 'number', inputmode: 'numeric', min: 0, max: 100, step: 1, required: true, value: Math.round(a.hedef_kadin_orani * 100) });
  return [
    el('section', { class: 'kart' }, el('h2', {}, 'Açılış koşulu'),
      el('p', { class: 'soluk' }, 'İkisi de sağlanınca eşleşmeler herkes için aynı anda kendiliğinden açılır. Üyeler yalnızca tek bir hazırlık yüzdesi görür, kadın oranını görmez.'),
      el('br'),
      el('form', { class: 'form-sira', onsubmit: async (e) => {
        e.preventDefault();
        try {
          if (!await sor({ baslik: 'Açılış koşulu değişsin mi?', metin: `En az ${sayi(uye.value)} doğrulanmış üye ve en az %${oran.value} kadın. Koşul şu an sağlanıyorsa eşleşmeler hemen açılır.`, onay: 'Kaydet' })) return;
          const s = await cagir('yonetim_acilis_ayarla', { hedef_uye: Number(uye.value), hedef_kadin_orani: Number(oran.value) / 100 });
          await tazele(s.eslesmeler_acik ? 'Koşul sağlandı: eşleşmeler açıldı!' : 'Açılış koşulu kaydedildi.');
        } catch (h) {
          bildir(h.message, true);
        }
      } }, el('label', {}, 'Doğrulanmış üye', uye), el('label', {}, 'En az kadın oranı (%)', oran), el('button', { class: 'dugme ana', type: 'submit' }, 'Kaydet')),
      el('br'),
      olcu('Şu an doğrulanmış üye', `${sayi(a.dogrulanmis)} / ${sayi(a.hedef_uye)}`, a.dogrulanmis / a.hedef_uye),
      olcu('Şu an kadın oranı', `${yuzde(a.kadin_orani)} (${sayi(a.kadin)} kadın)`, a.hedef_kadin_orani > 0 ? a.kadin_orani / a.hedef_kadin_orani : 1)),
    el('section', { class: 'kart' }, el('h2', {}, 'Koşulu beklemeden aç'),
      el('p', { class: 'soluk' }, 'Eşleşmeler bütün gerçek üyelere hemen açılır ve bildirim gider. Geri alınamaz.'),
      el('br'),
      el('button', { class: 'dugme', onclick: is(async () => {
        const c = await sor({
          baslik: 'Eşleşmeler herkese şimdi açılsın mı?', metin: `Şu an ${sayi(a.dogrulanmis)} doğrulanmış üye var. Bu işlem geri alınamaz.\n\nEminsen aşağıya AÇ yaz.`,
          alanlar: [el('label', {}, 'Onay', el('input', { name: 'onay', autocomplete: 'off', required: true }))],
          onay: 'Eşleşmeleri aç', kontrol: (v) => (v.onay.trim().toLocaleUpperCase('tr') === 'AÇ' ? null : 'Onaylamak için AÇ yaz.'),
        });
        if (!c) return;
        await cagir('yonetim_eslesmeleri_ac');
        await tazele('Eşleşmeler açıldı.');
      }) }, 'Eşleşmeleri şimdi aç')),
  ];
}

async function testAyari() {
  const TEST_DURUMU = { bekleniyor: 'Henüz kaydolmadı', test: 'Test üyesi', normal: 'Normal üye' };
  const d = await cagir('yonetim_test_epostalari');
  const giris = el('input', { type: 'text', inputmode: 'email', autocomplete: 'off', autocapitalize: 'none', placeholder: 'ad@ornek.com', required: true });
  return [
    el('section', { class: 'kart' }, el('h2', {}, 'Test eden ekle'),
      el('p', { class: 'soluk' }, `Buradaki adresler belgesiz test üyesi olur. Önce buraya, sonra mağazanın test listesine ekle. ${
        d.bitis && new Date(d.bitis) > new Date() ? `Test dönemi ${tarih(d.bitis)} tarihinde biter.` : 'Test dönemi kapalı: yeni kaydolanlar normal üye olur.'}`),
      el('br'),
      el('form', { class: 'form-sira', onsubmit: async (e) => {
        e.preventDefault();
        const notlar = [];
        const adresler = giris.value.split(/[\s,;]+/).filter(Boolean);
        for (const eposta of adresler) {
          try {
            if (await cagir('yonetim_test_eposta_ekle', { eposta }) === 'normal_uye') notlar.push(`${eposta} zaten normal üye, test üyesine çevrilmedi.`);
          } catch (h) {
            notlar.push(`${eposta}: ${h.message}`);
          }
        }
        await ciz();
        bildir(notlar.length ? notlar.join(' ') : adresler.length > 1 ? `${adresler.length} adres eklendi.` : 'Adres eklendi.', notlar.length > 0);
      } }, el('label', {}, 'Uygulamaya gireceği e-posta (birden çoksa virgülle ayır)', giris), el('button', { class: 'dugme ana', type: 'submit' }, 'Ekle'))),
    el('section', { class: 'kart' }, el('h2', {}, `Listedekiler (${d.liste.length})`),
      d.liste.length ? el('ul', { class: 'liste' }, d.liste.map((t) => el('li', {}, el('div', {}, t.eposta, el('small', {}, TEST_DURUMU[t.durum])),
        el('button', { class: 'dugme yazi', onclick: is(async () => {
          if (!await sor({ baslik: 'Listeden çıkarılsın mı?', metin: `${t.eposta}\n\nKaydolmuşsa hesabı açık kalır.`, onay: 'Çıkar' })) return;
          await cagir('yonetim_test_eposta_sil', { eposta: t.eposta });
          await ciz();
          bildir('Adres listeden çıkarıldı.');
        }) }, 'Çıkar')))) : el('p', { class: 'soluk' }, 'Liste boş.')),
  ];
}

async function guvenlikAyari() {
  const [{ data: f, error }, kayitlar] = await Promise.all([sb.auth.mfa.listFactors(), cagir('yonetim_kayit_listesi')]);
  const kurulu = f?.totp?.[0];
  const kutu = el('section', { class: 'kart' }, el('h2', {}, 'İki adımlı giriş'),
    el('p', {}, error ? 'Durum okunamadı: ' + error.message : kurulu
      ? 'Açık. Girişte şifreden sonra telefonundaki doğrulama uygulamasının kodu istenir. O uygulamayı silme.'
      : 'Kapalı. Şifreni öğrenen herkes panele girebilir.'));
  if (!error && !kurulu) kutu.append(el('br'), el('button', { class: 'dugme ana', onclick: is(() => mfaKur(kutu)) }, 'Kur'));
  return [kutu,
    el('section', { class: 'kart' }, el('h2', {}, 'Son işlemler'),
      el('p', { class: 'soluk' }, 'Panelde yapılan son 100 işlem. Tanımadığın bir işlem görürsen şifreni değiştir.'),
      kayitlar.length ? el('ul', { class: 'liste' }, kayitlar.map((k) => el('li', {}, el('div', {}, k.islem, el('small', {}, k.ad ?? 'Silinmiş ya da adsız hesap')),
        el('small', {}, tarih(k.tarih))))) : el('p', { class: 'soluk' }, 'Henüz işlem yok.'))];
}

async function mfaKur(kutu) {
  // Yarım kalmış eski kurulum varsa temizlenir
  const { data: eski } = await sb.auth.mfa.listFactors();
  for (const x of (eski?.all ?? []).filter((y) => y.status === 'unverified')) await sb.auth.mfa.unenroll({ factorId: x.id });
  const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', issuer: 'Eş Durumu Yönetim', friendlyName: 'Yönetim paneli' });
  if (error) throw new Error('Kurulum başlatılamadı: ' + error.message);
  const kod = el('input', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, required: true });
  kutu.replaceChildren(el('h2', {}, 'İki adımlı girişi kur'),
    el('form', { class: 'form', onsubmit: async (e) => {
      e.preventDefault();
      const { error: h } = await sb.auth.mfa.challengeAndVerify({ factorId: data.id, code: kod.value.replace(/\s/g, '') });
      kod.value = '';
      if (h) return bildir('Kod kabul edilmedi. Uygulamadaki yeni kodu dene.', true);
      await ciz();
      bildir('İki adımlı giriş açıldı.');
    } },
      el('ol', {}, el('li', {}, 'Telefonuna Google Authenticator gibi bir doğrulama uygulaması kur.'),
        el('li', {}, 'Uygulamada artıya dokunup bu kareyi okut. Panel aynı telefondaysa kare yerine şu anahtarı gir: ', el('code', {}, data.totp.secret)),
        el('li', {}, 'Uygulamada çıkan 6 haneli kodu yaz.')),
      el('img', { class: 'kare', src: data.totp.qr_code, alt: 'Doğrulama uygulamasıyla okutulacak kare kod' }),
      el('label', {}, 'Kod', kod), el('button', { class: 'dugme ana', type: 'submit' }, 'Aç')));
}

oturumuKontrolEt();
