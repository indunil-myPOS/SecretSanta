// Checks the email settings in .env.
//   npm run mail-check                 -> signs in to the mail server only, sends nothing
//   npm run mail-check -- you@example.com            -> also sends you a sample of the invite
//   npm run mail-check -- you@example.com giftDay    -> a sample of another email, or "all" of them
const path = require("path");
const nodemailer = require("nodemailer");
const { DatabaseSync } = require("node:sqlite");
const { EMAILS, compose, sender, rupees } = require("../email");
try { process.loadEnvFile(path.join(__dirname, "..", ".env")); } catch {}

const { SMTP_USER, SMTP_PASS, SMTP_SERVICE, APP_URL } = process.env;
if (!SMTP_USER || !SMTP_PASS) { console.log("SMTP_USER or SMTP_PASS is empty in .env, so email is off."); process.exit(1); }
const mailer = nodemailer.createTransport({ service: SMTP_SERVICE || "gmail", auth: { user: SMTP_USER, pass: SMTP_PASS } });
const to = process.argv[2];
const which = process.argv[3] || "invite";
const kinds = which === "all" ? Object.keys(EMAILS) : [which];
if (!kinds.every((k) => Object.hasOwn(EMAILS, k))) { console.log(`Unknown email. Choose one of: ${Object.keys(EMAILS).join(", ")}, all`); process.exit(1); }
const sample = { appUrl: APP_URL || "http://localhost:4321", code: "", event: savedEvent() };
// Samples show exactly what HR saved in Setup
function savedEvent() {
  const saved = {};
  try {
    const db = new DatabaseSync(process.env.SANTA_DB || path.join(__dirname, "..", "data", "santa.db"), { readOnly: true });
    for (const { key, value } of db.prepare("SELECT key, value FROM settings").all()) saved[key] = value;
    db.close();
  } catch {} // no database yet: the default amount and no dates
  return { ...saved, budget: rupees(saved.budget) };
}

(async () => {
  await mailer.verify();
  console.log(`OK: signed in to ${SMTP_SERVICE || "gmail"} as the SMTP_USER account.`);
  if (!to) return console.log("Nothing sent. Add an address to send a test email.");
  for (const kind of kinds) {
    const mail = compose(kind, { ...sample, code: kind === "code" ? "123456" : "" });
    const info = await mailer.sendMail({ from: sender(), to, ...mail, subject: `[Sample] ${mail.subject}` });
    console.log(`Sent "${kind}" to ${to}. Server said: ${info.response}`);
  }
})().catch((error) => {
  console.log(`FAILED: ${error.message}`);
  if (/Invalid login|Username and Password not accepted|535/i.test(error.message)) console.log("Gmail needs an app password (16 letters), not the normal password, and 2-Step Verification must be on.");
  process.exit(1);
});
