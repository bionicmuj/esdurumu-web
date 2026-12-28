// Eş Durumu yönetim paneli.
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

const $ = (id) => document.getElementById(id);
const YONTEM_ADI = { barkod: 'Belge barkodu', posta: 'Kurum postası' };
const belgeAdi = (x) => YONTEM_ADI[x.yontem] ?? TUR_ADI[x.tur];
const TUR_ADI = { hizmet_dokumu: 'Hizmet dökümü', kimlik: 'Kimlik', selfie: 'Selfie' };
const CINSIYET_ADI = { kadin: 'Kadın', erkek: 'Erkek' };
const TIP_ADI = { memur: 'Kamu çalışanı', davetli: 'Davetli' };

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
    if (c == null || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

const tarih = (t) => (t ? new Date(t).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const gunTarihi = (t) => (t ? t.split('-').reverse().join('.') : '—');
const telefon = (p) => (p ? `+${String(p).replace(/^\+/, '')}` : '—');

function mesaj(metin, hata = false) {
  const m = $('panel-mesaj');
  m.textContent = metin;
  m.className = hata ? 'mesaj hata-m' : 'mesaj';
  if (!hata && metin) setTimeout(() => m.textContent === metin && (m.textContent = ''), 5000);
}

$('panel-mesaj').addEventListener('click', () => ($('panel-mesaj').textContent = '')); // dokununca kapanır

// ---------------------------------------------------------------------
// Oturum
// ---------------------------------------------------------------------
async function oturumuKontrolEt() {
  const { data } = await sb.auth.getSession();
  const s = data.session;
  if (!s) return goster('giris');

  // İki adımlı giriş kuruluysa önce kod istenir
  const { data: seviye } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (seviye?.nextLevel === 'aal2' && seviye.currentLevel !== 'aal2') {
    goster('kod');
    $('kod').focus();
    return;
  }

  const { data: yonetici, error } = await sb.rpc('yonetici_mi');
  if (error || !yonetici) {
    await sb.auth.signOut();
    $('giris-hata').textContent = 'Bu hesap yönetici değil.';
    return goster('giris');
  }
  $('eposta').textContent = s.user.email ?? '';
  goster('panel');
  yukle();
}

function goster(ekran) {
  $('giris').hidden = ekran !== 'giris';
  $('kod-ekrani').hidden = ekran !== 'kod';
  $('panel').hidden = ekran !== 'panel';
  $('kullanici').hidden = ekran === 'giris';
}

$('giris-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('giris-hata').textContent = '';
  const { error } = await sb.auth.signInWithPassword({
    email: $('giris-eposta').value.trim(),
    password: $('giris-sifre').value,
  });
  $('giris-sifre').value = '';
  if (error) {
    $('giris-hata').textContent = 'E-posta ya da şifre hatalı.';
    return;
  }
  oturumuKontrolEt();
});

$('cikis').addEventListener('click', async () => {
  await sb.auth.signOut();
  location.reload(); // ekranda üye bilgisi kalmasın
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

// ---------------------------------------------------------------------
// Sekmeler
// ---------------------------------------------------------------------
const SEKMELER = ['basvurular', 'uyeler', 'fotograflar', 'sikayetler', 'banlilar', 'kurumlar', 'test', 'acilis', 'guvenlik'];
let sekme = 'basvurular';

function sekmeAc(ad, veriyle = true) {
  sekme = ad;
  document.querySelectorAll('.sekme').forEach((x) => {
    x.classList.toggle('secili', x.dataset.sekme === ad);
    x.setAttribute('aria-selected', String(x.dataset.sekme === ad));
    if (x.dataset.sekme === ad) x.scrollIntoView({ block: 'nearest', inline: 'center' });
  });
  for (const s of SEKMELER) $(`liste-${s}`).hidden = s !== ad;
  if (veriyle) sekmeVerisi();
}
/** Yalnızca açılınca yüklenen sekmeler */
async function sekmeVerisi() {
  if (sekme === 'uyeler') await uyeleriYukle();
  if (sekme === 'guvenlik') await guvenligiCiz();
}
document.querySelectorAll('.sekme').forEach((b) => b.addEventListener('click', () => sekmeAc(b.dataset.sekme)));
$('yenile').addEventListener('click', async () => {
  await yukle();
  await sekmeVerisi();
});

async function yukle() {
  mesaj('');
  const [b, s, y, a, k, f, t] = await Promise.all([
    sb.rpc('yonetim_basvurular'),
    sb.rpc('yonetim_sikayetler'),
    sb.rpc('yonetim_banlilar'),
    sb.rpc('yonetim_acilis'),
    sb.rpc('yonetim_kurum_onerileri'),
    sb.rpc('yonetim_yeni_fotograflar'),
    sb.rpc('yonetim_test_epostalari'),
  ]);
  if (b.error || s.error || y.error || a.error || k.error || f.error) {
    mesaj('Veriler yüklenemedi: ' + (b.error ?? s.error ?? y.error ?? a.error ?? k.error ?? f.error).message, true);
    return;
  }
  kurumlariCiz(k.data);
  acilisiCiz(a.data);
  basvurulariCiz(b.data);
  sikayetleriCiz(s.data);
  banlilariCiz(y.data);
  fotograflariCiz(f.data);
  if (t.error) $('test-bitis').textContent = 'Test listesi yüklenemedi: ' + t.error.message;
  else testleriCiz(t.data);
}

function liste(id, sayiId, kayitlar, ciz, bosMetin) {
  $(sayiId).textContent = kayitlar.length;
  const kap = $(id);
  kap.replaceChildren(...(kayitlar.length ? kayitlar.map(ciz) : [el('div', { class: 'kart bos' }, bosMetin)]));
}

// ---------------------------------------------------------------------
// Başvurular
// ---------------------------------------------------------------------
function basvurulariCiz(kayitlar) {
  liste('liste-basvurular', 'say-basvuru', kayitlar, basvuruKarti, 'Bekleyen başvuru yok.');
}

function basvuruKarti(b) {
  const gorunum = el('div', { class: 'gorunum' });
  const belgeler = b.belgeler.filter((x) => x.dosya_yolu || x.deger);

  const acDugmesi = el('button', { class: 'dugme ikincil kucuk-d', onclick: () => belgeleriAc(b, gorunum, acDugmesi) },
    belgeler.some((x) => x.dosya_yolu) ? 'Kimliği ve fotoğrafları aç' : 'Fotoğrafları aç');

  // Eksik profil onaylanamaz: bilgiler belgeyle karşılaştırılamaz (sunucu da reddeder)
  const eksik = [
    !b.ad && 'ad', !b.dogum_tarihi && 'doğum tarihi', !b.cinsiyet && 'cinsiyet', !b.fotograflar.length && 'fotoğraf',
  ].filter(Boolean);

  const onay = el('button', { class: 'dugme', disabled: eksik.length > 0, onclick: () => karar(b, true, kart) }, '✓ Onayla');
  const ret = el('button', { class: 'dugme ikincil', onclick: () => karar(b, false, kart) }, '✕ Reddet');

  const kart = el(
    'article',
    { class: 'kart' },
    el('div', { class: 'satir' },
      el('h3', {}, b.ad || '(Profil henüz doldurulmadı)'),
      el('span', { class: 'etiket etiket-kutu' }, TIP_ADI[b.uye_tipi] ?? '—'),
    ),
    el('div', { class: 'bilgi' },
      b.eposta ? bilgi('E-posta', b.eposta) : bilgi('Telefon', telefon(b.telefon)),
      bilgi('Doğum tarihi', gunTarihi(b.dogum_tarihi)),
      bilgi('Cinsiyet', CINSIYET_ADI[b.cinsiyet] ?? '—'),
      bilgi('Meslek grubu', b.meslek_grubu ?? '—'),
      bilgi('Kurum', b.kurum ?? '—'),
      bilgi('İl', b.il ?? '—'),
      bilgi('Başvuru', tarih(b.ilk_tarih)),
      bilgi('Belgeler', belgeler.map(belgeAdi).join(', ') || '—'),
    ),
    b.benzer > 0
      ? el('p', { class: 'uyari' }, `Dikkat: aynı ad ve doğum tarihiyle ${b.benzer} hesap daha var. Aynı kişi ikinci hesap açıyor olabilir.`)
      : null,
    belgeler.some((x) => x.tekrar)
      ? el('p', { class: 'uyari' }, 'Dikkat: bu barkod ya da kurum postası daha önce kullanılmış. Onaylanamaz; başvurana nedenini yazma, yoksa başka birinin üye olduğunu öğrenir.')
      : null,
    belgeler.filter((x) => x.deger).map((x) => kanitKutusu(x)),
    el('div', { class: 'belgeler' }, acDugmesi),
    gorunum,
    eksik.length ? el('p', { class: 'kucuk' }, `Üye profilini tamamlayınca onaylayabilirsin. Eksik: ${eksik.join(', ')}.`) : null,
    el('div', { class: 'kararlar' }, onay, ret),
  );
  return kart;
}

/** Barkod ya da kurum postası: neyin nasıl kontrol edileceği adım adım yazar */
function kanitKutusu(x) {
  const kopyala = (metin) => {
    const d = el('button', { class: 'dugme ikincil kucuk-d', onclick: async () => {
      await navigator.clipboard.writeText(metin);
      d.textContent = 'Kopyalandı';
    } }, 'Kopyala');
    return d;
  };
  const satir = (ad, deger) => el('div', { class: 'kanit-satir' }, bilgi(ad, el('strong', {}, deger)), kopyala(deger));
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
    satir(YONTEM_ADI[x.yontem], x.deger),
    x.kod ? satir('Beklenen kod', x.kod) : null,
    el('ol', { class: 'kucuk' }, adimlar.map((a) => el('li', {}, a))),
  );
}

function bilgi(baslik, deger) {
  return el('div', {}, el('span', { class: 'etiket' }, baslik), el('span', {}, deger));
}

async function belgeleriAc(b, kap, dugme) {
  dugme.disabled = true;
  dugme.textContent = 'Açılıyor…';
  const belgeler = b.belgeler.filter((x) => x.dosya_yolu);
  const [bel, fot] = await Promise.all([
    belgeler.length
      ? sb.storage.from('belgeler').createSignedUrls(belgeler.map((x) => x.dosya_yolu), 300)
      : { data: [] },
    b.fotograflar.length ? sb.storage.from('fotograflar').createSignedUrls(b.fotograflar, 300) : { data: [] },
  ]);
  if (bel.error || fot.error) {
    mesaj('Dosyalar açılamadı: ' + (bel.error ?? fot.error).message, true);
    dugme.disabled = false;
    dugme.textContent = 'Tekrar dene';
    return;
  }

  const parcalar = [];
  belgeler.forEach((x, i) => {
    const u = bel.data[i]?.signedUrl;
    if (!u) return;
    const yol = x.dosya_yolu.toLowerCase();
    let icerik;
    if (yol.endsWith('.pdf')) icerik = el('iframe', { src: u, title: TUR_ADI[x.tur] });
    else if (/\.(mp4|mov)$/.test(yol)) icerik = el('video', { src: u, controls: true, playsinline: true, loop: true });
    else icerik = el('img', { src: u, alt: TUR_ADI[x.tur] });
    parcalar.push(el('figure', { class: yol.endsWith('.pdf') ? 'genis' : null },
      el('figcaption', { class: 'etiket' }, TUR_ADI[x.tur]), icerik));
  });
  (fot.data ?? []).forEach((f, i) => {
    if (f.signedUrl)
      parcalar.push(el('figure', {}, el('figcaption', { class: 'etiket' }, `Profil fotoğrafı ${i + 1}`),
        el('img', { src: f.signedUrl, alt: `Profil fotoğrafı ${i + 1}` })));
  });
  if (!b.fotograflar.length) parcalar.push(el('p', { class: 'kucuk' }, 'Henüz profil fotoğrafı yok.'));
  kap.replaceChildren(...parcalar);
  dugme.textContent = 'Bağlantılar 5 dakika geçerli';
}

async function karar(b, onay, kart) {
  const ad = b.ad || 'bu başvuru';
  const soru = onay
    ? `${ad} ONAYLANSIN mı?\n\nDoğrulama bilgileri kalıcı olarak silinecek.`
    : `${ad} REDDEDİLSİN mi?\n\nDoğrulama bilgileri kalıcı olarak silinecek, kişi yeniden başvurabilecek.`;
  if (!confirm(soru)) return;

  kart.querySelectorAll('button').forEach((x) => (x.disabled = true));

  // 1) Önce dosyalar silinir; silinemezse karar verilmez.
  const yollar = b.belgeler.map((x) => x.dosya_yolu).filter(Boolean);
  if (yollar.length) {
    const { error } = await sb.storage.from('belgeler').remove(yollar);
    if (error) {
      mesaj('Belgeler silinemedi, karar verilmedi: ' + error.message, true);
      kart.querySelectorAll('button').forEach((x) => (x.disabled = false));
      return;
    }
  }

  // 2) Karar kaydedilir (belge yolları da veritabanından silinir).
  const { data, error } = await sb.rpc('yonetim_karar', { kisi: b.id, onay });
  if (error) {
    mesaj('Karar kaydedilemedi: ' + error.message, true);
    kart.querySelectorAll('button').forEach((x) => (x.disabled = false));
    return;
  }
  mesaj(
    onay
      ? `${ad} onaylandı. Doğrulama bilgileri silindi.${
          data?.eslesmeler_acildi ? ' Açılış koşulu sağlandı: eşleşmeler herkes için açıldı!' : ''}`
      : `${ad} reddedildi. Doğrulama bilgileri silindi.`,
  );
  yukle();
}

// ---------------------------------------------------------------------
// Yeni fotoğraflar: onaydan sonra eklenenler
// ---------------------------------------------------------------------
function fotograflariCiz(kayitlar) {
  liste('liste-fotograflar', 'say-foto', kayitlar, fotoKarti, 'İncelenecek yeni fotoğraf yok.');
}

function fotoKarti(u) {
  const kap = el('div', { class: 'gorunum' });
  const kart = el(
    'article',
    { class: 'kart' },
    el('div', { class: 'satir' },
      el('h3', {}, u.ad || '(adsız)'),
      u.test ? el('span', { class: 'etiket etiket-kutu' }, 'Test üyesi') : null,
    ),
    el('div', { class: 'bilgi' },
      bilgi('Yaş', u.yas ?? '—'),
      bilgi('Cinsiyet', CINSIYET_ADI[u.cinsiyet] ?? '—'),
      bilgi('İl', u.il ?? '—'),
    ),
    kap,
  );
  const ac = async () => {
    dugme.disabled = true;
    const { data, error } = await sb.storage.from('fotograflar').createSignedUrls(u.fotograflar.map((f) => f.yol), 300);
    if (error) {
      dugme.disabled = false;
      return mesaj('Fotoğraflar açılamadı: ' + error.message, true);
    }
    kap.replaceChildren(...u.fotograflar.map((f, i) => {
      const baslik = f.yeni ? 'Yeni fotoğraf' : 'Daha önce incelendi';
      return el('figure', {},
        el('figcaption', { class: 'etiket' }, baslik),
        data[i]?.signedUrl ? el('img', { src: data[i].signedUrl, alt: baslik }) : el('p', { class: 'kucuk' }, 'Dosya bulunamadı.'),
        f.yeni ? el('button', { class: 'dugme kucuk-d', onclick: () => fotoKarar(f, true, kart) }, 'Uygun') : null,
        f.yeni ? el('button', { class: 'dugme ikincil kucuk-d', onclick: () => fotoKarar(f, false, kart) }, 'Kaldır') : null,
      );
    }));
  };
  const dugme = el('button', { class: 'dugme ikincil kucuk-d', onclick: ac }, 'Fotoğrafları aç');
  kap.append(dugme);
  return kart;
}

async function fotoKarar(f, uygun, kart) {
  if (!uygun && !confirm('Bu fotoğraf profilden kalıcı olarak kaldırılsın mı?\n\nÜyeye bildirim gider.')) return;
  const dugmeler = (kapali) => kart.querySelectorAll('button').forEach((x) => (x.disabled = kapali));
  dugmeler(true);
  if (!uygun) {
    // Önce dosyalar silinir; silinemezse kayıt da silinmez, fotoğraf listede kalır
    const [net, bulanik] = await Promise.all([
      sb.storage.from('fotograflar').remove([f.yol]),
      f.bulanik_yol ? sb.storage.from('fotograflar-bulanik').remove([f.bulanik_yol]) : {},
    ]);
    if (net.error || bulanik.error) {
      dugmeler(false);
      return mesaj('Fotoğraf silinemedi: ' + (net.error ?? bulanik.error).message, true);
    }
  }
  const { error } = await sb.rpc('yonetim_foto_karar', { foto: f.id, uygun });
  if (error) {
    dugmeler(false);
    return mesaj('Kaydedilemedi: ' + error.message, true);
  }
  await yukle();
  mesaj(uygun ? 'Fotoğraf uygun olarak işaretlendi.' : 'Fotoğraf kaldırıldı.');
  return true;
}

// ---------------------------------------------------------------------
// Üyeler: liste, arama, ayrıntı, ban, düzeltme, hesap silme
// ---------------------------------------------------------------------
const DURUM_ADI = { onayli: 'Onaylı', inceleme: 'Onay bekliyor', eksik: 'Başvurmadı', ret: 'Reddedildi', banli: 'Banlı' };
const GRUP_ADI = { test: 'Test üyesi', demo: 'Demo hesap' };
const ARAYIS_ADI = { ciddi_iliski: 'Ciddi ilişki', evlilik: 'Evlilik', arkadaslik: 'Arkadaşlık' };
let uyeSorgu = 0; // geç gelen eski yanıt yenisinin üstüne yazmasın
let uyeSayisi = 0;

async function uyeleriYukle(devam = false) {
  const sira = ++uyeSorgu;
  $('uye-devam').disabled = true;
  const { data, error } = await sb.rpc('yonetim_uyeler', {
    arama: $('uye-ara').value, suzgec: $('uye-suzgec').value, atla: devam ? uyeSayisi : 0,
  });
  if (sira !== uyeSorgu) return;
  $('uye-devam').disabled = false;
  if (error) {
    $('uye-ozet').textContent = 'Üyeler yüklenemedi: ' + error.message;
    return;
  }
  const o = data.ozet;
  $('uye-ozet').textContent =
    `${o.gercek} üye: ${o.onayli} onaylı, ${o.inceleme} onay bekliyor, ${o.eksik} başvurmadı. Son 7 günde ${o.yeni} yeni kayıt. Ayrıca ${o.test} test, ${o.demo} demo hesap.`;
  const kartlar = data.uyeler.map(uyeSatiri);
  if (devam) $('uye-kartlar').append(...kartlar);
  else $('uye-kartlar').replaceChildren(...(kartlar.length ? kartlar : [el('div', { class: 'kart bos' }, 'Bu aramaya uyan üye yok.')]));
  uyeSayisi = (devam ? uyeSayisi : 0) + data.uyeler.length;
  $('uye-devam').hidden = uyeSayisi >= data.bulunan;
  $('uye-bulunan').textContent = `${data.bulunan} kişi bulundu`;
}

let aramaBekle;
$('uye-ara').addEventListener('input', () => {
  clearTimeout(aramaBekle);
  aramaBekle = setTimeout(() => uyeleriYukle(), 350);
});
$('uye-ara-form').addEventListener('submit', (e) => {
  e.preventDefault();
  clearTimeout(aramaBekle);
  uyeleriYukle();
});
$('uye-suzgec').addEventListener('change', () => uyeleriYukle());
$('uye-devam').addEventListener('click', () => uyeleriYukle(true));

const uyeEtiketleri = (u) => [
  el('span', { class: `etiket etiket-kutu${u.durum === 'banli' || u.durum === 'inceleme' ? ' vurgu' : ''}` }, DURUM_ADI[u.durum] ?? u.durum),
  GRUP_ADI[u.grup] ? el('span', { class: 'etiket etiket-kutu' }, GRUP_ADI[u.grup]) : null,
  u.sikayet > 0 ? el('span', { class: 'etiket etiket-kutu vurgu' }, `${u.sikayet} şikâyet`) : null,
].filter(Boolean);

function uyeSatiri(u) {
  const ayrinti = el('div', { hidden: true });
  const dugme = el('button', { class: 'dugme ikincil kucuk-d', 'aria-expanded': 'false', onclick: async () => {
    if (!ayrinti.hidden) {
      ayrinti.hidden = true;
      dugme.textContent = 'Ayrıntı';
      dugme.setAttribute('aria-expanded', 'false');
      return;
    }
    dugme.disabled = true;
    await uyeAyrintisi(u.id, ayrinti, ustuCiz);
    dugme.disabled = false;
    ayrinti.hidden = false;
    dugme.textContent = 'Kapat';
    dugme.setAttribute('aria-expanded', 'true');
  } }, 'Ayrıntı');
  // Ayrıntıda bir şey değişince (ban, düzeltme) satırın üstü de yenilenir
  const kim = el('div', { class: 'uye-kim' });
  const etiketler = el('div', { class: 'satir' });
  const ustuCiz = (x) => {
    const yas = x.yas ?? yasi(x.dogum_tarihi);
    kim.replaceChildren(
      el('strong', {}, `${x.ad || '(adını yazmadı)'}${yas != null ? `, ${yas}` : ''}`),
      el('span', { class: 'kucuk' }, [CINSIYET_ADI[x.cinsiyet], x.il, x.kurum].filter(Boolean).join(' · ') || 'Profil boş'),
      el('span', { class: 'kucuk' }, `${x.eposta || telefon(x.telefon)} · Kayıt: ${tarih(x.kayit)}`),
    );
    etiketler.replaceChildren(...uyeEtiketleri(x));
  };
  ustuCiz(u);
  return el('article', { class: 'kart uye-kart' }, el('div', { class: 'uye-ust' }, kim, dugme), etiketler, ayrinti);
}

function yasi(dogum) {
  if (!dogum) return null;
  const [y, a, g] = dogum.split('-').map(Number);
  const b = new Date();
  return b.getFullYear() - y - (b.getMonth() + 1 < a || (b.getMonth() + 1 === a && b.getDate() < g) ? 1 : 0);
}

async function uyeAyrintisi(id, kap, tazelendi) {
  const { data: u, error } = await sb.rpc('yonetim_uye', { kisi: id });
  if (error || !u) {
    kap.replaceChildren(el('p', { class: 'hata' }, error ? 'Açılamadı: ' + error.message : 'Bu üye artık yok.'));
    return;
  }
  const yenile = () => uyeAyrintisi(id, kap, tazelendi);
  tazelendi?.({ ...u, sikayet: u.sikayetler.length });
  const fotolar = el('div', { class: 'gorunum' });
  if (u.fotograflar.length) {
    const { data: bag, error: h } = await sb.storage.from('fotograflar').createSignedUrls(u.fotograflar.map((f) => f.yol), 300);
    fotolar.append(...(h ? [el('p', { class: 'hata' }, 'Fotoğraflar açılamadı: ' + h.message)] : u.fotograflar.map((f, i) => {
      const fig = el('figure', {},
        bag[i]?.signedUrl ? el('img', { src: bag[i].signedUrl, alt: `Fotoğraf ${i + 1}` }) : el('p', { class: 'kucuk' }, 'Dosya bulunamadı.'),
        el('button', { class: 'dugme ikincil kucuk-d', onclick: async () => {
          if (await fotoKarar(f, false, fig)) yenile();
        } }, 'Kaldır'));
      return fig;
    })));
  } else fotolar.append(el('p', { class: 'kucuk' }, 'Fotoğrafı yok.'));

  const formKabi = el('div', { hidden: true }, duzeltFormu(u, yenile));
  kap.replaceChildren(
    fotolar,
    el('div', { class: 'bilgi' },
      bilgi('Üye tipi', TIP_ADI[u.uye_tipi] ?? '—'),
      bilgi('Doğum tarihi', gunTarihi(u.dogum_tarihi)),
      bilgi('Boy', u.boy_cm ? `${u.boy_cm} cm` : '—'),
      bilgi('Meslek grubu', u.meslek_grubu ?? '—'),
      bilgi('Kurum', u.kurum ? `${u.kurum} (${u.kurum_goster ? 'profilinde görünüyor' : 'üyelerden gizli'})` : '—'),
      bilgi('Arayış', ARAYIS_ADI[u.arayis] ?? u.arayis ?? '—'),
      bilgi('Fotoğraf gizleme', u.fotograflari_gizle ? 'Açık' : 'Kapalı'),
      bilgi('Plus', u.plus_bitis && new Date(u.plus_bitis) > new Date() ? `${tarih(u.plus_bitis)} tarihine kadar` : 'Tanımlı gün yok'),
      bilgi('Davet eden', u.davet_eden ?? '—'),
      bilgi('Davet ettikleri', u.davet_ettikleri.join(', ') || '—'),
      bilgi('Onu engelleyen', `${u.engelleyen} kişi`),
      bilgi('Yaptığı şikâyet', `${u.ettigi_sikayet} adet`),
    ),
    u.hakkinda ? el('p', { class: 'alinti' }, u.hakkinda) : '',
    u.banli_tarih ? el('p', { class: 'uyari' }, `${tarih(u.banli_tarih)} tarihinde banlandı: ${u.ban_sebebi ?? '—'}`) : '',
    u.davet_askida ? el('p', { class: 'uyari' }, 'Davet hakkı askıda: davet ettiği biri banlandı.') : '',
    u.sikayetler.length ? el('div', {}, el('span', { class: 'etiket' }, 'Hakkındaki şikâyetler'),
      el('ul', { class: 'kucuk' }, u.sikayetler.map((s) =>
        el('li', {}, `${tarih(s.tarih)} · ${s.sebep}${s.durum === 'kapandi' ? ' (kapandı)' : ''}${s.aciklama ? `: ${s.aciklama}` : ''}`)))) : '',
    u.durum === 'inceleme' ? el('p', { class: 'kucuk' }, 'Onaylamak ya da reddetmek için Başvurular sekmesine geç.') : '',
    formKabi,
    el('div', { class: 'kararlar' },
      u.banli_tarih
        ? el('button', { class: 'dugme ikincil', onclick: async () => { if (await banKaldir(u)) yenile(); } }, 'Banı kaldır')
        : el('button', { class: 'dugme', onclick: async () => {
            if (u.grup === 'demo' && !confirm('Bu demo hesabı mağaza incelemesi kullanıyor. Banlarsan uygulama reddedilebilir. Yine de devam edilsin mi?')) return;
            if (await banla(u)) yenile();
          } }, 'Banla'),
      el('button', { class: 'dugme ikincil', onclick: () => (formKabi.hidden = !formKabi.hidden) }, 'Bilgileri düzelt'),
      u.davet_askida ? el('button', { class: 'dugme ikincil', onclick: async () => {
        if (!confirm(`${u.ad ?? 'Bu üye'} yeniden davet gönderebilsin mi?`)) return;
        const { error: h } = await sb.rpc('yonetim_davet_hakki_ac', { kisi: u.id });
        if (h) return mesaj('Açılamadı: ' + h.message, true);
        mesaj('Davet hakkı açıldı.');
        yenile();
      } }, 'Davet hakkını aç') : null,
      el('button', { class: 'dugme sade', onclick: (e) => hesapSil(u, e.currentTarget) }, 'Hesabı sil'),
    ),
  );
}

function duzeltFormu(u, bitince) {
  const ad = el('input', { maxlength: 40, autocomplete: 'off', required: true });
  const dogum = el('input', { type: 'date', required: true });
  const secenek = (deger, metin) => el('option', { value: deger }, metin);
  const cinsiyet = el('select', { required: true }, secenek('', 'Seç'), secenek('kadin', 'Kadın'), secenek('erkek', 'Erkek'));
  const il = el('select', {}, secenek('', 'Seçilmemiş'),
    [...u.iller].sort((a, b) => a.localeCompare(b, 'tr')).map((x) => secenek(x, x)));
  ad.value = u.ad ?? '';
  dogum.value = u.dogum_tarihi ?? '';
  cinsiyet.value = u.cinsiyet ?? '';
  il.value = u.il ?? '';
  return el('form', { class: 'duzelt', onsubmit: async (e) => {
    e.preventDefault();
    if (!confirm(`Yeni bilgiler: ${ad.value.trim()} · ${gunTarihi(dogum.value)} · ${CINSIYET_ADI[cinsiyet.value]} · ${il.value || 'il yok'}\n\nKaydedilsin mi?`)) return;
    const { error } = await sb.rpc('yonetim_uye_duzelt', {
      kisi: u.id, yeni_ad: ad.value.trim(), yeni_dogum: dogum.value, yeni_cinsiyet: cinsiyet.value, yeni_il: il.value || null,
    });
    if (error) return mesaj('Düzeltilemedi: ' + error.message, true);
    mesaj('Üye bilgileri düzeltildi.');
    bitince();
  } },
    el('p', { class: 'kucuk' }, 'Bu bilgiler onaydan sonra üyeye kilitlidir. İsteğin üyenin kendi e-postasından geldiğini kontrol etmeden değiştirme.'),
    el('label', {}, 'Ad ', ad), el('label', {}, 'Doğum tarihi ', dogum), el('label', {}, 'Cinsiyet ', cinsiyet), el('label', {}, 'İl ', il),
    el('button', { class: 'dugme', type: 'submit' }, 'Kaydet'),
  );
}

async function hesapSil(u, dugme) {
  const kimlik = u.eposta || telefon(u.telefon);
  const yazilan = prompt(`${u.ad ?? 'Bu üyenin'} hesabı, fotoğrafları, eşleşmeleri ve mesajları KALICI olarak silinecek. Geri alınamaz.\n\nİstek üyenin kendi e-postasından geldiyse, onaylamak için adresini yaz:\n${kimlik}`);
  if (yazilan == null) return;
  if (yazilan.trim().toLowerCase() !== kimlik.toLowerCase()) return mesaj('Yazdığın adres uyuşmuyor, hesap silinmedi.', true);
  dugme.disabled = true;
  const hata = (metin) => {
    dugme.disabled = false;
    mesaj('Hesap silinemedi: ' + metin, true);
  };
  const { data: dosyalar, error } = await sb.rpc('yonetim_hesap_dosyalari', { kisi: u.id });
  if (error) return hata(error.message);
  const kovalar = {};
  for (const d of dosyalar) (kovalar[d.kova] ??= []).push(d.yol);
  for (const [kova, yollar] of Object.entries(kovalar)) {
    for (let i = 0; i < yollar.length; i += 100) {
      const { error: h } = await sb.storage.from(kova).remove(yollar.slice(i, i + 100));
      if (h) return hata(h.message);
    }
  }
  const { error: silHata } = await sb.rpc('yonetim_hesap_sil', { kisi: u.id });
  if (silHata) return hata(silHata.message);
  await yukle();
  await uyeleriYukle();
  mesaj('Hesap kalıcı olarak silindi.');
}

/** Başka sekmeden (ör. şikâyet) üyeyi açar */
async function uyeyeGit(id, ad) {
  sekmeAc('uyeler', false);
  $('uye-ara').value = '';
  const kap = el('div', {});
  await uyeAyrintisi(id, kap);
  uyeSorgu++; // süren liste isteği bunun üstüne yazmasın
  $('uye-devam').hidden = true;
  $('uye-bulunan').textContent = '';
  $('uye-kartlar').replaceChildren(el('article', { class: 'kart' },
    el('div', { class: 'satir' }, el('h3', {}, ad ?? 'Üye'),
      el('button', { class: 'dugme sade sag', onclick: () => uyeleriYukle() }, 'Bütün üyeler')), kap));
}

// ---------------------------------------------------------------------
// Güvenlik: iki adımlı giriş ve işlem kaydı
// ---------------------------------------------------------------------
async function guvenligiCiz() {
  const [{ data: f, error }, { data: kayitlar, error: h }] = await Promise.all([sb.auth.mfa.listFactors(), sb.rpc('yonetim_kayit_listesi')]);
  const kurulu = f?.totp?.[0];
  $('mfa-durum').textContent = error ? 'Durum okunamadı: ' + error.message : kurulu
    ? 'Açık. Panele girerken şifreden sonra telefonundaki doğrulama uygulamasının kodu istenir.'
    : 'Kapalı. Şu an şifreni öğrenen herkes panele girebilir.';
  $('mfa-kur').hidden = !!error || !!kurulu;
  $('mfa-form').hidden = true;
  $('kayit-liste').replaceChildren(...(h
    ? [el('li', { class: 'hata' }, 'Kayıtlar yüklenemedi: ' + h.message)]
    : kayitlar.length
      ? kayitlar.map((k) => el('li', {}, el('strong', {}, k.islem), ` · ${k.ad ?? '(silinmiş ya da adsız hesap)'}`, el('span', { class: 'kucuk blok' }, `${tarih(k.tarih)} · ${k.yonetici}`)))
      : [el('li', { class: 'kucuk' }, 'Henüz işlem yok.')]));
}

let kurulanFaktor = null;
$('mfa-kur').addEventListener('click', async () => {
  // Yarım kalmış eski kurulum varsa temizlenir
  const { data: eski } = await sb.auth.mfa.listFactors();
  for (const x of (eski?.all ?? []).filter((y) => y.status === 'unverified')) await sb.auth.mfa.unenroll({ factorId: x.id });
  const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', issuer: 'Eş Durumu Yönetim', friendlyName: 'Yönetim paneli' });
  if (error) return mesaj('Kurulum başlatılamadı: ' + error.message, true);
  kurulanFaktor = data.id;
  $('mfa-kare').src = data.totp.qr_code;
  $('mfa-anahtar').textContent = data.totp.secret;
  $('mfa-form').hidden = false;
  $('mfa-kur').hidden = true;
});
$('mfa-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: kurulanFaktor, code: $('mfa-kod').value.replace(/\s/g, '') });
  $('mfa-kod').value = '';
  if (error) return mesaj('Kod kabul edilmedi. Uygulamadaki yeni kodu dene.', true);
  $('mfa-kare').removeAttribute('src');
  $('mfa-anahtar').textContent = '';
  await guvenligiCiz();
  mesaj('İki adımlı giriş açıldı.');
});

// ---------------------------------------------------------------------
// Test üyeleri: listedeki e-postalar belgesiz test üyesi olur
// ---------------------------------------------------------------------
const TEST_DURUMU = { bekleniyor: 'Henüz kaydolmadı', test: 'Test üyesi', normal: 'Normal üye' };

function testleriCiz(d) {
  $('say-test').textContent = d.liste.length;
  $('test-bitis').textContent = d.bitis && new Date(d.bitis) > new Date()
    ? `Test dönemi açık, bitişi: ${tarih(d.bitis)}` : 'Test dönemi kapalı: listedekiler de normal üye olarak kaydolur.';
  $('test-liste').replaceChildren(...d.liste.map((t) => el('div', { class: 'satir' },
    el('span', {}, t.eposta),
    el('span', { class: 'etiket etiket-kutu' }, TEST_DURUMU[t.durum]),
    el('button', { class: 'dugme sade kucuk-d', onclick: async () => {
      if (!confirm(`${t.eposta} listeden çıkarılsın mı?\n\nKaydolmuşsa hesabı açık kalır.`)) return;
      const { error } = await sb.rpc('yonetim_test_eposta_sil', { eposta: t.eposta });
      if (error) return mesaj('Çıkarılamadı: ' + error.message, true);
      yukle();
    } }, 'Çıkar'),
  )));
}

$('test-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const adresler = $('test-eposta').value.split(/[\s,;]+/).filter(Boolean);
  const notlar = [];
  for (const eposta of adresler) {
    const { data, error } = await sb.rpc('yonetim_test_eposta_ekle', { eposta });
    if (error) notlar.push(`${eposta}: ${error.message}`);
    else if (data === 'normal_uye') notlar.push(`${eposta}: zaten normal üye, test üyesine çevrilmedi`);
  }
  $('test-form').reset();
  await yukle();
  mesaj(notlar.length ? notlar.join(' · ') : `${adresler.length} adres listede.`, notlar.length > 0);
});

// ---------------------------------------------------------------------
// Şikâyetler
// ---------------------------------------------------------------------
function sikayetleriCiz(kayitlar) {
  liste('liste-sikayetler', 'say-sikayet', kayitlar, sikayetKarti, 'Açık şikâyet yok.');
}

function sikayetKarti(s) {
  const edilen = s.sikayet_edilen;
  const sohbet = el('div', {});
  const ikisiDeVar = !edilen.silindi && !s.sikayet_eden.silindi;
  return el(
    'article',
    { class: 'kart' },
    el('div', { class: 'satir' },
      el('h3', {}, s.sebep),
      el('span', { class: `etiket etiket-kutu${s.durum === 'inceleniyor' ? ' vurgu' : ''}` },
        s.durum === 'inceleniyor' ? 'İnceleniyor' : 'Açık'),
    ),
    el('div', { class: 'bilgi' },
      bilgi('Şikâyet eden', s.sikayet_eden.silindi ? '(hesabını sildi)' : s.sikayet_eden.ad ?? '—'),
      bilgi('Şikâyet edilen', `${edilen.ad ?? '—'}${edilen.banli ? ' (banlı)' : ''}${edilen.silindi ? ' (hesabını sildi)' : ''}`),
      bilgi('Hakkındaki şikâyet', `${edilen.sikayet_sayisi} adet`),
      bilgi('Tarih', tarih(s.tarih)),
    ),
    s.aciklama ? el('p', {}, s.aciklama) : null,
    el('div', { class: 'belgeler' },
      ikisiDeVar ? el('button', { class: 'dugme ikincil kucuk-d', onclick: (e) => sohbetiAc(s, sohbet, e.currentTarget) }, 'Sohbeti incele') : null,
      !edilen.silindi ? el('button', { class: 'dugme ikincil kucuk-d', onclick: () => uyeyeGit(edilen.id, edilen.ad) }, 'Profili gör') : null,
    ),
    sohbet,
    el('div', { class: 'kararlar' },
      s.durum !== 'inceleniyor'
        ? el('button', { class: 'dugme ikincil', onclick: () => sikayetDurumu(s.id, 'inceleniyor') }, 'İncelemeye al')
        : null,
      el('button', { class: 'dugme ikincil', onclick: () => sikayetDurumu(s.id, 'kapandi') }, 'Kapat'),
      !edilen.banli
        ? el('button', { class: 'dugme', onclick: () => banla(edilen, s.id) }, `${edilen.ad ?? 'Kişiyi'} banla`)
        : null,
    ),
  );
}

async function sohbetiAc(s, kap, dugme) {
  if (!confirm('Sohbet yalnızca bu şikâyeti incelemek için açılır ve açtığın kayda geçer. Devam edilsin mi?')) return;
  dugme.disabled = true;
  const { data, error } = await sb.rpc('yonetim_sikayet_sohbeti', { sikayet: s.id });
  dugme.disabled = false;
  if (error) return mesaj('Sohbet açılamadı: ' + error.message, true);
  const ad = (m) => (m.eden ? s.sikayet_eden.ad : s.sikayet_edilen.ad) ?? '—';
  kap.replaceChildren(!data?.length
    ? el('p', { class: 'kucuk' }, data ? 'Eşleşmişler ama hiç mesaj yok.' : 'Bu iki kişi eşleşmemiş, sohbetleri yok.')
    : el('div', { class: 'sohbet' }, data.map((m) => el('div', { class: `balon${m.eden ? '' : ' edilen'}` },
        el('span', { class: 'etiket' }, `${ad(m)}${m.eden ? '' : ' (şikâyet edilen)'}`),
        el('p', {}, m.metin),
        (m.onceki ?? []).map((o) => el('p', { class: 'kucuk' }, `Düzenlemeden önce: ${o}`)),
        el('span', { class: 'kucuk' }, tarih(m.tarih))))));
}

async function sikayetDurumu(id, durum) {
  const { error } = await sb.rpc('yonetim_sikayet_durumu', { sikayet: id, yeni: durum });
  if (error) return mesaj('Güncellenemedi: ' + error.message, true);
  mesaj(durum === 'kapandi' ? 'Şikâyet kapatıldı.' : 'Şikâyet incelemeye alındı.');
  yukle();
}

async function banla(kisi, sikayetId) {
  const sebep = prompt(`${kisi.ad ?? 'Bu kişi'} neden banlanıyor? (kısa not, yalnızca yönetimde görünür)`);
  if (sebep == null) return;
  if (!sebep.trim()) return mesaj('Ban sebebi yazmalısın.', true);
  const { error } = kisi.silindi
    ? await sb.rpc('yonetim_silinen_banla', { sikayet: sikayetId, sebep })
    : await sb.rpc('yonetim_ban', { kisi: kisi.id, sebep });
  if (error) return mesaj('Banlanamadı: ' + error.message, true);
  if (sikayetId) await sb.rpc('yonetim_sikayet_durumu', { sikayet: sikayetId, yeni: 'kapandi' });
  await yukle();
  mesaj(`${kisi.ad ?? 'Kişi'} banlandı.`);
  return true;
}

// ---------------------------------------------------------------------
// Banlılar
// ---------------------------------------------------------------------
function banlilariCiz(kayitlar) {
  liste('liste-banlilar', 'say-banli', kayitlar, banliKarti, 'Banlı üye yok.');
}

async function banKaldir(p) {
  if (!confirm(`${p.ad ?? 'Bu kişinin'} banı kaldırılsın mı?`)) return;
  const { error } = await sb.rpc('yonetim_ban_kaldir', { kisi: p.id });
  if (error) return mesaj('Kaldırılamadı: ' + error.message, true);
  await yukle();
  mesaj('Ban kaldırıldı.');
  return true;
}

function banliKarti(p) {
  return el(
    'article',
    { class: 'kart' },
    el('h3', {}, p.ad ?? '—'),
    el('div', { class: 'bilgi' }, bilgi('Ban tarihi', tarih(p.banli_tarih)), bilgi('Sebep', p.ban_sebebi ?? '—')),
    el('div', { class: 'kararlar' },
      el('button', {
        class: 'dugme ikincil',
        onclick: () => banKaldir(p),
      }, 'Banı kaldır'),
    ),
  );
}

// ---------------------------------------------------------------------
// Kurum önerileri: üyelerin listede bulamayıp eklediği kurumlar
// ---------------------------------------------------------------------
function kurumlariCiz(kayitlar) {
  liste('liste-kurumlar', 'say-kurum', kayitlar, kurumKarti, 'Bekleyen kurum önerisi yok.');
}

function kurumKarti(k) {
  return el(
    'article',
    { class: 'kart' },
    el('h3', {}, k.ad),
    el('div', { class: 'bilgi' },
      bilgi('İl', k.il ?? '—'),
      bilgi('İlçe', k.ilce ?? '—'),
      bilgi('Kullanan üye', String(k.kullanan ?? 0)),
      bilgi('Önerildi', tarih(k.eklenme)),
    ),
    el('div', { class: 'kararlar' },
      el('button', { class: 'dugme', onclick: () => kurumKarar(k, true) }, 'Onayla'),
      el('button', {
        class: 'dugme ikincil',
        onclick: () => {
          const yeni = prompt('Doğru yazımı gir (kullanan üyelerin profili de güncellenir):', k.ad);
          if (yeni == null || !yeni.trim()) return;
          kurumKarar(k, true, yeni.trim());
        },
      }, 'Düzelterek onayla'),
      el('button', { class: 'dugme ikincil', onclick: () => kurumKarar(k, false) }, 'Reddet'),
    ),
  );
}

async function kurumKarar(k, onay, yeniAd) {
  if (!onay && !confirm(`"${k.ad}" reddedilsin mi? Öneren üye bu adı kullanmaya devam eder, başkaları listede görmez.`)) return;
  const { error } = await sb.rpc('yonetim_kurum_karar', { kurum_id: k.id, onay, yeni_ad: yeniAd ?? null });
  if (error) return mesaj('Kaydedilemedi: ' + error.message, true);
  mesaj(onay ? 'Kurum listeye eklendi.' : 'Öneri reddedildi.');
  yukle();
}

// ---------------------------------------------------------------------
// Açılış
// ---------------------------------------------------------------------
function acilisiCiz(a) {
  const yuzde = (x) => `%${Math.round(Number(x) * 100)}`;
  $('acilis-durum').textContent = a.eslesmeler_acik ? 'Açık' : 'Hazırlık';
  $('acilis-durum').className = `etiket etiket-kutu${a.eslesmeler_acik ? ' vurgu' : ''}`;
  $('acilis-uye').textContent = `${a.dogrulanmis.toLocaleString('tr-TR')} / ${a.hedef_uye.toLocaleString('tr-TR')}`;
  $('acilis-kadin').textContent = `${a.kadin.toLocaleString('tr-TR')} (${yuzde(a.kadin_orani)}, hedef ${yuzde(a.hedef_kadin_orani)})`;
  $('acilis-yuzde').textContent = a.eslesmeler_acik ? '—' : `%${Math.min(99, a.yuzde)}`;
  $('acilis-tarih').textContent = tarih(a.acilis_tarihi);
  if (document.activeElement?.id !== 'hedef-uye') $('hedef-uye').value = a.hedef_uye;
  if (document.activeElement?.id !== 'hedef-oran') $('hedef-oran').value = Math.round(Number(a.hedef_kadin_orani) * 100);
  $('elle-ac').disabled = a.eslesmeler_acik;
  $('acilis-form').querySelectorAll('input, button').forEach((x) => (x.disabled = a.eslesmeler_acik));
}

$('acilis-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const uye = parseInt($('hedef-uye').value, 10);
  const oran = parseInt($('hedef-oran').value, 10);
  if (!(uye > 0) || !(oran >= 0 && oran <= 100)) return mesaj('Geçerli bir sayı ve oran gir.', true);
  if (!confirm(`Açılış koşulu: ${uye} doğrulanmış üye ve en az %${oran} kadın. Kaydedilsin mi?\n\nKoşul şu an sağlanıyorsa eşleşmeler hemen açılır.`)) return;
  const { data, error } = await sb.rpc('yonetim_acilis_ayarla', { hedef_uye: uye, hedef_kadin_orani: oran / 100 });
  if (error) return mesaj('Kaydedilemedi: ' + error.message, true);
  acilisiCiz(data);
  mesaj(data.eslesmeler_acik ? 'Koşul sağlandı: eşleşmeler açıldı!' : 'Açılış koşulu kaydedildi.');
});

$('elle-ac').addEventListener('click', async () => {
  if (!confirm('Eşleşmeler herkes için ŞİMDİ açılsın mı?\n\nDavetlerden kazanılan Plus günleri bugün başlar. Geri alınamaz.')) return;
  const { data, error } = await sb.rpc('yonetim_eslesmeleri_ac');
  if (error) return mesaj('Açılamadı: ' + error.message, true);
  acilisiCiz(data);
  mesaj('Eşleşmeler açıldı.');
});

oturumuKontrolEt();
