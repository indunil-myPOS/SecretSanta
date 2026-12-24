// End-to-end check: starts its own server on a throwaway database with four fake people, plays a whole
// Secret Santa through, then deletes everything. No real emails: without SMTP the server logs codes instead.
// Run: npm test
const assert = require("assert/strict");
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "santa-test-"));
const port = 40000 + crypto.randomInt(20000);
const BASE = `http://127.0.0.1:${port}`;
const hrCode = `test-${crypto.randomBytes(12).toString("hex")}`;
const log = [];
const server = spawn(process.execPath, [path.join(__dirname, "..", "index.js")], {
  env: { ...process.env, PORT: String(port), SANTA_DB: path.join(dir, "santa.db"), HR_ACCESS_CODE: hrCode, SMTP_USER: "", SMTP_PASS: "", NODE_ENV: "" },
});
server.stdout.on("data", (d) => log.push(...String(d).split("\n")));
server.stderr.on("data", (d) => log.push(...String(d).split("\n")));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, url, { body, cookie, hr, raw } = {}) {
  const headers = {};
  if (body !== undefined && !raw) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  if (hr) headers.Authorization = `Bearer ${hr}`;
  const res = await fetch(BASE + url, { method, headers, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  return { status: res.status, body: await res.json().catch(() => null), cookies: res.headers.getSetCookie() };
}
async function codeFor(email) {
  for (let i = 0; i < 50; i++) {
    const line = [...log].reverse().find((l) => l.includes(`to=${email} `) && l.includes("code="));
    if (line) return line.match(/code=(\d{6})/)[1];
    await sleep(50);
  }
  throw new Error(`no code logged for ${email}`);
}
async function signIn(email) {
  log.length = 0;
  assert.equal((await call("POST", "/api/auth/request", { body: { email } })).status, 200);
  const res = await call("POST", "/api/auth/verify", { body: { email, code: await codeFor(email) } });
  assert.equal(res.status, 200, `sign in ${email}`);
  return res.cookies.find((c) => c.startsWith("santa_session=")).split(";")[0];
}

// --- The scramble: one circle with everyone in it, and as few same-department matches as possible
{
  const { scramble, sameDepartment, fewestPossible } = require("../scramble");
  const group = (...sizes) => sizes.flatMap((n, d) => Array.from({ length: n }, (_, i) => ({ id: `${d}-${i}`, department: `Dept ${d}` })));
  const lists = [group(23, 11, 8, 4, 3, 3, 3, 2), group(10, 10), group(5, 5, 1), group(8, 2), group(4), group(1, 1), group(2, 1), group(3, 2, 1)];
  assert.deepEqual(lists.map(fewestPossible), [0, 0, 0, 6, 4, 0, 1, 0]);
  for (const people of lists) for (let run = 0; run < 200; run++) {
    const circle = scramble(people);
    assert.deepEqual(circle.map((p) => p.id).sort(), people.map((p) => p.id).sort(), "everyone is in the circle once");
    assert.equal(sameDepartment(circle), fewestPossible(people), "as few same-department matches as possible");
  }
  assert.equal(sameDepartment([{ department: "IT " }, { department: "it" }, { department: "" }, { department: "" }]), 1, "spacing and capitals ignored, blanks never clash");
}

// --- Emails: both companies, banner attached, nothing unescaped, no gaps when details are missing
{
  const { EMAILS, compose, rupees } = require("../email");
  for (const typed of ["", undefined, "abc", "0", "2500", "Rs. 2,500", "2500.00"]) assert.equal(rupees(typed), "Rs. 2,500", `amount "${typed}"`);
  assert.equal(rupees("3675"), "Rs. 3,675");
  for (const kind of Object.keys(EMAILS)) for (const event of [{}, { budget: "<b>1 & 2</b>", deadline: "2026-12-20", giftDay: "2026-12-23" }]) {
    const mail = compose(kind, { name: "<i>Tester</i> One", event, code: kind === "code" ? "012345" : "", appUrl: "https://santa.example" });
    assert.ok(mail.subject && mail.text.includes("24X7Retail") && mail.html.includes("myPOS × 24X7Retail"), kind);
    assert.doesNotMatch(mail.html + mail.text + mail.subject, /undefined|null|NaN|Invalid|\*\*/, kind);
    assert.ok(!mail.html.includes("<i>") && !mail.html.includes("<b>1"), `${kind} escapes what people typed`);
    assert.ok(fs.existsSync(mail.attachments[0].path) && mail.html.includes("cid:banner"), `${kind} banner`);
  }
  assert.ok(compose("code", { name: "A", code: "012345", appUrl: "x" }).html.includes("012345"));
}

(async () => {
  for (let i = 0; i < 100 && !log.some((l) => l.includes("listening")); i++) await sleep(100);

  // --- HR: upload, validate, event details
  const hr = (await call("POST", "/api/hr/login", { body: { accessCode: hrCode } })).body.token;
  assert.ok(hr, "HR login");
  const people = [
    { name: "Tester One", email: "one@example.invalid", department: "Support", employeeId: "E1", company: "24X7Retail" },
    { name: "Tester Two", email: "two@example.invalid", department: "Sales", employeeId: "E2" },
    { name: "Tester Three", email: "three@example.invalid", department: "Support", employeeId: "E3" },
    { name: "Tester Four", email: "FOUR@example.invalid", department: "Finance" }, // no employee ID: email becomes the ID
  ];
  const bad = await call("PUT", "/api/hr/participants", { hr, body: { people: [...people, { name: "Dup", email: "one@example.invalid" }] } });
  assert.equal(bad.status, 400, "duplicate email rejected");
  assert.match(bad.body.error, /listed twice/);
  assert.equal((await call("PUT", "/api/hr/participants", { body: { people } })).status, 401, "upload needs HR");
  assert.equal((await call("PUT", "/api/hr/participants", { hr, body: { people } })).body.saved, 4);
  const untouched = (await call("GET", "/api/event")).body;
  assert.deepEqual([untouched.budget, untouched.deadline, untouched.giftDay], ["Rs. 2,500", "", ""], "default amount, dates empty until announced");
  await call("PUT", "/api/hr/event", { hr, body: { budget: "3000", deadline: "2026-12-20", giftDay: "2026-12-23" } });
  assert.deepEqual((await call("GET", "/api/event")).body, { budget: "Rs. 3,000", deadline: "2026-12-20", giftDay: "2026-12-23", drawn: false, gifts: { total: 0, collected: 0 }, santas: { total: 4, joined: 0 } });
  const home = await (await fetch(BASE + "/")).text();
  assert.match(home, /og:image" content="https?:\/\/[^"{]+\/share\.png"/, "link preview has a full address");
  const picture = await fetch(BASE + "/share.png");
  assert.equal(picture.headers.get("content-type"), "image/png");
  assert.ok((await picture.arrayBuffer()).byteLength > 10000, "link preview picture");

  // --- Sign-in with a code; nothing personal in any public route
  log.length = 0;
  assert.deepEqual((await call("POST", "/api/auth/request", { body: { email: "stranger@example.invalid" } })).body, { sent: true }, "unknown email gets the same answer");
  await sleep(100);
  assert.ok(!log.some((l) => l.includes("stranger")), "no code for strangers");
  assert.equal((await call("POST", "/api/auth/request", { body: { email: "one@example.invalid" } })).status, 200);
  const code1 = await codeFor("one@example.invalid");
  const wrong = await call("POST", "/api/auth/verify", { body: { email: "one@example.invalid", code: code1 === "000000" ? "111111" : "000000" } });
  assert.equal(wrong.status, 400, "wrong code rejected");
  const ok = await call("POST", "/api/auth/verify", { body: { email: "ONE@example.invalid", code: code1 } });
  assert.equal(ok.status, 200, "right code accepted, email case ignored");
  assert.equal((await call("POST", "/api/auth/verify", { body: { email: "one@example.invalid", code: code1 } })).status, 400, "code works once");
  const c1 = ok.cookies.find((c) => c.startsWith("santa_session=")).split(";")[0];
  assert.match(ok.cookies.join(), /HttpOnly/i);
  let me1 = (await call("GET", "/api/me", { cookie: c1 })).body;
  assert.equal(me1.me.name, "Tester One");
  assert.equal(me1.match, null, "no match before the scramble");
  assert.equal((await call("GET", "/api/me")).status, 401, "signed out sees nothing");
  assert.equal((await call("PUT", "/api/me/wishlist", { cookie: c1, raw: "love1=x" })).status, 415, "writes must be JSON");
  await call("PUT", "/api/me/wishlist", { cookie: c1, body: { love1: "Coffee", love2: "", no: "Candles" } });
  for (const url of ["/santas.json", "/dis/261214153548488.json", "/data/santa.db"]) assert.equal((await call("GET", url)).status, 404, `${url} not served`);

  // --- Scramble: once, then locked
  const draw = await call("POST", "/api/hr/draw", { hr, body: {} });
  assert.equal(draw.status, 200);
  assert.equal(draw.body.sameDepartment, 0, "two Support people of four are kept apart");
  assert.equal((await call("POST", "/api/hr/draw", { hr, body: {} })).status, 409, "scramble only once");
  assert.equal((await call("PUT", "/api/hr/participants", { hr, body: { people } })).status, 409, "list locked after scramble");
  const overview = (await call("GET", "/api/hr/overview", { hr })).body;
  assert.equal(overview.people.length, 4);
  assert.ok(!JSON.stringify(overview).includes("SANTA-"), "HR overview has no pairs or tags");

  const cookies = { E1: c1, E2: await signIn("two@example.invalid"), E3: await signIn("three@example.invalid"), "four@example.invalid": await signIn("four@example.invalid") };
  const view = {};
  for (const [id, cookie] of Object.entries(cookies)) view[id] = (await call("GET", "/api/me", { cookie })).body;
  const names = Object.values(view).map((v) => v.match.name).sort();
  assert.deepEqual(names, people.map((p) => p.name).sort(), "everyone gives and gets exactly once");
  assert.ok(Object.values(view).every((v) => v.match.name !== v.me.name), "nobody draws themselves");
  // --- HR fixes a wrong email after the scramble: same person, same match, old address stops working
  assert.equal((await call("PUT", "/api/hr/people/E2/email", { body: { email: "new2@example.invalid" } })).status, 401, "needs HR");
  assert.equal((await call("PUT", "/api/hr/people/E2/email", { hr, body: { email: "three@example.invalid" } })).status, 409, "can't take someone else's email");
  assert.equal((await call("PUT", "/api/hr/people/E2/email", { hr, body: { email: "nope" } })).status, 400);
  assert.equal((await call("PUT", "/api/hr/people/NOBODY/email", { hr, body: { email: "x@example.invalid" } })).status, 404);
  log.length = 0;
  assert.deepEqual((await call("PUT", "/api/hr/people/E2/email", { hr, body: { email: " New2@Example.invalid ", invite: true } })).body, { email: "new2@example.invalid", invited: false }, "email is off in the test, so nothing was really sent");
  await sleep(100);
  assert.ok(log.some((l) => l.includes("to=new2@example.invalid") && l.includes("invited")), "invite went to the new address");
  assert.equal((await call("GET", "/api/me", { cookie: await signIn("new2@example.invalid") })).body.match.name, view.E2.match.name, "same match after the change");
  log.length = 0;
  await call("POST", "/api/auth/request", { body: { email: "two@example.invalid" } });
  await sleep(100);
  assert.ok(!log.some((l) => l.includes("two@example.invalid")), "the old address gets no code");
  const santaOfOne = Object.keys(view).find((id) => view[id].match.name === "Tester One");
  assert.equal(view[santaOfOne].match.wishlist.love1, "Coffee", "Santa sees their match's wishlist");
  assert.equal(view[santaOfOne].match.company, "24X7Retail", "and which company they work for");

  // --- Printed tags: Santa's name and code only
  assert.equal((await call("GET", "/api/hr/tags")).status, 401, "tags need HR");
  const tags = (await call("GET", "/api/hr/tags", { hr })).body;
  assert.equal(tags.length, 4);
  assert.deepEqual(Object.keys(tags[0]).sort(), ["code", "department", "name"], "tags never say who the gift is for");
  const tag = tags.find((x) => x.name === view[santaOfOne].me.name).code;
  assert.match(tag, /^SANTA-[A-Z0-9]{10}$/);

  // --- Messages: deadline reminder only to Santas without a handed-in gift
  assert.equal((await call("POST", "/api/hr/message", { hr, body: { kind: "deadline", onlyPending: true } })).body.sent, 4);
  const early = await call("POST", "/api/gift-distribution/preview", { hr, body: { code: tag } });
  assert.equal(early.status, 409, "a gift HR doesn't have can't be opened");
  assert.deepEqual((await call("POST", "/api/handover", { hr, body: { code: tag.toLowerCase() } })).body, { alreadyGifted: false }, "handing in never says who it's for");
  assert.deepEqual((await call("POST", "/api/handover", { hr, body: { code: tag } })).body, { alreadyGifted: true });
  const after = (await call("GET", "/api/hr/overview", { hr })).body.people;
  assert.deepEqual(after.filter((p) => p.handedIn).map((p) => p.name), [view[santaOfOne].me.name], "the Santa is marked, not the receiver");
  assert.deepEqual((await call("GET", "/api/event")).body.gifts, { total: 4, collected: 1 });
  assert.equal((await call("POST", "/api/hr/message", { hr, body: { kind: "deadline", onlyPending: true } })).body.sent, 3, "reminder skips Santas who handed in");
  assert.equal((await call("POST", "/api/hr/message", { hr, body: { kind: "nope" } })).status, 400);
  const setDay = (giftDay) => call("PUT", "/api/hr/event", { hr, body: { budget: "Rs. 2,500", deadline: "2026-12-20", giftDay } });
  await setDay("");
  assert.equal((await call("POST", "/api/gift-distribution/preview", { hr, body: { code: tag } })).status, 409, "no gift day set: names stay hidden");
  await setDay("2999-12-23");
  for (const url of ["preview", "confirm"]) {
    const hidden = await call("POST", `/api/gift-distribution/${url}`, { hr, body: { code: tag } });
    assert.equal(hidden.status, 409, `${url} is closed before gift day`);
    assert.ok(!hidden.body.error.includes("Tester"), "no name before gift day");
  }
  await setDay("2000-12-23");
  const preview = (await call("POST", "/api/gift-distribution/preview", { hr, body: { code: tag } })).body;
  assert.equal(preview.participant.name, "Tester One", "HR sees who a scanned gift is for");
  await call("POST", "/api/gift-distribution/confirm", { hr, body: { code: tag } });

  // --- Receiver: guess, thank; Santa: read the note and reveal
  const notSanta = Object.keys(view).find((id) => id !== santaOfOne && id !== "E1");
  const peopleList = (await call("GET", "/api/people", { cookie: c1 })).body;
  const idOf = (name) => peopleList.find((p) => p.name === name).id;
  me1 = (await call("POST", "/api/me/guess", { cookie: c1, body: { id: idOf(view[notSanta].me.name) } })).body;
  assert.equal(me1.guess.left, 2);
  assert.equal(me1.santa, null, "Santa stays hidden after a wrong guess");
  me1 = (await call("POST", "/api/me/guess", { cookie: c1, body: { id: idOf(view[santaOfOne].me.name) } })).body;
  assert.equal(me1.santa.name, view[santaOfOne].me.name, "right guess shows the Santa");
  assert.deepEqual(me1.leaderboard, [{ name: "Tester One", tries: 2 }]);
  log.length = 0;
  await call("POST", "/api/me/thanks", { cookie: c1, body: { note: "Thank you!", sticker: "tree" } });
  await sleep(100);
  assert.ok(log.some((l) => l.includes("left you a thank-you note") && !l.includes("Tester")), "thank-you email has no names");
  const santaView = (await call("GET", "/api/me", { cookie: cookies[santaOfOne] })).body;
  assert.equal(santaView.thanksReceived.note, "Thank you!");
  assert.equal((await call("POST", "/api/me/reveal", { cookie: cookies[santaOfOne], body: {} })).body.thanksReceived.revealed, true);
  assert.equal((await call("POST", "/api/hr/message", { hr, body: { kind: "wrapUp", onlyPending: true } })).body.sent, 3, "wrap-up skips people who already said thanks");

  // --- Screens
  const tv = (await call("GET", "/api/tv")).body;
  assert.deepEqual([tv.total, tv.gifted, tv.delivered], [4, 1, 1]);
  for (const url of ["/api/reveal", "/reveal.html"]) assert.equal((await call("GET", url)).status, 404, "no screen shows the pairs");
  assert.equal((await call("GET", "/api/me", { cookie: cookies[notSanta] })).body.santa, null, "a Santa stays secret unless guessed or they tell");

  // --- Sign out
  await call("POST", "/api/auth/logout", { cookie: c1, body: {} });
  assert.equal((await call("GET", "/api/me", { cookie: c1 })).status, 401, "signed out");

  console.log("smoke test passed");
})()
  .catch((error) => {
    console.error("smoke test FAILED:", error.message);
    console.error(log.filter(Boolean).slice(-15).join("\n"));
    process.exitCode = 1;
  })
  .finally(() => {
    server.kill();
    setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 300);
  });
