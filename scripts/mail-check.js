// Checks the email settings in .env.
//   npm run mail-check                 -> signs in to the mail server only, sends nothing
//   npm run mail-check -- you@mypos.lk -> also sends one test email to that address
const path = require("path");
const nodemailer = require("nodemailer");
try { process.loadEnvFile(path.join(__dirname, "..", ".env")); } catch {}

const { SMTP_USER, SMTP_PASS, SMTP_SERVICE, SMTP_FROM } = process.env;
if (!SMTP_USER || !SMTP_PASS) { console.log("SMTP_USER or SMTP_PASS is empty in .env, so email is off."); process.exit(1); }
const mailer = nodemailer.createTransport({ service: SMTP_SERVICE || "gmail", auth: { user: SMTP_USER, pass: SMTP_PASS } });
const to = process.argv[2];

(async () => {
  await mailer.verify();
  console.log(`OK: signed in to ${SMTP_SERVICE || "gmail"} as the SMTP_USER account.`);
  if (!to) return console.log("Nothing sent. Add an address to send a test email.");
  const info = await mailer.sendMail({ from: SMTP_FROM || SMTP_USER, to, subject: "Secret Santa test email", text: "If you can read this, Secret Santa email works." });
  console.log(`Sent to ${to}. Server said: ${info.response}`);
})().catch((error) => {
  console.log(`FAILED: ${error.message}`);
  if (/Invalid login|Username and Password not accepted|535/i.test(error.message)) console.log("Gmail needs an app password (16 letters), not the normal password, and 2-Step Verification must be on.");
  process.exit(1);
});
