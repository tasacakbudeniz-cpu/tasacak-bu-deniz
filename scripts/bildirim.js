// Zamanlanmış bildirim: tk koleksiyonundaki tüm cihazlara gönderir. Bağımlılık yok.
const crypto = require('crypto');
const SA = JSON.parse(process.env.FIREBASE_SA || '{}');
const PID = SA.project_id;
const END = Date.parse('2027-01-27T23:59:59+03:00'); // 1 ay sonra kendiliğinden durur
const MSG = {
  '12': { t: '🌞 Öğle molası yarışması', b: 'Bugünkü bilgi yarışmasına gir, sıralamada yüksel!' },
  '17': { t: '🎬 Yeni fragman ve fotoğraflar', b: 'Keşfet’teki Fragmanlar ve Fotoğraflar bölümüne bir bak.' },
  '20': { t: '🔥 Akşam düellosu zamanı', b: 'Bir rakip seç, puanını topla, haftanın birincisi ol!' }
};
const SLOT = { '0 9 * * *': '12', '0 14 * * *': '17', '0 17 * * *': '20' };
const istHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hour12: false }).format(new Date()));
const hourSlot = () => { const h = istHour(); return h < 15 ? '12' : h < 19 ? '17' : '20'; };

async function accessToken() {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (x) => Buffer.from(x).toString('base64url');
  const h = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const p = b64(JSON.stringify({ iss: SA.client_email, scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = crypto.createSign('RSA-SHA256').update(h + '.' + p).sign(SA.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: h + '.' + p + '.' + sig }) });
  const j = await r.json();
  if (!j.access_token) throw new Error('token: ' + JSON.stringify(j).slice(0, 200));
  return j.access_token;
}

async function listTokens(at) {
  const out = []; let pt = '';
  do {
    const u = `https://firestore.googleapis.com/v1/projects/${PID}/databases/(default)/documents/tk?pageSize=300${pt ? '&pageToken=' + encodeURIComponent(pt) : ''}`;
    const r = await fetch(u, { headers: { Authorization: 'Bearer ' + at } });
    if (!r.ok) throw new Error('liste ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const j = await r.json();
    (j.documents || []).forEach((d) => { const t = d.fields && d.fields.t && d.fields.t.stringValue; if (t) out.push({ tok: t, name: d.name }); });
    pt = j.nextPageToken || '';
  } while (pt);
  return out;
}

async function send(at, tok, m) {
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${PID}/messages:send`, { method: 'POST', headers: { Authorization: 'Bearer ' + at, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: { token: tok, notification: { title: m.t, body: m.b }, android: { priority: 'HIGH' }, data: { slot: m.k } } }) });
  if (r.ok) return 'ok';
  const txt = await r.text();
  if (/UNREGISTERED|INVALID_ARGUMENT|NOT_FOUND/.test(txt)) return 'dead';
  return 'err' + r.status;
}

(async () => {
  if (!PID) { console.log('FIREBASE_SA secret yok'); process.exit(1); }
  if (Date.now() > END) { console.log('Kampanya süresi bitti, gönderilmedi'); return; }
  const k = SLOT[process.argv[2] || ''] || hourSlot();
  const m = { ...MSG[k], k };
  const at = await accessToken();
  const list = await listTokens(at);
  console.log('Hedef cihaz:', list.length, 'slot:', k);
  let ok = 0, dead = 0, err = 0;
  for (let i = 0; i < list.length; i += 20) {
    await Promise.all(list.slice(i, i + 20).map(async (x) => {
      const s = await send(at, x.tok, m);
      if (s === 'ok') ok++;
      else if (s === 'dead') { dead++; await fetch('https://firestore.googleapis.com/v1/' + x.name, { method: 'DELETE', headers: { Authorization: 'Bearer ' + at } }); }
      else err++;
    }));
  }
  console.log(JSON.stringify({ ok, dead, err }));
})().catch((e) => { console.error(e.message); process.exit(1); });
