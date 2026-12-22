import * as T from './vendor/three.js';
import { solvePose } from './pose.js';
import { photoSize } from './geometria.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), canvas = $('stage');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FOCAL = 0.82;      // focal típica de la cámara trasera, relativa al lado largo
const HOLD = 900;        // ms que la foto aguanta si se pierde el código un momento
const idOf = (text) => /#([a-z0-9]{3,12})$/.exec(text || '')?.[1];

let album = { title: 'Álbum', photos: [] };
let current = null, prevPose = null, lastSeen = 0, mode = 'cover', galleryIndex = 0;
const setMode = (m) => { mode = document.body.dataset.mode = m; };
const problem = (msg) => { $('problem').hidden = !msg; $('problem').textContent = msg || ''; };

/* ---------- Escena ---------- */
const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new T.Scene(), camera = new T.PerspectiveCamera(50, 1, 0.05, 200);
const sun = new T.DirectionalLight(0xffffff, 1.6); sun.position.set(-2, 4, 5);
scene.add(new T.AmbientLight(0xffffff, 1.9), sun);
const anchor = new T.Group(); anchor.visible = false; scene.add(anchor);

function paint(size, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
}
const shadowTex = paint(256, (g) => { g.filter = 'blur(18px)'; g.fillStyle = '#000';
  if (g.filter === 'none' || g.filter === undefined) { g.shadowColor = '#000'; g.shadowBlur = 40; }
  g.fillRect(50, 50, 156, 156); });
const heartTex = paint(128, (g) => { g.fillStyle = '#ff5c7c'; g.beginPath(); g.moveTo(64, 112);
  g.bezierCurveTo(-20, 56, 20, 2, 64, 36); g.bezierCurveTo(108, 2, 148, 56, 64, 112); g.fill(); });

const loader = new T.TextureLoader(), models = new Map();
function model(p) {
  if (models.has(p.id)) return models.get(p.id);
  const { w, h } = photoSize(p, album.size), flat = p.effect === 'pegada', b = flat ? 0 : 0.07, depth = flat ? 0.01 : 0.05;
  const root = new T.Group(), hinge = new T.Group(), card = new T.Group();
  const shadow = new T.Mesh(new T.PlaneGeometry(w * 1.64, h * 1.64), new T.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0, depthWrite: false }));
  shadow.position.z = 0.002;
  const frame = new T.Mesh(new T.BoxGeometry(w + b * 2, h + b * 2, depth), new T.MeshLambertMaterial({ color: 0xffffff }));
  const mat = new T.MeshBasicMaterial({ color: 0xdddddd });
  const pic = new T.Mesh(new T.PlaneGeometry(w, h), mat); pic.position.z = depth / 2 + 0.004;
  loader.load(`fotos/${p.file}`, (t) => {
    t.colorSpace = T.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    m.poster = t; if (mat.map !== clipTex) mat.map = t; mat.color.set(0xffffff); mat.needsUpdate = true;
  });
  card.add(frame, pic); card.position.y = h / 2; hinge.add(card); hinge.position.y = -h / 2;
  root.add(shadow, hinge);
  const hearts = [];
  if (album.hearts) for (let i = 0; i < 9; i++) {
    const s = new T.Sprite(new T.SpriteMaterial({ map: heartTex, transparent: true, depthWrite: false }));
    const side = i % 2 ? 1 : -1;
    s.userData = { x: side * (w / 2 + 0.12 + Math.random() * 0.35), y: (Math.random() - 0.5) * h, z: 0.2 + Math.random() * 0.6, size: 0.12 + Math.random() * 0.14, speed: 0.16 + Math.random() * 0.12, phase: i / 9 };
    root.add(s); hearts.push(s);
  }
  const m = { p, mat, poster: null, root, hinge, shadow, hearts, w, h, grow: 0 };
  root.visible = false; anchor.add(root); models.set(p.id, m); return m;
}

function animate(m, time, dt) {
  m.grow = Math.min(1, m.grow + dt / (calm ? 0.01 : 0.9));
  const g = 1 - (1 - m.grow) ** 3, bob = calm ? 0 : Math.sin(time * 1.5);
  if (m.p.effect === 'pegada') {
    m.hinge.position.z = 0.02; m.hinge.scale.setScalar(0.35 + g * 0.65); m.hinge.position.y = -m.h / 2 * m.hinge.scale.y;
  } else if (m.p.effect === 'popup') {
    m.hinge.rotation.x = g * (0.92 + bob * 0.02); m.hinge.position.z = 0.03;
    m.shadow.scale.set(1, 1 - g * 0.35, 1); m.shadow.position.y = -m.h * 0.17 * g;
  } else {
    m.hinge.position.z = 0.04 + g * (0.55 + bob * 0.05); m.hinge.rotation.y = calm ? 0 : Math.sin(time * 0.8) * 0.05;
  }
  m.shadow.material.opacity = (m.p.effect === 'pegada' ? 0.25 : 0.42) * g;
  for (const s of m.hearts) {
    const u = s.userData, k = calm ? 0.2 + u.phase * 0.5 : (time * u.speed + u.phase) % 1;
    s.position.set(u.x + Math.sin((calm ? 0 : time) + u.phase * 9) * 0.06, u.y + (k - 0.3) * 1.6, u.z + k * 0.7);
    s.scale.setScalar(u.size * Math.min(1, k * 5)); s.material.opacity = g * Math.min(1, (1 - k) * 3);
  }
}

/* ---------- Vídeo ---------- */
// Un único reproductor para todos: cuando se activa el sonido una vez, el móvil lo permite en los siguientes.
const clip = $('clip'), clipTex = new T.VideoTexture(clip); clipTex.colorSpace = T.SRGBColorSpace;
let clipOf = null, wantSound = false;
function soundButton() {
  $('sound').hidden = !current?.p.video;
  $('sound').textContent = clip.paused ? 'Reproducir' : clip.muted ? 'Activar sonido' : 'Quitar sonido';
}
async function play() {
  clip.muted = !wantSound;
  try { await clip.play(); } catch (e) {
    if (e.name === 'NotAllowedError' && !clip.muted) { clip.muted = true; await clip.play().catch(() => {}); }
  }
  soundButton();
}
async function startClip(m) {
  soundButton();
  if (clipOf !== m) {
    clipOf = m; clip.pause();
    try {
      // Se descarga entero: así funciona igual con conexión, sin ella y en iPhone.
      m.url ??= URL.createObjectURL(await (await fetch(`fotos/${m.p.video}`)).blob());
    } catch { if (clipOf === m) clipOf = null; return; }
    if (clipOf !== m) return;
    clip.src = m.url;
  }
  if (current === m) play();
}
clip.addEventListener('timeupdate', () => {
  if (current && current === clipOf && current.mat.map !== clipTex) { current.mat.map = clipTex; current.mat.color.set(0xffffff); current.mat.needsUpdate = true; }
});
$('sound').onclick = () => {
  if (!clip.paused) wantSound = clip.muted;
  play();
};

function show(p) {
  if (current?.p === p) return;
  if (current) { current.root.visible = false; clip.pause(); if (current.mat.map === clipTex) current.mat.map = current.poster; }
  current = p ? model(p) : null;
  if (current) {
    current.root.visible = true; current.grow = 0;
    $('caption').children[0].textContent = p.title; $('caption').children[1].textContent = p.text;
  }
  $('caption').classList.toggle('off', !p || !(p.title || p.text));
  $('hint').classList.toggle('off', !!p);
  if (p?.video) startClip(current); else $('sound').hidden = true;
}

/* ---------- Seguimiento del código ---------- */
const worker = new Worker('lector.js');
const grab = document.createElement('canvas'), gctx = grab.getContext('2d', { willReadFrequently: true });
let busy = false, job = null, box = null, misses = 0, lastTime = -1;
const goal = { pos: new T.Vector3(), quat: new T.Quaternion(), fresh: true };

function scan() {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (busy || mode !== 'camera' || video.readyState < 2 || !vw || video.currentTime === lastTime) return;
  lastTime = video.currentTime;
  // Con el código ya localizado solo se mira su zona: más rápido y con más detalle.
  const r = box && misses < 2 ? box : { x: 0, y: 0, w: vw, h: vh };
  const k = Math.min(1, 1280 / Math.max(r.w, r.h));
  const w = grab.width = Math.max(1, Math.round(r.w * k)), h = grab.height = Math.max(1, Math.round(r.h * k));
  gctx.drawImage(video, r.x, r.y, r.w, r.h, 0, 0, w, h);
  const { data } = gctx.getImageData(0, 0, w, h);
  job = { r, kx: r.w / w, ky: r.h / h, vw, vh }; busy = true;
  worker.postMessage({ buf: data.buffer, w, h }, [data.buffer]);
}

worker.onmessage = ({ data }) => {
  if (data?.failed) return problem('No se ha podido cargar el lector de códigos. Revisa la conexión y recarga la página.');
  busy = false;
  const p = data && mode === 'camera' && album.photos.find((q) => q.id === idOf(data.text));
  if (!p) { misses++; return; }
  const { r, kx, ky, vw, vh } = job;
  const c = data.corners.map((q) => ({ x: r.x + q.x * kx, y: r.y + q.y * ky }));
  const same = current?.p === p && anchor.visible;
  const pose = solvePose(c, vw, vh, FOCAL * Math.max(vw, vh), same ? prevPose : null);
  if (!pose) { misses++; return; }
  misses = 0; lastSeen = performance.now(); prevPose = pose;
  const xs = c.map((q) => q.x), ys = c.map((q) => q.y);
  const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), pad = side * 0.6;
  const x0 = Math.max(0, Math.min(...xs) - pad), y0 = Math.max(0, Math.min(...ys) - pad);
  box = { x: x0, y: y0, w: Math.min(vw, Math.max(...xs) + pad) - x0, h: Math.min(vh, Math.max(...ys) + pad) - y0 };
  const [a, b, d] = pose.R;
  goal.quat.setFromRotationMatrix(new T.Matrix4().set(a[0], a[1], a[2], 0, b[0], b[1], b[2], 0, d[0], d[1], d[2], 0, 0, 0, 0, 1));
  goal.pos.set(...pose.t); goal.fresh = !same;
  show(p);
};

/* ---------- Galería sin cámara ---------- */
const spin = { x: -0.35, y: 0.3 };
let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!drag || mode !== 'gallery') return;
  spin.y += (e.clientX - drag[0]) * 0.008; spin.x += (e.clientY - drag[1]) * 0.008;
  spin.x = Math.max(-1.3, Math.min(1.3, spin.x)); spin.y = Math.max(-1.3, Math.min(1.3, spin.y)); drag = [e.clientX, e.clientY];
});
for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, () => { drag = null; });
function gallery(i) {
  if (!album.photos.length) return problem('Este álbum todavía no tiene fotos.');
  problem('');
  galleryIndex = (i + album.photos.length) % album.photos.length;
  setMode('gallery'); show(album.photos[galleryIndex]);
  $('toggle').textContent = 'Usar la cámara'; $('gallery-nav').hidden = album.photos.length < 2;
}
$('prev').onclick = () => gallery(galleryIndex - 1);
$('next').onclick = () => gallery(galleryIndex + 1);
$('toggle').onclick = () => {
  if (mode === 'gallery') return openCamera();
  gallery(Math.max(0, album.photos.indexOf(current?.p || album.photos.find((p) => p.id === idOf(location.hash)))));
};

/* ---------- Bucle ---------- */
function resize() { renderer.setSize(innerWidth, innerHeight, false); }
addEventListener('resize', resize); resize();
let last = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (mode === 'cover') return;
  const sw = innerWidth, sh = innerHeight; camera.aspect = sw / sh;
  if (mode === 'camera') {
    scan();
    const vw = video.videoWidth, vh = video.videoHeight;
    if (vw) camera.fov = 2 * Math.atan(sh / 2 / (FOCAL * Math.max(vw, vh) * Math.max(sw / vw, sh / vh))) * 180 / Math.PI;
    if (current && now - lastSeen > HOLD) { show(null); anchor.visible = false; prevPose = box = null; }
    if (current) {
      if (goal.fresh) { anchor.position.copy(goal.pos); anchor.quaternion.copy(goal.quat); goal.fresh = false; anchor.visible = true; }
      // Quieto: suaviza el temblor. En movimiento: sigue al papel sin retraso.
      const move = anchor.position.distanceTo(goal.pos) / goal.pos.length() * 40 + anchor.quaternion.angleTo(goal.quat) * 6;
      const k = 1 - Math.exp(-dt * (7 + 40 * Math.min(1, move)));
      anchor.position.lerp(goal.pos, k); anchor.quaternion.slerp(goal.quat, k);
    }
  } else if (current) {
    camera.fov = 45; anchor.visible = true;
    const tan = Math.tan(Math.PI / 8), d = Math.max(current.h / 2 / tan / 0.62, current.w / 2 / (tan * camera.aspect) / 0.8) + 0.6;
    anchor.position.set(0, d * tan * 0.12, -d); anchor.rotation.set(spin.x, spin.y, 0);
  }
  camera.updateProjectionMatrix();
  if (current) animate(current, now / 1000, dt);
  renderer.render(scene, camera);
});

/* ---------- Arranque ---------- */
async function openCamera() {
  problem(''); $('start').disabled = true;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'NoCamera' });
    if (!video.srcObject?.active) {
      video.srcObject = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
    }
    await video.play();
    show(null); anchor.visible = false; prevPose = box = null; $('toggle').textContent = 'Ver sin cámara'; setMode('camera');
  } catch (e) {
    gallery(Math.max(0, album.photos.findIndex((p) => p.id === idOf(location.hash))));
    problem(e.name === 'NotAllowedError'
      ? 'La cámara está bloqueada. Da permiso a esta página en los ajustes del navegador y pulsa «Usar la cámara». Mientras, puedes ver las fotos aquí.'
      : 'No se ha podido abrir la cámara. Prueba con Safari o Chrome. Mientras, puedes ver las fotos aquí.');
  } finally { $('start').disabled = false; }
}
$('start').onclick = openCamera;
$('browse').onclick = () => gallery(Math.max(0, album.photos.findIndex((p) => p.id === idOf(location.hash))));

/* ---------- App instalable ---------- */
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; $('install').hidden = false; });
addEventListener('appinstalled', () => { $('install').hidden = true; });
if (ios && !installed) $('install').hidden = false;
$('install').onclick = async () => {
  if (!installPrompt) { $('ios').hidden = !$('ios').hidden; return; }
  installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; $('install').hidden = true;
};
// Guarda el álbum en el móvil para verlo sin conexión.
navigator.serviceWorker?.register('sin-conexion.js').then(() => navigator.storage?.persist?.()).catch(() => {});
document.addEventListener('visibilitychange', () => { if (document.hidden) return clip.pause(); if (mode === 'camera') openCamera(); else if (current?.p.video) startClip(current); });

try {
  const r = await fetch('album.json', { cache: 'no-cache' });
  if (!r.ok) throw 0;
  album = await r.json();
  $('title').textContent = document.title = album.title || 'Álbum'; $('dedication').textContent = album.dedication || ''; $('app-title').content = album.title || 'Álbum';
  // Primero la foto del código escaneado, luego las demás.
  const first = album.photos.find((p) => p.id === idOf(location.hash));
  if (first) model(first);
  setTimeout(() => album.photos.forEach((p, i) => setTimeout(() => model(p), i * 150)), 1200);
} catch { $('title').textContent = 'Álbum'; problem('No se ha podido cargar el álbum. Revisa la conexión y recarga la página.'); $('start').disabled = $('browse').disabled = true; }
show(null);
