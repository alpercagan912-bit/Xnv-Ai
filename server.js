const express = require("express");

const app = express();
app.use(express.json());

app.get("/", (req, res) => {
  res.send("XNV AI is running!");
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", name: "XNV AI" });
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`XNV AI running on port ${PORT}`);
});
