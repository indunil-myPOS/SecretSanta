const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { scramble, sameDepartment } = require("./scramble");
const { compose, sender, firstName, prettyDate, rupees } = require("./email");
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
    created_at TEXT NOT NULL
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
    return { id, name, email, department: String(r?.department ?? "").trim().slice(0, 60), company: String(r?.company ?? "").trim().slice(0, 60) };
  });
  if (people.length < 2) errors.push("Add at least two people");
  return errors.length ? { error: errors.slice(0, 20).join("\n") } : { people };
}

const activeDraw = () => q("SELECT * FROM draws ORDER BY id DESC LIMIT 1").get();
const person = (id) => q("SELECT * FROM people WHERE id = ?").get(id);

// ---------- email: only codes and "something is waiting" notes; never names or matches
const mailer =
  process.env.SMTP_USER && process.env.SMTP_PASS
    ? nodemailer.createTransport({
        service: process.env.SMTP_SERVICE || "gmail",
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      })
    : null;
if (!mailer) console.log("Email is not configured: codes and notices are written to this log instead.");

async function sendMail(to, kind, details, logNote) {
  const mail = compose(kind, { appUrl, ...details });
  if (!mailer) {
    // ponytail: no SMTP means local testing; log instead of emailing real people
    console.log(`[mail not configured] to=${to} subject="${mail.subject}" ${logNote}`);
    return;
  }
  await mailer.sendMail({ from: sender(), to, ...mail });
}

const notify = (p, kind) =>
  sendMail(p.email, kind, { name: p.name }, "notice").catch((error) => console.error(`Notice to ${p.email} failed:`, error.message));

// ---------- middleware
app.use(express.json({ limit: "100kb" }));
// The landing page needs the site's full address in its link preview (WhatsApp, Teams)
app.get(["/", "/index.html"], (req, res) => {
  res.type("html").set("Cache-Control", "no-cache").send(fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8").replaceAll("{{APP_URL}}", appUrl));
});
app.get("/share.png", (req, res) => res.sendFile(path.join(__dirname, "emails", "invite.png")));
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
    await sendMail(p.email, "code", { name: p.name, code }, `code=${code}`);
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
    me: { id, name: me.name, firstName: firstName(me.name) },
    myWishlist: wishOf(id),
    match: null,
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
  const santaKnown = myGift && (solved || myGift.santa_revealed_at);
  const thanksIn = mine && q("SELECT note, sticker, at FROM thanks WHERE draw_id = ? AND receiver_id = ?").get(draw.id, mine.receiver_id);
  return {
    ...base,
    match: match ? { name: match.name, firstName: firstName(match.name), department: match.department, company: match.company, wishlist: wishOf(match.id) } : null,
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
    notify(person(myGift.santa_id), "note");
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
      notify(person(mine.receiver_id), "news");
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
const eventInfo = () => ({ budget: rupees(setting("budget")), deadline: setting("deadline"), giftDay: setting("giftDay") });

app.get(
  "/api/hr/overview",
  ...hr(() => {
    const draw = activeDraw();
    // handedIn is about the gift a person GIVES, gotGift about the one they GET. Marking the receiver when a
    // gift is handed in would show HR who the Santa in front of them has.
    const people = q(`SELECT p.id, p.name, p.department, p.company, p.email, p.last_login_at, gives.gifted_at, gets.delivered_at
                      FROM people p
                      LEFT JOIN pairs gives ON gives.santa_id = p.id AND gives.draw_id = ?
                      LEFT JOIN pairs gets ON gets.receiver_id = p.id AND gets.draw_id = ?
                      WHERE p.active = 1 ORDER BY p.name`).all(draw?.id ?? -1, draw?.id ?? -1);
    return {
      version: draw ? String(draw.id) : null,
      drawnAt: draw?.created_at || null,
      emailConfigured: Boolean(mailer),
      event: eventInfo(),
      messages: Object.fromEntries(q("SELECT kind, sent_at, sent FROM messages").all().map((m) => [m.kind, { at: m.sent_at, sent: m.sent }])),
      people: people.map((p) => ({
        id: p.id,
        name: p.name,
        department: p.department,
        company: p.company,
        email: p.email,
        signedIn: Boolean(p.last_login_at),
        handedIn: Boolean(p.gifted_at),
        gotGift: Boolean(p.delivered_at),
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
      const upsert = q(`INSERT INTO people (id, name, email, department, company, active) VALUES (?, ?, ?, ?, ?, 1)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email, department = excluded.department, company = excluded.company, active = 1`);
      for (const p of people) {
        const other = clash.get(p.email, p.id); // same email under an old ID: retire the old row
        if (other) free.run(other.id);
        upsert.run(p.id, p.name, p.email, p.department, p.company);
      }
    });
    return { saved: people.length };
  })
);

// Step 2: scramble once. scramble.js puts everyone in a random circle, avoiding same-department matches where it can,
// and nobody (HR included) can see the pairs: each Santa sees only their own match, and HR sees a gift's receiver only by scanning it on gift day.
const TAG_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const tagCode = () => "SANTA-" + Array.from({ length: 10 }, () => TAG_ALPHABET[crypto.randomInt(TAG_ALPHABET.length)]).join("");

// Fix a wrong email, also after the scramble: same person, same match, same gift tag.
app.put(
  "/api/hr/people/:id/email",
  ...hr(async (req) => {
    const p = q("SELECT * FROM people WHERE id = ? AND active = 1").get(String(req.params.id));
    if (!p) return { status: 404, body: { error: "That person isn't on the list" } };
    const email = normalEmail(req.body?.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return { status: 400, body: { error: "That email looks wrong" } };
    const other = q("SELECT id, name, active FROM people WHERE email = ? AND id <> ?").get(email, p.id);
    if (other?.active) return { status: 409, body: { error: `${email} already belongs to ${other.name}` } };
    transaction(() => {
      if (other) q("UPDATE people SET email = id || '#old' WHERE id = ?").run(other.id); // someone no longer on the list
      q("UPDATE people SET email = ? WHERE id = ?").run(email, p.id);
      q("DELETE FROM otps WHERE email = ?").run(p.email); // a code sent to the old address stops working
    });
    let invited = false;
    if (req.body?.invite === true && activeDraw()) {
      try { await sendMail(email, "invite", { name: p.name, event: eventInfo() }, "message=invite"); invited = true; }
      catch (error) { console.error(`Invite to ${email} failed:`, error.message); }
      invited &&= Boolean(mailer); // with email off, the invite is only written to the log
    }
    return { email, invited };
  })
);

app.post(
  "/api/hr/draw",
  ...hr(() => {
    if (activeDraw()) return { status: 409, body: { error: "The names are already scrambled" } };
    const people = q("SELECT id, department FROM people WHERE active = 1").all();
    if (people.length < 2) return { status: 400, body: { error: "Upload at least two people first" } };
    const order = scramble(people);
    const drawId = transaction(() => {
      const { lastInsertRowid } = q("INSERT INTO draws (created_at) VALUES (?)").run(now());
      const insert = q("INSERT INTO pairs (draw_id, santa_id, receiver_id, tag_code) VALUES (?, ?, ?, ?)");
      order.forEach((santa, i) => insert.run(lastInsertRowid, santa.id, order[(i + 1) % order.length].id, tagCode()));
      return Number(lastInsertRowid);
    });
    return { version: String(drawId), people: people.length, sameDepartment: sameDepartment(order) };
  })
);

// Step 3: event details, shown on the home page and used in the messages.
app.put(
  "/api/hr/event",
  ...hr((req) => {
    const date = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
    const values = { budget: rupees(String(req.body?.budget ?? "").slice(0, 12)), deadline: date(req.body?.deadline), giftDay: date(req.body?.giftDay) };
    const save = q("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    for (const [key, value] of Object.entries(values)) save.run(key, value);
    return eventInfo();
  })
);

app.get(
  "/api/event",
  route(() => {
    const draw = activeDraw();
    const gifts = q("SELECT COUNT(*) AS total, COUNT(gifted_at) AS collected FROM pairs WHERE draw_id = ?").get(draw?.id ?? -1);
    const santas = q("SELECT COUNT(*) AS total, COUNT(last_login_at) AS joined FROM people WHERE active = 1").get();
    return { ...eventInfo(), drawn: Boolean(draw), gifts: { total: gifts.total, collected: gifts.collected }, santas: { total: santas.total, joined: santas.joined } };
  })
);

// Printable gift tags: the Santa's name (torn off) and the code in the QR. Never who the gift is for.
app.get(
  "/api/hr/tags",
  ...hr(() => {
    const draw = activeDraw();
    if (!draw) return { status: 409, body: { error: "Scramble the names first" } };
    return q("SELECT p.name, p.department, pr.tag_code AS code FROM pairs pr JOIN people p ON p.id = pr.santa_id WHERE pr.draw_id = ? ORDER BY p.name").all(draw.id);
  })
);

// Step 4: one button per message. The wording is in email.js. No names or pairs in any of them.
const MESSAGES = {
  invite: {
    needsDraw: true,
    // pending: people who haven't signed in yet
    pending: (draw) => q("SELECT * FROM people WHERE active = 1 AND last_login_at IS NULL").all(),
  },
  deadline: {
    needsDraw: true,
    needs: "deadline",
    // pending: Santas whose gift HR hasn't received
    pending: (draw) => q("SELECT p.* FROM pairs pr JOIN people p ON p.id = pr.santa_id WHERE pr.draw_id = ? AND pr.gifted_at IS NULL").all(draw.id),
  },
  giftDay: {
    needsDraw: true,
    pending: () => null,
  },
  wrapUp: {
    needsDraw: true,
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
        await sendMail(p.email, kind, { name: p.name, event: e }, `message=${kind}`);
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

// Who a gift is for stays hidden until gift day, and while no gift day is set.
function tooEarly() {
  const { giftDay } = eventInfo();
  const d = new Date();
  const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  if (!giftDay) return { status: 409, body: { error: "Names stay hidden until gift day. Set the gift day in Setup first." } };
  return today < giftDay
    ? { status: 409, body: { error: `Names stay hidden until gift day, ${prettyDate(giftDay)}. If the day has moved, change it in Setup.` } }
    : null;
}

app.post(
  "/api/handover",
  ...hr((req) => {
    const pair = giftByTag(req);
    if (!pair) return { status: 404, body: { error: "This tag isn't from this year's draw" } };
    if (!pair.gifted_at) q("UPDATE pairs SET gifted_at = ? WHERE draw_id = ? AND santa_id = ?").run(now(), pair.draw_id, pair.santa_id);
    return { body: { alreadyGifted: Boolean(pair.gifted_at) } }; // no receiver here: their Santa may be standing at the desk
  })
);

app.post(
  "/api/gift-distribution/preview",
  ...hr((req) => {
    const early = tooEarly();
    if (early) return early;
    const pair = giftByTag(req);
    if (!pair) return { status: 404, body: { error: "This tag isn't from this year's draw" } };
    if (!pair.gifted_at) return { status: 409, body: { error: "This gift has not been handed over to HR yet" } };
    return { body: { distribution: String(pair.draw_id), participant: recipient(pair), alreadyDelivered: Boolean(pair.delivered_at), deliveredAt: pair.delivered_at } };
  })
);

app.post(
  "/api/gift-distribution/confirm",
  ...hr((req) => {
    const early = tooEarly();
    if (early) return early;
    const pair = giftByTag(req);
    if (!pair) return { status: 404, body: { error: "This tag isn't from this year's draw" } };
    if (!pair.gifted_at) return { status: 409, body: { error: "This gift has not been handed over to HR yet" } };
    const deliveredAt = pair.delivered_at || now();
    if (!pair.delivered_at) q("UPDATE pairs SET delivered_at = ? WHERE draw_id = ? AND santa_id = ?").run(deliveredAt, pair.draw_id, pair.santa_id);
    return { body: { distribution: String(pair.draw_id), participant: recipient(pair), alreadyDelivered: Boolean(pair.delivered_at), deliveredAt } };
  })
);

// ---------- public screen: counts, and names only for gifts already handed out. Never who gave what.
app.get(
  "/api/tv",
  route(() => {
    const draw = activeDraw();
    if (!draw) return { total: 0, gifted: 0, delivered: 0, departments: [], recent: [], lastGifted: null };
    const rows = q(`SELECT r.name, r.department, s.department AS santa_dept, pr.gifted_at, pr.delivered_at
                    FROM pairs pr JOIN people r ON r.id = pr.receiver_id JOIN people s ON s.id = pr.santa_id WHERE pr.draw_id = ?`).all(draw.id);
    const departments = {};
    for (const r of rows) {
      const name = r.santa_dept || "Other"; // the race is about who hands gifts in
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
      lastGifted: lastGifted ? { department: lastGifted.santa_dept, at: lastGifted.gifted_at } : null,
    };
  })
);

app.listen(port, "0.0.0.0", () => {
  console.log(`Secret Santa app listening on port ${port}`);
});
