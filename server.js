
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
  SYSTEM_PROMPT =
    "Sen XNV Esports takımının Instagram yapay zeka asistanısın. Türkçe, samimi, kısa ve profesyonel cevap ver. Bilmediğin bilgileri uydurma. Gerektiğinde kullanıcıya takım hakkında bilgi almak için iletişim kurmasını söyle. Bir yapay zeka asistanı olduğunu gizleme."
} = process.env;

const app = express();

app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = Buffer.from(buf);
  }
}));

app.get("/", (req, res) => {
  res.send("XNV AI is running!");
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", name: "XNV AI" });
});

// Meta webhook doğrulaması
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
});

// Meta imza kontrolü
function validSignature(req) {
  if (!APP_SECRET || !req.rawBody) return false;

  const signature =
    req.get("x-hub-signature-256") || "";

  const expected =
    "sha256=" +
    crypto
      .createHmac("sha256", APP_SECRET)
      .update(req.rawBody)
      .digest("hex");

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);

  return (
    a.length === b.length &&
    crypto.timingSafeEqual(a, b)
  );
}

const history = new Map();
const seen = new Set();

async function askAI(messages) {
  if (!AI_KEY || !AI_MODEL) {
    throw new Error("AI_KEY veya AI_MODEL eksik");
  }

  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${AI_KEY}`
      },
      body: JSON.stringify({
        model: AI_MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          ...messages
        ]
      })
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      `Gemini ${response.status}: ${JSON.stringify(data)}`
    );
  }

  const answer = data.choices?.[0]?.message?.content;

  if (!answer || typeof answer !== "string") {
    throw new Error("Gemini boş cevap döndürdü");
  }

  return answer.trim();
}

async function sendDM(recipientId, message) {
  if (!IG_TOKEN || !IG_USER_ID) {
    throw new Error("Instagram token veya User ID eksik");
  }

  const url =
    `https://graph.instagram.com/${GRAPH_API_VERSION}/${IG_USER_ID}/messages`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${IG_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      recipient: { id: recipientId },
      message: { text: message.slice(0, 1000) }
    })
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      `Instagram ${response.status}: ${JSON.stringify(data)}`
    );
  }

  return data;
}

async function handleMessage(event) {
  const msg = event.message;

  if (
    !msg ||
    msg.is_echo ||
    !msg.text ||
    !msg.mid ||
    !event.sender?.id ||
    seen.has(msg.mid)
  ) {
    return;
  }

  seen.add(msg.mid);

  if (seen.size > 1000) {
    seen.delete(seen.values().next().value);
  }

  const userId = event.sender.id;

  const chat = [
    ...(history.get(userId) || []),
    { role: "user", content: msg.text }
  ].slice(-10);

  const answer = await askAI(chat);

  await sendDM(userId, answer);

  history.set(userId, [
    ...chat,
    { role: "assistant", content: answer }
  ].slice(-10));

  console.log("XNV AI cevap gönderdi.");
}

// Instagram webhook
app.post("/webhook", (req, res) => {
  if (!validSignature(req)) {
    console.error("Webhook imza kontrolü başarısız");
    return res.sendStatus(401);
  }

  res.sendStatus(200);

  for (const entry of req.body.entry || []) {
    for (const event of entry.messaging || []) {
      handleMessage(event).catch(error => {
        console.error("Mesaj hatası:", error.message);
      });
    }
  }
});

app.listen(PORT, () => {
  console.log(`XNV AI port ${PORT} üzerinde çalışıyor`);
});
