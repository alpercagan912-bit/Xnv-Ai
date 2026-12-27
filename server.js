const express = require("express");

const app = express();
app.use(express.json());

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

  if (
    mode === "subscribe" &&
    token === process.env.VERIFY_TOKEN
  ) {
    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
});

// Gelen Instagram olayları
app.post("/webhook", (req, res) => {
  console.log("Webhook event received");
  res.sendStatus(200);
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`XNV AI running on port ${PORT}`);
});
