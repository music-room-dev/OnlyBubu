// ONLYBUBU - simple Express + SQLite backend
const express = require("express");
const sqlite3 = require("sqlite3").verbose();
const path = require("path");
const bodyParser = require("body-parser");
const cors = require("cors");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, "db.sqlite");

// static files from /public
app.use(express.static(path.join(__dirname, "public")));
app.use(bodyParser.json());
app.use(cors());

// create DB file if not exists (sqlite will create automatically when connecting)
const db = new sqlite3.Database(DB_FILE, (err) => {
  if (err) {
    console.error("Failed to open DB:", err);
    process.exit(1);
  }
  console.log("Connected to SQLite DB:", DB_FILE);
});

// Initialize tables
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      wallet INTEGER DEFAULT 250,
      subscribed INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT,
      text TEXT,
      likes INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT,        -- 'img' or 'video' or 'short'
      src TEXT,         -- path under /assets/
      title TEXT,
      premium INTEGER DEFAULT 0, -- 1 = premium content (requires subscription)
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
});

// Utility: create a default user if not exists (for quick testing)
function ensureDefaultContent() {
  // Insert a default comment if none exist
  db.get("SELECT COUNT(*) AS c FROM comments", (err, row) => {
    if (!err && row && row.c === 0) {
      db.run(
        "INSERT INTO comments (username, text, likes) VALUES (?, ?, ?)",
        ["Andrei", "Frate, clipul ăsta e super sussy! #bubu", 3]
      );
    }
  });

  // Insert some media placeholders if none exist
  db.get("SELECT COUNT(*) AS c FROM media", (err, row) => {
    if (!err && row && row.c === 0) {
      const items = [
        { type: "img", src: "assets/img1.png", title: "Bubu vibes 1", premium: 0 },
        { type: "img", src: "assets/img2.png", title: "Bubu vibes 2", premium: 0 },
        { type: "video", src: "assets/clip1.mp4", title: "Clip 1", premium: 0 },
        { type: "video", src: "assets/supreme_clip.mp4", title: "Bubu Supreme (premium)", premium: 1 },
        { type: "short", src: "assets/short1.mp4", title: "BubuShorts #1", premium: 0 },
        { type: "short", src: "assets/short2.mp4", title: "BubuShorts #2", premium: 0 }
      ];
      const stmt = db.prepare("INSERT INTO media (type, src, title, premium) VALUES (?, ?, ?, ?)");
      items.forEach(i => stmt.run(i.type, i.src, i.title, i.premium));
      stmt.finalize();
    }
  });
}
ensureDefaultContent();

// --- API routes ---

// Create or return user. POST { username }
app.post("/api/user", (req, res) => {
  const username = (req.body.username || "").trim();
  if (!username) return res.status(400).json({ error: "username required" });
  db.serialize(() => {
    db.run(
      "INSERT OR IGNORE INTO users (username, wallet, subscribed) VALUES (?, 250, 0)",
      [username],
      function (err) {
        if (err) return res.status(500).json({ error: err.message });
        db.get("SELECT id, username, wallet, subscribed FROM users WHERE username = ?", [username], (err, user) => {
          if (err) return res.status(500).json({ error: err.message });
          res.json(user);
        });
      }
    );
  });
});

// GET /api/wallet/:username
app.get("/api/wallet/:username", (req, res) => {
  const username = req.params.username;
  db.get("SELECT wallet, subscribed FROM users WHERE username = ?", [username], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: "user not found" });
    res.json(row);
  });
});

// POST /api/subscribe  { username }
// charges 20 from wallet if possible and set subscribed = 1
app.post("/api/subscribe", (req, res) => {
  const username = (req.body.username || "").trim();
  if (!username) return res.status(400).json({ error: "username required" });
  db.get("SELECT wallet, subscribed FROM users WHERE username = ?", [username], (err, user) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!user) return res.status(404).json({ error: "user not found" });
    if (user.subscribed) return res.json({ success: false, message: "already subscribed", wallet: user.wallet, subscribed: 1 });

    const price = 20;
    if (user.wallet < price) {
      return res.json({ success: false, message: "not enough funds", wallet: user.wallet, subscribed: 0 });
    }
    db.run("UPDATE users SET wallet = wallet - ?, subscribed = 1 WHERE username = ?", [price, username], function (err) {
      if (err) return res.status(500).json({ error: err.message });
      db.get("SELECT wallet, subscribed FROM users WHERE username = ?", [username], (err, updated) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, wallet: updated.wallet, subscribed: updated.subscribed });
      });
    });
  });
});

// GET comments (shared)
app.get("/api/comments", (req, res) => {
  db.all("SELECT id, username, text, likes, created_at FROM comments ORDER BY created_at DESC", [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// POST new comment { username, text }
app.post("/api/comments", (req, res) => {
  const username = (req.body.username || "anon").trim();
  const text = (req.body.text || "").trim();
  if (!text) return res.status(400).json({ error: "text required" });
  db.run("INSERT INTO comments (username, text, likes) VALUES (?, ?, 0)", [username, text], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    db.get("SELECT id, username, text, likes, created_at FROM comments WHERE id = ?", [this.lastID], (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(row);
    });
  });
});

// POST like comment
app.post("/api/comments/:id/like", (req, res) => {
  const id = Number(req.params.id);
  db.run("UPDATE comments SET likes = likes + 1 WHERE id = ?", [id], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    db.get("SELECT id, likes FROM comments WHERE id = ?", [id], (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(row);
    });
  });
});

// GET media list (gallery & shorts)
app.get("/api/media", (req, res) => {
  db.all("SELECT id, type, src, title, premium FROM media ORDER BY created_at DESC", [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// Add media (admin usage) POST { type, src, title, premium }
app.post("/api/media", (req, res) => {
  const { type, src, title } = req.body;
  const premium = req.body.premium ? 1 : 0;
  if (!type || !src) return res.status(400).json({ error: "type and src required" });
  db.run("INSERT INTO media (type, src, title, premium) VALUES (?, ?, ?, ?)", [type, src, title || "", premium], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    db.get("SELECT id, type, src, title, premium FROM media WHERE id = ?", [this.lastID], (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(row);
    });
  });
});

// Basic health
app.get("/api/health", (req, res) => res.json({ ok: true, env: process.env.NODE_ENV || "production" }));

// Send index.html for any unknown route (single page app)
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// Start server
app.listen(PORT, () => {
  console.log(`ONLYBUBU server running on http://localhost:${PORT} (PORT=${PORT})`);
});
