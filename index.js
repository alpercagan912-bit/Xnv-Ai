const express = require('express');
const crypto = require('crypto');

const {
  VERIFY_TOKEN, APP_SECRET, IG_TOKEN, AI_KEY, AI_MODEL,
  AI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  SYSTEM_PROMPT = 'Sen bu Instagram hesabının yapay zeka asistanısın. Kısa, samimi ve Türkçe cevap ver. Bilmediğin şeyi uydurma.',
  PORT = 3000,
} = process.env;

const app = express();
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));

app.get('/', (req, res) => res.send('OK'));

// Meta webhook doğrulaması
app.get('/webhook', (req, res) => {
  if (VERIFY_TOKEN && req.query['hub.verify_token'] === VERIFY_TOKEN) {
    return res.send(req.query['hub.challenge']);
  }
  res.sendStatus(403);
});

// İstek gerçekten Meta'dan mı geliyor
function validSignature(req) {
  if (!APP_SECRET || !req.rawBody) return false;
  const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', APP_SECRET).update(req.rawBody).digest('hex'));
  const got = Buffer.from(req.get('x-hub-signature-256') || '');
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

const history = new Map(); // kullanıcı başına son mesajlar (yeniden başlayınca silinir)
const seen = new Set();    // aynı mesaja iki kez cevap vermemek için

async function askAI(messages) {
  const r = await fetch(AI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${AI_KEY}` },
    body: JSON.stringify({ model: AI_MODEL, messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages] }),
  });
  if (!r.ok) throw new Error(`AI ${r.status}: ${await r.text()}`);
  const data = await r.json();
  return data.choices[0].message.content;
}

async function sendDM(userId, text) {
  const r = await fetch('https://graph.instagram.com/me/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${IG_TOKEN}` },
    body: JSON.stringify({ recipient: { id: userId }, message: { text: text.slice(0, 500) } }),
  });
  if (!r.ok) throw new Error(`Instagram ${r.status}: ${await r.text()}`);
}

async function handle(event) {
  const msg = event.message;
  if (!msg || msg.is_echo || !msg.text || seen.has(msg.mid)) return;
  seen.add(msg.mid);
  if (seen.size > 1000) seen.delete(seen.values().next().value);

  const userId = event.sender.id;
  const chat = [...(history.get(userId) || []), { role: 'user', content: msg.text }];
  const reply = await askAI(chat);
  await sendDM(userId, reply);
  history.set(userId, [...chat, { role: 'assistant', content: reply }].slice(-10));
}

app.post('/webhook', (req, res) => {
  console.log('Webhook geldi');
  if (!validSignature(req)) {
    console.error('İmza hatalı: APP_SECRET yanlış olabilir');
    return res.sendStatus(401);
  }
  res.sendStatus(200); // Meta'ya hemen cevap ver
  for (const entry of req.body.entry || []) {
    for (const event of entry.messaging || []) {
      handle(event).catch((err) => console.error(err.message));
    }
  }
});

// Açılışta hesabı mesaj bildirimlerine abone et ve sonucu loga yaz
async function subscribe() {
  const r = await fetch('https://graph.instagram.com/me/subscribed_apps?subscribed_fields=messages', {
    method: 'POST',
    headers: { Authorization: `Bearer ${IG_TOKEN}` },
  });
  console.log('Abonelik:', r.status, await r.text());
}

app.listen(PORT, () => {
  console.log(`Port ${PORT} dinleniyor`);
  subscribe().catch((err) => console.error('Abonelik hatası:', err.message));
});
