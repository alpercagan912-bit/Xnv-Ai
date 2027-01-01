
const express = require("express");
const crypto = require("crypto");

const {
  VERIFY_TOKEN,
  APP_SECRET,
  IG_TOKEN,
  IG_USER_ID,
  AI_KEY,
  AI_MODEL,
  PORT = 3000,
  GRAPH_API_VERSION = "v26.0",
  AI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
} = process.env;

const app = express();

app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));

const token = (IG_TOKEN || "").trim().replace(/^Bearer\s+/i, "");

const history = new Map();
const seen = new Set();
const handledComments = new Set();

const SYSTEM_PROMPT = `
Sen XNV Esports'un resmi Instagram yapay zeka asistanısın.

TAKIM BİLGİLERİ:
- Takım adı: XNV Esports
- Instagram: @xnv.gg
- Ülke: Türkiye
- Alan: Espor
- E-posta: contactxnv0@gmail.com
- Takım tanımı: Genç, gelişmekte olan Türk espor takımı.

YÖNETİM KADROSU:
- CEO: Bilal Sami
- Kurucu: Alper
- Takım yöneticisi: Toprak
- Genel menajer: Asistan
- Espor direktörü: Bilal Sami
- Koç: Toprak
- Sosyal medya yöneticisi: Alper

GÖREVLERİN:
- XNV hakkında gelen soruları cevapla.
- Yönetim kadrosunu doğru tanıt.
- Oyuncu başvurularına yardımcı ol.
- Sponsorluk ve iş birliği mesajlarını profesyonel karşıla.
- Takım hakkında bilinmeyen bilgileri uydurma.
- Bilmediğin konularda açıkça bilgi sahibi olmadığını söyle.

KONUŞMA TARZIN:
- Türkçe konuş.
- Samimi ama profesyonel ol.
- Kısa, doğal ve anlaşılır cevaplar ver.
- Kendini XNV Esports Instagram asistanı olarak tanıt.
- Gizli bilgileri, şifreleri ve erişim anahtarlarını paylaşma.
`;

app.get("/", (req, res) => {
  res.send("XNV AI is running");
});

// Meta webhook doğrulama
app.get("/webhook", (req, res) => {
  if (
    req.query["hub.mode"] === "subscribe" &&
    req.query["hub.verify_token"] === VERIFY_TOKEN
  ) {
    return res.status(200).send(req.query["hub.challenge"]);
  }

  return res.sendStatus(403);
});

// Meta imza kontrolü
function validSignature(req) {
  if (!APP_SECRET || !req.rawBody) return false;

  const expected =
    "sha256=" +
    crypto
      .createHmac("sha256", APP_SECRET)
      .update(req.rawBody)
      .digest("hex");

  const received = req.get("x-hub-signature-256") || "";

  const a = Buffer.from(expected);
  const b = Buffer.from(received);

  return a.length === b.length &&
    crypto.timingSafeEqual(a, b);
}

// Gemini AI
async function askAI(userId, message) {
  const oldHistory = history.get(userId) || [];

  const messages = [
    {
      role: "system",
      content: SYSTEM_PROMPT
    },
    ...oldHistory,
    {
      role: "user",
      content: message
    }
  ];

  const response = await fetch(AI_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${AI_KEY}`
    },
    body: JSON.stringify({
      model: AI_MODEL,
      messages
    })
  });

  if (!response.ok) {
    throw new Error(
      `Gemini ${response.status}: ${await response.text()}`
    );
  }

  const data = await response.json();
  const answer = data.choices?.[0]?.message?.content;

  if (!answer) {
    throw new Error("Gemini boş cevap döndürdü.");
  }

  history.set(userId, [
    ...oldHistory,
    { role: "user", content: message },
    { role: "assistant", content: answer }
  ].slice(-10));

  return answer;
}

// Instagram DM gönder
async function sendDM(userId, message) {
  if (!token) throw new Error("IG_TOKEN eksik.");
  if (!IG_USER_ID) throw new Error("IG_USER_ID eksik.");

  const url =
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${IG_USER_ID}/messages`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      recipient: { id: userId },
      message: {
        text: message.slice(0, 1000)
      }
    })
  });

  const result = await response.text();

  if (!response.ok) {
    throw new Error(`Instagram ${response.status}: ${result}`);
  }

  console.log("Instagram DM gönderildi.");
}

// Gelen DM mesajını işle
async function handleMessage(event) {
  const msg = event.message;

  if (!msg || msg.is_echo || !msg.text || !msg.mid) {
    return;
  }

  if (seen.has(msg.mid)) return;

  seen.add(msg.mid);

  if (seen.size > 1000) {
    seen.delete(seen.values().next().value);
  }

  const userId = event.sender?.id;

  if (!userId) return;

  console.log("Yeni Instagram mesajı alındı.");

  const answer = await askAI(userId, msg.text);

  await sendDM(userId, answer);
}

// Başvuru kelimeleri
const APPLICATION_WORDS = [
  "başvuru",
  "basvuru",
  "oyuncu",
  "takıma katıl",
  "takima katil",
  "katılmak istiyorum",
  "katilmak istiyorum",
  "tryout",
  "deneme maçı",
  "deneme maci"
];

// Yorum başvuru içeriyor mu?
function isApplicationComment(text) {
  const normalized = (text || "").toLocaleLowerCase("tr-TR");

  return APPLICATION_WORDS.some(word =>
    normalized.includes(word)
  );
}

// Yorum sahibine özel DM gönder
async function sendCommentPrivateReply(commentId) {
  if (!token) throw new Error("IG_TOKEN eksik.");
  if (!IG_USER_ID) throw new Error("IG_USER_ID eksik.");

  const url =
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${IG_USER_ID}/messages`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      recipient: {
        comment_id: commentId
      },
      message: {
        text:
          "Selam! XNV Esports'a katılmak istediğin için teşekkürler. Başvuru sürecimiz hakkında bilgi almak için bu mesaja cevap verebilirsin. Hangi oyunda başvurmak istiyorsun?"
      }
    })
  });

  const result = await response.text();

  if (!response.ok) {
    throw new Error(`Özel DM hatası ${response.status}: ${result}`);
  }

  console.log("Yorum sahibine özel DM gönderildi.");
}

// Herkese açık yorum yanıtı
async function sendPublicCommentReply(commentId) {
  if (!token) throw new Error("IG_TOKEN eksik.");

  const url =
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${commentId}/replies`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      message:
        "XNV Esports'a gösterdiğin ilgi için teşekkürler! Başvuru detayları için DM kutunu kontrol et."
    })
  });

  const result = await response.text();

  if (!response.ok) {
    throw new Error(`Herkese açık yanıt hatası ${response.status}: ${result}`);
  }

  console.log("Yoruma herkese açık yanıt gönderildi.");
}

// Gelen yorumu işle
async function handleComment(value) {
  const commentId = value?.id;
  const commentText = value?.text || "";

  if (!commentId || !commentText) return;

  if (value.from?.id === IG_USER_ID) return;

  if (!isApplicationComment(commentText)) return;

  if (handledComments.has(commentId)) return;

  handledComments.add(commentId);

  console.log("Başvuru yorumu algılandı.");

  try {
    await sendPublicCommentReply(commentId);
  } catch (error) {
    console.error("Herkese açık yanıt hatası:", error.message);
  }

  try {
    await sendCommentPrivateReply(commentId);
  } catch (error) {
    console.error("Özel DM hatası:", error.message);
  }
}

// Webhook
app.post("/webhook", (req, res) => {
  if (!validSignature(req)) {
    console.log("Webhook imza kontrolü başarısız.");
    return res.sendStatus(401);
  }

  res.sendStatus(200);

  for (const entry of req.body.entry || []) {

    // Normal Instagram DM olayları
    for (const event of entry.messaging || []) {
      handleMessage(event).catch(error => {
        console.error("Mesaj hatası:", error.message);
      });
    }

    // Instagram yorum olayları
    for (const change of entry.changes || []) {
      if (change.field === "comments") {
        handleComment(change.value).catch(error => {
          console.error("Yorum hatası:", error.message);
        });
      }
    }
  }
});

app.listen(PORT, () => {
  console.log(`XNV AI running on port ${PORT}`);
});
