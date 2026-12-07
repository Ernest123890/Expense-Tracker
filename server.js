const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(process.env.DATA_DIR || __dirname, "data.json");
const CATEGORIES = ["food", "transport", "bills", "fun"];

// ---- storage (a simple JSON file) ----
let db = {
  users: [],
  expenses: [],
  site: {
    headline: "See where your money goes.",
    lead: "Personal Expense Tracker helps you understand your spending. Record each purchase under a category like food or transport, then see the total for every category at a glance.",
  },
};
if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));

// ---- passwords: salted scrypt hashes, never stored as plain text ----
const hash = (pw) => {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + crypto.scryptSync(pw, salt, 64).toString("hex");
};
const verify = (pw, stored) => {
  const [salt, h] = stored.split(":");
  const a = Buffer.from(h, "hex");
  const b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// ---- admin account comes from environment variables ----
const AU = (process.env.ADMIN_USERNAME || "").toLowerCase();
const AP = process.env.ADMIN_PASSWORD;
if (AU && AP && AP.length >= 8 && !db.users.some((u) => u.username === AU)) {
  db.users.push({ id: crypto.randomUUID(), username: AU, pass: hash(AP), role: "admin", created: Date.now() });
  save();
}
if (!db.users.some((u) => u.role === "admin")) {
  console.warn("No admin yet. Set ADMIN_USERNAME and ADMIN_PASSWORD (8+ characters) and restart.");
}

// ---- sessions ----
const sessions = new Map(); // token -> { userId, exp }
const WEEK = 7 * 24 * 3600 * 1000;
const getToken = (req) => {
  const c = (req.headers.cookie || "").split(";").map((s) => s.trim()).find((s) => s.startsWith("sid="));
  return c ? c.slice(4) : null;
};
const getUser = (req) => {
  const s = sessions.get(getToken(req));
  if (!s || s.exp < Date.now()) return null;
  return db.users.find((u) => u.id === s.userId) || null;
};
const startSession = (req, res, user) => {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, { userId: user.id, exp: Date.now() + WEEK });
  res.setHeader("Set-Cookie", `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${WEEK / 1000}${req.secure ? "; Secure" : ""}`);
};
const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role });

// ---- middleware ----
app.use(express.json({ limit: "10kb" }));
app.use((req, res, next) => {
  if ((req.method === "POST" || req.method === "PUT") && !req.is("json")) return res.status(415).json({ error: "JSON only." });
  next();
});
const attempts = new Map();
const limit = (req, res, next) => {
  const now = Date.now(), a = (attempts.get(req.ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  if (a.length >= 10) return res.status(429).json({ error: "Too many tries. Wait 15 minutes and try again." });
  a.push(now);
  attempts.set(req.ip, a);
  next();
};
const needUser = (req, res, next) => {
  req.user = getUser(req);
  req.user ? next() : res.status(401).json({ error: "Please log in." });
};
const needAdmin = (req, res, next) =>
  needUser(req, res, () => (req.user.role === "admin" ? next() : res.status(403).json({ error: "Admins only." })));

// ---- auth ----
const clean = (v) => String(v || "").trim().toLowerCase();
app.post("/api/signup", limit, (req, res) => {
  const username = clean(req.body.username), password = String(req.body.password || "");
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: "Username: 3-20 letters, numbers or underscores." });
  if (password.length < 8 || password.length > 100) return res.status(400).json({ error: "Password must be at least 8 characters." });
  if (db.users.some((u) => u.username === username)) return res.status(409).json({ error: "That username is taken." });
  const user = { id: crypto.randomUUID(), username, pass: hash(password), role: "user", created: Date.now() };
  db.users.push(user);
  save();
  startSession(req, res, user);
  res.json({ user: publicUser(user) });
});
app.post("/api/login", limit, (req, res) => {
  const user = db.users.find((u) => u.username === clean(req.body.username));
  if (!user || !verify(String(req.body.password || ""), user.pass)) return res.status(401).json({ error: "Wrong username or password." });
  startSession(req, res, user);
  res.json({ user: publicUser(user) });
});
app.post("/api/logout", (req, res) => {
  sessions.delete(getToken(req));
  res.setHeader("Set-Cookie", "sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
  res.json({ ok: true });
});
app.get("/api/me", (req, res) => {
  const u = getUser(req);
  res.json({ user: u ? publicUser(u) : null });
});

// ---- expenses (each user sees only their own) ----
app.get("/api/expenses", needUser, (req, res) => {
  res.json({ expenses: db.expenses.filter((e) => e.userId === req.user.id) });
});
app.post("/api/expenses", needUser, (req, res) => {
  const category = String(req.body.category), amount = Math.round(Number(req.body.amount));
  if (!CATEGORIES.includes(category)) return res.status(400).json({ error: "Unknown category." });
  if (!(amount > 0 && amount < 100000000)) return res.status(400).json({ error: "Enter a valid amount." });
  const e = { id: crypto.randomUUID(), userId: req.user.id, category, amount, date: Date.now() };
  db.expenses.push(e);
  save();
  res.json({ expense: e });
});

// ---- site text (public) and admin tools ----
app.get("/api/site", (req, res) => res.json(db.site));
app.put("/api/admin/site", needAdmin, (req, res) => {
  const headline = String(req.body.headline || "").trim().slice(0, 120);
  const lead = String(req.body.lead || "").trim().slice(0, 500);
  if (!headline || !lead) return res.status(400).json({ error: "Headline and description are required." });
  db.site = { headline, lead };
  save();
  res.json(db.site);
});
app.get("/api/admin/users", needAdmin, (req, res) => {
  res.json({
    users: db.users.map((u) => ({
      id: u.id, username: u.username, role: u.role, created: u.created,
      expenses: db.expenses.filter((e) => e.userId === u.id).length,
    })),
  });
});
app.delete("/api/admin/users/:id", needAdmin, (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: "You cannot delete your own admin account." });
  db.users = db.users.filter((u) => u.id !== req.params.id);
  db.expenses = db.expenses.filter((e) => e.userId !== req.params.id);
  for (const [t, s] of sessions) if (s.userId === req.params.id) sessions.delete(t);
  save();
  res.json({ ok: true });
});

app.use(express.static(path.join(__dirname, "public")));
app.listen(PORT, () => console.log("Running on port " + PORT));
