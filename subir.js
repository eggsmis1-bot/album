// Sube fotos y vídeos al repositorio desde cualquier navegador. Todo se queda pendiente hasta pulsar «Publicar».
const $ = (id) => document.getElementById(id);
const owner = location.hostname.split('.')[0], repo = location.pathname.split('/')[1] || location.hostname;
const site = new URL('./', location.href).href.replace(/\/$/, '');
const API = `https://api.github.com/repos/${owner}/${repo}`, KEY = `clave:${owner}/${repo}`;
const ABC = 'abcdefghjkmnpqrstuvwxyz23456789';
let key = localStorage.getItem(KEY), album = null, lib = null, busy = false;
const pending = new Map(); // id -> { add?, del?, set: {campos}, blobs: {file, video}, url }
const say = (m) => { $('msg').hidden = !m; $('msg').textContent = m || ''; if (m) scrollTo({ top: 0 }); };
const tools = async () => (lib ??= await import('./vendor/subir.js'));

class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function api(path, method = 'GET', body, raw) {
  let r;
  try {
    r = await fetch(API + path, { method, cache: 'no-store', body: body && JSON.stringify(body),
      headers: { Authorization: `Bearer ${key}`, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
  } catch { throw new ApiError(0, 'No hay conexión con GitHub. Inténtalo otra vez.'); }
  if (r.ok) return r.json();
  throw new ApiError(r.status, r.status === 401 ? 'La clave no es válida o ha caducado. Desconecta este móvil y crea otra.'
    : r.status === 403 || r.status === 404 ? 'La clave no tiene permiso para este álbum. Revisa los pasos 2 y 3.' : `GitHub ha respondido con un error (${r.status}). Inténtalo otra vez.`);
}
const head = async () => (await api('/git/ref/heads/main')).object.sha;
const readAlbum = (sha) => api(`/contents/album.json?ref=${sha}`, 'GET', null, true);

/* ---------- Fotos y vídeos ---------- */
const isVideo = (f) => f.type.startsWith('video/') || /\.(mov|mp4|m4v|webm|3gp)$/i.test(f.name);
const jpg = (c) => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('No se ha podido preparar la imagen'))), 'image/jpeg', 0.86));
// Al redibujar la foto se eliminan la ubicación y demás datos ocultos.
async function photo(f) {
  let b; try { b = await createImageBitmap(f, { imageOrientation: 'from-image' }); } catch { throw new Error(`No se puede abrir «${f.name}».`); }
  const k = Math.min(1, 1600 / Math.max(b.width, b.height)), c = document.createElement('canvas');
  c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, c.width, c.height);
  return { w: c.width, h: c.height, file: await jpg(c), video: null };
}
// Convierte el vídeo en el propio móvil a un MP4 compatible y sin datos ocultos. Si no puede, no sube el original.
async function video(f, progress) {
  const fail = new Error(`Este móvil no puede convertir «${f.name}». Súbelo desde el panel del ordenador.`);
  if (typeof VideoEncoder === 'undefined') throw fail;
  const M = await tools(); let out;
  try {
    const input = new M.Input({ source: new M.BlobSource(f), formats: M.ALL_FORMATS }), track = await input.getPrimaryVideoTrack();
    if (!track) throw fail;
    const W = await track.getDisplayWidth(), H = await track.getDisplayHeight(), k = Math.min(1, 1280 / Math.max(W, H));
    const w = Math.round(W * k / 2) * 2, h = Math.round(H * k / 2) * 2;
    const shot = await new M.CanvasSink(track, { width: w, height: h, fit: 'fill' }).getCanvas(await track.getFirstTimestamp());
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(shot.canvas, 0, 0, w, h);
    const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
    const audio = await input.getPrimaryAudioTrack();
    const conv = await M.Conversion.init({ input, output, tracks: 'primary', tags: {}, showWarnings: false,
      video: { width: w, height: h, fit: 'fill', codec: 'avc', bitrate: 2.2e6, frameRate: 30, allowTransformationMetadata: false, forceTranscode: true }, audio: { codec: 'aac', bitrate: 128e3 } });
    if (!conv.isValid || !conv.utilizedTracks.some((t) => t.type === 'video')) throw fail;
    const mute = audio && !conv.utilizedTracks.some((t) => t.type === 'audio');
    conv.onProgress = progress; await conv.execute();
    out = { w, h, file: await jpg(c), video: new Blob([output.target.buffer], { type: 'video/mp4' }), mute };
  } catch (e) { if (e !== fail) console.error(e); throw fail; }
  if (out.video.size > 40e6) throw new Error(`«${f.name}» es demasiado largo. Recórtalo a unos 2 minutos.`);
  return out;
}

async function add(files, id) {
  if (busy) return; busy = true; $('files').disabled = true; say(''); const bad = [];
  let n = 0, lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  for (const f of files) {
    n++; const label = files.length > 1 ? ` ${n} de ${files.length}` : '';
    $('work').textContent = `Preparando${label}…`;
    try {
      const m = isVideo(f) ? await video(f, (p) => { $('work').textContent = `Convirtiendo vídeo${label}: ${Math.round(p * 100)} %. No cierres esta página.`; }) : await photo(f);
      if (m.mute) bad.push(`«${f.name}» se ha quedado sin sonido en este móvil.`);
      let i = id;
      if (!i) do i = Array.from(crypto.getRandomValues(new Uint8Array(5)), (v) => ABC[v % ABC.length]).join(''); while (album.photos.some((p) => p.id === i) || pending.has(i));
      const base = `${i}-${Date.now().toString(36)}`, op = pending.get(i) || { set: {} };
      if (!id) { op.add = true; op.set = { title: '', text: '', effect: 'pegada' }; }
      Object.assign(op.set, { file: base + '.jpg', video: m.video ? base + '.mp4' : '', w: m.w, h: m.h });
      if (op.url) URL.revokeObjectURL(op.url);
      op.blobs = { file: m.file, video: m.video }; op.shas = {}; op.url = URL.createObjectURL(m.file); pending.set(i, op);
    } catch (e) { bad.push(e.message); }
    render();
  }
  try { lock?.release(); } catch {}
  $('work').textContent = 'Vídeos de hasta unos 2 minutos.'; busy = false; $('files').disabled = false;
  if (bad.length) say(bad.join(' '));
}

/* ---------- Publicar ---------- */
const b64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = () => no(new Error('No se ha podido leer el archivo')); r.readAsDataURL(blob); });
function apply(al) { // aplica lo pendiente sobre el álbum más reciente
  const gone = [];
  for (const [id, op] of pending) {
    let p = al.photos.find((q) => q.id === id);
    if (op.del) { if (p) { gone.push(p.file, p.video); al.photos.splice(al.photos.indexOf(p), 1); } continue; }
    if (!p) { if (!op.add) continue; p = { id, file: '', video: '', w: 0, h: 0, title: '', text: '', effect: 'pegada' }; al.photos.push(p); }
    if (op.blobs) gone.push(p.file, p.video);
    Object.assign(p, op.set);
  }
  const used = new Set(al.photos.flatMap((p) => [p.file, p.video]));
  return gone.filter((n) => n && !used.has(n));
}
async function publish() {
  if (busy) return; busy = true; say(''); $('publish').disabled = true; render();
  try {
    const all = [...pending.values()].flatMap((op) => (op.del || !op.blobs ? [] : ['file', 'video'].filter((k) => op.blobs[k]).map((k) => [op, k]))); let n = 0;
    for (const [op, k] of all) {
      $('count').textContent = `Subiendo ${++n} de ${all.length}…`;
      op.shas[k] ??= (await api('/git/blobs', 'POST', { content: await b64(op.blobs[k]), encoding: 'base64' })).sha;
    }
    $('count').textContent = 'Publicando…';
    for (let tries = 0; ; tries++) {
      const parent = await head(), next = await readAlbum(parent), gone = apply(next);
      const file = (path, sha) => ({ path, mode: '100644', type: 'blob', sha });
      const tree = [{ path: 'album.json', mode: '100644', type: 'blob', content: JSON.stringify(next, null, 2) }, ...all.filter(([op]) => next.photos.some((p) => p.file === op.set.file)).map(([op, k]) => file('fotos/' + op.set[k], op.shas[k])), ...gone.map((g) => file('fotos/' + g, null))];
      const base = (await api(`/git/commits/${parent}`)).tree.sha, me = { name: 'album', email: 'album@localhost' };
      const t = await api('/git/trees', 'POST', { base_tree: base, tree });
      const c = await api('/git/commits', 'POST', { message: 'Subir desde el móvil', tree: t.sha, parents: [parent], author: me, committer: me });
      try { await api('/git/refs/heads/main', 'PATCH', { sha: c.sha, force: false }); album = next; break; } // si otro publicó a la vez, se repite sobre lo nuevo
      catch (e) { if (![409, 422].includes(e.status) || tries > 2) throw e; }
    }
    for (const [id, op] of pending) if (op.url) seen.set(id + op.set.file, op.url);
    pending.clear(); say('Publicado. En un par de minutos se verá en el álbum.');
  } catch (e) { say(e.message); } finally { busy = false; $('publish').disabled = false; render(); }
}

/* ---------- Pantalla ---------- */
const seen = new Map();
const view = () => { const al = structuredClone(album); apply(al); return al.photos; };
const code = (M, id) => M.QRCode.toString(`${site}/#${id}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
const edit = (id, set) => { const op = pending.get(id) || { set: {} }; Object.assign(op.set, set); pending.set(id, op); bar(); };
function bar() { $('bar').hidden = !pending.size; if (!busy) $('count').textContent = pending.size === 1 ? '1 cambio sin publicar' : `${pending.size} cambios sin publicar`; }
async function render() {
  const M = await tools(), photos = view();
  const items = await Promise.all(photos.map(async (p, i) => {
    const li = $('card').content.firstElementChild.cloneNode(true), q = (s) => li.querySelector(s);
    q('.photo').src = pending.get(p.id)?.url || seen.get(p.id + p.file) || `https://raw.githubusercontent.com/${owner}/${repo}/main/fotos/${p.file}`; q('.photo').alt = p.title || `Foto ${i + 1}`;
    q('.tag').hidden = !p.video; q('.qr').innerHTML = await code(M, p.id); q('.t').value = p.title; q('.x').value = p.text; q('select').value = p.effect;
    q('.t').oninput = (e) => edit(p.id, { title: e.target.value }); q('.x').oninput = (e) => edit(p.id, { text: e.target.value }); q('select').onchange = (e) => edit(p.id, { effect: e.target.value });
    q('.swap').onchange = (e) => e.target.files[0] && add([e.target.files[0]], p.id);
    q('.del').onclick = () => { if (busy || !confirm('¿Borrar esto del álbum? Su QR impreso dejará de funcionar. Para poner otra cosa en su lugar usa «Cambiar».')) return;
      if (pending.get(p.id)?.add) pending.delete(p.id); else pending.set(p.id, { del: true, set: {} }); render(); };
    q('.qr').onclick = () => zoom(M, p, i);
    return li;
  }));
  $('list').replaceChildren(...items); $('empty').hidden = !!photos.length; $('print').disabled = !photos.length; bar();
}
let shown = null;
async function zoom(M, p, i) {
  shown = { M, p, name: p.title || `${p.video ? 'Vídeo' : 'Foto'} ${i + 1}` };
  $('zoom').querySelector('h2').textContent = shown.name; $('zoom').querySelector('.big').innerHTML = await code(M, p.id); $('zoom').showModal();
}
$('share').onclick = async () => {
  const url = await shown.M.QRCode.toDataURL(`${site}/#${shown.p.id}`, { margin: 4, scale: 24, errorCorrectionLevel: 'M' });
  const file = new File([await (await fetch(url)).blob()], `qr-${shown.p.id}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  const a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
};
$('close').onclick = () => $('zoom').close();
$('print').onclick = async () => {
  const M = await tools(), mm = album.size.qr * 10, pad = Math.ceil(mm * 0.14);
  $('sheet').replaceChildren(...await Promise.all(view().map(async (p, i) => {
    const item = document.createElement('div'), cut = document.createElement('div'), t = document.createElement('p');
    item.className = 'item'; cut.className = 'cut'; cut.style.cssText = `padding:${pad}mm;width:${mm + pad * 2}mm;box-sizing:border-box`; cut.innerHTML = await code(M, p.id);
    t.style.width = mm + pad * 2 + 'mm'; t.textContent = `${i + 1}. ${p.title || (p.video ? 'Vídeo' : 'Foto')}`; item.append(cut, t); return item;
  }))); print();
};
$('files').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) add(f); };
$('publish').onclick = publish;
$('forget').onclick = () => { if (confirm('¿Desconectar este móvil? Para volver a subir fotos tendrás que pegar la clave otra vez.')) { localStorage.removeItem(KEY); pending.clear(); location.reload(); } };
addEventListener('beforeunload', (e) => { if (pending.size) e.preventDefault(); });

async function open() { album = await readAlbum(await head()); $('login').hidden = true; $('app').hidden = false; await render(); }
$('owner').textContent = owner; $('repo').textContent = `${owner}/${repo}`;
$('make').href = `https://github.com/settings/personal-access-tokens/new?name=album-movil&target_name=${owner}&expires_in=365&contents=write`;
$('form').onsubmit = async (e) => {
  e.preventDefault(); say(''); key = $('key').value.trim(); if (!key) return;
  const btn = $('form').querySelector('button'); btn.disabled = true;
  try { await api('/git/blobs', 'POST', { content: 'ok' }); localStorage.setItem(KEY, key); $('key').value = ''; await open(); } catch (x) { say(x.message); } finally { btn.disabled = false; }
};
if (key) open().catch((e) => { say(e.message); if ([401, 403, 404].includes(e.status)) $('login').hidden = false; }); else $('login').hidden = false;
