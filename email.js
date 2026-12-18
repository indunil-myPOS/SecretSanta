// Every email the app sends: wording, layout and banner. Emails only ever use the reader's own first name,
// never who they give to or get from. Banners are attached, so they show without loading anything from the web.
const path = require("path");

const COMPANIES = "myPOS × 24X7Retail";
const firstName = (name) => String(name || "").replace(/^(mr|mrs|ms|miss|dr)\.?\s*/i, "").split(/\s+/)[0] || "there";
const prettyDate = (iso) =>
  iso ? new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : "";
// The gift amount HR saved, always shown the same way: "2500", "Rs. 2,500" and "2500.00" all become "Rs. 2,500". Empty means the default.
const DEFAULT_BUDGET = 2500;
const rupees = (value) => `Rs. ${(Math.round(Number(String(value ?? "").replace(/,/g, "").match(/\d+(\.\d+)?/)?.[0])) || DEFAULT_BUDGET).toLocaleString("en-US")}`;
const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// e = { budget, deadline, giftDay }; dates stay empty, and out of the emails, until HR announces them
const EMAILS = {
  invite: {
    banner: "You're invited.",
    subject: "🎄 You're invited: be someone's Secret Santa",
    preview: "Santa is short of helpers. One colleague is counting on you.",
    title: (n) => `Dear ${n},`,
    lines: ["Santa is short of helpers this year, and your name came up.", "One of your colleagues is hoping for a little magic this Christmas, and only you can bring it. Who is it? That's the fun part."],
    stepsTitle: "Your secret mission",
    steps: ["**Write to Santa.** He'll send you a secret code.", "**Play a quick game** to find out who you're buying for.", "**Wrap something lovely** and take it to HR. Tell nobody!"],
    facts: (e) => [["Gifts from", e.budget], ["Bring it to HR by", prettyDate(e.deadline)], ["Gift day", prettyDate(e.giftDay)]],
    cta: "Write to Santa",
    ps: "P.S. Open it when nobody's behind you. Colleagues carrying coffee are the sneakiest.",
  },
  code: {
    banner: "Santa wrote back.",
    subject: (code) => `Your Secret Santa code: ${code}`,
    preview: "Your secret code is inside. It melts in 10 minutes.",
    title: (n) => `Hi ${n},`,
    lines: ["Your letter reached the North Pole. Type this secret code on the Secret Santa page to come in:"],
    after: "Be quick, it melts in **10 minutes**. Keep it to yourself: no real elf will ever ask you for it.",
    footer: "Didn't ask for a code? Ignore this email and nothing happens.",
  },
  deadline: {
    banner: "The sleigh leaves soon.",
    subject: "⏰ Santa's sleigh is nearly full. Is your gift on it?",
    preview: "There's still a gift-shaped space on the sleigh.",
    title: (n) => `Psst, ${n}…`,
    lines: ["The elves are counting presents, and there's still a gift-shaped space on the sleigh.", "Wrap yours up and take it to HR. They'll give you its secret tag."],
    facts: (e) => [["Bring it to HR by", prettyDate(e.deadline)], ["Gifts from", e.budget], ["Gift day", prettyDate(e.giftDay)]],
    cta: "See my match",
    ps: "P.S. Already handed it in? You're on the nice list. Ignore this.",
  },
  giftDay: {
    banner: "Today's the day.",
    subject: "🎁 Today's the day! There's a gift with your name on it",
    preview: "Someone here has been keeping a secret from you.",
    title: (n) => `Happy gift day, ${n}!`,
    lines: ["Someone here has been keeping a secret from you, and today you get to open it."],
    stepsTitle: "Today's plan",
    steps: ["**Collect your gift** from HR.", "**Open it.** Happy dancing is allowed.", "**Guess your Santa** on the Secret Santa page, then send them a thank-you."],
    cta: "Guess my Santa",
    ps: "P.S. Watch who's watching you open it. That's a clue.",
  },
  wrapUp: {
    banner: "What a Santa.",
    subject: "❤️ One last job: say thank you to your Santa",
    preview: "Your Santa is still waiting to hear if you liked it.",
    title: (n) => `Thank you, ${n}.`,
    lines: ["You kept a secret, wrapped a gift and made a colleague smile. Not bad for one December.", "There's one last job. Your Santa is still wondering if you liked your gift, so leave them a little note."],
    cta: "Thank my Santa",
    ps: "P.S. Your Santa stays secret, unless they decide to tell you.",
  },
  note: {
    banner: "You've got post.", image: "post",
    subject: "💌 Someone left you a thank-you note",
    preview: "Your gift made somebody's day.",
    title: (n) => `${n}, your gift landed.`,
    lines: ["The person you gave it to has written you a thank-you note. Go on, you earned it."],
    cta: "Read my note",
  },
  news: {
    banner: "You've got post.", image: "post",
    subject: "👀 Your Secret Santa has something to tell you",
    preview: "The mystery might be about to end.",
    title: (n) => `${n}, are you sitting down?`,
    lines: ["Your Secret Santa has decided to tell you something. We won't spoil it here."],
    cta: "Find out",
  },
};

const bold = (s) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<b style="color:#1E2430">$1</b>');
const SERIF = "font-family:Georgia,'Times New Roman',serif";

function compose(kind, { name, event = {}, code = "", appUrl }) {
  const m = EMAILS[kind], url = escapeHtml(appUrl), n = firstName(name);
  const facts = (m.facts?.(event) || []).filter(([, v]) => v);
  const para = (s) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.6;color:#4A4034">${bold(s)}</p>`;
  const steps = m.steps && `<p style="margin:24px 0 10px;${SERIF};font-size:20px;color:#A8231C">${m.stepsTitle}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${m.steps.map((s, i) => `<tr><td width="44" valign="top" style="padding:0 0 12px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="30" height="30" align="center" valign="middle" bgcolor="#1F7A4A" style="border-radius:15px;font-weight:bold;font-size:15px;color:#ffffff">${i + 1}</td></tr></table></td><td valign="top" style="padding:3px 0 12px;font-size:16px;line-height:1.5;color:#4A4034">${bold(s)}</td></tr>`).join("")}</table>`;
  const ticket = facts.length && `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F3E7CB" style="margin:14px 0 6px;border:2px dashed #C9A35A;border-radius:12px">${facts.map(([k, v], i) => `<tr><td style="padding:${i ? 4 : 14}px 18px ${i === facts.length - 1 ? 14 : 4}px;font-size:15px;line-height:1.4;color:#6B5A3C">${k}<br><span style="${SERIF};font-size:20px;color:#1E2430">${escapeHtml(v)}</span></td></tr>`).join("")}</table>`;
  const codeBox = code && `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F3E7CB" style="margin:8px 0 20px;border:2px dashed #C9A35A;border-radius:12px"><tr><td align="center" style="padding:18px 8px 18px 18px;font-weight:bold;font-size:38px;line-height:1.1;letter-spacing:9px;color:#A8231C">${escapeHtml(code)}</td></tr></table>`;
  const button = m.cta && `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:26px auto 12px"><tr><td align="center" bgcolor="#A8231C" style="border-radius:12px"><a href="${url}" style="display:inline-block;padding:16px 38px;font-size:17px;font-weight:bold;color:#ffffff;text-decoration:none">${m.cta}</a></td></tr></table>
<p style="margin:0;text-align:center;font-size:13px;line-height:1.5;color:#7A6C55">Button not working? Open <a href="${url}" style="color:#A8231C">${url}</a></p>`;
  const ps = m.ps && `<p style="margin:24px 0 0;padding:16px 0 0;border-top:1px solid #E3D6BA;${SERIF};font-style:italic;font-size:16px;line-height:1.5;color:#1F6B47">${m.ps}</p>`;

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Secret Santa</title></head>
<body style="margin:0;padding:0;background:#E4DAC6;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${m.preview}${"&#847;&zwnj;&nbsp;".repeat(60)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#E4DAC6"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#FBF6EA" style="max-width:600px;border-radius:16px;overflow:hidden">
<tr><td align="center" bgcolor="#A8231C" style="padding:12px 16px;font-size:15px;font-weight:bold;color:#ffffff">${COMPANIES} <span style="font-weight:normal;color:#F9DDD3">· Secret Santa</span></td></tr>
<tr><td bgcolor="#0A1626" style="${SERIF};font-size:30px;line-height:1.3;color:#F4EBDA"><img src="cid:banner" width="600" alt="${escapeHtml(m.banner)}" style="display:block;width:100%;height:auto;border:0"></td></tr>
<tr><td style="padding:30px 28px 32px">
<h1 style="margin:0 0 14px;${SERIF};font-weight:normal;font-size:28px;line-height:1.25;color:#1E2430">${escapeHtml(m.title(n))}</h1>
${[...m.lines.map(para), codeBox, m.after && para(m.after), steps, ticket, button, ps].filter(Boolean).join("\n")}
</td></tr></table>
<p style="max-width:540px;margin:18px auto 0;font-size:13px;line-height:1.6;color:#6B5F4B">${m.footer || "Your match is never in an email. It's only on the Secret Santa page."}<br>Sent by HR for everyone at ${COMPANIES}.</p>
</td></tr></table></body></html>`;

  const text = [m.title(n), ...m.lines, code, m.after, ...(m.steps || []).map((s, i) => `${i + 1}. ${s}`), ...facts.map(([k, v]) => `${k}: ${v}`), m.cta && `${m.cta}: ${appUrl}`, m.ps, `Sent by HR for everyone at ${COMPANIES}.`]
    .filter(Boolean).join("\n\n").replaceAll("**", "");
  return {
    subject: typeof m.subject === "function" ? m.subject(code) : m.subject,
    html, text,
    attachments: [{ filename: "secret-santa.png", path: path.join(__dirname, "emails", `${m.image || kind}.png`), cid: "banner", contentDisposition: "inline" }],
  };
}
// SMTP_FROM wins if HR set one
const sender = () => process.env.SMTP_FROM || { name: `${COMPANIES} Secret Santa`, address: process.env.SMTP_USER };

module.exports = { EMAILS, COMPANIES, compose, sender, firstName, prettyDate, rupees };
