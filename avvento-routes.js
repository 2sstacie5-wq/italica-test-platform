// Маршрути адвент-календаря: публічна сторінка /avvento + API учня + адмінка.
const path = require("path");
const { YEAR, PROMO_PREFIX, PASS_SCORE, QUIZ_LEN, DAYS } = require("./avvento-data");
const st = require("./avvento-store");
const N = DAYS.length;

function readCookie(req, name) {
  const m = (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(name + "="));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
function kyiv() {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const [y, m, d] = p.split("-").map(Number); return { y, m, d, iso: p };
}
function availFor(req) {
  if (st.verifyTest(readCookie(req, "av_test"))) return { avail: N, test: true };
  const t = kyiv();
  if (t.y > YEAR || (t.y === YEAR && t.m === 12 && t.d > N)) return { avail: N, test: false };
  if (t.y === YEAR && t.m === 12) return { avail: t.d, test: false };
  return { avail: 0, test: false };
}

// детермінований shuffle, щоб варіанти питання дня були однакові для всіх
function rnd(seed) { return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; }
function shuffle(a, seed) { const r = rnd(seed), b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
const short = (s) => s.split(/[.(]/)[0].trim();
function dayQuestion(i) {
  const x = DAYS[i];
  if (x.q) return { t: x.q.t, opts: shuffle(x.q.o, i + 7), ans: x.q.o[0] };
  const others = shuffle(DAYS.map((_, k) => k).filter((k) => k !== i), i * 31 + 5).slice(0, 2).map((k) => short(DAYS[k].mean));
  const ans = short(x.mean);
  return { t: "Що означає «" + x.it + "»?", opts: shuffle([ans, ...others], i * 13 + 3), ans };
}
function buildQuiz() {
  const seed = (Date.now() % 100000) + 1;
  const idx = shuffle(DAYS.map((_, i) => i), seed).slice(0, QUIZ_LEN);
  return idx.map((i, k) => {
    const x = DAYS[i], type = k % 3;
    const pool = shuffle(DAYS.map((_, j) => j).filter((j) => j !== i), seed + i).slice(0, 3);
    if (type === 0) { const ans = short(x.mean); return { t: "Що означає «" + x.it + "»?", ans, opts: shuffle([ans, ...pool.map((j) => short(DAYS[j].mean))], seed + k) }; }
    if (type === 1) { const ans = x.it; return { t: "Як італійці скажуть: «" + short(x.mean).toLowerCase() + "»?", ans, opts: shuffle([ans, ...pool.map((j) => DAYS[j].it)], seed + k) }; }
    const ans = x.uk; return { t: "Український відповідник до «" + x.it + "» —", ans, opts: shuffle([ans, ...pool.map((j) => DAYS[j].uk)], seed + k) };
  });
}

function streak(p, avail) { let d = avail; if (d >= 1 && !p.opened[d]) d--; let s = 0; while (d >= 1 && p.opened[d]) { s++; d--; } return s; }
function shortName(n) { const parts = String(n).trim().split(/\s+/); return parts[0] + (parts[1] ? " " + parts[1][0] + "." : ""); }

function stateFor(req, p) {
  const { avail, test } = availFor(req);
  const days = DAYS.map((x, i) => {
    const d = i + 1;
    if (d > avail) return { d, locked: true };
    const q = dayQuestion(i);
    const out = { d, it: x.it, lit: x.lit, mean: x.mean, uk: x.uk, ex: x.ex, exu: x.exu, q: { t: q.t, opts: q.opts } };
    if (p && p.answered[d]) out.q.ans = q.ans;
    return out;
  });
  const board = st.all().filter((x) => x.pts > 0).sort((a, b) => b.pts - a.pts || Object.keys(b.opened).length - Object.keys(a.opened).length).slice(0, 10)
    .map((x) => ({ name: shortName(x.name), pts: x.pts, me: !!(p && x.id === p.id) }));
  const res = { avail, test, total: N, today: kyiv().iso, days, board, passScore: PASS_SCORE, quizLen: QUIZ_LEN };
  if (p) {
    res.player = { name: p.name, loginCode: p.loginCode, pts: p.pts, opened: p.opened, answered: p.answered, streak: streak(p, avail),
      quiz: { attempts: p.quiz.attempts, best: p.quiz.best, passed: p.quiz.passed, code: p.quiz.code, passedAt: p.quiz.passedAt },
      pending: p.pending ? { i: p.pending.i, score: p.pending.score, q: p.pending.qs[p.pending.i] && { t: p.pending.qs[p.pending.i].t, opts: p.pending.qs[p.pending.i].opts } } : null };
  }
  return res;
}

module.exports = function mount(app) {
  const page = path.join(__dirname, "avvento", "index.html");
  app.get(["/avvento", "/avvento/"], (req, res) => { res.setHeader("Cache-Control", "no-store"); res.sendFile(page); });

  const me = (req) => st.verifySession(readCookie(req, "av_session"));
  const setSession = (req, res, p) => res.setHeader("Set-Cookie",
    `av_session=${encodeURIComponent(st.signSession(p.id))}; Path=/; Max-Age=${200 * 24 * 3600}; HttpOnly; SameSite=Lax${req.secure ? "; Secure" : ""}`);
  const tries = new Map();
  const limited = (req, max) => {
    const ip = req.ip || "x", now = Date.now(), r = tries.get(ip) || { n: 0, t: now };
    if (now - r.t > 10 * 60 * 1000) { r.n = 0; r.t = now; }
    r.n++; tries.set(ip, r); return r.n > max;
  };
  const touch = (p) => st.update(p.id, (x) => { x.lastSeen = new Date().toISOString(); });
  const need = (req, res) => { const p = me(req); if (!p) { res.status(401).json({ error: "Спершу увійди" }); return null; } return p; };

  app.get("/api/avvento/state", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const p = me(req); if (p) touch(p);
    res.json(stateFor(req, p));
  });

  app.post("/api/avvento/register", (req, res) => {
    if (limited(req, 20)) return res.status(429).json({ error: "Забагато спроб. Спробуй за кілька хвилин." });
    const b = req.body || {}, name = String(b.name || "").trim(), contact = String(b.contact || "").trim();
    if (name.length < 2 || name.length > 40) return res.status(400).json({ error: "Впиши ім'я (від 2 символів)" });
    if (st.normContact(contact).length < 4 || contact.length > 80) return res.status(400).json({ error: "Впиши Instagram або телефон" });
    if (st.byContact(contact)) return res.status(409).json({ error: "З цим контактом уже грають. Увійди за кодом входу." });
    const p = st.create(name, contact); setSession(req, res, p);
    res.json(stateFor(req, p));
  });

  app.post("/api/avvento/login", (req, res) => {
    if (limited(req, 15)) return res.status(429).json({ error: "Забагато спроб. Спробуй за кілька хвилин." });
    const b = req.body || {}, p = st.byContact(b.contact);
    if (!p || !st.eq(String(b.code || "").trim().toUpperCase(), p.loginCode)) return res.status(401).json({ error: "Контакт або код не підходять" });
    setSession(req, res, p); res.json(stateFor(req, p));
  });

  app.post("/api/avvento/logout", (req, res) => {
    res.setHeader("Set-Cookie", "av_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"); res.json({ ok: true });
  });

  app.post("/api/avvento/open", (req, res) => {
    const p = need(req, res); if (!p) return;
    const d = Number((req.body || {}).day), { avail } = availFor(req);
    if (!Number.isInteger(d) || d < 1 || d > avail) return res.status(403).json({ error: "Це віконце ще закрите" });
    st.update(p.id, (x) => { if (!x.opened[d]) x.opened[d] = kyiv().iso; });
    res.json(stateFor(req, me(req)));
  });

  app.post("/api/avvento/answer", (req, res) => {
    const p = need(req, res); if (!p) return;
    const d = Number((req.body || {}).day), opt = String((req.body || {}).option || ""), { avail } = availFor(req);
    if (!Number.isInteger(d) || d < 1 || d > avail || !p.opened[d]) return res.status(403).json({ error: "Спершу відкрий віконце" });
    if (p.answered[d]) return res.json({ ok: true, already: true, state: stateFor(req, p) });
    const q = dayQuestion(d - 1), ok = opt === q.ans; let gained = 0;
    st.update(p.id, (x) => {
      x.tries[d] = (x.tries[d] || 0) + 1;
      if (ok) { gained = x.tries[d] === 1 ? 10 : 5; x.pts += gained; x.answered[d] = true; }
    });
    res.json({ ok, gained, state: stateFor(req, me(req)) });
  });

  app.post("/api/avvento/quiz/start", (req, res) => {
    const p = need(req, res); if (!p) return;
    const { test } = availFor(req);
    if (!test && Object.keys(p.opened).length < N) return res.status(403).json({ error: "Квіз відкриється, коли відкриєш усі 24 віконця" });
    if (p.quiz.passed) return res.status(400).json({ error: "Квіз уже пройдено" });
    st.update(p.id, (x) => { x.pending = { qs: buildQuiz(), i: 0, score: 0, started: Date.now() }; });
    res.json(stateFor(req, me(req)));
  });

  app.post("/api/avvento/quiz/answer", (req, res) => {
    const p = need(req, res); if (!p) return;
    const b = req.body || {}, pend = p.pending;
    if (!pend || Number(b.i) !== pend.i || !pend.qs[pend.i]) return res.status(409).json({ error: "Онови сторінку" });
    const q = pend.qs[pend.i], ok = String(b.option || "") === q.ans;
    let finished = null;
    st.update(p.id, (x) => {
      if (ok) x.pending.score++;
      x.pending.i++;
      if (x.pending.i >= x.pending.qs.length) {
        const score = x.pending.score, passed = score >= PASS_SCORE;
        x.quiz.attempts++; x.quiz.best = Math.max(x.quiz.best, score);
        if (passed && !x.quiz.passed) { x.quiz.passed = true; x.quiz.code = st.promoCode(PROMO_PREFIX); x.quiz.passedAt = new Date().toISOString(); x.pts += 50; }
        finished = { score, passed };
        x.pending = null;
      }
    });
    res.json({ ok, ans: q.ans, finished, state: stateFor(req, me(req)) });
  });

  // ---------- адмінка (під /api/admin вже стоїть basic auth) ----------
  app.get("/api/admin/avvento/test", (req, res) => {
    res.setHeader("Set-Cookie", `av_test=${encodeURIComponent(st.signTest())}; Path=/; Max-Age=${30 * 24 * 3600}; HttpOnly; SameSite=Lax${req.secure ? "; Secure" : ""}`);
    res.redirect("/avvento");
  });
  app.get("/api/admin/avvento/test-off", (req, res) => {
    res.setHeader("Set-Cookie", "av_test=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"); res.redirect("/avvento");
  });
  app.get("/api/admin/avvento/players", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(st.all().map((p) => ({ id: p.id, name: p.name, contact: p.contact, loginCode: p.loginCode, createdAt: p.createdAt, lastSeen: p.lastSeen,
      opened: Object.keys(p.opened).length, answered: Object.keys(p.answered).length, pts: p.pts, quiz: p.quiz })).sort((a, b) => b.pts - a.pts));
  });
  app.patch("/api/admin/avvento/players/:id", (req, res) => {
    const r = (req.body || {}).redeemed;
    const p = st.update(req.params.id, (x) => { if (typeof r === "boolean") x.quiz.redeemed = r; });
    if (!p) return res.status(404).json({ error: "Не знайдено" });
    res.json({ ok: true });
  });
  app.delete("/api/admin/avvento/players/:id", (req, res) => { st.remove(req.params.id); res.status(204).end(); });
};
