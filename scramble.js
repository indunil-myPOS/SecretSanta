// Everyone gives to the next person in a random circle, so nobody draws themselves and everyone gets one gift.
// The circle is then untangled until as few people as possible give inside their own department.
const crypto = require("crypto");

const deptKey = (p) => String(p.department ?? "").trim().replace(/\s+/g, " ").toLowerCase();
// People with no department never count as a clash
const clash = (a, b) => (deptKey(a) !== "" && deptKey(a) === deptKey(b) ? 1 : 0);
const sameDepartment = (circle) => circle.reduce((sum, p, i) => sum + clash(p, circle[(i + 1) % circle.length]), 0);

// The fewest clashes any circle can have: zero, unless one department is more than half of everyone
function fewestPossible(people) {
  const sizes = {};
  for (const p of people) if (deptKey(p)) sizes[deptKey(p)] = (sizes[deptKey(p)] || 0) + 1;
  return Math.max(0, 2 * Math.max(0, ...Object.values(sizes)) - people.length);
}

function scramble(people) {
  let a = [...people];
  const n = a.length;
  for (let i = n - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  // Two colleagues side by side: find a random spot where neither neighbour is from their department, and flip the
  // stretch in between. That fixes the clash and never makes a new one. No such spot means it can't be improved.
  const stuck = new Set();
  for (;;) {
    const k = a.findIndex((p, i) => clash(p, a[(i + 1) % n]) && !stuck.has(deptKey(p)));
    if (k < 0) return a;
    a = [...a.slice(k + 1), ...a.slice(0, k + 1)]; // turn the circle so the clash is between the last and the first
    const dept = deptKey(a[0]);
    const spots = [];
    for (let j = 0; j < n - 1; j++) if (deptKey(a[j]) !== dept && deptKey(a[j + 1]) !== dept) spots.push(j);
    if (!spots.length) { stuck.add(dept); continue; }
    const cut = spots[crypto.randomInt(spots.length)] + 1;
    a = [...a.slice(0, cut).reverse(), ...a.slice(cut)];
  }
}

module.exports = { scramble, sameDepartment, fewestPossible };
