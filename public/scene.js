// Shared three.js night scene: the landing page (mode "hero") and the office TV (mode "tv").
import * as THREE from 'three';

export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// Damped spring: stiffness k pulls toward target, d bleeds off velocity so it settles without wobbling forever.
export const spring = (k = 0.08, d = 0.82) => ({
  cur: 0, vel: 0, target: 0,
  step() { this.vel = (this.vel + (this.target - this.cur) * k) * d; this.cur += this.vel; return this.cur; },
});

const rnd = (a, b) => a + Math.random() * (b - a);

export function createScene(canvas, { mode = 'hero' } = {}) {
  const tv = mode === 'tv';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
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
  const sleighRig = new THREE.Group();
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
    const lantern = new THREE.PointLight(0xffb763, 30, 12, 2); lantern.position.set(0.62, 1.5, 1.6); sleighRig.add(lantern);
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
    if (lead) { const nose = new THREE.PointLight(0xff3020, 6, 4, 2); nose.position.set(0, 1.52, 1.25); g.add(nose); }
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
    show() { giftGroup.visible = true; giftScale.target = 1; giftLight.intensity = 170; lidVel = null; lid.position.set(0, 2.62, 0); lid.rotation.set(0, 0, 0); setPaper(0xe3262c); },
    hide() { giftScale.target = 0; giftLight.intensity = 0; },
    tear(color) {
      setPaper(color);
      giftWob.vel += 0.35;
      giftGroup.localToWorld(giftTop.set(0, 2.6, 0)); emit(giftTop, 60, 2.2, FESTIVE);
    },
    open() {
      lidVel = new THREE.Vector3(rnd(-0.04, 0.04), 0.32, 0.06);
      giftGroup.localToWorld(giftTop.set(0, 2.8, 0)); emit(giftTop, 160, 3.2, FESTIVE);
      if (reduceMotion.matches) lid.visible = false;
    },
  };

  // ---------- the office tree (TV)
  let ornaments = [];
  const ornamentLit = [0xa8231c, 0xddb257, 0xf4ebda].map((c) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.5, roughness: 0.3, metalness: 0.3 }));
  const ornamentDim = mat(0x2a4a3e);
  const bigTree = new THREE.Group();
  if (tv) {
    const H = 12, R = 4.6;
    bigTree.add(mesh(new THREE.CylinderGeometry(0.5, 0.6, 1.4, 7), trunk, 0, 0.7, 0));
    for (let k = 0; k < 4; k++) bigTree.add(mesh(new THREE.ConeGeometry(R * (1 - k * 0.2), 4.2, 9), pine, 0, 3 + k * 2.4, 0));
    bigTree.add(mesh(new THREE.OctahedronGeometry(0.7), new THREE.MeshStandardMaterial({ color: 0xffd36b, emissive: 0xffb020, emissiveIntensity: 2 }), 0, H + 0.6, 0));
    bigTree.position.set(0, near.h(0, -2) - 0.2, -2); scene.add(bigTree);
    const warm = new THREE.PointLight(0xffc27a, 80, 30, 2); warm.position.set(4, 10, 8); scene.add(warm);
  }
  function setOrnaments(total, lit) {
    if (ornaments.length !== total) {
      ornaments.forEach((o) => bigTree.remove(o));
      ornaments = Array.from({ length: total }, (_, i) => {
        const y = 2.2 + (i / Math.max(total, 1)) * 8.8, r = 4.6 * (1 - (y - 1) / 12) * 0.98 + 0.15, a = i * 2.4;
        const o = mesh(new THREE.SphereGeometry(0.26, 12, 10), ornamentDim, Math.cos(a) * r, y, Math.sin(a) * r);
        o.userData = { lit: false, pop: 0 }; bigTree.add(o); return o;
      });
    }
    ornaments.forEach((o, i) => {
      const on = i < lit;
      if (on && !o.userData.lit) o.userData.pop = 1;
      o.userData.lit = on; o.material = on ? ornamentLit[i % 3] : ornamentDim;
    });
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
  addEventListener('resize', resize); resize();

  const tangent = new THREE.Vector3(), ahead = new THREE.Vector3(), emitAt = new THREE.Vector3();
  function placeSleigh(u, t) {
    path.getPointAt(u, sleigh.position); path.getTangentAt(u, tangent);
    sleigh.position.y += Math.sin(t * 2.1) * 0.35;
    sleigh.lookAt(ahead.copy(sleigh.position).add(tangent));
    sleighRig.rotation.z = Math.sin(t * 1.3) * 0.07; sleighRig.rotation.x = Math.sin(t * 2.1 + 1) * 0.04;
    for (const { leg, ph } of legs) leg.rotation.x = Math.sin(t * 11 + ph) * 0.7;
  }

  const clock = new THREE.Clock();
  function frame() {
    const still = reduceMotion.matches;
    const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime + 29;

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
      for (let i = 0; i < SNOW; i++) {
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

    for (const o of ornaments) {
      if (o.userData.pop > 0) o.userData.pop = still ? 0 : Math.max(0, o.userData.pop - dt);
      o.scale.setScalar((o.userData.lit ? 1 : 0.55) * (1 + Math.sin(o.userData.pop * Math.PI) * 0.8));
    }

    const cx = still ? 0 : camX.step(), cy = still ? 0 : camY.step();
    camera.position.set(CAM.x + cx * 1.8, CAM.y - cy * 0.9, CAM.z); camera.lookAt(LOOK);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return { gift, setOrnaments, flyBy };
}
