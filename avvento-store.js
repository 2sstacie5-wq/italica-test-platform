// Учасники адвент-календаря (/avvento): прогрес кожного учня зберігається на сервері (data/avvento.json).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DATA_DIR = path.join(__dirname, "data");
const FILE = path.join(DATA_DIR, "avvento.json");
const SECRET_FILE = path.join(DATA_DIR, "avvento-secret");

function ensure() { if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true }); }
let cache = null;
function load() {
  if (cache) return cache;
  ensure();
  try { cache = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (e) { cache = { players: {} }; }
  if (!cache.players) cache.players = {};
  return cache;
}
function persist() {
  ensure();
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 1), "utf8");
  fs.renameSync(tmp, FILE);
}

let secret = null;
function getSecret() {
  if (secret) return secret;
  if (process.env.AVVENTO_SECRET) return (secret = process.env.AVVENTO_SECRET);
  ensure();
  if (!fs.existsSync(SECRET_FILE)) fs.writeFileSync(SECRET_FILE, crypto.randomBytes(32).toString("hex"), "utf8");
  return (secret = fs.readFileSync(SECRET_FILE, "utf8").trim());
}
const mac = (s) => crypto.createHmac("sha256", getSecret()).update(s).digest("base64url");
function eq(a, b) { const A = Buffer.from(String(a)), B = Buffer.from(String(b)); return A.length === B.length && crypto.timingSafeEqual(A, B); }

function signSession(id) { return `${id}.${mac("p." + id)}`; }
function verifySession(tok) {
  const [id, m] = String(tok || "").split(".");
  if (!id || !m || !eq(m, mac("p." + id))) return null;
  return load().players[id] || null;
}
function signTest() { const t = String(Date.now()); return `${t}.${mac("test." + t)}`; }
function verifyTest(tok) {
  const [t, m] = String(tok || "").split(".");
  return !!(t && m && eq(m, mac("test." + t)) && Date.now() - Number(t) < 30 * 24 * 3600 * 1000);
}

const normContact = (c) => String(c || "").trim().toLowerCase().replace(/\s+/g, "").replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/$/, "");
const ALPH = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const rcode = (n) => Array.from(crypto.randomBytes(n), (b) => ALPH[b % ALPH.length]).join("");

function byContact(contact) {
  const c = normContact(contact);
  return Object.values(load().players).find((p) => p.contactKey === c) || null;
}
function create(name, contact) {
  const db = load();
  const id = crypto.randomUUID();
  const p = {
    id, name: String(name).trim().slice(0, 40), contact: String(contact).trim().slice(0, 80), contactKey: normContact(contact),
    loginCode: rcode(6), createdAt: new Date().toISOString(), lastSeen: new Date().toISOString(),
    opened: {}, answered: {}, tries: {}, pts: 0, quiz: { attempts: 0, best: 0, passed: false, code: null, passedAt: null, redeemed: false }, pending: null,
  };
  db.players[id] = p; persist(); return p;
}
function update(id, fn) { const p = load().players[id]; if (!p) return null; fn(p); persist(); return p; }
function remove(id) { const db = load(); delete db.players[id]; persist(); }
function all() { return Object.values(load().players); }
function promoCode(prefix) {
  const used = new Set(all().map((p) => p.quiz && p.quiz.code).filter(Boolean));
  let c; do { c = `${prefix}-${rcode(4)}`; } while (used.has(c));
  return c;
}

module.exports = { signSession, verifySession, signTest, verifyTest, normContact, byContact, create, update, remove, all, promoCode, eq };
