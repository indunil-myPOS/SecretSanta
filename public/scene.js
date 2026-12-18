// Shared three.js night scene: the landing page (mode "hero") and the office TV (mode "tv").
import * as THREE from 'three';

export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// Damped spring: stiffness k pulls toward target, d bleeds off velocity so it settles without wobbling forever.
export const spring = (k = 0.08, d = 0.82) => ({
  cur: 0, vel: 0, target: 0,
  step() { this.vel = (this.vel + (this.target - this.cur) * k) * d; this.cur += this.vel; return this.cur; },
});

const rnd = (a, b) => a + Math.random() * (b - a);

// Quality steps down by itself when the computer can't keep up: fewer pixels first, then less snow, then extras.
// ratio = how many pixels are drawn, lite = turn off the costly page effects, fps = a cap, still = a picture that is only redrawn when something changes.
const QUALITY = [
  { ratio: 2, snow: 2400, elves: 4 },
  { ratio: 1, snow: 1400, elves: 4 },
  { ratio: 0.75, snow: 800, elves: 3, lite: true },
  { ratio: 0.55, snow: 350, elves: 2, lite: true, fps: 30 },
  { ratio: 0.75, snow: 350, elves: 1, lite: true, still: true },
];
function firstGuess() {
  const asked = new URLSearchParams(location.search).get('quality'); // ?quality=0 (best) to 4 (still picture) pins it, for testing
  if (/^[0-4]$/.test(asked)) return { level: Number(asked), pinned: true };
  const last = Number(sessionStorage.getItem('quality')) || 0;
  const weak = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
  return { level: Math.max(last, weak ? 1 : 0), pinned: false };
}
// No 3D on this computer: everything else on the page still has to work
function plainScene(canvas) {
  canvas.style.background = 'radial-gradient(ellipse 80% 24% at 72% 104%, #4d6b8c 98%, transparent), radial-gradient(ellipse 90% 30% at 15% 106%, #35506f 98%, transparent), linear-gradient(#050c18, #1d3b62)';
  document.documentElement.classList.add('lite');
  const no = () => {};
  return { gift: { show: no, hide: no, tear: no, open: no }, setTree: no, flyBy: no, standTreeIn: no, turnTree: no, pokeTree: no, holdTree: no, elvesSay: no, sleepWhen: no, quality: () => 'no 3D' };
}

export function createScene(canvas, { mode = 'hero' } = {}) {
  const tv = mode === 'tv';
  let { level, pinned } = firstGuess(), renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: level < 2, powerPreference: 'high-performance' }); }
  catch { return plainScene(canvas); }
  if (!pinned) { // no graphics card: the processor would have to draw every pixel, so go straight to the still picture
    const gl = renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
    if (/swiftshader|llvmpipe|software|basic render/i.test(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '')) level = QUALITY.length - 1;
  }
  const isStill = () => reduceMotion.matches || Boolean(QUALITY[level].still);
  let dirty = true; // the still picture needs drawing again
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0d1d33, 40, 150);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
  const CAM = tv ? new THREE.Vector3(0, 1.5, 24) : new THREE.Vector3(0, 4, 24);
  const LOOK = tv ? new THREE.Vector3(0, 2.2, 0) : new THREE.Vector3(0, 6.5, 0);

  const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, ...extra });
  const mesh = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); return o; };
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.4, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();

  // ---------- sky, moon, stars
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(220, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { top: { value: new THREE.Color(0x040b18) }, bottom: { value: new THREE.Color(0x24405c) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(vP.y*2.2+0.1,0.,1.); gl_FragColor = vec4(mix(bottom,top,pow(h,.8)),1.); }',
  })));
  const moon = mesh(new THREE.SphereGeometry(5, 32, 16), new THREE.MeshBasicMaterial({ color: 0xfff1cf, fog: false }), 22, 46, -130);
  scene.add(moon);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffe2a8, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, fog: false, depthWrite: false }));
  halo.position.copy(moon.position); halo.scale.setScalar(60); scene.add(halo);
  {
    const n = 1100, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.random() * 1.2;
      p.set([200 * Math.sin(ph) * Math.cos(th), 200 * Math.cos(ph), 200 * Math.sin(ph) * Math.sin(th)], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, map: glowTex, color: 0xfff6e0, transparent: true, depthWrite: false, fog: false })));
  }

  // ---------- lights
  scene.add(new THREE.HemisphereLight(0x9cc0ff, 0x1c2a40, 1.1));
  const moonLight = new THREE.DirectionalLight(0xd9e6ff, 1.8); moonLight.position.set(-25, 30, 25); scene.add(moonLight);

  // ---------- snowy hills, trees, houses
  const ridge = (x, z, s, a) => a * (Math.sin(x * 0.06 + s) + 0.55 * Math.sin(x * 0.17 + s * 1.9) + 0.35 * Math.sin(z * 0.25 + x * 0.04 + s));
  function hill(color, zc, y0, amp, seed, depth) {
    const g = new THREE.PlaneGeometry(300, depth, 150, 20); g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, y0 + ridge(p.getX(i), p.getZ(i) + zc, seed, amp));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat(color, { roughness: 1 })); m.position.z = zc; scene.add(m);
    return { h: (x, z) => y0 + ridge(x, z, seed, amp), zc, depth };
  }
  const far = hill(0x5f7d9e, -80, -5, 3.4, 1.3, 50);
  const mid = hill(0xa9bed4, -45, -6.5, 2.3, 4.1, 36);
  const near = hill(0xe6eef6, -12, -7.5, 1.1, 7.7, 34);

  const pine = mat(0x1b4434), trunk = mat(0x4a3020), snowCap = mat(0xf2f6fb);
  function tree(x, z, layer, s) {
    const t = new THREE.Group();
    t.add(mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.6, 5), trunk, 0, 0.3, 0));
    t.add(mesh(new THREE.ConeGeometry(0.9, 1.6, 7), pine, 0, 1.2, 0));
    t.add(mesh(new THREE.ConeGeometry(0.7, 1.3, 7), pine, 0, 1.9, 0));
    t.add(mesh(new THREE.ConeGeometry(0.32, 0.5, 7), snowCap, 0, 2.5, 0));
    t.position.set(x, layer.h(x, z) - 0.1, z); t.scale.setScalar(s); t.rotation.y = Math.random() * 6;
    scene.add(t);
  }
  for (let i = 0; i < 70; i++) {
    const L = i % 2 ? mid : near, x = rnd(-80, 80);
    if (tv && L === near && Math.abs(x) < 9) continue; // keep the big tree clear on the TV
    tree(x, L.zc + rnd(-L.depth / 2.5, L.depth / 3), L, rnd(0.9, 1.9));
  }
  for (let i = 0; i < 50; i++) tree(rnd(-110, 110), far.zc + rnd(-15, 10), far, rnd(1.6, 2.6));

  const windowMat = new THREE.MeshBasicMaterial({ color: 0xffc56b });
  for (const [x, z] of [[-26, -38], [-17, -41], [14, -36], [22, -42], [31, -37], [-6, -44]]) {
    const house = new THREE.Group();
    house.add(mesh(new THREE.BoxGeometry(2, 1.4, 1.6), mat(0x6b3f2e), 0, 0.7, 0));
    const roof = mesh(new THREE.ConeGeometry(1.65, 1.1, 4), snowCap, 0, 1.95, 0); roof.rotation.y = Math.PI / 4; roof.scale.z = 0.85; house.add(roof);
    house.add(mesh(new THREE.PlaneGeometry(0.42, 0.42), windowMat, -0.45, 0.75, 0.81));
    house.add(mesh(new THREE.PlaneGeometry(0.42, 0.42), windowMat, 0.45, 0.75, 0.81));
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffb04a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.position.set(0, 0.8, 1.2); glow.scale.setScalar(3.4); house.add(glow);
    house.position.set(x, mid.h(x, z) - 0.15, z); house.rotation.y = rnd(-0.3, 0.3);
    scene.add(house);
  }

  // ---------- the sleigh (built facing +z)
  const sleighRig = new THREE.Group(), lamps = [];
  const red = mat(0xb3261e, { roughness: 0.5 }), gold = mat(0xe9b949, { metalness: 0.6, roughness: 0.35 });
  {
    const s = new THREE.Shape();
    s.moveTo(-1.4, 0.2); s.lineTo(1.0, 0.2); s.quadraticCurveTo(1.6, 0.2, 1.6, 0.9); s.quadraticCurveTo(1.6, 1.3, 1.25, 1.25);
    s.lineTo(1.1, 0.75); s.lineTo(-0.6, 0.75); s.lineTo(-1.0, 1.5); s.quadraticCurveTo(-1.5, 1.6, -1.5, 1.1); s.lineTo(-1.4, 0.2);
    const g = new THREE.ExtrudeGeometry(s, { depth: 1.2, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 2, curveSegments: 10 });
    g.translate(0, 0, -0.6); g.rotateY(-Math.PI / 2);
    sleighRig.add(new THREE.Mesh(g, red));
    for (const x of [-0.55, 0.55]) {
      const c = new THREE.CatmullRomCurve3([new THREE.Vector3(x, 0.4, -1.5), new THREE.Vector3(x, -0.1, -1.3), new THREE.Vector3(x, -0.1, 1.4), new THREE.Vector3(x, 0.25, 1.95), new THREE.Vector3(x, 0.6, 1.75)]);
      sleighRig.add(new THREE.Mesh(new THREE.TubeGeometry(c, 40, 0.05, 6), gold));
      for (const z of [-0.8, 0.7]) sleighRig.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.35, 6), gold, x, 0.08, z));
    }
    const skin = mat(0xf1c7a5), white = mat(0xffffff), belt = mat(0x1a1a1a);
    sleighRig.add(mesh(new THREE.CylinderGeometry(0.34, 0.5, 0.95, 10), red, 0, 1.15, -0.25));
    sleighRig.add(mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.12, 10), belt, 0, 1.05, -0.25));
    sleighRig.add(mesh(new THREE.SphereGeometry(0.26, 12, 10), skin, 0, 1.82, -0.2));
    const beard = mesh(new THREE.SphereGeometry(0.24, 10, 8), white, 0, 1.68, -0.08); beard.scale.set(1, 1.15, 0.8); sleighRig.add(beard);
    const hat = mesh(new THREE.ConeGeometry(0.26, 0.6, 10), red, 0.05, 2.22, -0.3); hat.rotation.x = -0.45; sleighRig.add(hat);
    const brim = mesh(new THREE.TorusGeometry(0.25, 0.06, 6, 14), white, 0, 2.0, -0.22); brim.rotation.x = Math.PI / 2; sleighRig.add(brim);
    sleighRig.add(mesh(new THREE.SphereGeometry(0.08, 8, 6), white, 0.08, 2.43, -0.6));
    for (const x of [-0.42, 0.42]) { const arm = mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.6, 6), red, x, 1.3, 0.05); arm.rotation.x = 1.1; sleighRig.add(arm); }
    const sack = mesh(new THREE.SphereGeometry(0.55, 10, 8), mat(0x8a5a2b), 0, 1.25, -1.05); sack.scale.set(1, 1.15, 0.95); sleighRig.add(sack);
    sleighRig.add(mesh(new THREE.BoxGeometry(0.38, 0.38, 0.38), mat(0x1f6b45), 0.35, 1.75, -1.0));
    sleighRig.add(mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), mat(0xe9b949), -0.3, 1.85, -1.15));
    sleighRig.add(mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd28a }), 0.62, 1.4, 1.55));
    const lantern = new THREE.PointLight(0xffb763, 30, 12, 2); lamps.push(lantern); lantern.position.set(0.62, 1.5, 1.6); sleighRig.add(lantern);
  }
  const legs = [];
  function reindeer(z, lead, phase) {
    const g = new THREE.Group(), fur = mat(0x7a4b2a), dark = mat(0x3e2616), antler = mat(0xd8c3a0);
    const body = mesh(new THREE.CapsuleGeometry(0.28, 0.8, 4, 8), fur, 0, 0.95, 0); body.rotation.x = Math.PI / 2; g.add(body);
    const neck = mesh(new THREE.CylinderGeometry(0.12, 0.17, 0.6, 6), fur, 0, 1.3, 0.55); neck.rotation.x = 0.6; g.add(neck);
    const head = mesh(new THREE.SphereGeometry(0.19, 8, 6), fur, 0, 1.56, 0.8); head.scale.set(1, 0.9, 1.5); g.add(head);
    g.add(mesh(new THREE.SphereGeometry(lead ? 0.09 : 0.055, 10, 8), lead ? new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2a1a, emissiveIntensity: 3 }) : dark, 0, 1.52, 1.08));
    for (const s of [-1, 1]) {
      const a = mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.55, 5), antler, s * 0.14, 1.9, 0.68); a.rotation.z = -s * 0.5; a.rotation.x = -0.3; g.add(a);
      const b = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.25, 5), antler, s * 0.22, 1.95, 0.8); b.rotation.x = 0.7; g.add(b);
    }
    g.add(mesh(new THREE.SphereGeometry(0.1, 6, 5), mat(0xf2e6d6), 0, 1.05, -0.62));
    for (const [x, zz, ph] of [[-0.15, 0.35, 0], [0.15, 0.35, Math.PI], [-0.15, -0.35, Math.PI], [0.15, -0.35, 0]]) {
      const geo = new THREE.CylinderGeometry(0.05, 0.04, 0.65, 5); geo.translate(0, -0.32, 0);
      const leg = mesh(geo, dark, x, 0.8, zz); legs.push({ leg, ph: ph + phase }); g.add(leg);
    }
    if (lead) { const nose = new THREE.PointLight(0xff3020, 6, 4, 2); lamps.push(nose); nose.position.set(0, 1.52, 1.25); g.add(nose); }
    g.position.z = z; sleighRig.add(g);
  }
  reindeer(3.1, false, 0); reindeer(5.1, true, 1.2);
  {
    const reinMat = new THREE.LineBasicMaterial({ color: 0xe9b949 });
    for (const x of [-0.3, 0.3]) sleighRig.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x * 1.4, 1.35, 0.1), new THREE.Vector3(x, 1.0, 2.7), new THREE.Vector3(x, 1.05, 4.6)]), reinMat));
  }
  const sleigh = new THREE.Group(); sleigh.add(sleighRig); sleighRig.scale.setScalar(1.5); scene.add(sleigh);
  const path = new THREE.CatmullRomCurve3([
    new THREE.Vector3(44, 10.5, -6), new THREE.Vector3(16, 12, -9), new THREE.Vector3(-8, 10, -7), new THREE.Vector3(-40, 11.5, -8),
    new THREE.Vector3(-60, 18, -55), new THREE.Vector3(60, 18, -55),
  ], true, 'centripetal');
  const LOOP = 34, VISIBLE_U = 0.31; // the front arc across the sky is the first ~31% of the loop
  let flyStart = tv ? null : 0;
  sleigh.visible = !tv;

  // ---------- particles: sleigh sparkle trail and confetti bursts share one pool
  const N = 600, pPos = new Float32Array(N * 3), pCol = new Float32Array(N * 3), pBase = new Float32Array(N * 3), pLife = new Float32Array(N), pVel = new Float32Array(N * 3);
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  scene.add(new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.45, map: glowTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
  let pNext = 0;
  const GOLD = [1, 0.78, 0.4], FESTIVE = [[1, 0.25, 0.2], [1, 0.8, 0.35], [0.5, 1, 0.6], [1, 1, 1]];
  function emit(at, count, speed, palette) {
    if (QUALITY[level].still) return;
    for (let k = 0; k < count; k++) {
      const i = pNext; pNext = (pNext + 1) % N;
      pPos.set([at.x + rnd(-0.4, 0.4), at.y + rnd(-0.3, 0.3), at.z + rnd(-0.4, 0.4)], i * 3);
      pVel.set([rnd(-1, 1) * speed, rnd(-0.6, 1.4) * speed, rnd(-1, 1) * speed], i * 3);
      pBase.set(palette ? palette[k % palette.length] : GOLD, i * 3);
      pLife[i] = rnd(0.7, 1);
    }
  }

  // ---------- snow
  const SNOW = 2400, sPos = new Float32Array(SNOW * 3), sSpd = new Float32Array(SNOW);
  for (let i = 0; i < SNOW; i++) { sPos.set([rnd(-45, 45), rnd(-5, 32), rnd(-35, 18)], i * 3); sSpd[i] = rnd(0.6, 1.6); }
  const snowGeo = new THREE.BufferGeometry(); snowGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  scene.add(new THREE.Points(snowGeo, new THREE.PointsMaterial({ size: 0.2, map: glowTex, color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false })));

  // ---------- the present (reveal game)
  const giftGroup = new THREE.Group(), lid = new THREE.Group();
  // bright, self-lit colours so the present reads against the night sky
  const paper = mat(0xe3262c, { roughness: 0.45, emissive: 0x4f0d0f }), rib = mat(0xffb81c, { metalness: 0.1, roughness: 0.3, emissive: 0x8a5200 });
  const setPaper = (c) => { paper.color.set(c); paper.emissive.set(c).multiplyScalar(0.32); };
  giftGroup.add(mesh(new THREE.BoxGeometry(3, 2.4, 3), paper, 0, 1.2, 0));
  giftGroup.add(mesh(new THREE.BoxGeometry(0.42, 2.42, 3.02), rib, 0, 1.2, 0));
  giftGroup.add(mesh(new THREE.BoxGeometry(3.02, 2.42, 0.42), rib, 0, 1.2, 0));
  lid.add(mesh(new THREE.BoxGeometry(3.2, 0.55, 3.2), paper, 0, 0, 0));
  lid.add(mesh(new THREE.BoxGeometry(0.42, 0.57, 3.22), rib, 0, 0, 0));
  lid.add(mesh(new THREE.BoxGeometry(3.22, 0.57, 0.42), rib, 0, 0, 0));
  for (const s of [-1, 1]) { const loop = mesh(new THREE.TorusGeometry(0.5, 0.15, 8, 18), rib, s * 0.52, 0.68, 0); loop.rotation.z = s * 0.7; loop.scale.y = 0.75; lid.add(loop); }
  lid.add(mesh(new THREE.SphereGeometry(0.24, 10, 8), rib, 0, 0.38, 0));
  lid.position.y = 2.62; giftGroup.add(lid);
  const giftLight = new THREE.PointLight(0xfff0d6, 0, 24, 2); giftLight.position.set(3, 7, 17); scene.add(giftLight);
  // floats in the open sky between the title and the button
  giftGroup.position.set(0, 2.9, 12); giftGroup.rotation.y = 0.6; giftGroup.visible = false; scene.add(giftGroup);
  const giftScale = spring(0.06, 0.8), giftWob = spring(0.12, 0.85);
  let lidVel = null;
  const giftTop = new THREE.Vector3();
  const gift = {
    show() { dirty = true; giftGroup.visible = true; giftScale.target = 1; giftLight.intensity = 170; lidVel = null; lid.visible = true; lid.position.set(0, 2.62, 0); lid.rotation.set(0, 0, 0); setPaper(0xe3262c); },
    hide() { dirty = true; giftScale.target = 0; giftLight.intensity = 0; },
    tear(color) {
      dirty = true;
      setPaper(color);
      giftWob.vel += 0.35;
      giftGroup.localToWorld(giftTop.set(0, 2.6, 0)); emit(giftTop, 60, 2.2, FESTIVE);
    },
    open() {
      dirty = true;
      lidVel = new THREE.Vector3(rnd(-0.04, 0.04), 0.32, 0.06);
      giftGroup.localToWorld(giftTop.set(0, 2.8, 0)); emit(giftTop, 160, 3.2, FESTIVE);
      if (isStill()) lid.visible = false;
    },
  };

  // ---------- the gift tree: the office TV, and the home page once HR has the first gift
  // Built from ~1,900 small branches in one instanced mesh, so it looks full but costs one draw call.
  const TREE_H = 12, TREE_R = 4.5, TIERS = 7;
  const surface = (t) => TREE_R * Math.pow(1 - t, 0.9) * (0.8 + 0.26 * (1 - ((t * TIERS) % 1)));
  const spread = (i) => { let r = 0, f = 0.5; for (let n = i + 1; n; n >>= 1, f /= 2) r += f * (n & 1); return r; }; // evenly filled at any count
  const bigTree = new THREE.Group(), spin = new THREE.Group(), growing = []; // spin: the part people can turn; the hill, lamps and elves stay put
  bigTree.add(spin);
  let treeLights = null, star = null, starLight = null, treeState = { total: -1, collected: -1 };
  const LIGHTS = 190;
  {
    bigTree.visible = false; scene.add(bigTree);
    const mound = mesh(new THREE.SphereGeometry(8, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2), mat(0xa9bbd0, { roughness: 1, flatShading: false }), 0, -2.2, 0);
    mound.scale.y = 0.3; bigTree.add(mound);
    spin.add(mesh(new THREE.CylinderGeometry(0.42, 0.6, 2, 9), trunk, 0, 1, 0));
    spin.add(mesh(new THREE.ConeGeometry(TREE_R * 0.74, TREE_H - 1.6, 14), mat(0x0d2a20), 0, 1.4 + (TREE_H - 1.6) / 2, 0));
    const COUNT = 1900, twig = new THREE.ConeGeometry(0.27, 1.15, 5); twig.translate(0, 0.35, 0);
    const branches = new THREE.InstancedMesh(twig, mat(0xffffff, { roughness: 0.9 }), COUNT);
    const o = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), tint = new THREE.Color();
    for (let i = 0; i < COUNT; i++) {
      const t = 1 - Math.sqrt(1 - ((i + 0.5) / COUNT) * 0.985), a = i * 2.39996 + rnd(-0.15, 0.15), r = surface(t) * rnd(0.72, 0.9);
      o.position.set(Math.cos(a) * r, 1.5 + t * (TREE_H - 1.6), Math.sin(a) * r);
      dir.set(Math.cos(a), -0.42 + t * 0.9, Math.sin(a)).normalize();
      o.quaternion.setFromUnitVectors(up, dir); o.scale.setScalar((1.15 - t * 0.65) * rnd(0.85, 1.15)); o.updateMatrix();
      branches.setMatrixAt(i, o.matrix);
      if (Math.random() < 0.07) tint.setHSL(0.57, 0.25, rnd(0.6, 0.78)); else tint.setHSL(rnd(0.38, 0.44), rnd(0.55, 0.75), rnd(0.07, 0.17)); // a few snowy tips
      branches.setColorAt(i, tint);
    }
    spin.add(branches);

    // fairy lights wound around the tree
    const p = new Float32Array(LIGHTS * 3), c = new Float32Array(LIGHTS * 3);
    for (let i = 0; i < LIGHTS; i++) { const t = (i / LIGHTS) * 0.95, a = t * 44, r = surface(t) * 0.9 + 0.6 - t * 0.2; p.set([Math.cos(a) * r, 1.45 + t * (TREE_H - 1.6), Math.sin(a) * r], i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    treeLights = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.62, map: glowTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    spin.add(treeLights);

    const shape = new THREE.Shape();
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.36 : 0.86; shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
    const sg = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.08, bevelSegments: 2 }); sg.translate(0, 0, -0.08);
    star = mesh(sg, new THREE.MeshStandardMaterial({ color: 0xffd36b, emissive: 0xffa51f, emissiveIntensity: 0.9, roughness: 0.35 }), 0, TREE_H + 0.45, 0);
    bigTree.add(star);
    starLight = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffc860, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    starLight.position.copy(star.position); starLight.scale.setScalar(4.5); bigTree.add(starLight);
    const warm = new THREE.PointLight(0xffd9a8, 120, 26, 2); warm.position.set(4, 7, 9); bigTree.add(warm);
    const low = new THREE.PointLight(0xffc27a, 60, 16, 2); low.position.set(-3, 2.5, 8); bigTree.add(low);
    if (tv) { bigTree.position.set(0, near.h(0, -2) + 1.9, -2); bigTree.scale.setScalar(0.88); } // clear of the ticker bar
  }
  const ornamentGeo = new THREE.SphereGeometry(0.31, 18, 14), boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const glossy = (c, e = 0.35) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: e, roughness: 0.22, metalness: 0.25 });
  const ornamentMats = [0xd8232a, 0xf2b632, 0xf7efe0, 0x2f78d6].map((c) => glossy(c));
  const wraps = [0xd8232a, 0x1f9d58, 0xf2b632, 0x2f6fd8, 0xf7efe0, 0x8e3bb0].map((c) => glossy(c, 0.2)), bows = [0xffd166, 0xf7efe0, 0xd8232a, 0xffd166, 0xd8232a, 0xffd166].map((c) => glossy(c, 0.3));
  const grow = (o, size, delay) => { o.userData = { size, s: 0, delay }; o.scale.setScalar(0.0001); spin.add(o); growing.push(o); };
  const mix = (i, n) => { const v = Math.sin(i * 12.9898 + 4) * 43758.5453; return Math.floor((v - Math.floor(v)) * n); }; // spreads colours instead of grouping them
  function addOrnament(i) {
    const t = 0.03 + spread(i) * 0.85, a = i * 2.39996 + 1.2, r = surface(t) * 0.9 + 0.62 - t * 0.2;
    grow(mesh(ornamentGeo, ornamentMats[mix(i, 4)], Math.cos(a) * r, 1.35 + t * (TREE_H - 1.6), Math.sin(a) * r), 1.12 - t * 0.35, i * 0.03);
  }
  // one wrapped present on the snow per collected gift: the front fills first, then all the way around the back
  const spots = [[3.1, 14], [4.1, 19], [5, 23]].flatMap(([r, n]) => Array.from({ length: n }, (_, k) => ({ r, a: Math.PI / 2 + (Math.ceil(k / 2) * (k % 2 ? 1 : -1) * Math.PI * 2) / n  })))
    .sort((p, q) => Math.abs(p.a - Math.PI / 2) + p.r * 0.12 - Math.abs(q.a - Math.PI / 2) - q.r * 0.12);
  const presents = [];
  function addPresent(i) {
    const { r, a } = spots[i % spots.length];
    const w = 0.95 + ((i * 7) % 5) * 0.1, h = 0.7 + ((i * 11) % 4) * 0.16, g = new THREE.Group(), k = mix(i, wraps.length);
    const part = (m, sx, sy, sz, y) => { const b = mesh(boxGeo, m, 0, y, 0); b.scale.set(sx, sy, sz); g.add(b); };
    part(wraps[k], w, h, w, h / 2); part(bows[k], 0.18, h + 0.03, w + 0.03, h / 2); part(bows[k], w + 0.03, h + 0.03, 0.18, h / 2);
    for (const d of [-1, 1]) { const loop = mesh(new THREE.TorusGeometry(0.17, 0.055, 6, 12), bows[k], d * 0.16, h + 0.12, 0); loop.rotation.z = d * 0.6; g.add(loop); }
    g.position.set(Math.cos(a) * r, snowAt(r), Math.sin(a) * r); g.rotation.y = i * 1.7;
    const ground = g.position.y; grow(g, 1, Math.min(i, 30) * 0.05); g.userData.ground = ground; g.userData.hop = 0; presents.push(g);
  }
  const burst = new THREE.Vector3();
  const snowAt = (r) => -2.25 + 2.4 * Math.sqrt(1 - (r / 8) ** 2); // height of the little hill under the tree
  const progress = () => (treeState.total > 0 ? Math.min(1, treeState.collected / treeState.total) : 0);
  function setTree(total, collected) {
    if (total === treeState.total && collected === treeState.collected) return;
    dirty = true;
    const before = treeState.total === total ? treeState.collected : -1;
    if (total !== treeState.total || collected < before) { growing.splice(0).forEach((o) => spin.remove(o)); treeState.made = { ornaments: 0, presents: 0 }; presents.length = 0; }
    treeState = { total, collected, made: treeState.made };
    const slots = Math.max(total, 48), ornaments = collected ? Math.max(4, Math.round(slots * progress())) : 0, boxes = Math.min(collected, spots.length);
    while (treeState.made.ornaments < ornaments) addOrnament(treeState.made.ornaments++);
    while (treeState.made.presents < boxes) addPresent(treeState.made.presents++);
    const done = total > 0 && collected >= total;
    star.material.emissiveIntensity = done ? 2.4 : 0.9; starLight.material.opacity = done ? 0.95 : 0.5; starLight.scale.setScalar(done ? 8 : 4.5);
    if (before >= 0 && collected > before) { bigTree.localToWorld(burst.set(0, 5, 3)); emit(burst, 200, 4, FESTIVE); elves.forEach((e) => { if (!e.act) e.wait = rnd(0, 1.5); }); } // a gift just arrived: the elves run out to see it
  }

  // ---------- elves: they live behind the tree and wander out whenever they feel like it
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  function makeElf() {
    const g = new THREE.Group(), body = new THREE.Group(), [coat, hatC] = pick([[0x1f8a4c, 0xc4262e], [0xc4262e, 0x1f8a4c], [0x2f6fd8, 0xf2b632], [0x8e3bb0, 0x1f9d58], [0xe08a1e, 0xc4262e]]);
    const soft = (c) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.22, roughness: 0.75 });
    const cloth = soft(coat), hat = soft(hatC), skin = soft(pick([0xf3c9a0, 0xd9a273, 0xa8714a])), white = soft(0xf7f2e8), dark = soft(0x2a1c12), goldy = soft(0xffd166);
    const limb = (m, x, y, len, r) => { const geo = new THREE.CylinderGeometry(r, r * 0.85, len, 7); geo.translate(0, -len / 2, 0); const l = mesh(geo, m, x, y, 0); body.add(l); return l; };
    const legs = [-1, 1].map((d) => { const l = limb(white, d * 0.17, 0.55, 0.45, 0.09); const shoe = mesh(new THREE.SphereGeometry(0.15, 8, 6), hat, 0, -0.47, 0.07); shoe.scale.set(0.8, 0.6, 1.4); l.add(shoe); return l; });
    body.add(mesh(new THREE.CylinderGeometry(0.2, 0.46, 0.85, 10), cloth, 0, 0.92, 0));
    body.add(mesh(new THREE.CylinderGeometry(0.4, 0.42, 0.1, 10), dark, 0, 0.8, 0)); body.add(mesh(new THREE.BoxGeometry(0.14, 0.13, 0.05), goldy, 0, 0.8, 0.41));
    const arms = [-1, 1].map((d) => { const a = limb(cloth, d * 0.28, 1.22, 0.55, 0.09); a.add(mesh(new THREE.SphereGeometry(0.11, 8, 6), skin, 0, -0.58, 0)); a.rotation.z = d * 0.35; return a; });
    const head = new THREE.Group(); head.position.y = 1.62; body.add(head);
    head.add(mesh(new THREE.SphereGeometry(0.4, 14, 12), skin));
    for (const d of [-1, 1]) {
      const ear = mesh(new THREE.ConeGeometry(0.11, 0.42, 6), skin, d * 0.5, 0.02, 0); ear.rotation.z = -d * 1.25; head.add(ear);
      head.add(mesh(new THREE.SphereGeometry(0.105, 8, 8), white, d * 0.15, 0.04, 0.34)); head.add(mesh(new THREE.SphereGeometry(0.055, 8, 8), dark, d * 0.15, 0.04, 0.43));
    }
    head.add(mesh(new THREE.SphereGeometry(0.07, 8, 6), soft(0xe58a6f), 0, -0.07, 0.4));
    const brim = mesh(new THREE.TorusGeometry(0.36, 0.085, 7, 16), white, 0, 0.2, 0); brim.rotation.x = Math.PI / 2; head.add(brim);
    const cone = mesh(new THREE.ConeGeometry(0.36, 0.85, 10), hat, 0, 0.6, -0.06); cone.rotation.x = -0.18; head.add(cone); head.add(mesh(new THREE.SphereGeometry(0.11, 8, 6), goldy, 0, 1.03, -0.14));
    g.add(body); g.visible = false; bigTree.add(g);
    return { g, body, legs, arms, head, act: null, wait: rnd(1, 9), size: rnd(1.15, 1.5) };
  }
  const elves = Array.from({ length: 4 }, makeElf), BACK = -Math.PI / 2;
  let sayElf = null, lines = [];
  // four standing places and four elves, so two never stop on the same spot
  // out from behind the tree on a random side, stop somewhere in front, do something silly, then off again on a random side
  const ACTS = ['wave', 'jump', 'spin', 'snowball', 'look', 'dance', 'trip'];
  function sendOut(e) {
    const side = Math.random() < 0.5 ? 1 : -1, place = pick([0, 1, 2, 3].filter((p) => !elves.some((o) => o !== e && o.act && o.place === p))), stop = Math.PI / 2 + (place - 1.5) * 0.52 + rnd(-0.08, 0.08), on = Math.random() < 0.55;
    const from = BACK + (side > 0 ? 0 : Math.PI * 2), back = on === side > 0 ? BACK + Math.PI * 2 : BACK;
    Object.assign(e, { place, phase: 'in', t: 0, a: from, from, stop, back, pace: rnd(0.75, 1.5), act: Math.random() < 0.15 ? 'pass' : pick(ACTS), hold: rnd(2.6, 4.6), threw: false, line: lines.length && Math.random() < 0.6 ? pick(lines) : '' });
    e.g.visible = true;
  }
  function moveElf(e, dt, still) {
    if (still) { // no movement asked for: one elf just stands and waves
      e.g.visible = e === elves[0];
      if (e.g.visible) { const a = 2.2; e.g.position.set(Math.cos(a) * 6.1, snowAt(6.5), Math.sin(a) * 6.7); e.g.scale.setScalar(e.size); e.arms[1].rotation.z = 2.6; }
      return;
    }
    if (!e.act) { e.wait -= dt; if (e.wait <= 0) sendOut(e); return; }
    e.t += dt;
    const { legs, arms, body, head } = e, w = e.t * 11 * e.pace;
    body.rotation.set(0, 0, 0); body.position.y = 0; head.rotation.set(0, 0, 0); arms[0].rotation.set(0, 0, -0.35); arms[1].rotation.set(0, 0, 0.35);
    if (e.phase === 'do') {
      legs[0].rotation.x = legs[1].rotation.x = 0;
      const t = e.t, hop = Math.abs(Math.sin(t * 6));
      if (e.act === 'wave') { arms[1].rotation.z = 2.5 + Math.sin(t * 10) * 0.35; head.rotation.z = Math.sin(t * 3) * 0.12; }
      if (e.act === 'jump') { body.position.y = hop * 0.8; arms[0].rotation.z = -2.6; arms[1].rotation.z = 2.6; }
      if (e.act === 'spin') { body.rotation.y = t * 7; arms[0].rotation.z = -1.5; arms[1].rotation.z = 1.5; }
      if (e.act === 'look') { head.rotation.y = Math.sin(t * 2.4) * 1.1; body.rotation.x = 0.12; }
      if (e.act === 'dance') { body.position.y = hop * 0.22; body.rotation.z = Math.sin(t * 6) * 0.22; arms[0].rotation.z = -1.6 + Math.sin(t * 6); arms[1].rotation.z = 1.6 + Math.sin(t * 6); legs[0].rotation.x = Math.sin(t * 6) * 0.7; }
      if (e.act === 'trip') { const down = Math.min(1, t * 4) * (t > e.hold - 0.8 ? Math.max(0, (e.hold - t) / 0.8) : 1); body.rotation.x = down * 1.45; body.position.y = down * 0.25; arms[0].rotation.x = arms[1].rotation.x = -down * 2.4; }
      if (e.act === 'snowball') { arms[1].rotation.x = t < 0.9 ? -t * 3 : -2.7 + Math.min(1, (t - 0.9) * 6) * 2; if (t > 0.95 && !e.threw) { e.threw = true; e.g.localToWorld(burst.set(0.3, 1.8, 0.8)); emit(burst, 45, 2.4, [[1, 1, 1], [0.75, 0.88, 1]]); } }
      if (t > e.hold) { e.phase = 'out'; e.t = 0; e.from = e.a; if (sayElf === e) sayElf = null; }
    } else {
      const goal = e.phase === 'out' || e.act === 'pass' ? e.back : e.stop, step = Math.sign(goal - e.a) * e.pace * dt;
      e.a = Math.abs(goal - e.a) <= Math.abs(step) ? goal : e.a + step;
      legs[0].rotation.x = Math.sin(w) * 0.75; legs[1].rotation.x = -Math.sin(w) * 0.75; arms[0].rotation.x = -Math.sin(w) * 0.7; arms[1].rotation.x = Math.sin(w) * 0.7;
      body.position.y = Math.abs(Math.sin(w)) * 0.1; body.rotation.z = Math.sin(w) * 0.06;
      if (e.a === goal) {
        if (goal === e.back) { e.act = null; e.g.visible = false; e.wait = rnd(2, 13); Object.assign(e, { size: rnd(1.15, 1.5) }); return; }
        e.phase = 'do'; e.t = 0; if (e.line && !sayElf) sayElf = e;
      }
    }
    // tucked in behind the trunk at the start and end, out past the presents on the way round
    const out = Math.min(1, Math.abs(Math.sin((e.a - BACK) / 2)) * 2.2), px = Math.cos(e.a) * (1 + 5.2 * out), pz = Math.sin(e.a) * (1 + 5.8 * out);
    const heading = e.phase === 'do' ? 0 : Math.atan2(px - e.g.position.x, pz - e.g.position.z);
    const turn = Math.atan2(Math.sin(heading - e.g.rotation.y), Math.cos(heading - e.g.rotation.y));
    e.g.rotation.y += turn * Math.min(1, dt * 9);
    e.g.position.set(px, snowAt(Math.min(7.6, Math.hypot(px, pz))), pz); e.g.scale.setScalar(e.size);
  }
  const mouth = new THREE.Vector3();
  let onSay = null;
  function elfTalk() { // tells the page what the elf is saying and where its head is on the screen
    if (!onSay) return;
    if (!sayElf || !bigTree.visible) return onSay('');
    sayElf.g.localToWorld(mouth.set(0, 2.9, 0)).project(camera);
    onSay(sayElf.line, (mouth.x + 1) / 2 * innerWidth, (1 - mouth.y) / 2 * innerHeight);
  }

  // ---------- turning the tree by hand, and poking the presents
  let yaw = 0, yawVel = 0, held = false, idle = 99;
  const turnTree = (rad) => { dirty = true; yaw += rad; yawVel = rad; idle = 0; };
  function pokeTree() { // a random present jumps
    idle = 0;
    const near = presents.filter((p) => p.userData.s === 1); if (!near.length) return;
    const p = pick(near); p.userData.hop = 1; p.getWorldPosition(burst); emit(burst, 40, 1.8, FESTIVE);
  }
    // the home page gives a DOM box; the tree stands in it, and grows from half size to full size as gifts arrive
  let treeBox = null, treeSize = 0;
  const eye = new THREE.PerspectiveCamera(), ray = new THREE.Vector3();
  const TREE_Z = 2;
  function project(px, py, out) {
    ray.set((px / innerWidth) * 2 - 1, 1 - (py / innerHeight) * 2, 0.5).unproject(eye).sub(eye.position);
    return out.copy(eye.position).addScaledVector(ray, (TREE_Z - eye.position.z) / ray.z);
  }
  const foot = new THREE.Vector3(), top = new THREE.Vector3();
  function placeTree(still, dt, t) {
    const box = tv ? null : treeBox?.();
    bigTree.visible = treeState.collected > 0 || tv ? tv || Boolean(box) : false;
    if (!bigTree.visible) return;
    if (box) {
      eye.fov = camera.fov; eye.aspect = camera.aspect; eye.position.copy(CAM); eye.lookAt(LOOK); eye.updateProjectionMatrix(); eye.updateMatrixWorld();
      const cx = box.left + box.width / 2;
      project(cx, box.bottom - box.height * 0.1, foot); project(cx, box.top, top);
      const fit = Math.min((top.y - foot.y) / (TREE_H + 2), ((top.y - foot.y) * (box.width / box.height)) / 10.4);
      const goal = fit * (0.58 + 0.42 * Math.sqrt(progress()));
      treeSize = still || !treeSize ? goal : treeSize + (goal - treeSize) * Math.min(1, dt * 2.5);
      bigTree.position.copy(foot); bigTree.scale.setScalar(treeSize);
    }
    idle += dt;
    if (!held) { yaw += yawVel; yawVel *= still ? 0 : 0.95; }
    if (tv && !still) yaw += dt * 0.12; // nobody can drag the TV, so it shows every side by itself
    else if (!held && idle > 12 && !still) yaw += (Math.round(yaw / (Math.PI * 2)) * Math.PI * 2 - yaw) * Math.min(1, dt * 1.2); // drifts back to the front
    spin.rotation.y = yaw + (still ? 0 : Math.sin(t * 0.22) * 0.16);
    for (const p of presents) { const d = p.userData; if (d.hop <= 0) continue; d.hop = Math.max(0, d.hop - dt * 1.3); p.position.y = d.ground + (still ? 0 : Math.abs(Math.sin(d.hop * Math.PI * 2)) * d.hop * 1.3); p.rotation.z = still ? 0 : Math.sin(d.hop * 22) * 0.16 * d.hop; }
    elves.forEach((e, i) => { if (treeState.collected > 0 && (i < QUALITY[level].elves || e.act)) moveElf(e, dt, still); });
    const col = treeLights.geometry.attributes.color, on = treeState.collected > 0 ? Math.max(0.35, progress()) : 0.12;
    for (let i = 0; i < LIGHTS; i++) {
      const lit = ((i * 37) % 100) / 100 < on ? (still ? 0.85 : 0.6 + 0.4 * Math.sin(t * 2.2 + i * 1.9)) : 0;
      col.setXYZ(i, lit, lit * 0.74, lit * 0.36);
    }
    col.needsUpdate = true;
    for (const o of growing) {
      const d = o.userData;
      if (d.delay > 0 && !still) { d.delay -= dt; continue; }
      if (d.s === 1) continue;
      d.s = still ? 1 : Math.min(1, d.s + dt * 1.8);
      const k = d.s - 1; o.scale.setScalar(Math.max(0.0001, d.size * (1 + 2.7 * k * k * k + 1.7 * k * k))); // pops in with a small overshoot
    }
  }
  function flyBy() { if (!tv) return; flyStart = null; sleigh.visible = true; pendingFly = true; }
  let pendingFly = false;

  // ---------- pointer: soft camera parallax
  const camX = spring(0.03, 0.86), camY = spring(0.03, 0.86);
  addEventListener('pointermove', (e) => { camX.target = (e.clientX / innerWidth - 0.5) * 2; camY.target = (e.clientY / innerHeight - 0.5) * 2; });
  document.addEventListener('pointerleave', () => { camX.target = camY.target = 0; });

  function resize() {
    renderer.setSize(canvas.clientWidth || innerWidth, canvas.clientHeight || innerHeight, false);
    camera.aspect = (canvas.clientWidth || innerWidth) / (canvas.clientHeight || innerHeight);
    camera.fov = camera.aspect < 1 ? 62 : 45; camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);
  function setQuality(next) {
    level = next;
    const q = QUALITY[level];
    renderer.setPixelRatio(Math.min(devicePixelRatio, q.ratio)); resize(); dirty = true;
    snowGeo.setDrawRange(0, q.snow);
    for (const l of lamps) l.visible = !q.lite;
    document.documentElement.classList.toggle('lite', Boolean(q.lite));
    if (!pinned) sessionStorage.setItem('quality', level);
  }
  setQuality(level);
  for (const type of ['resize', 'scroll']) addEventListener(type, () => { dirty = true; }, { passive: true });
  // Watches the real frame rate and steps down when it stays under 42 a second. It never steps back up by itself,
  // so the picture doesn't keep changing; a new browser session starts fresh.
  let lastFrame = 0, slowSum = 0, slowCount = 0, settle = performance.now() + 2500;
  function watchSpeed(now) {
    const gap = now - lastFrame; lastFrame = now;
    if (pinned || QUALITY[level].still || now < settle) { slowSum = slowCount = 0; return; }
    slowSum += gap; slowCount += 1;
    if (slowSum < 1500) return;
    const speed = (slowCount * 1000) / slowSum;
    // very slow: jump straight to the light version; still crawling there: stop animating
    if (level === 3 ? speed < 20 : speed < 42) { setQuality(level === 3 ? 4 : speed < 15 ? 3 : level + 1); settle = now + 1200; }
    slowSum = slowCount = 0;
  }
  document.addEventListener('visibilitychange', () => { settle = performance.now() + 1500; }); // coming back from another tab isn't slowness
  let asleep = () => false, drawn = 0;

  const tangent = new THREE.Vector3(), ahead = new THREE.Vector3(), emitAt = new THREE.Vector3();
  function placeSleigh(u, t) {
    path.getPointAt(u, sleigh.position); path.getTangentAt(u, tangent);
    sleigh.position.y += Math.sin(t * 2.1) * 0.35;
    sleigh.lookAt(ahead.copy(sleigh.position).add(tangent));
    sleighRig.rotation.z = Math.sin(t * 1.3) * 0.07; sleighRig.rotation.x = Math.sin(t * 2.1 + 1) * 0.04;
    for (const { leg, ph } of legs) leg.rotation.x = Math.sin(t * 11 + ph) * 0.7;
  }

  let nextStar = rnd(4, 12), shoot = null;
  const clock = new THREE.Clock();
  function frame(now) {
    requestAnimationFrame(frame);
    if (asleep()) { if (onSay) onSay(''); lastFrame = now; settle = now + 500; return; } // scrolled out of sight: draw nothing
    watchSpeed(now);
    if (QUALITY[level].fps && now - drawn < 1000 / QUALITY[level].fps - 4) return;
    if (QUALITY[level].still && !dirty && now - drawn < 1500) return;
    drawn = now; dirty = false;
    const still = isStill();
    const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime + 29;

    if (pendingFly) { flyStart = t; pendingFly = false; }
    if (sleigh.visible) {
      let u;
      if (tv) {
        u = still ? 0.15 : ((t - flyStart) / LOOP) % 1;
        if (!still && u > VISIBLE_U) sleigh.visible = false;
      } else {
        u = still ? 0.12 : (t / LOOP) % 1;
      }
      placeSleigh(u, still ? 4 : t);
      if (!still && sleigh.visible) { sleighRig.localToWorld(emitAt.set(0, 0.1, -1.6)); emit(emitAt, 4, 0.4); }
    }

    for (let i = 0; i < N; i++) {
      if (pLife[i] <= 0) { pCol[i * 3] = pCol[i * 3 + 1] = pCol[i * 3 + 2] = 0; continue; }
      pLife[i] -= dt * 0.55;
      for (let a = 0; a < 3; a++) pPos[i * 3 + a] += pVel[i * 3 + a] * dt;
      pVel[i * 3 + 1] -= dt * 0.8;
      const l = Math.max(pLife[i], 0) * (0.6 + 0.4 * Math.sin(t * 20 + i));
      for (let a = 0; a < 3; a++) pCol[i * 3 + a] = pBase[i * 3 + a] * l;
    }
    pGeo.attributes.position.needsUpdate = pGeo.attributes.color.needsUpdate = true;

    if (!still) {
      for (let i = 0; i < QUALITY[level].snow; i++) {
        const j = i * 3;
        sPos[j + 1] -= sSpd[i] * dt; sPos[j] += Math.sin(t * 0.7 + i) * 0.004;
        if (sPos[j + 1] < -5) sPos[j + 1] = 32;
      }
      snowGeo.attributes.position.needsUpdate = true;
    }

    if (giftGroup.visible) {
      const s = still ? giftScale.target : giftScale.step();
      giftGroup.scale.setScalar(Math.max(s * 0.62, 0.0001));
      if (s < 0.01 && giftScale.target === 0) giftGroup.visible = false;
      giftGroup.rotation.z = (still ? 0 : giftWob.step()) * 0.3;
      giftGroup.rotation.y = 0.6 + (still ? 0 : Math.sin(t * 0.5) * 0.15);
      if (lidVel && !still) { lid.position.add(lidVel); lidVel.y -= 0.012; lid.rotation.x += 0.08; if (lid.position.y < -20) lidVel = null; }
    }

    placeTree(still, dt, t);

    const cx = still ? 0 : camX.step(), cy = still ? 0 : camY.step();
    camera.position.set(CAM.x + cx * 1.8, CAM.y - cy * 0.9, CAM.z); camera.lookAt(LOOK); camera.updateMatrixWorld();
    elfTalk();
    if (!still && (nextStar -= dt) < 0) { // now and then, a shooting star
      nextStar = rnd(9, 30); shoot = { t: 0, x: rnd(-22, 10), y: rnd(15, 19), dx: rnd(16, 26) };
    }
    if (shoot) { shoot.t += dt; emitAt.set(shoot.x + shoot.dx * shoot.t, shoot.y - 5 * shoot.t, -14); emit(emitAt, 5, 0.15, [[1, 1, 1], [0.8, 0.9, 1]]); if (shoot.t > 0.8) shoot = null; }
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);

  return { sleepWhen: (test) => { asleep = test; }, quality: () => level, gift, setTree, flyBy, standTreeIn: (box) => { treeBox = box; }, turnTree, pokeTree, holdTree: (on) => { held = on; if (on) yawVel = 0; }, elvesSay: (list, show) => { lines = list; onSay = show; } };
}
