// The valley behind the page: a sky that runs through whole days, and the things that live in it and react when poked.
// scene.js owns the renderer, the sleigh, the gift and the big tree. This file owns everything around them.
import * as THREE from 'three';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (v) => { const k = clamp(v, 0, 1); return k * k * (3 - 2 * k); };

export const DAY_SECONDS = 150; // one whole day in the valley
// hour, sky top, horizon, glow round the sun, light colour, light, fill sky, fill ground, fill, stars
const SKY = [
  [0, 0x0a1638, 0x31548a, 0x6f8cc4, 0xb9ceff, 1.25, 0x7f9fe0, 0x33456e, 1.15, 1],
  [4.8, 0x0e1c44, 0x4a5f96, 0x8a8cc0, 0xb9ceff, 1.0, 0x7f9fe0, 0x33456e, 1.1, 0.9],
  [5.8, 0x3a4a8a, 0xe09a9a, 0xffb48a, 0xffb890, 0.6, 0xa9a6da, 0x5a5478, 1.15, 0.25],
  [6.8, 0x7ea6dc, 0xffd2b0, 0xffd9a0, 0xffd3a4, 2.0, 0xc6d4f0, 0x8d8698, 1.15, 0],
  [9, 0x5fa4e6, 0xd6ebfa, 0xfff2cc, 0xfff6ea, 2.5, 0xd6e8fb, 0xa7b6c6, 1.15, 0],
  [14.5, 0x5a9de0, 0xdcedf8, 0xfff0c8, 0xfff6ea, 2.5, 0xd6e8fb, 0xa7b6c6, 1.15, 0],
  [16.7, 0x7fa9dc, 0xffdfb6, 0xffcf80, 0xffd49a, 2.6, 0xdcdcf4, 0xb9aeb4, 1.35, 0],
  [17.9, 0x9a8ccc, 0xffa27c, 0xff9a50, 0xffa06a, 2.1, 0xccb6ec, 0xb08aa8, 1.45, 0],
  [18.6, 0x3d3a7c, 0xe0707c, 0xff7a4a, 0xff8a70, 0.4, 0x9a8fd8, 0x6a5688, 1.35, 0.2],
  [19.6, 0x142052, 0x5a5c98, 0x7f7fb8, 0xa9bcf4, 0.8, 0x8095da, 0x3a4470, 1.1, 0.8],
  [24, 0x0a1638, 0x31548a, 0x6f8cc4, 0xb9ceff, 1.25, 0x7f9fe0, 0x33456e, 1.15, 1],
].map((r) => r.map((v, i) => ([1, 2, 3, 4, 6, 7].includes(i) ? new THREE.Color(v) : v)));

export function createValley({ scene, camera, CAM, tv, mat, mesh, glowTex, sparks, puffs, flares, onFound, onTime, sound }) {
  const isDay = () => hour > 6.1 && hour < 18.25;
  let hour = tv ? 22 : 15.6, rush = null, then = null, paused = false, still = false;
  // matt surfaces use the cheap material: on screen it looks the same, and slow computers can keep up
  const colour = (c, { roughness = 1, metalness = 0, ...o } = {}) => (roughness < 0.6 ? new THREE.MeshStandardMaterial({ color: c, roughness, metalness, ...o }) : new THREE.MeshLambertMaterial({ color: c, ...o }));
  const canvasTex = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  const shadowed = (o) => { o.traverse((m) => { if (m.isMesh && m.material.visible !== false) m.castShadow = true; }); return o; };

  // ---------- sky
  const u = { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() }, glow: { value: new THREE.Color() }, sun: { value: V(0, 1, 0) } };
  const dome = new THREE.Mesh(new THREE.SphereGeometry(220, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: u,
    vertexShader: 'varying vec3 vP; void main(){ vP = (modelMatrix * vec4(position,1.)).xyz - cameraPosition; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform vec3 glow; uniform vec3 sun; varying vec3 vP;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      void main(){ vec3 d = normalize(vP); float h = clamp(d.y * 1.9, 0., 1.);
        vec3 c = mix(bottom, top, pow(h, .62));
        float s = max(dot(d, sun), 0.);
        c = mix(c, glow, pow(s, 9.) * .55 * (1. - h * .8) + pow(s, 90.) * .3 * (1. - h * .7));
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
        gl_FragColor.rgb += (hash(gl_FragCoord.xy) - .5) / 160.; }`, // a little noise hides the steps in the gradient
  }));
  dome.renderOrder = 1; scene.add(dome); // drawn after the solid things, so pixels hidden behind hills cost nothing

  const starMat = new THREE.PointsMaterial({ size: 2.4, sizeAttenuation: false, map: glowTex, vertexColors: true, transparent: true, depthWrite: false, fog: false, toneMapped: false });
  {
    const n = 900, p = new Float32Array(n * 3), c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.random() * 1.35, b = 0.35 + Math.random() ** 3 * 0.65;
      p.set([200 * Math.sin(ph) * Math.cos(th), 200 * Math.cos(ph), 200 * Math.sin(ph) * Math.sin(th)], i * 3); c.set([b, b * 0.97, b * 0.88], i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    scene.add(new THREE.Points(g, starMat));
  }

  const flat = (c, o = {}) => new THREE.MeshBasicMaterial({ color: c, fog: false, toneMapped: false, ...o });
  const halo = (c, size, opacity) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: c, transparent: true, opacity, blending: THREE.AdditiveBlending, fog: false, depthWrite: false, toneMapped: false })); s.scale.setScalar(size); return s; };
  let sunDisc;
  const sun = new THREE.Group(), moon = new THREE.Group();
  sun.add(halo(0xffb45e, 44, 0.42), mesh(new THREE.CircleGeometry(5.4, 64), (sunDisc = flat(0xfffbe6))));
  moon.add(halo(0xbfd2ff, 44, 0.3), mesh(new THREE.SphereGeometry(5, 48, 32), flat(0xffffff, {
    map: canvasTex(1024, 512, (g, w, h) => {
      g.fillStyle = '#FFFAEA'; g.fillRect(0, 0, w, h);
      for (const [x, y, r] of [[200, 200, 30], [262, 246, 46], [318, 190, 20], [230, 318, 26], [300, 330, 14], [180, 270, 12], [340, 270, 16], [262, 160, 11]]) { g.fillStyle = '#EEDFBC'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.fillStyle = '#F6EBD0'; g.beginPath(); g.arc(x + r * 0.16, y + r * 0.16, r * 0.8, 0, 7); g.fill(); }
    }),
  })));
  for (const o of [sun, moon]) o.children[0].position.z = -8; // the glow sits behind the disc, not through it
  const glasses = new THREE.Group(), dark = flat(0x1b1f2e, { transparent: true });
  for (const d of [-1, 1]) { const l = mesh(new THREE.CircleGeometry(1.55, 32, Math.PI, Math.PI), dark, d * 1.9, 0.9, 0.2); glasses.add(l); glasses.add(mesh(new THREE.PlaneGeometry(0.9, 0.22), flat(0xffffff, { transparent: true, opacity: 0.55 }), d * 1.9 - 0.4, 0.55, 0.3)); }
  glasses.add(mesh(new THREE.PlaneGeometry(7.2, 0.4), dark, 0, 0.95, 0.2));
  { const s = mesh(new THREE.TorusGeometry(1.5, 0.17, 8, 24, 2.2), dark, 0, -1.1, 0.2); s.rotation.z = Math.PI + 0.47; glasses.add(s); }
  glasses.visible = false; sun.add(glasses); scene.add(sun, moon);

  // aurora: opens when somebody taps the moon, or by itself on a lucky night
  const au = { t: { value: 0 }, k: { value: 0 } };
  const aurora = mesh(new THREE.PlaneGeometry(300, 58), new THREE.ShaderMaterial({
    uniforms: au, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec2 q; void main(){ q = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: `uniform float t; uniform float k; varying vec2 q;
      float band(float o, float s){ float w = .22 + .1*sin(q.x*9.+t*.35+o) + .06*sin(q.x*23.-t*.5+o*2.); float y = q.y - w;
        return smoothstep(0.,.03,y) * exp(-y*(4.2+1.5*sin(q.x*14.+o+t*.3))) * (.6+.4*sin(q.x*170.+sin(q.x*31.+t)*4.+o)) * s; }
      void main(){ float a = band(0.,.8), b = band(2.4,.55); vec3 c = mix(vec3(.12,.95,.55), vec3(.45,.3,.95), clamp(q.y*1.5-.25,0.,1.)) * (a+b);
        gl_FragColor = vec4(c * k * smoothstep(0.,.15,q.x) * smoothstep(1.,.85,q.x) * smoothstep(1.,.7,q.y), 1.); }`,
  }), 0, 40, -140);
  let auroraFor = 0; scene.add(aurora);

  // ---------- light: one lamp that is the sun by day and the moon by night
  const fill = new THREE.HemisphereLight(0xffffff, 0x888888, 1); scene.add(fill);
  const key = new THREE.DirectionalLight(0xffffff, 1); key.target.position.set(0, -4, -22); scene.add(key, key.target);
  key.shadow.mapSize.set(1024, 1024); key.shadow.normalBias = 0.12; key.shadow.bias = -0.0006;
  Object.assign(key.shadow.camera, { left: -44, right: 44, top: 30, bottom: -30, near: 10, far: 190 });
  let flash = 0;

  // ---------- hills
  const ridge = (x, z, s, a) => a * (Math.sin(x * 0.06 + s) + 0.55 * Math.sin(x * 0.17 + s * 1.9) + 0.35 * Math.sin(z * 0.25 + x * 0.04 + s));
  const POND = { x: tv ? 14 : 0.8, z: -13, r: 6.2 };
  const hills = [];
  function hill(tint, zc, y0, amp, seed, depth, flatAt) {
    const h = (x, z) => {
      let y = y0 + ridge(x, z, seed, amp);
      if (flatAt) { const d = Math.hypot(x - flatAt.x, (z - flatAt.z) * 1.35); y += (y0 - 0.12 - y) * (1 - smooth((d - flatAt.r) / 4)); }
      return y;
    };
    const g = new THREE.PlaneGeometry(320, depth, 220, 44); g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const z = p.getZ(i), edge = Math.max(0, z / depth - 0.4) * 10; p.setY(i, h(p.getX(i), z + zc) - edge * edge * 9); } // the front edge dips down so no gap shows between hills
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, colour(tint, { roughness: 1 })); m.position.z = zc; m.receiveShadow = zc > -80; scene.add(m); hills.push(m);
    return { h, zc, depth };
  }
  const far = hill(0xdfe9f5, -84, tv ? -5 : -3.5, 3.4, 1.3, 56);
  const mid = hill(0xecf2f9, -46, tv ? -6.5 : -4.6, tv ? 2.3 : 1.7, 4.1, 44);
  const near = tv ? hill(0xf6f9fc, -8, -7.5, 1.1, 7.7, 60) : hill(0xf6f9fc, -8, -4, 0.42, 7.7, 44, POND);

  // ---------- things you can poke
  const targets = [], unseen = new THREE.MeshBasicMaterial({ visible: false });
  const pokable = (parent, r, x, y, z, tap) => { const m = mesh(new THREE.SphereGeometry(r, 8, 6), unseen, x, y, z); m.userData.tap = tap; parent.add(m); targets.push(m); return m; };
  const shown = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
  const found = (id) => { if (!tv) onFound(id); };

  // ---------- one speech bubble for everybody in the valley
  let speech = null;
  const say = (obj, up, text, secs = 3) => { speech = { obj, up, text, left: secs }; };

  // ---------- trees: every pine is one instance of one shape
  function fuse(parts) { // [geometry, colour, matrix?] => one geometry with colours baked in
    const pos = [], nor = [], col = [], c = new THREE.Color();
    for (const [geo, hex, m] of parts) {
      const g = geo.index ? geo.toNonIndexed() : geo.clone(); if (m) g.applyMatrix4(m); c.set(hex);
      pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
      for (let i = 0; i < g.attributes.position.count; i++) col.push(c.r, c.g, c.b);
    }
    const out = new THREE.BufferGeometry();
    for (const [k, a] of [['position', pos], ['normal', nor], ['color', col]]) out.setAttribute(k, new THREE.Float32BufferAttribute(a, 3));
    return out;
  }
  // joins the parts that never move on their own into one shape, so a whole person costs a few draws instead of forty
  const painted = colour(0xffffff, { vertexColors: true });
  const plain = (o) => o.isMesh && o.material.isMeshLambertMaterial && !o.material.map && !o.material.flatShading && o.material.side === THREE.FrontSide && o.material !== painted;
  function bake(o, keep = []) {
    for (const c of [...o.children]) bake(c, keep);
    const loose = o.children.filter((c) => plain(c) && !c.children.length && !keep.includes(c)), self = plain(o) && !keep.includes(o);
    if (loose.length + self < 2) return o;
    const parts = loose.map((c) => { c.updateMatrix(); return [c.geometry, c.material.color, c.matrix]; }); o.remove(...loose);
    if (self) { o.geometry = fuse([[o.geometry, o.material.color], ...parts]); o.material = painted; } else o.add(new THREE.Mesh(fuse(parts), painted));
    return o;
  }
  const at = (x, y, z, ry = 0, s = 1) => new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), ry), V(s, s, s));
  const pineParts = [[new THREE.CylinderGeometry(0.13, 0.18, 0.7, 6), 0x5a3b26, at(0, 0.3, 0)]];
  [[1.15, 1.6, 1.05], [0.88, 1.4, 1.85], [0.58, 1.15, 2.65]].forEach(([r, h, y], i) => {
    pineParts.push([new THREE.ConeGeometry(r, h, 9), [0x1c5440, 0x216049, 0x276c53, 0x2d785c][i], at(0, y, 0, i * 0.5)]);
    pineParts.push([new THREE.ConeGeometry(r * 0.74, h * 0.66, 7), 0xf7fafd, at(0.05, y + h * 0.2, 0.03, i * 0.9 + 0.3)]); // snow lying on each layer
  });
  const pines = [];
  const plant = (x, z, L, s) => pines.push({ x, z, y: L.h(x, z) - 0.12, s, r: Math.random() * 6, shake: 0 });
  for (let i = 0; i < 62; i++) { const x = rnd(-95, 95), z = mid.zc + rnd(-18, 9); if (Math.abs(z + 36) > 1.6) plant(x, z, mid, rnd(1.2, 2.3)); }
  for (let i = 0; i < 70; i++) plant(rnd(-130, 130), far.zc + rnd(-20, 12), far, rnd(1.9, 3.2));
  for (let i = 0; i < 26; i++) { const d = i % 2 ? 1 : -1, x = d * rnd(tv ? 11 : 14, 44); plant(x, rnd(-25, tv ? -14 : -13), near, rnd(1.2, 1.9)); }
  if (!tv) for (const [x, z, s] of [[-21, -9, 2.1], [-24.5, -5, 1.7], [22, -10, 2.2], [26, -6, 1.8], [-10.5, -21, 1.4], [13, -20, 1.5], [15.5, -22, 1.2]]) plant(x, z, near, s);
  const forest = new THREE.InstancedMesh(fuse(pineParts), colour(0xffffff, { vertexColors: true, flatShading: true, roughness: 0.95 }), pines.length);
  forest.castShadow = true; forest.frustumCulled = false; scene.add(forest);
  const o3 = new THREE.Object3D();
  function placePine(i) { const p = pines[i], w = p.shake > 0 ? Math.sin(p.shake * 26) * p.shake * 0.13 : 0; o3.position.set(p.x, p.y, p.z); o3.rotation.set(w * 0.4, p.r, w); o3.scale.setScalar(p.s); o3.updateMatrix(); forest.setMatrixAt(i, o3.matrix); }
  pines.forEach((_, i) => { placePine(i); forest.setColorAt(i, new THREE.Color().setHSL(0.4, 0.06, rnd(0.82, 1))); });
  const tmp = V(0, 0, 0);
  function shakePine(i) {
    const p = pines[i]; p.shake = 1; sound('snow'); found('tree');
    for (let k = 0; k < 4; k++) puffs(tmp.set(p.x, p.y + p.s * (1 + k * 0.7), p.z + 0.6), 8, 1.1, { palette: SNOWY, drop: 3.2, spread: p.s * 0.7 });
    if (isDay() && Math.random() < 0.6) flock.start(V(p.x, p.y + p.s * 3, p.z));
  }
  const SNOWY = [[1, 1, 1], [0.88, 0.94, 1]];

  // ---------- clouds
  const clouds = []; let cloudMat = null;
  {
    const puff = new THREE.IcosahedronGeometry(1, 3), m = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.94, fog: false, emissiveIntensity: 0.32 }); cloudMat = m;
    for (let i = 0; i < (tv ? 0 : 6); i++) {
      const parts = Array.from({ length: 7 }, (_, k) => { const s = rnd(2, 3.6) * (1 - Math.abs(k - 3) * 0.17); return [puff, 0xffffff, new THREE.Matrix4().compose(V((k - 3) * 2.5 + rnd(-0.5, 0.5), s * 0.42 + rnd(-0.2, 0.4), rnd(-1, 1)), new THREE.Quaternion(), V(s * 1.2, s * 0.72, s))]; });
      const c = new THREE.Mesh(fuse(parts), m); c.position.set(-110 + i * 40 + rnd(-8, 8), rnd(24, 44), rnd(-112, -88)); c.scale.setScalar(rnd(0.7, 1.25)); c.userData.v = rnd(0.5, 1.1); scene.add(c); clouds.push(c);
    }
  }

  // ---------- the village
  const houses = [];
  for (const [x, z, wall] of [[-27, -40, 0x9c4a35], [-17, -43, 0xd9a25a], [13, -40, 0x8c3b3a], [22, -44, 0x4f7a73], [32, -40, 0xc98652], [-5, -45, 0x6f5a88]]) {
    const g = new THREE.Group(), pane = new THREE.MeshBasicMaterial({ color: 0x42536a, toneMapped: false });
    g.add(mesh(new THREE.BoxGeometry(2.4, 1.5, 1.9), colour(wall), 0, 0.75, 0));
    const roofShape = new THREE.Shape([new THREE.Vector2(-1.55, 0), new THREE.Vector2(1.55, 0), new THREE.Vector2(0, 1.35)]);
    const slab = (scaleUp, c, y) => { const geo = new THREE.ExtrudeGeometry(roofShape, { depth: 2.3 * scaleUp, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2 }); geo.translate(0, 0, -1.15 * scaleUp); const r = mesh(geo, colour(c), 0, y, 0); r.scale.set(scaleUp, scaleUp, 1); return r; };
    g.add(slab(1, wall, 1.42), slab(1.03, 0xffffff, 1.56));
    g.children[1].scale.z = 0.86; // the wall shows as a gable under the snow
    g.add(mesh(new THREE.BoxGeometry(0.34, 0.95, 0.34), colour(0x7a4a3c), 0.72, 2.6, -0.2), mesh(new THREE.BoxGeometry(0.44, 0.14, 0.44), colour(0xffffff), 0.72, 3.1, -0.2));
    g.add(mesh(new THREE.BoxGeometry(0.46, 0.86, 0.08), colour(0x4a2c22), 0, 0.43, 0.97));
    for (const d of [-0.74, 0.74]) { g.add(mesh(new THREE.BoxGeometry(0.56, 0.56, 0.06), colour(0xf6efe2), d, 0.86, 0.95), mesh(new THREE.PlaneGeometry(0.42, 0.42), pane, d, 0.86, 1.0)); }
    const glow = halo(0xffb04a, 5, 0); glow.material.fog = true; glow.position.set(0, 0.9, 1.6); g.add(glow);
    g.scale.setScalar(tv ? 1 : 1.55); g.position.set(x, mid.h(x, z) - 0.15, z); g.rotation.y = rnd(-0.25, 0.25) - x * 0.008; scene.add(shadowed(bake(g)));
    const house = { g, pane, glow, at: rnd(17.3, 18.7), off: rnd(5.4, 6.6), party: 0, smoke: rnd(0, 2) };
    pokable(g, 2, 0, 1.4, 0, () => party(house)); houses.push(house);
  }
  const PARTY = [0xff4d4d, 0xffc53d, 0x4dff9e, 0x5aa9ff, 0xff7ae0].map((c) => new THREE.Color(c)), WARM = new THREE.Color(0xffc56b), GLASS = new THREE.Color(0x5b7088);
  function party(h) { h.party = 5; sound('bell'); found('house'); say(h.g, 4.2, pick(['Who’s there?', 'Come in, it’s cold!', 'Turn it up!', 'One more song!', 'Mince pies are ready!']), 2.6); }
  function tickHouse(h, dt, t) {
    const on = hour > h.at || hour < h.off; h.lit = clamp((h.lit ?? (on ? 1 : 0)) + (on ? dt : -dt) * 1.5, 0, 1); h.party = Math.max(0, h.party - dt);
    if (h.party > 0) { const c = PARTY[Math.floor(t * 5 + h.at * 10) % 5]; h.pane.color.copy(c); h.glow.material.color.copy(c); h.glow.material.opacity = 0.75; h.g.scale.y = h.g.scale.x * (1 + Math.abs(Math.sin(t * 9)) * 0.06); if (Math.random() < dt * 9) sparks(h.g.localToWorld(tmp.set(0, 3.4, 0.5)), 3, 1.6, { palette: FESTIVE }); }
    else { h.pane.color.copy(GLASS).lerp(WARM, h.lit); h.glow.material.color.set(0xffb04a); h.glow.material.opacity = h.lit * 0.5; h.g.scale.y = h.g.scale.x; }
    h.smoke -= dt; if (h.smoke < 0) { h.smoke = rnd(0.35, 0.7); puffs(h.g.localToWorld(tmp.set(0.72, 3.3, -0.2)), 1, 0.12, { palette: [[0.9, 0.91, 0.95]], drop: -0.55, spread: 0.08, life: 1 }); }
  }
  const FESTIVE = [[1, 0.3, 0.25], [1, 0.8, 0.35], [0.45, 0.95, 0.6], [1, 1, 1], [0.45, 0.7, 1]];

  // ---------- people and animals. Each one is a small machine: wait, come out, do things, leave.
  const limb = (parent, m, x, y, z, len, r1, r2 = r1) => { const g = new THREE.CapsuleGeometry((r1 + r2) / 2, len, 4, 10); g.translate(0, -len / 2, 0); const l = mesh(g, m, x, y, z); parent.add(l); return l; };
  const ball = (parent, m, r, x, y, z, sx = 1, sy = 1, sz = 1) => { const b = mesh(new THREE.SphereGeometry(r, 20, 14), m, x, y, z); b.scale.set(sx, sy, sz); parent.add(b); return b; };
  const turnTo = (g, a, dt, k = 7) => { const d = Math.atan2(Math.sin(a - g.rotation.y), Math.cos(a - g.rotation.y)); g.rotation.y += d * Math.min(1, dt * k); };

  // ----- Santa walks up out of the valley to say hello
  const RED = colour(0xc9242b), FUR = colour(0xfffaf0, { roughness: 1 }), SKIN = colour(0xf2bd98), BLACK = colour(0x24201f, { roughness: 0.5 }), GOLD = colour(0xf0b93a, { roughness: 0.3, metalness: 0.35 });
  const santa = { g: new THREE.Group(), state: 'away', t: 0, wait: 3.5, pokes: 0, x: 0, gone: 0 };
  {
    const g = santa.g, body = (santa.body = new THREE.Group()); g.add(body);
    const coat = [[0, 0.75], [0.98, 0.75], [1.04, 0.95], [1.08, 1.5], [0.98, 2.05], [0.72, 2.6], [0.4, 2.95], [0, 3]].map(([x, y]) => new THREE.Vector2(x, y));
    body.add(mesh(new THREE.LatheGeometry(coat, 32), RED));
    const hem = mesh(new THREE.TorusGeometry(1.0, 0.17, 12, 36), FUR, 0, 0.82, 0); hem.rotation.x = Math.PI / 2; body.add(hem);
    ball(body, RED, 0.9, 0, 1.5, 0.3, 1, 0.9, 0.85); santa.belly = body.children.at(-1);
    const belt = mesh(new THREE.TorusGeometry(1.06, 0.12, 10, 36), BLACK, 0, 1.45, 0.06); belt.rotation.x = Math.PI / 2; belt.scale.set(1.01, 1.08, 1.4); body.add(belt);
    body.add(mesh(new THREE.BoxGeometry(0.42, 0.36, 0.12), GOLD, 0, 1.45, 1.2), mesh(new THREE.BoxGeometry(0.22, 0.17, 0.14), BLACK, 0, 1.45, 1.21));
    for (const y of [2.02, 2.36]) ball(body, FUR, 0.09, 0, y, y > 2.2 ? 0.86 : 1.02);
    santa.legs = [-1, 1].map((d) => { const l = limb(g, RED, d * 0.42, 0.95, 0, 0.55, 0.3); ball(l, BLACK, 0.34, 0, -0.68, 0.12, 0.9, 0.75, 1.35); return l; });
    santa.arms = [-1, 1].map((d) => { const a = limb(body, RED, d * 0.72, 2.55, 0, 0.95, 0.25); const cuff = mesh(new THREE.TorusGeometry(0.23, 0.1, 10, 20), FUR, 0, -1.02, 0); cuff.rotation.x = Math.PI / 2; a.add(cuff); ball(a, FUR, 0.25, 0, -1.25, 0, 1, 1.1, 0.8); return a; });
    const head = (santa.head = new THREE.Group()); head.position.y = 3.3; body.add(head);
    ball(head, SKIN, 0.56, 0, 0.12, 0); ball(head, colour(0xe9896f), 0.15, 0, 0.06, 0.58);
    for (const d of [-1, 1]) { ball(head, colour(0xf0a083), 0.13, d * 0.3, 0.0, 0.45, 1, 0.8, 0.5); ball(head, FUR, 0.12, d * 0.21, 0.36, 0.48, 1.5, 0.5, 0.6); }
    santa.eyes = [-1, 1].map((d) => ball(head, BLACK, 0.066, d * 0.2, 0.19, 0.53));
    ball(head, FUR, 0.52, 0, -0.35, 0.18, 1.05, 1.15, 0.75); ball(head, FUR, 0.34, 0, -0.78, 0.28, 0.9, 1.05, 0.7); // beard
    for (const d of [-1, 1]) { const m = ball(head, FUR, 0.2, d * 0.18, -0.09, 0.56, 1.35, 0.62, 0.7); m.rotation.z = -d * 0.35; ball(head, FUR, 0.24, d * 0.47, -0.06, 0.05); }
    santa.mouth = ball(head, colour(0x7a2a24), 0.13, 0, -0.24, 0.57, 1, 0.55, 0.3);
    const hat = (santa.hat = new THREE.Group()); hat.position.y = 0.42; head.add(hat);
    const brim = mesh(new THREE.TorusGeometry(0.5, 0.15, 12, 30), FUR); brim.rotation.x = Math.PI / 2; hat.add(brim);
    const c1 = mesh(new THREE.CylinderGeometry(0.27, 0.5, 0.55, 20), RED, 0, 0.28, 0); hat.add(c1);
    const c2 = mesh(new THREE.CylinderGeometry(0.1, 0.28, 0.6, 16), RED, 0.17, 0.72, -0.05); c2.rotation.z = -0.65; hat.add(c2); ball(hat, FUR, 0.17, 0.42, 0.93, -0.06);
    santa.hold = new THREE.Group(); santa.hold.position.set(0, -1.4, 0.3); santa.arms[1].add(santa.hold); santa.hold.add(present(0x2f6fd8, 0xffd166, 0.62)); santa.hold.visible = false;
    g.visible = false; g.scale.setScalar(1.18); scene.add(shadowed(bake(g, [santa.mouth, ...santa.eyes])));
    pokable(g, 1.6, 0, 1.6, 0.2, () => pokeSanta()); pokable(g, 0.95, 0, 3.4, 0.1, () => pokeSanta());
  }
  function present(paper, ribbon, s = 1) {
    const g = new THREE.Group(), p = colour(paper, { roughness: 0.45 }), r = colour(ribbon, { roughness: 0.35 });
    g.add(mesh(new THREE.BoxGeometry(1, 0.85, 1), p, 0, 0.43, 0), mesh(new THREE.BoxGeometry(0.2, 0.87, 1.02), r, 0, 0.43, 0), mesh(new THREE.BoxGeometry(1.02, 0.87, 0.2), r, 0, 0.43, 0));
    for (const d of [-1, 1]) { const l = mesh(new THREE.TorusGeometry(0.17, 0.06, 8, 16), r, d * 0.17, 0.98, 0); l.rotation.z = d * 0.6; g.add(l); }
    g.scale.setScalar(s); return g;
  }
  const HELLO = ['Ho ho ho! Hello there!', 'Hi! Is it warm in that office?', 'Oh, hello! Found you.', 'Ho ho! Have you been good?', 'Hello! Don’t mind me.', 'Hi! Lovely desk you’ve got.'];
  const IDLE = ['Go on, poke me.', 'My knees are cold.', 'Have you wrapped yours yet?', 'I walked all this way for you.', 'Is that coffee I smell?', 'I know who has you. Not saying!'];
  const REACT = {
    tickle: ['Ho ho ho! That tickles!', 'Hee hee! Not the belly!', 'Oi! Ho ho ho!'], trip: ['Whoa, whoa… WHOA!', 'I meant to do that.', 'Ice! There’s ice!'],
    sneeze: ['Ah… ah… CHOO!', 'Achoo! Where’s my hat?'], dance: ['This is my song!', 'Watch these feet!', 'I’ve been practising.'],
    gift: ['Here, catch!', 'Not yours. Yours is with HR.', 'Oops. That one was fragile.'], spin: ['Wheeee!', 'Who’s dizzy? I’m dizzy.'], jump: ['Boing!', 'Ha! Didn’t think I could, did you?'],
  };
  const GOODBYE = ['Right, back to work!', 'Must dash. Reindeer to feed.', 'Bye! Keep it secret!', 'See you on gift day!'];
  const LONG = { tickle: 2, trip: 3.2, sneeze: 3.4, dance: 3.6, gift: 2.6, spin: 1.9, jump: 1.6 };
  function pokeSanta() {
    found('santa');
    if (still) { say(santa.g, 5, pick(REACT.tickle)); return; }
    if (santa.state === 'react' || santa.state === 'go') return;
    if (++santa.pokes > 7) { santa.pokes = 0; say(santa.g, 5, 'That’s it. Naughty list!', 2.6); santa.state = 'go'; santa.t = 0; sound('hoho'); return; }
    const acts = Object.keys(REACT).filter((a) => a !== santa.act);
    santa.act = pick(acts); santa.state = 'react'; santa.t = 0; santa.did = false; santa.gone = 0;
    say(santa.g, 5, pick(REACT[santa.act]), LONG[santa.act]); sound(santa.act === 'sneeze' ? 'snow' : santa.act === 'jump' ? 'boing' : 'hoho');
  }
  function startSanta(quick) {
    if (santa.state !== 'away') return;
    const half = camera.aspect < 1 ? 1.5 : 2.6;
    Object.assign(santa, { state: 'come', t: 0, x: rnd(-half, half) - (camera.aspect < 1 ? 0 : 1.4), pokes: 0, gone: 0, blink: 2 });
    santa.g.position.set(pick([-1, 1]) * rnd(5, 9), 0, quick ? -16 : -25); santa.g.visible = true;
  }
  function tickSanta(dt, t) {
    const s = santa, { g, body, legs, arms, head, hat } = s;
    s.giant = Math.max(0, (s.giant || 0) - dt); s.size = still ? (s.giant ? 1 : 0) : clamp((s.size || 0) + (s.giant ? dt : -dt) * 1.6, 0, 1); g.scale.setScalar(1.18 * (1 + 1.15 * smooth(s.size)));
    if (still) { g.visible = true; g.position.set(camera.aspect < 1 ? 0 : -1, near.h(-1, -3.5), -3.5); arms[1].rotation.z = 2.6; return; }
    if (s.state === 'away') { s.wait -= dt; if (s.wait < 0 && rush === null) startSanta(); return; }
    s.t += dt;
    body.rotation.set(0, 0, 0); body.position.set(0, 0, 0); body.scale.set(1, 1, 1); head.rotation.set(0, 0, 0); g.rotation.x = g.rotation.z = 0;
    arms[0].rotation.set(0, 0, -0.42); arms[1].rotation.set(0, 0, 0.42); legs[0].rotation.x = legs[1].rotation.x = 0; s.mouth.scale.y = 0.55; s.hold.visible = false; hat.visible = true; hat.position.set(0, 0.42, 0); hat.rotation.set(0, 0, 0);
    s.blink -= dt; const shut = s.blink < 0.12; if (s.blink < 0) s.blink = rnd(1.5, 4); for (const e of s.eyes) e.scale.y = shut ? 0.1 : 1;
    let lift = 0;
    if (s.state === 'come' || s.state === 'go') {
      const w = s.t * 6.2, goal = s.state === 'come' ? tmp.set(s.x, 0, -3.5) : tmp.set(s.x > 0 ? 13 : -13, 0, -28), dx = goal.x - g.position.x, dz = goal.z - g.position.z, d = Math.hypot(dx, dz), step = Math.min(d, dt * (s.state === 'come' ? 4.4 : 5.2));
      if (d > 0.05) { g.position.x += (dx / d) * step; g.position.z += (dz / d) * step; turnTo(g, Math.atan2(dx, dz), dt, 5); }
      legs[0].rotation.x = Math.sin(w) * 0.62; legs[1].rotation.x = -Math.sin(w) * 0.62; arms[0].rotation.x = -Math.sin(w) * 0.6; arms[1].rotation.x = Math.sin(w) * 0.6;
      body.rotation.z = Math.sin(w) * 0.07; body.position.y = Math.abs(Math.cos(w)) * 0.1; hat.rotation.z = -Math.sin(w - 0.6) * 0.1;
      if (Math.floor(w / Math.PI) !== s.foot) { s.foot = Math.floor(w / Math.PI); puffs(tmp.set(g.position.x, near.h(g.position.x, g.position.z) + 0.15, g.position.z + 0.3), 2, 0.5, { palette: SNOWY, drop: 1.4, spread: 0.3 }); }
      if (d <= 0.05) { if (s.state === 'come') { s.state = 'hi'; s.t = 0; say(g, 5, pick(HELLO), 3.6); sound('hoho'); } else { s.state = 'away'; g.visible = false; s.wait = rnd(16, 38); } }
    } else {
      turnTo(g, Math.atan2(CAM.x - g.position.x, CAM.z - g.position.z) * 0.6, dt, 6);
      const breathe = Math.sin(t * 2.2); body.scale.set(1 + breathe * 0.008, 1 - breathe * 0.008, 1 + breathe * 0.012);
      if (s.state === 'hi') { arms[1].rotation.z = 2.55 + Math.sin(s.t * 9) * 0.38; head.rotation.z = Math.sin(s.t * 3) * 0.09; s.mouth.scale.y = 0.6 + Math.abs(Math.sin(s.t * 8)) * 0.7; if (s.t > 3.2) { s.state = 'idle'; s.t = 0; s.nag = rnd(3, 6); } }
      if (s.state === 'idle') {
        head.rotation.y = Math.sin(s.t * 0.9) * 0.35; head.rotation.x = Math.sin(s.t * 0.6) * 0.06;
        if (s.t > s.nag && !speech) { s.nag = s.t + rnd(5, 9); say(g, 5, pick(IDLE), 3); }
        if ((s.gone += dt) > 17) { s.state = 'go'; s.t = 0; say(g, 5, pick(GOODBYE), 2.6); }
      }
      if (s.state === 'react') {
        const p = s.t / LONG[s.act], hop = Math.abs(Math.sin(s.t * 7)); s.mouth.scale.y = 1 + Math.abs(Math.sin(s.t * 13)) * 0.6;
        if (s.act === 'tickle') { body.scale.set(1 + Math.sin(s.t * 24) * 0.035, 1 - Math.sin(s.t * 24) * 0.035, 1 + Math.sin(s.t * 24) * 0.05); head.rotation.x = -0.28; arms[0].rotation.set(-0.9, 0, 0.35); arms[1].rotation.set(-0.9, 0, -0.35); }
        if (s.act === 'jump') { const q = Math.sin(Math.min(1, s.t / 0.95) * Math.PI); lift = Math.max(0, q) * 3; arms[0].rotation.z = -0.4 - q * 2; arms[1].rotation.z = 0.4 + q * 2; hat.position.y += Math.max(0, q) * 0.45; if (s.t > 0.95) { const k = Math.max(0, 1 - (s.t - 0.95) * 4); body.scale.set(1 + k * 0.14, 1 - k * 0.18, 1 + k * 0.14); if (!s.did) { s.did = true; land(g); } } }
        if (s.act === 'spin') { g.rotation.y = smooth(p) * Math.PI * 6; arms[0].rotation.z = -1.5; arms[1].rotation.z = 1.5; if (p > 0.96) g.rotation.y = 0; }
        if (s.act === 'dance') { lift = hop * 0.22; body.rotation.z = Math.sin(s.t * 7) * 0.17; arms[0].rotation.z = -1.7 + Math.sin(s.t * 7) * 0.9; arms[1].rotation.z = 1.7 + Math.sin(s.t * 7) * 0.9; legs[0].rotation.x = Math.max(0, Math.sin(s.t * 7)) * -0.7; legs[1].rotation.x = Math.max(0, -Math.sin(s.t * 7)) * -0.7; }
        if (s.act === 'trip') { const down = smooth(s.t / 0.5) * (1 - smooth((s.t - 2.3) / 0.7)); g.rotation.x = -down * 1.42; arms[0].rotation.z = -0.4 - down * 1.5 - Math.sin(s.t * 14) * 0.3 * down; arms[1].rotation.z = 0.4 + down * 1.5 + Math.sin(s.t * 14) * 0.3 * down; legs[0].rotation.x = -Math.sin(s.t * 11) * 0.5 * down; legs[1].rotation.x = Math.sin(s.t * 11) * 0.5 * down; lift = down * 0.55; if (s.t > 0.42 && !s.did) { s.did = true; land(g); } }
        if (s.act === 'sneeze') {
          const wind = smooth(s.t / 1.1); if (s.t < 1.15) { head.rotation.x = -wind * 0.45; for (const e of s.eyes) e.scale.y = 1 - wind * 0.9; }
          else { const k = Math.max(0, 1 - (s.t - 1.15) * 1.6); head.rotation.x = k * 0.7; body.rotation.x = k * 0.35; if (!s.did) { s.did = true; g.localToWorld(tmp.set(0, 3.2, 1.4)); puffs(tmp, 26, 2.6, { palette: SNOWY, drop: 1.2, spread: 0.3 }); } const f = Math.min(1, (s.t - 1.15) / 1.9); hat.position.y += Math.sin(f * Math.PI) * 3.4; hat.rotation.set(f * 12.566, 0, 0); }
        }
        if (s.act === 'gift') { s.hold.visible = s.t < 0.7; arms[1].rotation.set(-Math.min(1, s.t / 0.7) * 2.6, 0, 0.2); if (s.t > 0.7 && !s.did) { s.did = true; parcel(g.localToWorld(V(0.8, 4.4, 0.8)), V(rnd(-1.5, 1.5), 8, -1.5), false); } }
        if (p >= 1) { s.state = 'idle'; s.t = 0; s.nag = rnd(3, 6); s.act2 = s.act; }
      }
    }
    g.position.y = near.h(g.position.x, g.position.z) + lift - 0.05;
  }
  const land = (g) => { sound('snow'); puffs(tmp.set(g.position.x, near.h(g.position.x, g.position.z) + 0.3, g.position.z), 34, 2.4, { palette: SNOWY, drop: 3, spread: 1.1 }); };

  // ----- presents that fall, sit in the snow and pop when poked
  const parcels = [];
  function parcel(from, vel, chute = true) {
    if (parcels.length > 9) { const old = parcels.shift(); scene.remove(old.g); targets.splice(targets.indexOf(old.hit), 1); }
    const [a, b] = pick([[0xd8232a, 0xffd166], [0x1f9d58, 0xf7efe0], [0x2f6fd8, 0xffd166], [0x8e3bb0, 0xf7efe0], [0xf2b632, 0xd8232a]]);
    const g = new THREE.Group(), box = present(a, b, 0.95); g.add(box); g.position.copy(from);
    const p = { g, v: vel, chute: null, down: false, spin: rnd(-3, 3), z: rnd(-15, -5) };
    if (chute) { p.chute = new THREE.Group(); const top = mesh(new THREE.SphereGeometry(1.25, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2), colour(b, { side: THREE.DoubleSide }), 0, 2.4, 0); top.scale.y = 0.75; p.chute.add(top); const line = new THREE.LineBasicMaterial({ color: 0xf4ebda }); for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) p.chute.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(x * 1.2, 2.4, z * 1.2), V(0, 0.95, 0)]), line)); g.add(p.chute); }
    p.hit = pokable(g, 1.3, 0, 0.6, 0, () => { g.getWorldPosition(tmp); tmp.y += 0.6; sparks(tmp, 90, 3.4, { palette: FESTIVE }); sound('catch'); found('sleigh'); parcels.splice(parcels.indexOf(p), 1); targets.splice(targets.indexOf(p.hit), 1); scene.remove(g); });
    scene.add(shadowed(g)); parcels.push(p);
  }
  function tickParcel(p, dt, t) {
    if (p.down) { p.down += dt; p.g.scale.y = 1 - Math.exp(-p.down * 6) * Math.cos(p.down * 22) * 0.25; if (p.chute) { p.chute.scale.setScalar(Math.max(0.001, 1 - p.down * 2)); if (p.down > 0.5) { p.g.remove(p.chute); p.chute = null; } } return; }
    const g = p.g; p.v.y = p.chute ? Math.max(-2.6, p.v.y - 9 * dt) : p.v.y - 11 * dt; g.position.addScaledVector(p.v, dt);
    if (p.chute) { g.rotation.z = Math.sin(t * 1.8 + p.spin) * 0.16; g.position.x += Math.sin(t * 1.8 + p.spin) * dt * 0.7; g.position.z += (p.z - g.position.z) * dt * 0.7; } else g.rotation.x += p.spin * dt;
    const floor = near.h(g.position.x, g.position.z); if (p.v.y < 0 && g.position.y < floor) { g.position.y = floor - 0.06; g.rotation.set(0, p.spin, 0); p.down = 0.01; sound('snow'); puffs(g.position, 14, 1.3, { palette: SNOWY, drop: 2.4, spread: 0.6 }); }
  }

  // ----- a deer that comes bounding through, stops to look at you, and bounds off again
  const deer = { g: new THREE.Group(), state: 'away', t: 0, wait: 14 };
  {
    const coatC = colour(0xa9713f), cream = colour(0xf3e3cb), hoof = colour(0x3a281d), horn = colour(0xdcc7a2), g = deer.g, b = (deer.body = new THREE.Group()); g.add(b); // faces +z
    const trunk = mesh(new THREE.CapsuleGeometry(0.52, 1.25, 8, 20), coatC, 0, 1.95, 0); trunk.rotation.x = Math.PI / 2; b.add(trunk); ball(b, cream, 0.44, 0, 1.76, 0.1, 0.9, 0.85, 1.9);
    deer.legs = [[-0.27, 0.72], [0.27, 0.72], [-0.27, -0.72], [0.27, -0.72]].map(([x, z]) => { const l = limb(b, coatC, x, 1.7, z, 1.35, 0.13, 0.1); ball(l, hoof, 0.13, 0, -1.42, 0.03, 1, 0.9, 1.2); return l; });
    const n = (deer.neck = new THREE.Group()); n.position.set(0, 2.2, 0.85); b.add(n); const nk = mesh(new THREE.CylinderGeometry(0.2, 0.36, 1.15, 16), coatC, 0, 0.45, 0.2); nk.rotation.x = 0.42; n.add(nk); ball(n, cream, 0.22, 0, 0.18, 0.36, 1, 1.4, 0.7);
    const h = (deer.head = new THREE.Group()); h.position.set(0, 1.02, 0.46); n.add(h); ball(h, coatC, 0.34, 0, 0, 0, 0.92, 0.95, 1.15); ball(h, cream, 0.2, 0, -0.1, 0.38, 0.95, 0.8, 1.1);
    deer.nose = ball(h, new THREE.MeshStandardMaterial({ color: 0x2a1c16, emissive: 0xff2414, emissiveIntensity: 0, roughness: 0.4 }), 0.1, 0, -0.04, 0.6);
    for (const d of [-1, 1]) {
      ball(h, BLACK, 0.06, d * 0.25, 0.08, 0.24); const ear = ball(h, coatC, 0.16, d * 0.38, 0.2, -0.08, 1.5, 0.55, 0.45); ear.rotation.z = d * 0.45;
      const stick = (x, y, z, len, rz, rx) => { const s = mesh(new THREE.CapsuleGeometry(0.035, len, 3, 8), horn, d * x, y, z); s.rotation.set(rx, 0, -d * rz); h.add(s); };
      stick(0.24, 0.6, -0.08, 0.62, 0.42, -0.2); stick(0.42, 0.72, 0.02, 0.3, -0.3, 0.5); stick(0.44, 1.0, -0.1, 0.36, 0.1, -0.2); stick(0.55, 0.88, -0.14, 0.26, 1.1, -0.2);
    }
    deer.tail = ball(b, cream, 0.17, 0, 2.2, -1.1, 0.8, 1.3, 0.8); for (const [x, y, z] of [[0.44, 2.2, 0.1], [0.42, 2.28, -0.4], [0.46, 2.02, -0.2], [-0.44, 2.2, 0.1], [-0.42, 2.28, -0.4], [-0.46, 2.02, -0.2]]) ball(b, cream, 0.07, x, y, z);
    g.visible = false; g.scale.setScalar(0.98); scene.add(shadowed(bake(g, [deer.tail]))); pokable(g, 1.7, 0, 2.2, 0.3, () => pokeDeer());
  }
  function startDeer() { if (deer.state !== 'away') return; const d = pick([-1, 1]), edge = Math.min(34, 22 * camera.aspect); Object.assign(deer, { state: 'run', d, t: 0, end: edge, stop: rnd(-0.32, 0.32) * edge, stopped: false, z: rnd(-9.5, -6.5), glow: 0 }); deer.g.position.set(-d * edge, 0, deer.z); deer.g.rotation.y = (d * Math.PI) / 2; deer.g.visible = true; }
  function pokeDeer() {
    found('deer'); if (deer.state === 'leap') return; const a = pick(['nose', 'flip', 'hearts']);
    deer.state = 'leap'; deer.t = 0; deer.trick = a; deer.stopped = true; if (a === 'nose') deer.glow = 6; sound(a === 'nose' ? 'bell' : 'boing');
    say(deer.g, 4.7, { nose: 'Tell nobody about the nose.', flip: 'Ta-da!', hearts: '♥' }[a], 2.4); if (a === 'hearts') sparks(tmp.copy(deer.g.position).setY(deer.g.position.y + 4), 26, 1.3, { palette: [[1, 0.35, 0.45], [1, 0.6, 0.7]] });
  }
  function tickDeer(dt, t) {
    const s = deer, { g, body, legs, neck, head } = s; if (s.state === 'away') { s.wait -= dt; if (s.wait < 0) startDeer(); return; }
    s.t += dt; body.rotation.set(0, 0, 0); neck.rotation.set(0, 0, 0); head.rotation.set(0, 0, 0); let lift = 0;
    s.glow = Math.max(0, s.glow - dt); s.nose.material.emissiveIntensity = s.glow > 0 ? 2.2 + Math.sin(t * 6) * 0.8 : 0; s.tail.rotation.x = Math.sin(t * 14) * 0.3;
    if (s.state === 'run') {
      const cyc = (s.t / 0.82) % 1, air = Math.sin(cyc * Math.PI); g.position.x += s.d * dt * (3.5 + air * 5.6); lift = air * 1.75; turnTo(g, (s.d * Math.PI) / 2, dt);
      body.rotation.x = -Math.cos(cyc * Math.PI) * 0.3; neck.rotation.x = Math.cos(cyc * Math.PI) * 0.22; legs[0].rotation.x = legs[1].rotation.x = -air * 1.15 + 0.25; legs[2].rotation.x = legs[3].rotation.x = air * 1.05 - 0.25;
      if (cyc < s.last) puffs(tmp.set(g.position.x, near.h(g.position.x, g.position.z) + 0.2, g.position.z), 9, 1.4, { palette: SNOWY, drop: 2.6, spread: 0.5 }); s.last = cyc;
      if (!s.stopped && cyc < 0.12 && s.d * (g.position.x - s.stop) > 0) { s.stopped = true; s.state = 'look'; s.t = 0; s.hold = rnd(3.5, 6.5); }
      if (s.d * g.position.x > s.end) { s.state = 'away'; g.visible = false; s.wait = rnd(14, 34); }
    } else if (s.state === 'look') {
      turnTo(g, s.d * 0.75, dt, 4); const graze = smooth((s.t - s.hold * 0.45) / 0.5) * (1 - smooth((s.t - s.hold * 0.8) / 0.4)); neck.rotation.x = graze * 1.6; head.rotation.set(graze * 0.3, -s.d * 0.5 * (1 - graze), Math.sin(t * 1.4) * 0.07); if (s.t > s.hold) { s.state = 'run'; s.t = 0; }
    } else { const p = Math.min(1, s.t / 1.1); lift = Math.sin(p * Math.PI) * (s.trick === 'flip' ? 4.2 : 2); if (s.trick === 'flip') body.rotation.x = -smooth(p) * Math.PI * 2; body.position.y = 0; legs.forEach((l, i) => { l.rotation.x = Math.sin(p * Math.PI) * (i < 2 ? -0.8 : 0.8); }); if (p >= 1) { land(g); s.state = s.trick === 'flip' ? 'run' : 'look'; s.t = 0; s.hold = 2.6; } }
    g.position.y = near.h(g.position.x, g.position.z) + lift;
  }

  // ----- the snowman
  const COAL = colour(0x2b2b33), CARROT = colour(0xf08a35), WHITE = colour(0xffffff, { roughness: 1 });
  const snowman = { g: new THREE.Group(), t: 9, trick: '' };
  {
    const g = snowman.g; ball(g, WHITE, 1.15, 0, 0.95, 0); ball(g, WHITE, 0.85, 0, 2.35, 0); const h = (snowman.head = new THREE.Group()); h.position.y = 3.35; g.add(h); ball(h, WHITE, 0.62, 0, 0, 0);
    const nose = mesh(new THREE.ConeGeometry(0.11, 0.7, 12), CARROT, 0, 0, 0.85); nose.rotation.x = Math.PI / 2; h.add(nose);
    for (const d of [-1, 1]) { ball(h, COAL, 0.075, d * 0.21, 0.17, 0.56); const arm = mesh(new THREE.CapsuleGeometry(0.05, 1.3, 3, 8), colour(0x6a4630), d * 1.25, 2.75, 0); arm.rotation.z = -d * 0.95; g.add(arm); }
    for (let i = -2; i < 3; i++) ball(h, COAL, 0.045, i * 0.1, -0.2 + i * i * 0.022, 0.585); for (const y of [2.15, 2.5]) ball(g, COAL, 0.08, 0, y, 0.84);
    const scarf = mesh(new THREE.TorusGeometry(0.58, 0.16, 12, 30), colour(0x1f7a55), 0, 2.93, 0); scarf.rotation.x = Math.PI / 2; g.add(scarf); const tail = mesh(new THREE.BoxGeometry(0.3, 0.9, 0.1), colour(0x1f7a55), 0.42, 2.5, 0.72); tail.rotation.set(-0.2, 0, 0.12); g.add(tail);
    const hats = [['top', 0x24242c], ['bobble', 0xc9242b], ['party', 0xf2b632]].map(([k, c]) => { const o = new THREE.Group(), m = colour(c); if (k === 'top') o.add(mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.09, 28), m), mesh(new THREE.CylinderGeometry(0.46, 0.44, 0.78, 28), m, 0, 0.42, 0), mesh(new THREE.CylinderGeometry(0.465, 0.455, 0.16, 28), RED, 0, 0.14, 0)); if (k === 'bobble') { ball(o, m, 0.57, 0, -0.05, 0, 1, 0.95, 1); ball(o, WHITE, 0.2, 0, 0.6, 0); } if (k === 'party') { o.add(mesh(new THREE.ConeGeometry(0.42, 1, 20), m, 0, 0.45, 0)); ball(o, RED, 0.13, 0, 0.98, 0); } o.position.y = 0.45; o.visible = k === 'top'; h.add(o); return o; });
    snowman.hats = hats; const x = tv ? -15 : -9.5, z = tv ? -14 : -11; g.position.set(x, near.h(x, z) - 0.1, z); g.rotation.y = 0.3; g.scale.setScalar(tv ? 0.8 : 0.86); scene.add(shadowed(bake(g)));
    pokable(g, 1.7, 0, 2, 0, () => { if (snowman.t < 1.3) return; snowman.t = 0; snowman.trick = pick(['hat', 'head', 'hat']); found('snowman'); sound('boing'); say(g, 5, pick(['New hat, who dis?', 'I’m not fat, I’m packed.', 'Brrr-illiant!', 'Cold hands, warm heart.', 'Did it get warmer in here?', 'Do you like my carrot?']), 2.6); });
  }
  function tickSnowman(dt) {
    const s = snowman, p = Math.min(1, (s.t += dt) / 1.3); if (p >= 1 && !s.trick) return; const up = Math.sin(p * Math.PI);
    s.head.position.y = 3.35 + (s.trick === 'head' ? up * 2.2 : up * 0.25); s.head.rotation.y = s.trick === 'head' ? smooth(p) * Math.PI * 4 : 0; s.g.scale.y = s.g.scale.x * (1 - Math.sin(Math.min(1, p * 3) * Math.PI) * 0.12);
    for (const h of s.hats) { h.position.y = 0.45 + (s.trick === 'hat' ? up * 2.4 : 0); h.rotation.z = s.trick === 'hat' ? smooth(p) * Math.PI * 2 : 0; }
    if (p > 0.5 && !s.swapped) { s.swapped = true; const i = s.hats.findIndex((h) => h.visible); s.hats.forEach((h, k) => { h.visible = k === (i + 1) % 3; }); } if (p >= 1) { s.trick = ''; s.swapped = false; }
  }

  // ----- the pond and its skating penguin
  const penguin = { g: new THREE.Group(), a: 0, spin: 0 };
  {
    const ice = mesh(new THREE.CircleGeometry(1, 56), new THREE.MeshStandardMaterial({ color: 0xa9d4ee, roughness: 0.18, metalness: 0.15 }), POND.x, near.h(POND.x, POND.z) + 0.04, POND.z); ice.rotation.x = -Math.PI / 2; ice.scale.set(POND.r, POND.r / 1.35, 1); ice.receiveShadow = true; ice.visible = !tv; scene.add(ice);
    const g = penguin.g, ink = colour(0x28324a), w = colour(0xfdfbf6); ball(g, ink, 0.62, 0, 0.95, 0, 0.95, 1.3, 0.9); ball(g, w, 0.52, 0, 0.86, 0.17, 0.9, 1.22, 0.86); ball(g, ink, 0.46, 0, 1.92, 0); for (const d of [-1, 1]) { ball(g, w, 0.2, d * 0.15, 1.92, 0.3, 1, 1.2, 0.7); ball(g, BLACK, 0.06, d * 0.16, 1.97, 0.44); ball(g, CARROT, 0.18, d * 0.26, 0.12, 0.15, 1, 0.45, 1.5); }
    const beak = mesh(new THREE.ConeGeometry(0.13, 0.34, 10), CARROT, 0, 1.82, 0.56); beak.rotation.x = Math.PI / 2; g.add(beak); penguin.wings = [-1, 1].map((d) => { const a = limb(g, ink, d * 0.52, 1.45, 0, 0.6, 0.14); a.scale.z = 1.6; return a; });
    const sc = mesh(new THREE.TorusGeometry(0.42, 0.12, 10, 24), RED, 0, 1.52, 0); sc.rotation.x = Math.PI / 2; g.add(sc); g.visible = !tv; scene.add(shadowed(bake(g)));
    pokable(g, 1.35, 0, 1.1, 0, () => { penguin.spin = 2.2; found('penguin'); sound('catch'); say(g, 2.9, pick(['Triple axel!', 'Ten points, please.', 'Wheee!', 'Is this the South Pole?', 'I’m lost, aren’t I?']), 2.4); });
  }
  function tickPenguin(dt, t) { // skates a figure of eight
    const p = penguin, a = (p.a += dt * (p.spin > 0 ? 0.25 : 0.75)), x = POND.x + Math.sin(a) * POND.r * 0.66, z = POND.z + Math.sin(a * 2) * POND.r * 0.3; p.spin = Math.max(0, p.spin - dt);
    p.g.position.set(x, near.h(POND.x, POND.z) + 0.05, z); if (p.spin > 0) p.g.rotation.y += dt * 17; else turnTo(p.g, Math.atan2(Math.cos(a) * 0.66, Math.cos(a * 2) * 0.6), dt); p.g.rotation.z = p.spin > 0 ? 0 : Math.sin(t * 4) * 0.13;
    const w = p.spin > 0 ? 2.5 : 0.75 + Math.sin(t * 4) * 0.2; p.wings[0].rotation.z = -w; p.wings[1].rotation.z = w;
  }

  // ----- the fox crosses, stops, and dives nose first into the snow
  const fox = { g: new THREE.Group(), state: 'away', t: 0, wait: 26 };
  {
    const g = fox.g, b = (fox.body = new THREE.Group()), f = colour(0xe0752d), w = colour(0xfdf6ea); g.add(b); const trunk = mesh(new THREE.CapsuleGeometry(0.33, 0.95, 6, 16), f, 0, 0.85, 0); trunk.rotation.x = Math.PI / 2; b.add(trunk); ball(b, w, 0.25, 0, 0.82, 0.62, 0.9, 1.1, 0.8);
    ball(b, f, 0.36, 0, 1.28, 0.86, 1.05, 0.92, 1); const sn = mesh(new THREE.ConeGeometry(0.19, 0.5, 14), w, 0, 1.18, 1.28); sn.rotation.x = Math.PI / 2; b.add(sn); ball(b, BLACK, 0.065, 0, 1.2, 1.53); for (const d of [-1, 1]) { const e = mesh(new THREE.ConeGeometry(0.14, 0.36, 10), f, d * 0.21, 1.64, 0.8); e.rotation.z = -d * 0.18; b.add(e); ball(b, BLACK, 0.045, d * 0.16, 1.36, 1.17); }
    fox.tail = new THREE.Group(); fox.tail.position.set(0, 0.95, -0.7); b.add(fox.tail); ball(fox.tail, f, 0.26, 0, 0.12, -0.5, 0.9, 0.9, 2.1); ball(fox.tail, w, 0.17, 0, 0.18, -1.05, 1, 1, 1.4); fox.legs = [[-0.18, 0.45], [0.18, 0.45], [-0.18, -0.45], [0.18, -0.45]].map(([x, z]) => limb(b, BLACK, x, 0.7, z, 0.55, 0.075));
    g.visible = false; g.scale.setScalar(0.95); scene.add(shadowed(bake(g))); pokable(g, 1.35, 0, 0.9, 0, () => { if (fox.state === 'dive') return; fox.state = 'dive'; fox.t = 0; fox.did = false; found('fox'); sound('boing'); });
  }
  function startFox() { if (fox.state !== 'away') return; const d = pick([-1, 1]), edge = Math.min(36, 24 * camera.aspect); Object.assign(fox, { state: 'trot', d, end: edge, t: 0, z: rnd(-18, -15.5), dive: rnd(-0.4, 0.5) * edge, dived: false }); fox.g.position.set(-d * edge, 0, fox.z); fox.g.rotation.y = (d * Math.PI) / 2; fox.g.visible = true; }
  function tickFox(dt, t) {
    const s = fox, { g, body, legs } = s; if (s.state === 'away') { s.wait -= dt; if (s.wait < 0) startFox(); return; } s.t += dt; body.rotation.x = 0; let lift = 0; s.tail.rotation.y = Math.sin(t * 7) * 0.35;
    if (s.state === 'trot') { g.position.x += s.d * dt * 3.6; legs.forEach((l, i) => { l.rotation.x = Math.sin(t * 13 + (i === 1 || i === 2 ? Math.PI : 0)) * 0.6; }); lift = Math.abs(Math.sin(t * 13)) * 0.06; if (!s.dived && s.d * (g.position.x - s.dive) > 0) { s.state = 'dive'; s.t = 0; s.did = false; } if (s.d * g.position.x > s.end) { s.state = 'away'; g.visible = false; s.wait = rnd(22, 45); } }
    else { s.dived = true; const j = Math.min(1, s.t / 0.85), out = smooth((s.t - 2.7) / 0.5); if (s.t < 2.7) { lift = Math.sin(j * Math.PI) * 2.6 - smooth((j - 0.7) / 0.3) * 0.75; body.rotation.x = -0.7 + j * 2.1; if (j < 1) g.position.x += s.d * dt * 1.6; else { s.tail.rotation.y = Math.sin(t * 20) * 0.6; legs.forEach((l, i) => { l.rotation.x = Math.sin(t * 16 + i) * 0.5; }); } } else { body.rotation.x = 1.4 * (1 - out); lift = -0.75 * (1 - out); } if (j > 0.85 && !s.did) { s.did = true; land(g); } if (s.t > 3.3) { s.state = 'trot'; say(g, 2.6, pick(['Got it!', 'Brain freeze.', 'Missed.']), 1.8); } }
    g.position.y = near.h(g.position.x, g.position.z) + lift;
  }

  // ----- the night train
  const train = { cars: [], x: null, d: 1, wait: 20, whistle: 0 };
  for (let i = 0; i < 6; i++) {
    const g = new THREE.Group(), c = i ? pick([0x1f7a55, 0xc9242b, 0xe0a030, 0x34609c]) : 0xb3202a, win = new THREE.MeshBasicMaterial({ color: 0xffd58a, toneMapped: false }); g.add(mesh(new THREE.BoxGeometry(i ? 2.5 : 2.2, i ? 1.25 : 0.95, 1.3), colour(c), 0, i ? 1.05 : 0.9, 0));
    if (i) { g.add(mesh(new THREE.BoxGeometry(2.6, 0.2, 1.42), WHITE, 0, 1.76, 0)); for (const x of [-0.75, 0, 0.75]) g.add(mesh(new THREE.PlaneGeometry(0.46, 0.5), win, x, 1.16, 0.66)); } else { g.add(mesh(new THREE.BoxGeometry(0.95, 1.6, 1.4), colour(0x24332f), -0.75, 1.3, 0), mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.7, 14), BLACK, 0.7, 1.7, 0), mesh(new THREE.PlaneGeometry(0.5, 0.5), win, -0.75, 1.6, 0.71)); ball(g, GOLD, 0.2, 1.15, 0.95, 0); const beam = halo(0xffdf9a, 3.4, 0.7); beam.position.set(1.4, 0.95, 0.3); g.add(beam); train.beam = beam; }
    for (const x of [-0.7, 0.7]) { const w = mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.12, 18), BLACK, x, 0.3, 0.62); w.rotation.x = Math.PI / 2; g.add(w); } g.visible = false; g.scale.setScalar(tv ? 0.9 : 1.25); scene.add(shadowed(bake(g))); train.cars.push(g);
    pokable(g, 1.6, 0, 1.1, 0, () => { if (train.whistle > 0) return; train.whistle = 1.6; found('train'); sound('whistle'); say(train.cars[0], 3.6, 'Choo choo!', 2); });
  }
  function startTrain() { if (train.x === null) { train.x = -78; } }
  function tickTrain(dt, t) {
    if (train.x === null) { train.wait -= dt; if (train.wait < 0) startTrain(); return; } train.whistle = Math.max(0, train.whistle - dt); train.x += dt * (train.whistle > 0 ? 13 : 8);
    train.cars.forEach((g, i) => { const x = train.x - i * (tv ? 2.7 : 3.5), y = mid.h(x, -36), sl = (mid.h(x + 0.8, -36) - mid.h(x - 0.8, -36)) / 1.6; g.visible = Math.abs(x) < 78; g.position.set(x, y + 0.02 + (train.whistle > 0 ? Math.abs(Math.sin(t * 16 + i)) * 0.4 : 0), -36); g.rotation.z = Math.atan(sl); });
    if ((train.puff = (train.puff || 0) - dt) < 0) { train.puff = train.whistle > 0 ? 0.05 : 0.16; puffs(train.cars[0].localToWorld(tmp.set(0.7, 2.2, 0)), 1, 0.35, { palette: SNOWY, drop: -1.1, spread: 0.1, life: 1 }); } if (train.x > 104) { train.x = null; train.wait = rnd(25, 50); }
  }

  // ----- hot-air balloons, one for each company. They only fly by day.
  const balloons = tv ? [] : [['myPOS', '#D8362F', '#FFF4DF', '#7E1512', -24, 25, -62], ['24X7Retail', '#1E6B4C', '#F6C64A', '#123F2D', 34, 31, -74]].map(([name, a, b, ink, x, y, z], i) => {
    const g = new THREE.Group(), skin = canvasTex(1024, 512, (c, w, h) => { for (let k = 0; k < 16; k++) { c.fillStyle = k % 2 ? a : b; c.fillRect((k * w) / 16, 0, w / 16 + 1, h); } c.fillStyle = b; c.fillRect(0, h * 0.36, w, h * 0.23); c.fillStyle = ink; c.fillRect(0, h * 0.35, w, 6); c.fillRect(0, h * 0.59, w, 6); c.font = `400 ${name.length > 6 ? 52 : 78}px Gloock, Georgia, serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; for (const f of [0.25, 0.75]) c.fillText(name, w * f, h * 0.48); });
    const pts = []; for (let k = 0; k <= 24; k++) { const q = (k / 24) * Math.PI; pts.push(new THREE.Vector2(Math.max(0.001, Math.sin(q) * 4.2 * (q > 1.9 ? 1 - (q - 1.9) * 0.28 : 1)), -Math.cos(Math.PI - q) * -1 * 4.2 * (q > 1.7 ? 1 + (q - 1.7) * 0.2 : 1))); }
    const geo = new THREE.SphereGeometry(4.2, 40, 28), p = geo.attributes.position; for (let k = 0; k < p.count; k++) { const yy = p.getY(k) / 4.2; if (yy < 0) { const s = 1 - yy * yy * 0.34; p.setX(k, p.getX(k) * s); p.setZ(k, p.getZ(k) * s); p.setY(k, p.getY(k) * 1.28); } } geo.computeVertexNormals();
    g.add(mesh(geo, new THREE.MeshLambertMaterial({ map: skin }), 0, 4, 0), mesh(new THREE.BoxGeometry(1.5, 1.1, 1.5), colour(0x9a6a3a), 0, -3.6, 0), mesh(new THREE.BoxGeometry(1.7, 0.2, 1.7), colour(0x6f4823), 0, -3, 0)); const flame = halo(0xffa53a, 5, 0); flame.position.y = -1.6; g.add(flame);
    const rope = new THREE.LineBasicMaterial({ color: 0x5a4630 }); for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(sx * 0.75, -3, sz * 0.75), V(sx * 1.2, -0.8, sz * 1.2)]), rope)); g.scale.setScalar(1.15); scene.add(g);
    const s = { g, flame, x, y, z, alt: isDay() ? 0 : 70, boost: 0, ph: i * 2.4 }; pokable(g, 5, 0, 2.6, 0, () => { s.boost = 3; found('balloon'); sound('snow'); sparks(g.localToWorld(tmp.set(0, -3, 1)), 70, 3.2, { palette: FESTIVE }); say(g, -1, pick([`${name} says hi!`, 'Lovely view up here!', 'Which way to the office?', 'Going up!']), 2.6); }); return s;
  });
  function tickBalloon(s, dt, t) { const up = isDay() && hour < 17.6 ? 0 : 70; s.alt += (up - s.alt) * Math.min(1, dt * (up ? 0.1 : 0.3)); s.boost = Math.max(0, s.boost - dt); s.lift = (s.lift || 0) + ((s.boost > 0 ? 9 : 0) - (s.lift || 0)) * Math.min(1, dt * 0.9); s.g.visible = s.alt < 60; const wide = Math.min(1, camera.aspect * 0.62); s.g.position.set((s.x + Math.sin(t * 0.05 + s.ph) * 9) * wide, s.y + s.alt + s.lift + Math.sin(t * 0.6 + s.ph) * 0.7, s.z); s.g.rotation.y = Math.sin(t * 0.22 + s.ph) * 0.45; s.flame.material.opacity = s.boost > 0 ? 0.95 : Math.sin(t * 0.8 + s.ph) > 0.86 ? 0.8 : 0; }

  // ----- birds
  const flock = { birds: [], t: 99, from: V(0, 0, 0), start(p) { this.from.copy(p); this.t = 0; this.d = pick([-1, 1]); } };
  for (let i = 0; i < 9; i++) { const g = new THREE.Group(), m = new THREE.MeshBasicMaterial({ color: 0x2c3650, side: THREE.DoubleSide }), w = [-1, 1].map((d) => { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.22, 0, 0, -0.22, d * 0.95, 0, -0.12], 3)); const k = new THREE.Mesh(geo, m); g.add(k); return k; }); g.visible = false; g.scale.setScalar(0.8); scene.add(g); flock.birds.push({ g, w, o: V(rnd(-3, 3), rnd(-1, 1.6), rnd(-2, 2)), ph: rnd(0, 6), lag: rnd(0, 0.5) }); }
  function tickBirds(dt) { const f = flock; if (f.t > 9) return; f.t += dt; for (const b of f.birds) { const t = Math.max(0, f.t - b.lag); b.g.visible = t > 0 && f.t < 9; const s = smooth(t / 1.4); b.g.position.set(f.from.x + b.o.x * s + f.d * t * 6, f.from.y + b.o.y * s + t * 2.1 + Math.sin(t * 2 + b.ph) * 0.4, f.from.z + b.o.z * s); b.g.rotation.y = (f.d * Math.PI) / 2; const flap = Math.sin(t * 15 + b.ph) * 0.75; b.w[0].rotation.z = -flap; b.w[1].rotation.z = flap; } }

  // ----- owls: at night, pairs of eyes blink in the trees
  const owls = tv ? [] : [pines.length - 7, pines.length - 5, pines.length - 3, pines.length - 2].map((i, k) => { const p = pines[i], g = new THREE.Group(), m = flat(0xffd34d), eyes = [-1, 1].map((d) => { const e = mesh(new THREE.CircleGeometry(0.17, 20), m, d * 0.24, 0, 0); e.add(mesh(new THREE.CircleGeometry(0.075, 14), flat(0x141a2c), 0, 0, 0.01)); g.add(e); return e; }); g.position.set(p.x, p.y + p.s * 1.75, p.z + p.s * 1.02); scene.add(g); const s = { g, eyes, blink: rnd(1, 5), hide: k * 2 }; pokable(g, 1.1, 0, 0, 0.3, () => { s.hide = 6; found('owl'); sound('hoot'); say(g, 0.7, pick(['Hoo… who? Not telling!', 'Hoo has your name? I know.', 'Do you mind? I’m on nights.']), 2.6); }); return s; });
  function tickOwl(s, dt) { s.hide -= dt; s.blink -= dt; if (s.blink < 0) s.blink = rnd(1.5, 5.5); s.g.visible = !isDay() && (hour > 19.2 || hour < 5.2) && s.hide <= 0; for (const e of s.eyes) e.scale.y = s.blink < 0.14 ? 0.08 : 1; }

  // ----- fireworks and snowballs
  const rockets = [], balls = [];
  function firework(x, y, z = -45) { rockets.push({ p: V(x, -3, z), to: y, c: pick([[1, 0.35, 0.3], [1, 0.8, 0.35], [0.4, 1, 0.65], [0.5, 0.75, 1], [1, 0.5, 0.9]]) }); sound('fizz'); }
  function tickRockets(dt) { for (let i = rockets.length - 1; i >= 0; i--) { const r = rockets[i]; r.p.y += dt * Math.max(9, (r.to - r.p.y) * 2.4); flares(r.p, 2, 0.25, { palette: [[1, 0.85, 0.55]], life: 0.5 }); if (r.p.y >= r.to - 0.6) { flares(r.p, 170, 15, { palette: [r.c, r.c, r.c, [1, 1, 1]], ball: true, drop: 3, spread: 0.1 }); flash = 0.8; sound('boom'); rockets.splice(i, 1); } } }
  function throwBall(to, onLand) { const m = mesh(new THREE.SphereGeometry(0.34, 12, 10), WHITE); m.castShadow = true; scene.add(m); balls.push({ m, from: V(CAM.x + rnd(-2, 2), CAM.y - 6, CAM.z - 8), to: to.clone(), t: 0, onLand }); sound('throw'); }
  function tickBalls(dt) { for (let i = balls.length - 1; i >= 0; i--) { const b = balls[i]; b.t += dt / 0.55; const k = Math.min(1, b.t); b.m.position.lerpVectors(b.from, b.to, k); b.m.position.y += Math.sin(k * Math.PI) * 4; if (k >= 1) { scene.remove(b.m); balls.splice(i, 1); sound('snow'); puffs(b.to, 22, 1.8, { palette: SNOWY, drop: 3, spread: 0.35 }); } } }
  const showOff = () => { for (let i = 0; i < 9; i++) setTimeout(() => firework(rnd(-26, 26) * Math.min(1, camera.aspect), rnd(14, 26)), i * 380); };

  // ---------- poking: works out what is under the pointer
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function aim(px, py, w, h) { ray.setFromCamera(ndc.set((px / w) * 2 - 1, 1 - (py / h) * 2), camera); }
  function under(px, py, w, h) {
    aim(px, py, w, h); const orb = isDay() ? sun : moon; if (orb.visible && Math.hypot(...['x', 'y'].map((a, i) => (orb.position.clone().project(camera)[a] - [ndc.x, ndc.y][i]) * [w, h][i] / 2)) < Math.max(34, h * 0.06)) return { kind: 'orb' };
    const hit = ray.intersectObjects(targets, false).find((x) => shown(x.object)); if (hit) return { kind: 'thing', hit };
    const [ground] = ray.intersectObjects([forest, ...hills], false); if (ground) return { kind: ground.object === forest ? 'pine' : 'snow', hit: ground }; return { kind: 'sky' };
  }
  function tapOrb() { if (isDay()) { glasses.visible = true; glasses.userData.t = 0; sound('catch'); found('sun'); } else { auroraFor = 14; sound('reveal'); found('moon'); } }
  function poke(px, py, w, h) {
    const { kind, hit } = under(px, py, w, h);
    if (kind === 'orb') tapOrb(); else if (kind === 'thing') hit.object.userData.tap(); else if (kind === 'pine') shakePine(hit.instanceId); else if (kind === 'snow') { if (!still) throwBall(hit.point); }
    else if (!still) { if (isDay()) flock.start(ray.ray.at(62, V(0, 0, 0))); else { const p = ray.ray.at((-45 - CAM.z) / ray.ray.direction.z, V(0, 0, 0)); firework(p.x, clamp(p.y, 6, 30)); found('firework'); } }
  }

  // ---------- the clock. The sun and the moon ride the same arc, twelve hours apart.
  // on a wide screen the arc starts right of the headline, so nothing bright rises behind the words
  const wide = () => camera.aspect > 1.3, reach = () => (wide() ? Math.min(56, 28 * camera.aspect) : 64 * camera.aspect), middle = () => (wide() ? reach() * 1.08 : 0), ARC_H = 62, ARC_Y = -9, ARC_Z = -150;
  const onArc = (h, out) => { const a = ((h - 6) / 12) * Math.PI; return out.set(middle() - Math.cos(a) * reach(), Math.sin(a) * ARC_H + ARC_Y, ARC_Z); };
  let dragging = false;
  function dragOrb(px, py, w, h) { // the pointer's place on the arc is the new time
    aim(px, py, w, h); const p = ray.ray.at((ARC_Z - camera.position.z) / ray.ray.direction.z, V(0, 0, 0)); let a = Math.atan2((p.y - ARC_Y) / ARC_H, (middle() - p.x) / reach()); if (a < -Math.PI / 2) a += Math.PI * 2; a = clamp(a, 0.02, Math.PI - 0.02);
    hour = (6 + (a / Math.PI) * 12 + (dragging === 'moon' ? 12 : 0)) % 24;
  }
  const A = new THREE.Color();
  function applySky() {
    let i = 0; while (SKY[i + 1][0] < hour) i++; const a = SKY[i], b = SKY[i + 1], k = (hour - a[0]) / (b[0] - a[0]), mixC = (n) => A.copy(a[n]).lerp(b[n], k), mix = (n) => a[n] + (b[n] - a[n]) * k;
    u.top.value.copy(mixC(1)); u.bottom.value.copy(mixC(2)); scene.fog.color.copy(A); if (cloudMat) cloudMat.emissive.copy(A); u.glow.value.copy(mixC(3)); key.color.copy(mixC(4)); fill.color.copy(mixC(6)); fill.groundColor.copy(mixC(7)); fill.intensity = mix(8) + flash; starMat.opacity = mix(9);
    sunDisc.color.set(0xffd75e).lerp(A.set(0xfffbe6), smooth((Math.abs(hour - 12) - 3.5) / 2)); onArc(hour, sun.position); onArc((hour + 12) % 24, moon.position); sun.visible = sun.position.y > -14; moon.visible = moon.position.y > -14; const orb = sun.position.y > moon.position.y ? sun : moon; u.sun.value.copy(orb.position).sub(camera.position).normalize();
    const e = clamp((orb.position.y - ARC_Y) / ARC_H, 0, 1); key.intensity = mix(5) * smooth(e * 7); key.position.set(orb.position.x * 0.75, 14 + e * 58, 16 + e * 22).add(key.target.position);
    au.k.value += ((auroraFor > 0 && !isDay() ? 0.85 : 0) - au.k.value) * (still ? 1 : 0.03); aurora.visible = au.k.value > 0.01; if (train.beam) train.beam.material.opacity = 0.15 + starMat.opacity * 0.6;
  }

  // ---------- once a frame
  let nextLuck = 7, whirl = 0;
  function update(dt, t, isStill) {
    still = isStill;
    if (rush !== null) { const left = (rush - hour + 24) % 24, step = Math.min(left, dt * 11); hour = (hour + (still ? left : step)) % 24; if (left - step < 0.01 || still) { rush = null; const f = then; then = null; f?.(); } }
    else if (whirl > 0 && !still) { const step = Math.min(whirl, dt * 11); whirl -= step; hour = (hour + step) % 24; }
    else if (!tv && !paused && !dragging && !still) hour = (hour + (dt * 24) / DAY_SECONDS) % 24;
    flash = Math.max(0, flash - dt * 1.8); auroraFor -= dt; au.t.value = t; applySky(); for (const h of houses) tickHouse(h, dt, t);
    if (speech && (speech.left -= dt) < 0) speech = null;
    if (!tv) { tickSanta(dt, t); onTime(hour, isDay()); }
    if (glasses.visible) { const g = glasses.userData; g.t += dt; glasses.position.y = still ? 0 : Math.max(0, 1 - g.t * 2.2) ** 2 * 12 + (g.t > 5 ? (g.t - 5) ** 2 * 14 : 0); if (g.t > 6) glasses.visible = false; }
    for (const b of balloons) tickBalloon(b, still ? 20 : dt, still ? 0 : t);
    for (const o of owls) tickOwl(o, still ? 0 : dt);
    if (still) { if (!tv) tickPenguin(0, 0); return; } // a still picture: everybody is in place, nobody moves
    if (!tv) { tickDeer(dt, t); tickFox(dt, t); tickPenguin(dt, t); }
    tickTrain(dt, t); tickSnowman(dt); tickBirds(dt); for (const p of parcels) tickParcel(p, dt, t); tickRockets(dt); tickBalls(dt);
    for (const c of clouds) { c.position.x += c.userData.v * dt; if (c.position.x > 125) c.position.x = -125; }
    pines.forEach((p, i) => { if (p.shake <= 0) return; p.shake = Math.max(0, p.shake - dt * 1.1); placePine(i); forest.instanceMatrix.needsUpdate = true; });
    if ((nextLuck -= dt) < 0) { nextLuck = rnd(5, 13); const night = hour > 19.5 || hour < 4.5; pick(night ? [() => { auroraFor = 12; }, () => firework(rnd(-22, 22), rnd(12, 22), -70), () => { pick(houses).party = 4; }, () => {}] : [() => flock.start(V(rnd(-30, 30), rnd(6, 16), -60)), () => { pines[Math.floor(rnd(0, 60))].shake = 0.6; }, () => {}])(); }
  }

  // ---------- easter eggs: nothing on the page mentions how to set these off
  const eggs = {
    giant() { santa.giant = 14; startSanta(true); say(santa.g, 5, 'HO! HO! HO!', 4); sound('boom'); },
    rain() { for (let i = 0; i < 10; i++) setTimeout(() => parcel(V(rnd(-13, 13) * Math.min(1, camera.aspect), rnd(13, 19), rnd(-12, -6)), V(rnd(-1, 1), 0, 0)), i * 260); sound('reveal'); },
    whirl() { whirl = 72; sound('whistle'); }, // three whole days in a few seconds
    midnight() { houses.forEach((h) => { h.party = 9; }); auroraFor = 14; showOff(); },
  };

  // "show me": brings a secret out, whatever the time of day
  const NEED = { sun: 'day', balloon: 'day', moon: 'night', owl: 'night', firework: 'night' };
  const SHOW = {
    santa: () => { startSanta(true); return santa.g; }, deer: () => { if (deer.state === 'away') { startDeer(); deer.g.position.x *= 0.5; } return deer.g; }, fox: () => { if (fox.state === 'away') { startFox(); fox.g.position.x *= 0.5; } return fox.g; }, train: () => { if (train.x === null || train.x < -40) train.x = -36 * Math.min(1, camera.aspect); return train.cars[1]; }, penguin: () => penguin.g, snowman: () => snowman.g,
    owl: () => { owls.forEach((o) => { o.hide = 0; }); return owls[camera.aspect < 1 ? 2 : 0].g; }, house: () => houses[2].g, tree: () => null, balloon: () => { balloons.forEach((b) => { b.alt = Math.min(b.alt, 10); }); return balloons[0].g; }, sun: () => sun, moon: () => moon, sleigh: () => sleighAt, firework: () => null,
  };
  let sleighAt = null;
  const RING = canvasTex(128, 128, (g) => { g.strokeStyle = '#fff'; g.lineWidth = 7; g.beginPath(); g.arc(64, 64, 56, 0, 7); g.stroke(); }), ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: RING, transparent: true, depthTest: false, fog: false, toneMapped: false })); ring.visible = false; ring.renderOrder = 9; scene.add(ring); let ringOn = null, ringT = 0;
  function show(id, act) {
    const go = () => { const o = SHOW[id](); if (act) { if (id === 'sun' || id === 'moon') tapOrb(); else if (id === 'tree') shakePine(pines.length - (camera.aspect < 1 ? 3 : 7)); else if (id === 'firework') { firework(rnd(-14, 14) * Math.min(1, camera.aspect), rnd(14, 22)); found('firework'); } else targets.find((m) => { for (let p = m; p; p = p.parent) if (p === o) return true; return false; })?.userData.tap(); } else if (o) { ringOn = o; ringT = 0; } };
    const need = NEED[id]; if (need && (need === 'day') !== (hour > 7 && hour < 17)) { rush = need === 'day' ? 11 : 21; then = go; } else if (need === 'night' && hour < 19.5 && hour > 5) { rush = 21; then = go; } else go();
  }
  function tickRing(dt) { if (!ringOn) return; ringT += dt; ring.visible = ringT < 4.5; if (!ring.visible) { ringOn = null; return; } ringOn.getWorldPosition(ring.position); if (ringOn !== sun && ringOn !== moon) ring.position.y += 1.8; const d = ring.position.distanceTo(camera.position); ring.scale.setScalar(d * (0.19 + 0.025 * Math.sin(ringT * 6))); ring.material.opacity = Math.min(1, ringT * 4, (4.5 - ringT) * 2); }

  return {
    near, pokable, parcel, say, found, show, under, poke, dragOrb,
    update(dt, t, s) { update(dt, t, s); tickRing(dt); },
    speech: () => (speech?.obj === santa.g ? { ...speech, up: (speech.up * santa.g.scale.y) / 1.18 } : speech), egg: (name) => eggs[name](), setSleigh: (o) => { sleighAt = o; },
    drag(on) { dragging = on ? (isDay() ? 'sun' : 'moon') : false; },
    setHour(h) { hour = ((h % 24) + 24) % 24; rush = null; then = null; }, goTo(h, f) { rush = h; then = f || null; }, isDay, hour: () => hour,
    pause(on) { paused = on; }, shadows(on) { key.castShadow = on; },
  };
}
