const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const { DatabaseSync } = require("node:sqlite");
try { process.loadEnvFile(path.join(__dirname, ".env")); } catch {} // no .env: use the shell environment

const app = express();
const port = Number(process.env.PORT) || 3000;
const production = process.env.NODE_ENV === "production";
const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS, 10);
if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) app.set("trust proxy", trustProxyHops);

const dataDir = path.join(__dirname, "data");
const dbPath = process.env.SANTA_DB || path.join(dataDir, "santa.db");
const appUrl = (process.env.APP_URL || `http://localhost:${port}`).replace(/\/$/, "");
const hrSessionSecret = crypto.randomBytes(32);
const otpKey = crypto.randomBytes(32); // codes die with a restart; they only live 10 minutes anyway
const STICKERS = ["star", "tree", "gift", "snowflake"];
const SESSION_DAYS = 30;
const now = () => new Date().toISOString();
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

// ---------- database: everything lives here, nothing personal is ever served as a file
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    department TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT
  );
  CREATE TABLE IF NOT EXISTS draws (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    reveal_day TEXT
  );
  CREATE TABLE IF NOT EXISTS pairs (
    draw_id INTEGER NOT NULL REFERENCES draws(id),
    santa_id TEXT NOT NULL REFERENCES people(id),
    receiver_id TEXT NOT NULL REFERENCES people(id),
    tag_code TEXT NOT NULL UNIQUE,
    gifted_at TEXT,
    delivered_at TEXT,
    santa_revealed_at TEXT,
    PRIMARY KEY (draw_id, santa_id),
    UNIQUE (draw_id, receiver_id)
  );
  CREATE TABLE IF NOT EXISTS wishlists (
    person_id TEXT PRIMARY KEY REFERENCES people(id),
    love1 TEXT NOT NULL DEFAULT '',
    love2 TEXT NOT NULL DEFAULT '',
    no TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS guesses (
    draw_id INTEGER NOT NULL REFERENCES draws(id),
    person_id TEXT NOT NULL REFERENCES people(id),
    guessed_id TEXT NOT NULL REFERENCES people(id),
    at TEXT NOT NULL,
    PRIMARY KEY (draw_id, person_id, guessed_id)
  );
  CREATE TABLE IF NOT EXISTS thanks (
    draw_id INTEGER NOT NULL REFERENCES draws(id),
    receiver_id TEXT NOT NULL REFERENCES people(id),
    note TEXT NOT NULL,
    sticker TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (draw_id, receiver_id)
  );
  CREATE TABLE IF NOT EXISTS otps (
    email TEXT PRIMARY KEY COLLATE NOCASE,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    kind TEXT PRIMARY KEY,
    sent_at TEXT NOT NULL,
    sent INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES people(id),
    expires_at INTEGER NOT NULL
  );
`);

const q = (sql) => db.prepare(sql);
function transaction(work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// HR uploads the participant list; it can change freely until the names are scrambled, then it's locked.
function validatePeople(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return { error: "Add at least two people" };
  if (rows.length > 5000) return { error: "That list is too long" };
  const errors = [];
  const ids = new Set();
  const emails = new Set();
  const people = rows.map((r, i) => {
    const line = i + 1;
    const name = String(r?.name ?? "").trim().slice(0, 100);
    const email = String(r?.email ?? "").trim().toLowerCase();
    const employeeId = String(r?.employeeId ?? "").trim().slice(0, 40);
    const id = employeeId || email;
    if (!name) errors.push(`Row ${line}: name is missing`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) errors.push(`Row ${line}: email looks wrong`);
    else if (emails.has(email)) errors.push(`Row ${line}: ${email} is listed twice`);
    if (employeeId && ids.has(id)) errors.push(`Row ${line}: employee ID ${employeeId} is listed twice`);
    emails.add(email);
    ids.add(id);
    return { id, name, email, department: String(r?.department ?? "").trim().slice(0, 60) };
  });
  if (people.length < 2) errors.push("Add at least two people");
  return errors.length ? { error: errors.slice(0, 20).join("\n") } : { people };
}

const activeDraw = () => q("SELECT * FROM draws ORDER BY id DESC LIMIT 1").get();
const person = (id) => q("SELECT * FROM people WHERE id = ?").get(id);
const firstName = (name) => String(name || "").replace(/^(mr|mrs|ms|miss|dr)\.?\s*/i, "").split(/\s+/)[0] || "there";

// ---------- email: only codes and "something is waiting" notes; never names or matches
const mailer =
  process.env.SMTP_USER && process.env.SMTP_PASS
    ? nodemailer.createTransport({
        service: process.env.SMTP_SERVICE || "gmail",
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      })
    : null;
if (!mailer) console.log("Email is not configured: codes and notices are written to this log instead.");

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function sendMail(to, subject, html, logNote) {
  if (!mailer) {
    // ponytail: no SMTP means local testing; log instead of emailing real people
    console.log(`[mail not configured] to=${to} subject="${subject}" ${logNote}`);
    return;
  }
  await mailer.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, html });
}

function emailHtml({ title, body, code, cta }) {
  return `<!DOCTYPE html><html><body style="margin:0;background:#E9E3D7;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0A1626;border-radius:16px;color:#F4EBDA"><tr><td style="padding:32px 28px">
<p style="margin:0 0 18px;color:#DDB257;font-size:12px;letter-spacing:2px;text-transform:uppercase">Secret Santa · myPOS</p>
<h1 style="margin:0 0 14px;font-family:Georgia,serif;font-weight:normal;font-size:28px;line-height:1.2;color:#F4EBDA">${escapeHtml(title)}</h1>
<div style="font-size:15px;line-height:1.6;color:#C9D3DE">${body}</div>
${code ? `<p style="margin:22px 0 6px;font-family:Georgia,serif;font-size:40px;letter-spacing:10px;color:#DDB257">${escapeHtml(code)}</p>` : ""}
${cta ? `<p style="margin:24px 0 0"><a href="${escapeHtml(appUrl)}" style="display:inline-block;background:#A8231C;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:12px">${escapeHtml(cta)}</a></p>` : ""}
<p style="margin:22px 0 0;font-size:12px;color:#AEB9C7">Didn't ask for this? You can ignore it. Nothing about your Secret Santa is in this email.</p>
</td></tr></table></td></tr></table></body></html>`;
}

const notify = (p, subject, title, line) =>
  sendMail(p.email, subject, emailHtml({ title, body: `<p style="margin:0">${line}</p>`, cta: "Open Secret Santa" }), "notice").catch((error) =>
    console.error(`Notice to ${p.email} failed:`, error.message)
  );

// ---------- middleware
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public")));

function requireSecureTransport(req, res, next) {
  if (production && !req.secure) return res.status(403).json({ error: "HTTPS is required" });
  next();
}

function requireHrSession(req, res, next) {
  const match = (req.get("authorization") || "").match(/^Bearer ([^\s]+)$/);
  if (!match) return res.status(401).json({ error: "HR sign-in required" });
  try {
    const session = jwt.verify(match[1], hrSessionSecret, { audience: "secret-santa-handover", issuer: "secret-santa" });
    if (session.role !== "hr") return res.status(401).json({ error: "HR sign-in required" });
    next();
  } catch {
    res.status(401).json({ error: "HR session expired; sign in again" });
  }
}

// Small in-memory rate limiter. ponytail: resets on restart; fine for one office server.
const hits = new Map();
function limited(key, max, windowMs) {
  const t = Date.now();
  const recent = (hits.get(key) || []).filter((at) => t - at < windowMs);
  if (recent.length >= max) return true;
  recent.push(t);
  hits.set(key, recent);
  return false;
}

const route = (handler) => async (req, res) => {
  try {
    const result = await handler(req, res);
    if (!res.headersSent) res.status(result?.status || 200).json(result?.body ?? result);
  } catch (error) {
    console.error(`${req.method} ${req.path} failed:`, error.message);
    if (!res.headersSent) res.status(500).json({ error: "Something went wrong. Please try again." });
  }
};

// ---------- player sign-in: email -> 6-digit code -> 30-day session cookie
const normalEmail = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");
const hashCode = (email, code) => crypto.createHmac("sha256", otpKey).update(`${email}:${code}`).digest("hex");

app.post(
  "/api/auth/request",
  requireSecureTransport,
  route(async (req) => {
    const email = normalEmail(req.body?.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return { status: 400, body: { error: "Write your work email address" } };
    }
    if (limited(`ip:${req.ip}`, 30, 60 * 60 * 1000)) return { status: 429, body: { error: "Too many requests. Try again later." } };
    // Same answer whether or not the email is on the list, so the form can't be used to find out who takes part.
    const ok = { body: { sent: true } };
    const p = q("SELECT * FROM people WHERE email = ? AND active = 1").get(email);
    if (!p || limited(`email:${email}`, 5, 60 * 60 * 1000)) return ok;

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    q(`INSERT INTO otps (email, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0)
       ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0`).run(
      email,
      hashCode(email, code),
      Date.now() + 10 * 60 * 1000
    );
    await sendMail(
      p.email,
      `Your Secret Santa code: ${code}`,
      emailHtml({
        title: `Hi ${firstName(p.name)}, Santa wrote back.`,
        body: `<p style="margin:0">Here is your code. Type it on the Secret Santa page to open your profile. It works for 10 minutes.</p>`,
        code,
      }),
      `code=${code}`
    );
    return ok;
  })
);

app.post(
  "/api/auth/verify",
  requireSecureTransport,
  route(async (req, res) => {
    const email = normalEmail(req.body?.email);
    const code = typeof req.body?.code === "string" ? req.body.code.replace(/\s/g, "") : "";
    if (limited(`verify:${req.ip}`, 60, 60 * 60 * 1000)) return { status: 429, body: { error: "Too many tries. Try again later." } };
    const row = q("SELECT * FROM otps WHERE email = ?").get(email);
    if (!row || row.expires_at < Date.now()) return { status: 400, body: { error: "That code has expired. Ask Santa for a new one." } };
    if (row.attempts >= 5) return { status: 429, body: { error: "Too many wrong codes. Ask Santa for a new one." } };
    const expected = Buffer.from(row.code_hash, "hex");
    const actual = Buffer.from(hashCode(email, code), "hex");
    if (!/^\d{6}$/.test(code) || !crypto.timingSafeEqual(expected, actual)) {
      q("UPDATE otps SET attempts = attempts + 1 WHERE email = ?").run(email);
      return { status: 400, body: { error: `That code isn't right. ${4 - row.attempts} tries left.` } };
    }
    const p = q("SELECT * FROM people WHERE email = ? AND active = 1").get(email);
    q("DELETE FROM otps WHERE email = ?").run(email);
    if (!p) return { status: 400, body: { error: "That code has expired. Ask Santa for a new one." } };

    const token = crypto.randomBytes(32).toString("base64url");
    q("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
    q("INSERT INTO sessions (token_hash, person_id, expires_at) VALUES (?, ?, ?)").run(sha256(token), p.id, Date.now() + SESSION_DAYS * 864e5);
    q("UPDATE people SET last_login_at = ? WHERE id = ?").run(now(), p.id);
    res.cookie("santa_session", token, { httpOnly: true, sameSite: "lax", secure: production, maxAge: SESSION_DAYS * 864e5, path: "/" });
    return { body: describePlayer(p.id) };
  })
);

const sessionCookie = (req) => (req.headers.cookie || "").match(/(?:^|;\s*)santa_session=([\w-]{20,100})/)?.[1];
function sessionPersonId(req) {
  const token = sessionCookie(req);
  if (!token) return null;
  const row = q(`SELECT s.person_id FROM sessions s JOIN people p ON p.id = s.person_id
                 WHERE s.token_hash = ? AND s.expires_at > ? AND p.active = 1`).get(sha256(token), Date.now());
  return row ? row.person_id : null;
}

app.post("/api/auth/logout", (req, res) => {
  const token = sessionCookie(req);
  if (token) q("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
  res.clearCookie("santa_session", { path: "/" });
  res.json({ ok: true });
});

// Player routes: signed-in only. Writes must be JSON, which a form on another site can't send with our cookie.
const playerRoute = (handler) =>
  route(async (req, res) => {
    const id = sessionPersonId(req);
    if (!id) return { status: 401, body: { error: "Please sign in" } };
    if (req.method !== "GET" && !req.is("application/json")) return { status: 415, body: { error: "JSON only" } };
    return handler(req, id, activeDraw(), res);
  });

// ---------- what a player sees: only their own data
function leaderboard(drawId) {
  return q(`SELECT p.name, COUNT(g.guessed_id) AS tries, MAX(g.at) AS at
            FROM pairs pr JOIN guesses g ON g.draw_id = pr.draw_id AND g.person_id = pr.receiver_id
            JOIN people p ON p.id = pr.receiver_id
            WHERE pr.draw_id = ? AND EXISTS (SELECT 1 FROM guesses c WHERE c.draw_id = pr.draw_id AND c.person_id = pr.receiver_id AND c.guessed_id = pr.santa_id)
            GROUP BY pr.receiver_id ORDER BY tries, at LIMIT 10`)
    .all(drawId)
    .map(({ name, tries }) => ({ name, tries }));
}

function describePlayer(id) {
  const me = person(id);
  const draw = activeDraw();
  const wishOf = (pid) => {
    const w = q("SELECT love1, love2, no FROM wishlists WHERE person_id = ?").get(pid);
    return w ? { love1: w.love1, love2: w.love2, no: w.no } : null;
  };
  const base = {
    version: draw ? String(draw.id) : null,
    revealDay: Boolean(draw?.reveal_day),
    me: { id, name: me.name, firstName: firstName(me.name) },
    myWishlist: wishOf(id),
    match: null,
    tagCode: null,
    giftDelivered: false,
    guess: { left: 0, tried: [], solved: false },
    santa: null,
    thanksSent: false,
    thanksReceived: null,
    leaderboard: [],
  };
  if (!draw) return base;

  const mine = q("SELECT * FROM pairs WHERE draw_id = ? AND santa_id = ?").get(draw.id, id);
  const myGift = q("SELECT * FROM pairs WHERE draw_id = ? AND receiver_id = ?").get(draw.id, id);
  const match = mine && person(mine.receiver_id);
  const tried = q("SELECT guessed_id FROM guesses WHERE draw_id = ? AND person_id = ? ORDER BY at").all(draw.id, id).map((g) => g.guessed_id);
  const solved = Boolean(myGift && tried.includes(myGift.santa_id));
  const santaKnown = myGift && (solved || myGift.santa_revealed_at || draw.reveal_day);
  const thanksIn = mine && q("SELECT note, sticker, at FROM thanks WHERE draw_id = ? AND receiver_id = ?").get(draw.id, mine.receiver_id);
  return {
    ...base,
    match: match ? { name: match.name, firstName: firstName(match.name), department: match.department, wishlist: wishOf(match.id) } : null,
    tagCode: mine ? mine.tag_code : null,
    giftDelivered: Boolean(myGift?.delivered_at),
    guess: { left: solved ? 0 : Math.max(0, 3 - tried.length), tried: tried.map((g) => person(g)?.name || ""), solved },
    santa: santaKnown ? { name: person(myGift.santa_id).name, revealedThemselves: Boolean(myGift.santa_revealed_at) } : null,
    thanksSent: Boolean(q("SELECT 1 FROM thanks WHERE draw_id = ? AND receiver_id = ?").get(draw.id, id)),
    thanksReceived: thanksIn ? { note: thanksIn.note, sticker: thanksIn.sticker, at: thanksIn.at, revealed: Boolean(mine.santa_revealed_at) } : null,
    leaderboard: leaderboard(draw.id),
  };
}

app.get("/api/me", playerRoute((req, id) => describePlayer(id)));

app.get(
  "/api/people",
  playerRoute((req, id, draw) =>
    draw
      ? q(`SELECT p.id, p.name FROM pairs pr JOIN people p ON p.id = pr.santa_id WHERE pr.draw_id = ? AND p.id <> ? ORDER BY p.name`).all(draw.id, id)
      : []
  )
);

app.put(
  "/api/me/wishlist",
  playerRoute((req, id) => {
    const clean = (v) => (typeof v === "string" ? v.trim().slice(0, 60) : "");
    q(`INSERT INTO wishlists (person_id, love1, love2, no, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(person_id) DO UPDATE SET love1 = excluded.love1, love2 = excluded.love2, no = excluded.no, updated_at = excluded.updated_at`).run(
      id,
      clean(req.body?.love1),
      clean(req.body?.love2),
      clean(req.body?.no),
      now()
    );
    return describePlayer(id);
  })
);

app.post(
  "/api/me/guess",
  playerRoute((req, id, draw) => {
    const guessId = String(req.body?.id ?? "");
    const myGift = draw && q("SELECT * FROM pairs WHERE draw_id = ? AND receiver_id = ?").get(draw.id, id);
    if (!myGift?.delivered_at) return { status: 409, body: { error: "You can guess once your gift has been handed to you" } };
    if (guessId === id || !q("SELECT 1 FROM pairs WHERE draw_id = ? AND santa_id = ?").get(draw.id, guessId)) {
      return { status: 400, body: { error: "Pick someone from the list" } };
    }
    const tried = q("SELECT guessed_id FROM guesses WHERE draw_id = ? AND person_id = ?").all(draw.id, id).map((g) => g.guessed_id);
    if (tried.includes(myGift.santa_id) || tried.length >= 3) return { status: 409, body: { error: "You have no guesses left" } };
    if (tried.includes(guessId)) return { status: 400, body: { error: "You already guessed them" } };
    q("INSERT INTO guesses (draw_id, person_id, guessed_id, at) VALUES (?, ?, ?, ?)").run(draw.id, id, guessId, now());
    return describePlayer(id);
  })
);

app.post(
  "/api/me/thanks",
  playerRoute((req, id, draw) => {
    const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
    const sticker = STICKERS.includes(req.body?.sticker) ? req.body.sticker : "star";
    const myGift = draw && q("SELECT * FROM pairs WHERE draw_id = ? AND receiver_id = ?").get(draw.id, id);
    if (!myGift?.delivered_at) return { status: 409, body: { error: "You can say thanks once you have your gift" } };
    if (!note || note.length > 280) return { status: 400, body: { error: "Write a note of up to 280 characters" } };
    if (q("SELECT 1 FROM thanks WHERE draw_id = ? AND receiver_id = ?").get(draw.id, id)) {
      return { status: 409, body: { error: "You already sent your thank-you" } };
    }
    q("INSERT INTO thanks (draw_id, receiver_id, note, sticker, at) VALUES (?, ?, ?, ?, ?)").run(draw.id, id, note, sticker, now());
    notify(person(myGift.santa_id), "A note is waiting for you", "Someone left you a note.", "Sign in to Secret Santa to read it.");
    return describePlayer(id);
  })
);

app.post(
  "/api/me/reveal",
  playerRoute((req, id, draw) => {
    const mine = draw && q("SELECT * FROM pairs WHERE draw_id = ? AND santa_id = ?").get(draw.id, id);
    if (!mine || !q("SELECT 1 FROM thanks WHERE draw_id = ? AND receiver_id = ?").get(draw.id, mine.receiver_id)) {
      return { status: 409, body: { error: "You can reveal yourself after your match says thanks" } };
    }
    if (!mine.santa_revealed_at) {
      q("UPDATE pairs SET santa_revealed_at = ? WHERE draw_id = ? AND santa_id = ?").run(now(), draw.id, id);
      notify(person(mine.receiver_id), "Your Secret Santa has news", "Your Santa has something to tell you.", "Sign in to Secret Santa to see it.");
    }
    return describePlayer(id);
  })
);

// ---------- HR
const hrLoginAttempts = new Map();
function issueHrToken() {
  const token = jwt.sign({ role: "hr" }, hrSessionSecret, { audience: "secret-santa-handover", expiresIn: "15m", issuer: "secret-santa" });
  return { token, expiresIn: 900 };
}

app.post("/api/hr/login", requireSecureTransport, (req, res) => {
  const accessCode = typeof req.body?.accessCode === "string" ? req.body.accessCode : "";
  const configuredCode = process.env.HR_ACCESS_CODE;
  if (!configuredCode || configuredCode.length < 16) return res.status(503).json({ error: "HR access is not configured securely" });

  const t = Date.now();
  for (const [ip, attempt] of hrLoginAttempts) if (attempt.resetAt <= t) hrLoginAttempts.delete(ip);
  let attempts = hrLoginAttempts.get(req.ip);
  if (!attempts) hrLoginAttempts.set(req.ip, (attempts = { count: 0, resetAt: t + 15 * 60 * 1000 }));
  if (attempts.count >= 5) return res.status(429).json({ error: "Too many sign-in attempts; try again later" });

  const expected = crypto.createHash("sha256").update(configuredCode).digest();
  const actual = crypto.createHash("sha256").update(accessCode.slice(0, 256)).digest();
  if (accessCode.length > 256 || !crypto.timingSafeEqual(expected, actual)) {
    attempts.count += 1;
    return res.status(401).json({ error: "Invalid HR access code" });
  }
  hrLoginAttempts.delete(req.ip);
  res.json(issueHrToken());
});

// The HR desk refreshes its 15-minute session while it stays open, so scanning on gift day isn't interrupted.
app.post("/api/hr/refresh", requireSecureTransport, requireHrSession, (req, res) => res.json(issueHrToken()));

const hr = (handler) => [requireSecureTransport, requireHrSession, route(handler)];

const setting = (key) => q("SELECT value FROM settings WHERE key = ?").get(key)?.value || "";
const eventInfo = () => ({ budget: setting("budget"), deadline: setting("deadline"), giftDay: setting("giftDay") });
const prettyDate = (iso) =>
  iso ? new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : "";

app.get(
  "/api/hr/overview",
  ...hr(() => {
    const draw = activeDraw();
    const people = q(`SELECT p.id, p.name, p.department, p.email, p.last_login_at, pr.gifted_at, pr.delivered_at
                      FROM people p LEFT JOIN pairs pr ON pr.receiver_id = p.id AND pr.draw_id = ?
                      WHERE p.active = 1 ORDER BY p.name`).all(draw?.id ?? -1);
    return {
      version: draw ? String(draw.id) : null,
      drawnAt: draw?.created_at || null,
      revealDay: draw?.reveal_day || null,
      emailConfigured: Boolean(mailer),
      event: eventInfo(),
      messages: Object.fromEntries(q("SELECT kind, sent_at, sent FROM messages").all().map((m) => [m.kind, { at: m.sent_at, sent: m.sent }])),
      people: people.map((p) => ({
        id: p.id,
        name: p.name,
        department: p.department,
        email: p.email,
        signedIn: Boolean(p.last_login_at),
        status: p.delivered_at ? "delivered" : p.gifted_at ? "gifted" : "waiting",
      })),
    };
  })
);

// Step 1: HR uploads the list (CSV or pasted from Excel, parsed in the browser). Replaces the list until the scramble.
app.put(
  "/api/hr/participants",
  ...hr((req) => {
    if (activeDraw()) return { status: 409, body: { error: "The names are already scrambled, so the list is locked" } };
    const { people, error } = validatePeople(req.body?.people);
    if (error) return { status: 400, body: { error } };
    transaction(() => {
      q("UPDATE people SET active = 0").run();
      const clash = q("SELECT id FROM people WHERE email = ? AND id <> ?");
      const free = q("UPDATE people SET email = id || '#old' WHERE id = ?");
      const upsert = q(`INSERT INTO people (id, name, email, department, active) VALUES (?, ?, ?, ?, 1)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email, department = excluded.department, active = 1`);
      for (const p of people) {
        const other = clash.get(p.email, p.id); // same email under an old ID: retire the old row
        if (other) free.run(other.id);
        upsert.run(p.id, p.name, p.email, p.department);
      }
    });
    return { saved: people.length };
  })
);

// Step 2: scramble once. Everyone gives to the next person in a shuffled circle, so nobody draws themselves,
// and nobody (HR included) can see the pairs: they are only ever shown to each Santa, and on reveal day.
const TAG_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const tagCode = () => "SANTA-" + Array.from({ length: 10 }, () => TAG_ALPHABET[crypto.randomInt(TAG_ALPHABET.length)]).join("");
function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

app.post(
  "/api/hr/draw",
  ...hr(() => {
    if (activeDraw()) return { status: 409, body: { error: "The names are already scrambled" } };
    const ids = q("SELECT id FROM people WHERE active = 1").all().map((p) => p.id);
    if (ids.length < 2) return { status: 400, body: { error: "Upload at least two people first" } };
    const order = shuffle(ids);
    const drawId = transaction(() => {
      const { lastInsertRowid } = q("INSERT INTO draws (created_at) VALUES (?)").run(now());
      const insert = q("INSERT INTO pairs (draw_id, santa_id, receiver_id, tag_code) VALUES (?, ?, ?, ?)");
      order.forEach((santa, i) => insert.run(lastInsertRowid, santa, order[(i + 1) % order.length], tagCode()));
      return Number(lastInsertRowid);
    });
    return { version: String(drawId), people: ids.length };
  })
);

// Step 3: event details, shown on the home page and used in the messages.
app.put(
  "/api/hr/event",
  ...hr((req) => {
    const date = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
    const values = { budget: String(req.body?.budget ?? "").trim().slice(0, 40), deadline: date(req.body?.deadline), giftDay: date(req.body?.giftDay) };
    const save = q("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    for (const [key, value] of Object.entries(values)) save.run(key, value);
    return eventInfo();
  })
);

app.get("/api/event", route(() => ({ ...eventInfo(), drawn: Boolean(activeDraw()) })));

// Step 4: one button per message. No names or pairs in any of them.
const MESSAGES = {
  invite: {
    needsDraw: true,
    subject: () => "Secret Santa is open",
    title: (p) => `Hello ${firstName(p.name)}, the North Pole is open.`,
    body: (e) => `Write a letter to Santa on the Secret Santa page to find out who you're buying for.${e.budget ? ` Gifts from ${escapeHtml(e.budget)}.` : ""}${e.deadline ? ` Hand your gift to HR by ${prettyDate(e.deadline)}.` : ""}`,
    cta: "Write to Santa",
    // pending: people who haven't signed in yet
    pending: (draw) => q("SELECT * FROM people WHERE active = 1 AND last_login_at IS NULL").all(),
  },
  deadline: {
    needsDraw: true,
    needs: "deadline",
    subject: () => "Reminder: Secret Santa gifts are due soon",
    title: () => "Santa's sleigh leaves soon.",
    body: (e) => `Please hand your wrapped gift, with its gift tag, to HR by ${prettyDate(e.deadline)}.${e.budget ? ` Gifts from ${escapeHtml(e.budget)}.` : ""} If you've already handed it in, thank you, and ignore this.`,
    cta: "See my gift tag",
    // pending: Santas whose gift HR hasn't received
    pending: (draw) => q("SELECT p.* FROM pairs pr JOIN people p ON p.id = pr.santa_id WHERE pr.draw_id = ? AND pr.gifted_at IS NULL").all(draw.id),
  },
  giftDay: {
    needsDraw: true,
    subject: () => "Today is Secret Santa day",
    title: () => "Today's the day.",
    body: () => "Your gift is waiting for you. After you open it, guess who your Santa was on the Secret Santa page.",
    cta: "Open Secret Santa",
    pending: () => null,
  },
  wrapUp: {
    needsDraw: true,
    subject: () => "Thank you for being a Secret Santa",
    title: () => "Thank you for taking part.",
    body: () => "Don't forget to leave a thank-you note for your Santa. They'll get it without knowing who sent it, unless they decide to tell you it was them.",
    cta: "Say thanks to my Santa",
    // pending: people who haven't sent their thank-you yet
    pending: (draw) =>
      q(`SELECT p.* FROM pairs pr JOIN people p ON p.id = pr.receiver_id
         WHERE pr.draw_id = ? AND NOT EXISTS (SELECT 1 FROM thanks t WHERE t.draw_id = pr.draw_id AND t.receiver_id = pr.receiver_id)`).all(draw.id),
  },
};

app.post(
  "/api/hr/message",
  ...hr(async (req) => {
    const kind = String(req.body?.kind || "");
    const m = Object.hasOwn(MESSAGES, kind) ? MESSAGES[kind] : null;
    if (!m) return { status: 400, body: { error: "Unknown message" } };
    const draw = activeDraw();
    if (m.needsDraw && !draw) return { status: 409, body: { error: "Scramble the names first" } };
    const e = eventInfo();
    if (m.needs && !e[m.needs]) return { status: 409, body: { error: "Set the deadline in event details first" } };
    const people = (req.body?.onlyPending === true && m.pending(draw)) || q("SELECT * FROM people WHERE active = 1").all();
    let sent = 0;
    let failed = 0;
    for (const p of people) {
      try {
        await sendMail(p.email, m.subject(), emailHtml({ title: m.title(p), body: `<p style="margin:0">${m.body(e)}</p>`, cta: m.cta }), `message=${kind}`);
        sent += 1;
      } catch (error) {
        failed += 1;
        console.error(`${kind} message to ${p.email} failed:`, error.message);
      }
    }
    q("INSERT INTO messages (kind, sent_at, sent) VALUES (?, ?, ?) ON CONFLICT(kind) DO UPDATE SET sent_at = excluded.sent_at, sent = messages.sent + excluded.sent").run(kind, now(), sent);
    return { sent, failed, emailConfigured: Boolean(mailer) };
  })
);

function giftByTag(req) {
  const code = typeof req.body?.code === "string" ? req.body.code.trim().toUpperCase() : "";
  const draw = activeDraw();
  if (!draw || !/^SANTA-[A-Z0-9]{10}$/.test(code)) return null;
  return q("SELECT * FROM pairs WHERE draw_id = ? AND tag_code = ?").get(draw.id, code) || null;
}
const recipient = (pair) => {
  const p = person(pair.receiver_id);
  return { id: p.id, name: p.name, company: p.company, department: p.department };
};

app.post(
  "/api/handover",
  ...hr((req) => {
    const pair = giftByTag(req);
    if (!pair) return { status: 404, body: { error: "This tag isn't from this year's draw" } };
    if (!pair.gifted_at) q("UPDATE pairs SET gifted_at = ? WHERE draw_id = ? AND santa_id = ?").run(now(), pair.draw_id, pair.santa_id);
    return { body: { distribution: String(pair.draw_id), participantId: pair.receiver_id, alreadyGifted: Boolean(pair.gifted_at) } };
  })
);

app.post(
  "/api/gift-distribution/preview",
  ...hr((req) => {
    const pair = giftByTag(req);
    if (!pair) return { status: 404, body: { error: "This tag isn't from this year's draw" } };
    if (!pair.gifted_at) return { status: 409, body: { error: "This gift has not been handed over to HR yet" } };
    return { body: { distribution: String(pair.draw_id), participant: recipient(pair), alreadyDelivered: Boolean(pair.delivered_at), deliveredAt: pair.delivered_at } };
  })
);

app.post(
  "/api/gift-distribution/confirm",
  ...hr((req) => {
    const pair = giftByTag(req);
    if (!pair) return { status: 404, body: { error: "This tag isn't from this year's draw" } };
    if (!pair.gifted_at) return { status: 409, body: { error: "This gift has not been handed over to HR yet" } };
    const deliveredAt = pair.delivered_at || now();
    if (!pair.delivered_at) q("UPDATE pairs SET delivered_at = ? WHERE draw_id = ? AND santa_id = ?").run(deliveredAt, pair.draw_id, pair.santa_id);
    return { body: { distribution: String(pair.draw_id), participant: recipient(pair), alreadyDelivered: Boolean(pair.delivered_at), deliveredAt } };
  })
);

app.post(
  "/api/hr/reveal-day",
  ...hr((req) => {
    const draw = activeDraw();
    if (!draw) return { status: 409, body: { error: "Draw the pairs first" } };
    const revealDay = req.body?.open === true ? now() : null;
    q("UPDATE draws SET reveal_day = ? WHERE id = ?").run(revealDay, draw.id);
    return { revealDay };
  })
);

// ---------- public screens: counts only, until HR opens reveal day
app.get(
  "/api/tv",
  route(() => {
    const draw = activeDraw();
    if (!draw) return { total: 0, gifted: 0, delivered: 0, departments: [], recent: [], lastGifted: null };
    const rows = q(`SELECT p.name, p.department, pr.gifted_at, pr.delivered_at FROM pairs pr JOIN people p ON p.id = pr.receiver_id WHERE pr.draw_id = ?`).all(draw.id);
    const departments = {};
    for (const r of rows) {
      const name = r.department || "Other";
      departments[name] ||= { name, total: 0, gifted: 0 };
      departments[name].total += 1;
      if (r.gifted_at) departments[name].gifted += 1;
    }
    const newest = (field) => (a, b) => String(b[field]).localeCompare(String(a[field]));
    const lastGifted = rows.filter((r) => r.gifted_at).sort(newest("gifted_at"))[0];
    return {
      total: rows.length,
      gifted: rows.filter((r) => r.gifted_at).length,
      delivered: rows.filter((r) => r.delivered_at).length,
      departments: Object.values(departments).sort((a, b) => b.gifted / b.total - a.gifted / a.total || a.name.localeCompare(b.name)),
      recent: rows
        .filter((r) => r.delivered_at)
        .sort(newest("delivered_at"))
        .slice(0, 5)
        .map((r) => ({ name: r.name, department: r.department, at: r.delivered_at })),
      lastGifted: lastGifted ? { department: lastGifted.department, at: lastGifted.gifted_at } : null,
    };
  })
);

app.get(
  "/api/reveal",
  route(() => {
    const draw = activeDraw();
    if (!draw?.reveal_day) return { open: false };
    const pairs = q(`SELECT s.name AS santa_name, s.department AS santa_dept, r.name AS receiver_name, r.department AS receiver_dept,
                     pr.santa_revealed_at, EXISTS (SELECT 1 FROM guesses g WHERE g.draw_id = pr.draw_id AND g.person_id = pr.receiver_id AND g.guessed_id = pr.santa_id) AS guessed
                     FROM pairs pr JOIN people s ON s.id = pr.santa_id JOIN people r ON r.id = pr.receiver_id
                     WHERE pr.draw_id = ? ORDER BY r.name`).all(draw.id);
    return {
      open: true,
      pairs: pairs.map((p) => ({
        santa: { name: p.santa_name, department: p.santa_dept },
        receiver: { name: p.receiver_name, department: p.receiver_dept },
        guessed: Boolean(p.guessed),
        revealedEarly: Boolean(p.santa_revealed_at),
      })),
      leaderboard: leaderboard(draw.id),
    };
  })
);

app.listen(port, "0.0.0.0", () => {
  console.log(`Secret Santa app listening on port ${port}`);
});
