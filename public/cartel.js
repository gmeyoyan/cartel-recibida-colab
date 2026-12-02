'use strict';
// Cartel de fotos: estado, API, geometría, dibujo compartido, editor, gestos, exportar, publicar y Propuestas.
// Coordenadas: centímetros del cartel real, desde arriba a la izquierda. Las fotos y textos guardan su centro (x, y).
const $ = (q) => document.querySelector(q);

const CLAVE_DISENO = 'cartel.diseno.v4';
const MIN_CM = 1.2;      // lado mínimo de una foto
const MIN_FRAC = 0.08;   // lo mínimo que puede quedar visible al recortar
const MIN_TAM = 0.4, MAX_TAM = 300; // tamaño de letra (cm)
const MAX_CANVAS = 4096; // tope de píxeles por lado de un canvas en pantalla
const FUENTES = {
  lilita: { n: 'Lilita One', peso: 400 },
  anton: { n: 'Anton', peso: 400 },
  pacifico: { n: 'Pacifico', peso: 400 },
  fredoka: { n: 'Fredoka', peso: 600 },
  dmsans: { n: 'DM Sans', peso: 700 },
};
const COLOR_TEXTO = '#222222';

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const uid = () => Math.random().toString(36).slice(2, 10);
const llave = ls.get('cartel.llave') || (() => {
  const a = new Uint8Array(16); crypto.getRandomValues(a);
  const l = Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
  ls.set('cartel.llave', l); return l;
})();
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const n1 = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',');

let nombre = ls.get('cartel.nombre') || '';
let yo = { admin: false, configurado: true };
let fotos = [];
let cartel = { v: 1, rev: 0, titulo: 'Cartel de fotos', ancho: 100, alto: 70, banda: 0, fondo: { tipo: 'color', color: '#ffffff' }, textos: [] };
let est = null;      // diseño propio v4: { v: 4, id, cartel: {ancho, alto}, items: [...] }
let modo = 'grupo';  // 'grupo' = tu diseño (fotos y textos) · 'base' = el cartel del organizador (sus textos)
let sel = null;      // id del elemento elegido
let recorte = false; // modo recortar sobre la foto elegida
let s = 1;           // px por cm en pantalla

const esFoto = (it) => it && it.tipo === 'foto';
const items = () => (modo === 'base' ? cartel.textos : est.items);
const item = (id) => items().find(i => i.id === id);
const urlFoto = (archivo) => '/fotos/' + encodeURIComponent(archivo);
// Medida del cartel: es un marco (bandas de `banda` cm en los cuatro lados, con un hueco en el medio); banda 0 = lleno.
const medidaActual = () => ({ ancho: cartel.ancho, alto: cartel.alto, banda: cartel.banda });
const mismaMedida = (m, a) => m.ancho === a.ancho && m.alto === a.alto && (+m.banda || 0) === (+a.banda || 0);
const descMedida = (m) => `${n1(m.ancho)} × ${n1(m.alto)} cm` + (+m.banda > 0 ? ` con bandas de ${n1(m.banda)} cm` : ', sin hueco');
const COLOR_HUECO = '#f2f2f2'; // el hueco en la imagen exportada y en el mapa

// ================= Diseño v4 =================
const nuevoDiseno = () => ({ v: 4, id: null, cartel: medidaActual(), items: [] });
function disenoValido(d) {
  return !!(d && d.v === 4 && Array.isArray(d.items) && d.cartel && +d.cartel.ancho > 0 && +d.cartel.alto > 0);
}
function normalizarTexto(t) {
  t.texto = String(t.texto == null ? '' : t.texto).slice(0, 200);
  t.fuente = FUENTES[t.fuente] ? t.fuente : 'lilita';
  t.color = esColor(t.color) ? t.color : COLOR_TEXTO;
  t.tam = clamp(+t.tam || 5, MIN_TAM, MAX_TAM);
  t.rot = +t.rot || 0;
  t.x = +t.x; t.y = +t.y;
  if (!t.id) t.id = uid();
  return t;
}
function normalizar(d) {
  d.cartel = { ancho: +d.cartel.ancho, alto: +d.cartel.alto, banda: Math.max(0, +d.cartel.banda || 0) };
  d.items = d.items.filter(i => i && isFinite(i.x) && isFinite(i.y) &&
    ((i.tipo === 'foto' && typeof i.src === 'string') || (i.tipo === 'texto' && typeof i.texto === 'string')));
  for (const it of d.items) {
    if (it.tipo === 'texto') { normalizarTexto(it); continue; }
    if (!it.id) it.id = uid();
    it.rot = +it.rot || 0;
    it.nw = +it.nw || 1; it.nh = +it.nh || 1;
    const c = it.crop || {};
    it.crop = { l: +c.l || 0, t: +c.t || 0, r: +c.r || 0, b: +c.b || 0 };
    it.flip = !!it.flip;
    it.w = Math.max(MIN_CM, +it.w || 10);
  }
  return d;
}
function cargarDiseno() {
  try { const d = JSON.parse(ls.get(CLAVE_DISENO)); if (disenoValido(d)) return normalizar(d); } catch {}
  return nuevoDiseno();
}
const guardarLocal = () => ls.set(CLAVE_DISENO, JSON.stringify(est));

// ================= Historia (una por modo) =================
// Una foto del estado por cada acción terminada (no por cada movimiento).
const HIST_MAX = 100;
const hist = { grupo: { d: [], r: [], act: null }, base: { d: [], r: [], act: null } };
const H = () => hist[modo];
function instantanea() {
  return modo === 'base'
    ? JSON.stringify({ ancho: cartel.ancho, alto: cartel.alto, banda: cartel.banda, textos: cartel.textos })
    : JSON.stringify({ cartel: est.cartel, items: est.items });
}
function reiniciarHistoria() { const h = H(); h.d = []; h.r = []; h.act = instantanea(); pintarHistoria(); }
function registrarHistoria() {
  const h = H(), ahora = instantanea();
  if (h.act === null) h.act = ahora;
  if (ahora === h.act) return;
  h.d.push(h.act); if (h.d.length > HIST_MAX) h.d.shift();
  h.r = []; h.act = ahora; pintarHistoria();
}
function irHistoria(adelante) {
  const h = H(), desde = adelante ? h.r : h.d, hacia = adelante ? h.d : h.r;
  if (!desde.length) return;
  hacia.push(h.act);
  h.act = desde.pop();
  const x = JSON.parse(h.act);
  if (modo === 'base') {
    const cambiaMedida = !mismaMedida(x, cartel);
    cartel.ancho = x.ancho; cartel.alto = x.alto; cartel.banda = x.banda; cartel.textos = x.textos;
    if (window.organizar) organizar.alCambiar(cambiaMedida);
  } else {
    est.cartel = x.cartel; est.items = x.items; guardarLocal();
  }
  if (sel && !item(sel)) sel = null;
  recorte = false;
  rearmarTodo();
}
const deshacer = () => irHistoria(false);
const rehacer = () => irHistoria(true);
function pintarHistoria() {
  const h = H();
  $('#b-deshacer').disabled = !h.d.length;
  $('#b-rehacer').disabled = !h.r.length;
}
// Después de cada acción terminada.
function guardar() {
  registrarHistoria();
  if (modo === 'base') { if (window.organizar) organizar.alCambiar(false); }
  else guardarLocal();
}

// ================= API =================
async function api(metodo, ruta, cuerpo) {
  const r = await fetch(ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', 'X-Llave': llave },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    credentials: 'same-origin',
  });
  let d = null; try { d = await r.json(); } catch {}
  if (!r.ok) { const e = new Error((d && d.error) || ('Error ' + r.status)); e.status = r.status; throw e; }
  return d;
}

let tAviso = 0;
function aviso(t, ms) {
  const a = $('#aviso'); a.textContent = t; a.hidden = false;
  clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true; }, ms || 2600);
}

// ================= Login =================
const MSG_SIN_CONFIG = 'El organizador todavía no terminó de configurar. Probá en un rato.';
function mostrarLogin(necesitaClave, error) {
  $('#login').hidden = false; $('#app').hidden = true;
  $('#lab-clave').hidden = !necesitaClave;
  $('#in-nombre').value = nombre;
  $('#err-login').textContent = error || '';
  (nombre && necesitaClave ? $('#in-clave') : $('#in-nombre')).focus();
}
async function iniciar() {
  try { yo = await api('GET', '/api/yo'); }
  catch (e) {
    if (e.status === 401) yo = { admin: false, configurado: true };
    else return mostrarLogin(true, 'No se pudo conectar con el servidor.');
  }
  if (!yo.admin) {
    if (yo.configurado === false) return mostrarLogin(true, MSG_SIN_CONFIG);
    // ¿Hay sesión? Se prueba con el cartel (lo primero que hace falta).
    try { aplicarCartel(await api('GET', '/api/cartel')); }
    catch (e) {
      if (e.status === 401 || e.status === 403) return mostrarLogin(true);
      return mostrarLogin(true, 'No se pudo conectar con el servidor.');
    }
  }
  if (!nombre) return mostrarLogin(!yo.admin);
  $('#login').hidden = true; $('#app').hidden = false;
  arrancar();
}
$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#err-login').textContent = '';
  const n = $('#in-nombre').value.trim();
  if (!n) return;
  if (!$('#lab-clave').hidden) {
    try { await api('POST', '/api/login', { clave: $('#in-clave').value }); }
    catch (err) { $('#err-login').textContent = err.status === 503 ? MSG_SIN_CONFIG : err.message; return; }
  }
  nombre = n; ls.set('cartel.nombre', n);
  $('#in-clave').value = '';
  iniciar();
});

// ================= Cartel del organizador =================
function pintarTitulo() {
  const t = cartel.titulo || 'Cartel de fotos';
  for (const h of document.querySelectorAll('.titulo-cartel')) h.textContent = t;
  document.title = t;
}
function aplicarCartel(c) {
  if (!c || !(c.ancho > 0) || !(c.alto > 0)) return;
  c.textos = (Array.isArray(c.textos) ? c.textos : []).filter(t => t && isFinite(t.x) && isFinite(t.y)).map(normalizarTexto);
  c.banda = typeof c.banda === 'number' && c.banda >= 0 && c.banda < Math.min(c.ancho, c.alto) / 2 ? c.banda : 0;
  c.fondo = c.fondo && c.fondo.tipo === 'imagen' && c.fondo.archivo ? c.fondo : { tipo: 'color', color: esColor(c.fondo && c.fondo.color) ? c.fondo.color : '#ffffff' };
  cartel = c;
  pintarTitulo();
}
// Carga el fondo y espera las fuentes. Siempre antes de dibujar.
let imgFondo = null, claveFondo = '', fuentesListas = null;
function cargarFuentes() {
  if (!fuentesListas) fuentesListas = Promise.all(Object.values(FUENTES).map(f =>
    document.fonts.load(`${f.peso} 40px "${f.n}"`).catch(() => {}))).then(() => true);
  return fuentesListas;
}
async function prepararCartel() {
  await cargarFuentes();
  const f = cartel.fondo;
  if (f.tipo === 'imagen') {
    const url = '/cartel/' + encodeURIComponent(f.archivo) + '?r=' + cartel.rev;
    if (url !== claveFondo) { imgFondo = await cargarImg(url); claveFondo = url; }
  } else { imgFondo = null; claveFondo = ''; }
}

// ---- Dibujo compartido (escenario, exportación, vista previa y mapa del PDF) ----
// El fondo (color o imagen estirada) va solo en las bandas; el hueco se pinta con `hueco` (o queda transparente).
function dibujarFondo(ctx, W, H, hueco) {
  const f = cartel.fondo, b = cartel.banda * W / cartel.ancho;
  ctx.save();
  if (b > 0) {
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.rect(b, b, W - 2 * b, H - 2 * b);
    ctx.clip('evenodd');
  }
  ctx.fillStyle = f.tipo === 'color' ? f.color : '#ffffff';
  ctx.fillRect(0, 0, W, H);
  if (f.tipo === 'imagen') {
    if (imgFondo) ctx.drawImage(imgFondo, 0, 0, W, H);
    else { ctx.fillStyle = '#dddddd'; ctx.fillRect(0, 0, W, H); }
  }
  ctx.restore();
  if (b > 0 && hueco) { ctx.fillStyle = hueco; ctx.fillRect(b, b, W - 2 * b, H - 2 * b); }
}
const fuenteCss = (t, px) => { const f = FUENTES[t.fuente] || FUENTES.lilita; return `${f.peso} ${px}px "${f.n}"`; };
let ctxMedir = null;
const cacheMedida = new Map();
// Caja del texto en cm (ancho del texto × alto de la línea) y dónde va la línea de base.
function medirTexto(t) {
  const k = t.fuente + '|' + t.texto;
  let m = cacheMedida.get(k);
  if (!m) {
    if (!ctxMedir) ctxMedir = document.createElement('canvas').getContext('2d');
    ctxMedir.font = fuenteCss(t, 100);
    const r = ctxMedir.measureText(t.texto || ' ');
    const asc = r.fontBoundingBoxAscent || 92, desc = r.fontBoundingBoxDescent || 24;
    m = { w: Math.max(r.width, 10) / 100, h: (asc + desc) / 100, base: (asc - (asc + desc) / 2) / 100 };
    if (document.fonts.check(fuenteCss(t, 40))) { cacheMedida.set(k, m); if (cacheMedida.size > 500) cacheMedida.clear(); }
  }
  return { w: m.w * t.tam, h: m.h * t.tam, base: m.base * t.tam };
}
// Texto sin girar, centrado en el origen del ctx. k = px por cm.
function pintarTexto(ctx, t, k) {
  const m = medirTexto(t);
  ctx.font = fuenteCss(t, t.tam * k);
  ctx.fillStyle = t.color;
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(t.texto, 0, m.base * k);
}
function dibujarTexto(ctx, t, k) {
  ctx.save();
  ctx.translate(t.x * k, t.y * k); ctx.rotate(t.rot * Math.PI / 180);
  pintarTexto(ctx, t, k);
  ctx.restore();
}
function dibujarFoto(ctx, it, k, img) {
  ctx.save();
  ctx.translate(it.x * k, it.y * k); ctx.rotate(it.rot * Math.PI / 180);
  const g = geo(it);
  if (it.flip) ctx.scale(-1, 1);
  const dx = -g.iw / 2 * k, dy = -g.ih / 2 * k, dw = g.iw * k, dh = g.ih * k;
  if (img) {
    const nw = img.naturalWidth, nh = img.naturalHeight;
    ctx.drawImage(img, it.crop.l * nw, it.crop.t * nh, g.cw * nw, g.ch * nh, dx, dy, dw, dh);
  } else { ctx.fillStyle = '#ccc'; ctx.fillRect(dx, dy, dw, dh); }
  ctx.restore();
}
// Cartel completo a `ladoPx` de lado mayor: fondo, textos del organizador y tu diseño.
async function dibujarCartel(ladoPx, lista) {
  await prepararCartel();
  const k = ladoPx / Math.max(cartel.ancho, cartel.alto);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(cartel.ancho * k)); c.height = Math.max(1, Math.round(cartel.alto * k));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  dibujarFondo(ctx, c.width, c.height, COLOR_HUECO);
  for (const t of cartel.textos) dibujarTexto(ctx, t, k);
  for (const it of (lista || est.items)) {
    if (esFoto(it)) dibujarFoto(ctx, it, k, await cargarImg(urlFoto(it.src)));
    else dibujarTexto(ctx, it, k);
  }
  c.k = k;
  return c;
}
const cacheImg = new Map();
function cargarImg(url) {
  if (!cacheImg.has(url)) cacheImg.set(url, new Promise(ok => {
    const i = new Image();
    i.onload = async () => { try { await i.decode(); } catch {} ok(i); };
    i.onerror = () => { cacheImg.delete(url); ok(null); };
    i.src = url;
  }));
  return cacheImg.get(url);
}

// ================= App =================
let arrancado = false;
async function arrancar() {
  pintarQuien();
  if (arrancado) { medir(); render(); return; }
  arrancado = true;
  if (yo.admin) {
    try { aplicarCartel(await api('GET', '/api/cartel')); } catch {}
    $('#tab-org').hidden = false;
  }
  est = cargarDiseno();
  if (!est.items.length) est.cartel = medidaActual();
  reiniciarHistoria();
  pintarFuentes();
  medir(); render(); pintarBarraItem(); revisarMedida();
  prepararCartel().then(() => { cacheMedida.clear(); baseClave = ''; rearmarTodo(); });
  cargarFotos(); cargarPropuestas();
  setInterval(() => { if (!document.hidden) { cargarFotos(); cargarPropuestas(); refrescarCartel(); } }, 20000);
  let tr = 0;
  window.addEventListener('resize', () => { cancelAnimationFrame(tr); tr = requestAnimationFrame(() => { medir(); render(); pintarZoom(); }); });
  if (yo.admin) {
    cargarOrganizar();
    if (yo.configurado === false) mostrarVista('org');
  }
}
// El código del organizador se baja solo en la PC del organizador.
let organizarPedido = null;
function cargarOrganizar() {
  if (organizarPedido) return organizarPedido;
  const cargar = (src) => new Promise((ok, mal) => {
    const sc = document.createElement('script'); sc.src = src; sc.onload = ok; sc.onerror = () => mal(new Error(src));
    document.head.appendChild(sc);
  });
  organizarPedido = cargar('/qr.js').then(() => cargar('/organizar.js')).catch(e => { console.error(e); organizarPedido = null; });
  return organizarPedido;
}
// Si el organizador cambió el cartel, se actualiza (no mientras lo está editando él).
async function refrescarCartel() {
  if (modo === 'base' || (window.organizar && organizar.pendiente())) return;
  let c; try { c = await api('GET', '/api/cartel'); } catch { return; }
  if (!c || c.rev === cartel.rev) return;
  aplicarCartel(c); await prepararCartel(); medir(); baseClave = ''; render(); revisarMedida();
}
function pintarQuien() {
  const q = $('#quien'); q.textContent = 'Sos ' + nombre + ' · ';
  const b = document.createElement('button'); b.textContent = 'cambiar nombre';
  b.addEventListener('click', () => mostrarLogin(false));
  q.appendChild(b);
}

let vista = 'armar';
async function mostrarVista(v) {
  if (v === 'org' && !yo.admin) return;
  vista = v;
  $('#vista-armar').hidden = v === 'prop';
  $('#vista-propuestas').hidden = v !== 'prop';
  $('#tab-org').setAttribute('aria-selected', v === 'org');
  $('#tab-armar').setAttribute('aria-selected', v === 'armar');
  $('#tab-prop').setAttribute('aria-selected', v === 'prop');
  if (v === 'prop') { cargarPropuestas(); return; }
  const nuevo = v === 'org' ? 'base' : 'grupo';
  if (nuevo !== modo) {
    sel = null; recorte = false;
    modo = nuevo;
    if (H().act === null) reiniciarHistoria(); else pintarHistoria();
    for (const el of els.values()) el.remove(); els.clear();
    baseClave = '';
  }
  $('#panel-fotos').hidden = modo === 'base';
  $('#panel-org').hidden = modo !== 'base';
  $('#vista-armar').classList.toggle('modo-base', modo === 'base');
  if (modo === 'base') {
    await cargarOrganizar();
    if (window.organizar) await organizar.mostrar();
  }
  medir(); render(); pintarBarraItem(); pintarZoom(); revisarMedida();
}
$('#tab-org').addEventListener('click', () => mostrarVista('org'));
$('#tab-armar').addEventListener('click', () => mostrarVista('armar'));
$('#tab-prop').addEventListener('click', () => mostrarVista('prop'));

// ================= Fotos compartidas =================
async function cargarFotos() {
  try { fotos = await api('GET', '/api/fotos'); pintarFotos(); } catch (e) { if (e.status === 401) iniciar(); }
}
let clavePool = '';
function pintarFotos() {
  const g = $('#grilla-fotos');
  const usadas = new Set(est.items.filter(esFoto).map(i => i.src));
  // Si la lista no cambió, solo se actualizan las marcas (así no se pierde un toque a mitad de camino).
  const clave = fotos.map(f => f.id).join() + '|' + yo.admin;
  if (clave === clavePool && fotos.length) {
    for (const b of g.children) b.classList.toggle('usada', usadas.has(b.dataset.archivo));
    return;
  }
  clavePool = clave;
  g.textContent = '';
  $('#n-fotos').textContent = fotos.length ? `(${fotos.length})` : '';
  if (!fotos.length) { const p = document.createElement('p'); p.className = 'vacio-fotos'; p.textContent = 'Todavía no hay fotos. Subí las primeras con el botón de arriba.'; g.appendChild(p); return; }
  for (const f of fotos) {
    const b = document.createElement('button');
    b.dataset.archivo = f.archivo;
    b.className = 'miniatura' + (usadas.has(f.archivo) ? ' usada' : '');
    b.title = 'Subida por ' + f.nombre;
    const img = document.createElement('img'); img.loading = 'lazy'; img.alt = ''; img.src = urlFoto(f.miniatura || f.archivo);
    const de = document.createElement('span'); de.className = 'de'; de.textContent = f.nombre;
    b.append(img, de);
    b.addEventListener('click', () => ponerFoto(f));
    if (yo.admin) {
      const x = document.createElement('span'); x.className = 'x'; x.textContent = '×'; x.title = 'Borrar del servidor'; x.setAttribute('role', 'button');
      x.addEventListener('click', async (ev) => { ev.stopPropagation(); if (!confirm('¿Borrar esta foto para todos?')) return; try { await api('DELETE', '/api/fotos/' + f.id); cargarFotos(); } catch (e) { alert(e.message); } });
      b.appendChild(x);
    }
    g.appendChild(b);
  }
}
const medidasCache = new Map();
function medidasDe(f) {
  if (f.w > 0 && f.h > 0) return Promise.resolve({ w: f.w, h: f.h });
  if (!medidasCache.has(f.archivo)) medidasCache.set(f.archivo, new Promise(ok => {
    const i = new Image(); i.onload = () => ok({ w: i.naturalWidth || 1, h: i.naturalHeight || 1 }); i.onerror = () => ok({ w: 1, h: 1 }); i.src = urlFoto(f.archivo);
  }));
  return medidasCache.get(f.archivo);
}
// Ancho para que la foto entera (sin recortar) quepa en un rectángulo w×h.
function anchoQueEntra(nw, nh, w, h) { const a = nh / nw; return a > h / w ? h / a : w; }
// Lo que se ve del cartel en pantalla: centro y medidas en cm.
function vistaCm() {
  const r = elWrap.getBoundingClientRect(), e = elEscena.getBoundingClientRect();
  const x0 = Math.max(r.left, e.left), x1 = Math.min(r.right, e.right);
  const y0 = Math.max(r.top, e.top), y1 = Math.min(r.bottom, e.bottom);
  if (x1 <= x0 || y1 <= y0 || !s) return { x: cartel.ancho / 2, y: cartel.alto / 2, w: cartel.ancho, h: cartel.alto };
  return { x: ((x0 + x1) / 2 - e.left) / s, y: ((y0 + y1) / 2 - e.top) / s, w: (x1 - x0) / s, h: (y1 - y0) / s };
}
// Centro de la vista, corrido un poco si ya hay algo justo ahí.
function centroVista() {
  const v = vistaCm(), paso = Math.min(v.w, v.h) * 0.04;
  let x = v.x, y = v.y;
  for (let n = 0; n < 12 && items().some(i => Math.abs(i.x - x) < paso / 2 && Math.abs(i.y - y) < paso / 2); n++) { x += paso; y += paso; }
  return { x, y, v };
}
// Con marco: en la banda más cercana al centro de la vista, del ancho de la banda. Sin marco: al centro de la vista.
function lugarEnBanda(nw, nh) {
  const v = vistaCm(), b = cartel.banda, A = cartel.ancho, L = cartel.alto;
  const dist = { arriba: v.y - b, abajo: L - b - v.y, izq: v.x - b, der: A - b - v.x };
  const lado = Object.keys(dist).reduce((a, k) => (dist[k] < dist[a] ? k : a));
  const horiz = lado === 'arriba' || lado === 'abajo';
  // de través ocupa el 80 % del grosor de la banda
  const w = Math.max(MIN_CM, horiz ? 0.8 * b * nw / nh : 0.8 * b), h = w * nh / nw;
  let x = horiz ? v.x : (lado === 'izq' ? b / 2 : A - b / 2);
  let y = horiz ? (lado === 'arriba' ? b / 2 : L - b / 2) : v.y;
  const paso = Math.max(w, h) * 1.05;
  for (let n = 0; n < 40 && items().some(i => Math.abs(i.x - x) < paso / 2 && Math.abs(i.y - y) < paso / 2); n++) { if (horiz) x += paso; else y += paso; }
  x = clamp(x, w / 2, A - w / 2); y = clamp(y, h / 2, L - h / 2);
  return { x, y, w };
}
async function ponerFoto(f) {
  if (modo !== 'grupo') return;
  const m = await medidasDe(f);
  let lugar;
  if (cartel.banda > 0) lugar = lugarEnBanda(m.w, m.h);
  else { const c = centroVista(); lugar = { x: c.x, y: c.y, w: Math.max(MIN_CM, anchoQueEntra(m.w, m.h, c.v.w * 0.45, c.v.h * 0.45)) }; }
  const it = { id: uid(), tipo: 'foto', src: f.archivo, nw: m.w, nh: m.h, x: lugar.x, y: lugar.y, w: lugar.w, rot: 0,
    crop: { l: 0, t: 0, r: 0, b: 0 }, flip: false };
  est.items.push(it);
  sel = null; seleccionar(it.id);
  render(); guardar(); pintarFotos();
}
function agregarTexto() {
  const c = centroVista();
  const t = normalizarTexto({ id: uid(), tipo: 'texto', texto: 'Tu texto', fuente: 'lilita', color: ultimoColor(), x: c.x, y: c.y, tam: Math.max(1, Math.round(c.v.h / 8)), rot: 0 });
  if (modo === 'base') delete t.tipo;
  items().push(t);
  sel = null; seleccionar(t.id);
  render(); guardar();
  const inp = $('#t-texto'); inp.focus(); inp.select();
}
const ultimoColor = () => { const c = ls.get('cartel.colorTexto'); return esColor(c) ? c : COLOR_TEXTO; };
$('#b-texto').addEventListener('click', agregarTexto);

// Subida: se achican en el navegador antes de subir
$('#subir').addEventListener('change', async (e) => {
  const lista = Array.from(e.target.files || []); e.target.value = '';
  const est2 = $('#estado-subida'); let errores = 0, ultimoError = '';
  for (let i = 0; i < lista.length; i++) {
    est2.textContent = `Subiendo ${i + 1} de ${lista.length}…`;
    try {
      const img = await decodificar(lista[i]);
      const full = reducir(img, 2000, 0.86), mini = reducir(img, 360, 0.75);
      if (img.close) img.close();
      await api('POST', '/api/fotos', { nombre, full: full.url, thumb: mini.url, w: full.w, h: full.h });
    } catch (err) { errores++; ultimoError = err.message; console.error(err); }
  }
  est2.textContent = errores ? `${errores} foto(s) no se pudieron subir (${ultimoError}). Probá con JPG o PNG.` : '';
  cargarFotos();
});
async function decodificar(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {}
  return await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => mal(new Error('formato no soportado')); i.src = URL.createObjectURL(file); });
}
function reducir(img, max, q, tipo) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const k = Math.min(1, max / Math.max(iw, ih));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(iw * k)); c.height = Math.max(1, Math.round(ih * k));
  const ctx = c.getContext('2d');
  if (tipo !== 'image/png') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return { url: c.toDataURL(tipo || 'image/jpeg', q), w: c.width, h: c.height };
}

// ================= Geometría =================
// Foto: w = ancho de la parte visible (cm); el alto sale del recorte y la proporción original.
// Texto: la caja sale de la fuente y el tamaño de letra (tam, cm). x,y = centro; rot alrededor del centro.
function geo(it) {
  const c = it.crop, cw = 1 - c.l - c.r, ch = 1 - c.t - c.b;
  const iw = it.w, FW = iw / cw, FH = FW * it.nh / it.nw, ih = FH * ch;
  return { iw, ih, FW, FH, cw, ch };
}
function caja(it) {
  if (esFoto(it)) { const g = geo(it); return { w: g.iw, h: g.ih }; }
  return medirTexto(it);
}
// Punto (ax, ay) relativo al centro, en coordenadas del cartel.
function puntoMundo(it, ax, ay) {
  const th = it.rot * Math.PI / 180, c = Math.cos(th), sn = Math.sin(th);
  return { x: it.x + ax * c - ay * sn, y: it.y + ax * sn + ay * c };
}

// ================= Cartel en pantalla =================
const elEscena = $('#escena');
const elCapa = $('#capa');
const elSel = $('#sel');
const elBase = $('#base');
const elWrap = $('#lienzo-wrap');
const els = new Map();

// Divisor entre el panel y el cartel (compu): se puede arrastrar; el ancho se recuerda.
(() => {
  const d = $('#divisor'), va = $('#vista-armar');
  const panel = () => (modo === 'base' ? $('#panel-org') : $('#panel-fotos'));
  const aplicar = (w) => { if (w) va.style.setProperty('--ancho-pool', w + 'px'); };
  aplicar(+ls.get('cartel.anchoPool') || 0);
  let x0 = 0, w0 = 0, activo = false;
  d.addEventListener('pointerdown', (e) => { activo = true; x0 = e.clientX; w0 = panel().offsetWidth; d.classList.add('arrastrando'); try { d.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); });
  d.addEventListener('pointermove', (e) => {
    if (!activo) return;
    const w = Math.round(Math.min(Math.max(240, w0 + e.clientX - x0), Math.min(700, window.innerWidth - 420)));
    aplicar(w); medir(); render();
  });
  const fin = () => { if (!activo) return; activo = false; d.classList.remove('arrastrando'); ls.set('cartel.anchoPool', panel().offsetWidth); };
  d.addEventListener('pointerup', fin); d.addEventListener('pointercancel', fin);
  d.addEventListener('dblclick', () => { va.style.removeProperty('--ancho-pool'); ls.set('cartel.anchoPool', ''); medir(); render(); });
})();

// Vista: fitS = escala para ver el cartel entero; vz = zoom de la vista (1 = entero). No afecta lo exportado.
let fitS = 1, vz = 1, panX = 0, panY = 0;
const margen = () => (window.innerWidth <= 860 ? 8 : 18);
function medir() {
  const m = margen(), W = elWrap.clientWidth, A = cartel.ancho, L = cartel.alto;
  if (window.innerWidth <= 860) {
    fitS = Math.max(0.5, Math.min((W - 2 * m) / A, window.innerHeight * 0.5 / L));
    elWrap.style.height = Math.round(L * fitS + 2 * m) + 'px';
  } else {
    elWrap.style.height = '';
    fitS = Math.max(0.5, Math.min((W - 2 * m) / A, (elWrap.clientHeight - 2 * m) / L));
  }
  s = fitS * vz;
}
function posicionarEscena() {
  const m = margen(), W = elWrap.clientWidth, Hh = elWrap.clientHeight, ew = cartel.ancho * s, eh = cartel.alto * s;
  panX = ew + 2 * m <= W ? (W - ew) / 2 : Math.min(m, Math.max(W - ew - m, panX));
  panY = eh + 2 * m <= Hh ? (Hh - eh) / 2 : Math.min(m, Math.max(Hh - eh - m, panY));
  elEscena.style.left = panX + 'px'; elEscena.style.top = panY + 'px';
}
function pintarZoom() {
  $('#b-ajustar').disabled = vz <= 1.001;
  $('#zoom-n').textContent = vz > 1.001 ? Math.round(vz * 100) + '%' : '';
  elWrap.classList.toggle('zoom', vz > 1.001);
}
// Zoom de la vista manteniendo quieto el punto (cx, cy) de la pantalla.
function zoomVista(nuevo, cx, cy, ref) {
  const r = elWrap.getBoundingClientRect();
  const b = ref || { s, panX, panY, cx, cy };
  const ux = (b.cx - r.left - b.panX) / b.s, uy = (b.cy - r.top - b.panY) / b.s;
  vz = Math.min(8, Math.max(1, nuevo));
  s = fitS * vz;
  panX = cx - r.left - ux * s; panY = cy - r.top - uy * s;
  render(); pintarZoom();
}
function ajustarVista() { vz = 1; s = fitS; render(); pintarZoom(); }
$('#b-ajustar').addEventListener('click', ajustarVista);
$('#b-deshacer').addEventListener('click', deshacer);
$('#b-rehacer').addEventListener('click', rehacer);
const px = (cm) => cm * s + 'px';
const dpr = () => Math.min(2, window.devicePixelRatio || 1);

// Canvas de abajo: fondo (y en tu diseño, también los textos del organizador).
let baseClave = '', baseRaf = 0;
function pintarBase() {
  const r = dpr();
  let w = cartel.ancho * s * r, h = cartel.alto * s * r;
  const k = Math.min(1, MAX_CANVAS / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
  const clave = [modo, cartel.rev, cartel.ancho, cartel.alto, cartel.banda, w, h, claveFondo, modo === 'grupo' ? JSON.stringify(cartel.textos) : ''].join('|');
  if (clave === baseClave) return;
  cancelAnimationFrame(baseRaf);
  baseRaf = requestAnimationFrame(() => {
    baseClave = clave;
    elBase.width = w; elBase.height = h;
    const ctx = elBase.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    dibujarFondo(ctx, w, h, null);
    if (cartel.banda > 0) { // borde del hueco, apenas marcado
      const b = cartel.banda * w / cartel.ancho, r = dpr();
      ctx.save(); ctx.setLineDash([6 * r, 5 * r]); ctx.lineWidth = 1.5 * r; ctx.strokeStyle = 'rgba(255,255,255,.75)';
      ctx.strokeRect(b, b, w - 2 * b, h - 2 * b); ctx.restore();
    }
    if (modo === 'grupo') { const kk = w / cartel.ancho; for (const t of cartel.textos) dibujarTexto(ctx, t, kk); }
  });
}
function crearEl(it) {
  const el = document.createElement('div');
  el.dataset.id = it.id;
  if (esFoto(it)) {
    el.className = 'item item-foto';
    const cont = document.createElement('div'); cont.className = 'cont';
    const fant = document.createElement('img'); fant.className = 'fantasma'; fant.alt = ''; fant.draggable = false;
    const ven = document.createElement('div'); ven.className = 'ventana';
    const img = document.createElement('img'); img.alt = ''; img.draggable = false;
    fant.src = img.src = urlFoto(it.src);
    ven.appendChild(img); cont.append(fant, ven); el.appendChild(cont);
    el._src = it.src;
  } else {
    el.className = 'item item-texto';
    el.appendChild(document.createElement('canvas'));
    el._src = '';
  }
  return el;
}
function actualizarEl(el, it) {
  if (el._src !== (esFoto(it) ? it.src : '')) return false;
  const b = caja(it);
  el.style.width = px(b.w); el.style.height = px(b.h);
  el.style.left = px(it.x - b.w / 2); el.style.top = px(it.y - b.h / 2);
  el.style.transform = `rotate(${it.rot}deg)`;
  if (esFoto(it)) {
    const g = geo(it);
    el.classList.toggle('recortando', recorte && sel === it.id);
    const cont = el.firstChild;
    cont.style.transform = it.flip ? 'scaleX(-1)' : '';
    const L = px(-it.crop.l * g.FW), T = px(-it.crop.t * g.FH), W = px(g.FW), Hh = px(g.FH);
    for (const im of cont.querySelectorAll('img')) { im.style.left = L; im.style.top = T; im.style.width = W; im.style.height = Hh; }
  } else {
    // El texto se dibuja con la misma función que la exportación, con un margen para letras que se salen.
    const cv = el.firstChild, pad = it.tam * 0.35;
    let k = s * dpr();
    k = Math.min(k, MAX_CANVAS / (b.w + 2 * pad), MAX_CANVAS / (b.h + 2 * pad));
    const W = Math.max(1, Math.round((b.w + 2 * pad) * k)), Hh = Math.max(1, Math.round((b.h + 2 * pad) * k));
    cv.style.left = px(-pad); cv.style.top = px(-pad);
    cv.style.width = px(b.w + 2 * pad); cv.style.height = px(b.h + 2 * pad);
    const clave = [it.texto, it.fuente, it.color, it.tam, W, Hh].join('|');
    if (cv._clave !== clave) {
      cv._clave = clave; cv.width = W; cv.height = Hh;
      const ctx = cv.getContext('2d');
      ctx.translate(W / 2, Hh / 2);
      pintarTexto(ctx, it, k);
    }
  }
  return true;
}
function render() {
  if (!est) return;
  elEscena.style.width = px(cartel.ancho); elEscena.style.height = px(cartel.alto);
  posicionarEscena();
  pintarBase();
  const vivos = new Set();
  items().forEach((it, i) => {
    vivos.add(it.id);
    let el = els.get(it.id);
    if (!el || !actualizarEl(el, it)) {
      if (el) el.remove();
      el = crearEl(it); els.set(it.id, el); actualizarEl(el, it);
    }
    if (el.parentNode !== elCapa) elCapa.appendChild(el);
    el.style.zIndex = i + 1;
  });
  for (const [id, el] of els) if (!vivos.has(id)) { el.remove(); els.delete(id); }
  dibujarSeleccion();
}
function rearmarTodo() {
  for (const el of els.values()) el.remove(); els.clear();
  baseClave = '';
  medir(); render(); pintarBarraItem(); pintarHistoria(); revisarMedida();
  if (modo === 'grupo') pintarFotos();
}
function dibujarSeleccion() {
  const it = sel && item(sel);
  if (!it) { elSel.hidden = true; return; }
  elSel.hidden = false;
  const b = caja(it);
  elSel.classList.toggle('recorte', recorte);
  elSel.style.left = px(it.x - b.w / 2); elSel.style.top = px(it.y - b.h / 2);
  elSel.style.width = px(b.w); elSel.style.height = px(b.h);
  elSel.style.transform = `rotate(${it.rot}deg)`;
  // Si la manija de girar queda fuera de la vista (foto pegada al borde de arriba), va abajo.
  elSel.classList.remove('rot-abajo');
  const rs = elSel.getBoundingClientRect(), rw = elWrap.getBoundingClientRect();
  if (rs.top - 44 < rw.top && rs.bottom + 44 < rw.bottom) elSel.classList.add('rot-abajo');
}
function seleccionar(id) {
  if (id === sel) return;
  const antes = sel && item(sel);
  sel = id;
  if (recorte) { recorte = false; if (antes) refrescarUno(antes); }
  dibujarSeleccion(); pintarBarraItem();
}
function pintarFuentes() {
  const f = $('#t-fuente'); if (f.options.length) return;
  for (const [id, x] of Object.entries(FUENTES)) {
    const o = document.createElement('option'); o.value = id; o.textContent = x.n;
    o.style.fontFamily = `"${x.n}"`; o.style.fontWeight = x.peso;
    f.appendChild(o);
  }
}
function pintarBarraItem() {
  const it = sel && item(sel);
  const enRecorte = !!it && recorte;
  const vacio = $('#item-vacio');
  vacio.hidden = !!it;
  vacio.textContent = modo === 'base'
    ? 'Sumá textos con "T Texto". Tocá un texto para moverlo, girarlo o cambiarle el tamaño.'
    : 'Tocá una foto de la lista para ponerla en el cartel, o sumá un texto. Tocá algo del cartel para moverlo, girarlo o achicarlo. Rueda o pellizco: acercar.';
  $('#g-recorte').hidden = !enRecorte;
  $('#g-comun').hidden = !it || enRecorte;
  $('#g-foto').hidden = !it || enRecorte || !esFoto(it);
  $('#g-texto').hidden = !it || esFoto(it);
  if (it && esFoto(it)) $('[data-acc="espejo"]').classList.toggle('activo', it.flip);
  if (it && !esFoto(it)) {
    const inp = $('#t-texto');
    if (document.activeElement !== inp) inp.value = it.texto;
    $('#t-fuente').value = it.fuente; $('#t-fuente').style.fontFamily = `"${FUENTES[it.fuente].n}"`;
    $('#t-color').value = it.color;
  }
}
function refrescarUno(it) { const el = els.get(it.id); if (el) actualizarEl(el, it); dibujarSeleccion(); }
function entrarRecorte(on) {
  const it = sel && item(sel);
  recorte = !!on && esFoto(it);
  if (it) refrescarUno(it); else dibujarSeleccion();
  pintarBarraItem();
}

// ---- Barra de texto ----
function cambiarTexto(campo, valor, final) {
  const it = sel && item(sel); if (!it || esFoto(it)) return;
  it[campo] = valor;
  if (campo === 'color') ls.set('cartel.colorTexto', valor);
  refrescarUno(it);
  if (campo === 'fuente') $('#t-fuente').style.fontFamily = `"${FUENTES[valor].n}"`;
  if (final) guardar();
  else if (modo === 'grupo') guardarLocal();
}
$('#t-texto').addEventListener('input', (e) => cambiarTexto('texto', e.target.value.slice(0, 200), false));
$('#t-texto').addEventListener('change', (e) => cambiarTexto('texto', e.target.value.slice(0, 200), true));
$('#t-texto').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); });
$('#t-fuente').addEventListener('change', (e) => { if (FUENTES[e.target.value]) cambiarTexto('fuente', e.target.value, true); });
$('#t-color').addEventListener('input', (e) => cambiarTexto('color', e.target.value, false));
$('#t-color').addEventListener('change', (e) => cambiarTexto('color', e.target.value, true));

// ---- Gestos: mover, escalar, girar, recortar, pellizcar ----
const punteros = new Map();
let gesto = null;
function aCm(e) { const r = elEscena.getBoundingClientRect(); return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s }; }
function iniciarGesto(it, tipo, p) {
  const g = { tipo, p0: p, x0: it.x, y0: it.y, w0: it.w, tam0: it.tam, rot0: it.rot,
    ang0: Math.atan2(p.y - it.y, p.x - it.x), d0: Math.max(0.3, Math.hypot(p.x - it.x, p.y - it.y)) };
  if (tipo[0] === 'c' && tipo.length === 2 && esFoto(it)) {
    const G = geo(it);
    g.crop0 = { ...it.crop }; g.FW = G.FW; g.FH = G.FH;
    const anc = { cl: [G.iw / 2, 0], cr: [-G.iw / 2, 0], ct: [0, G.ih / 2], cb: [0, -G.ih / 2] }[tipo];
    g.anc = anc.map(v => Math.sign(v)); g.P = puntoMundo(it, anc[0], anc[1]);
  }
  return g;
}
function iniciarPinza() {
  const it = item(sel); if (!it) return;
  const [a, b] = Array.from(punteros.values());
  gesto = { tipo: 'pinza', x0: it.x, y0: it.y, w0: it.w, tam0: it.tam, rot0: it.rot,
    m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, D0: Math.max(0.3, Math.hypot(b.x - a.x, b.y - a.y)), A0: Math.atan2(b.y - a.y, b.x - a.x) };
}
const conPantalla = (e) => ({ ...aCm(e), cx: e.clientX, cy: e.clientY });
function iniciarPinzaVista() {
  const [a, b] = Array.from(punteros.values());
  gesto = { tipo: 'vpinza', D0: Math.max(10, Math.hypot(b.cx - a.cx, b.cy - a.cy)), vz0: vz,
    ref: { s, panX, panY, cx: (a.cx + b.cx) / 2, cy: (a.cy + b.cy) / 2 } };
}
const gestoPaneo = (p) => ({ tipo: 'pan', cx0: p.cx, cy0: p.cy, px0: panX, py0: panY });
let ultimoToque = { id: null, t: 0 };
elWrap.addEventListener('pointerdown', (e) => {
  if (e.button > 0) return;
  if (document.activeElement && document.activeElement.blur && document.activeElement !== document.body) document.activeElement.blur();
  punteros.set(e.pointerId, conPantalla(e));
  try { elWrap.setPointerCapture(e.pointerId); } catch {}
  e.preventDefault();
  if (punteros.size === 2) {
    if (sel && !recorte && gesto && gesto.tipo !== 'pan') iniciarPinza(); // pellizco sobre lo elegido
    else iniciarPinzaVista();                                             // pellizco en lugar vacío: zoom de la vista
    return;
  }
  if (punteros.size > 1) return;
  const h = e.target.closest('[data-h]');
  const itEl = e.target.closest('.item');
  if (h && sel && h.dataset.h === 'del') { gesto = null; punteros.delete(e.pointerId); accion('quitar'); return; }
  if (h && sel) gesto = iniciarGesto(item(sel), h.dataset.h, aCm(e));
  else if (itEl) {
    const id = itEl.dataset.id, ahora = Date.now();
    const doble = ultimoToque.id === id && ahora - ultimoToque.t < 380;
    ultimoToque = { id, t: doble ? 0 : ahora };
    if (doble) { dobleToque(id); gesto = null; return; }
    if (recorte && id === sel) { gesto = null; return; } // en recorte, la foto no se mueve
    seleccionar(id); gesto = iniciarGesto(item(sel), 'mover', aCm(e));
  }
  else {
    const ahora = Date.now(), doble = ultimoToque.id === '' && ahora - ultimoToque.t < 380;
    ultimoToque = { id: '', t: doble ? 0 : ahora };
    seleccionar(null);
    if (doble) { ajustarVista(); gesto = null; return; }
    gesto = gestoPaneo(punteros.get(e.pointerId));
  }
});
function imanAngulo(r) {
  const cerca = Math.round(r / 90) * 90;
  return Math.abs(r - cerca) < 4 ? cerca : r;
}
elWrap.addEventListener('pointermove', (e) => {
  if (!punteros.has(e.pointerId)) return;
  const p = conPantalla(e); punteros.set(e.pointerId, p);
  const g = gesto;
  if (g && g.tipo === 'pan') {
    panX = g.px0 + (p.cx - g.cx0); panY = g.py0 + (p.cy - g.cy0); posicionarEscena(); return;
  }
  if (g && g.tipo === 'vpinza') {
    if (punteros.size < 2) return;
    const [a, b] = Array.from(punteros.values());
    zoomVista(g.vz0 * Math.hypot(b.cx - a.cx, b.cy - a.cy) / g.D0, (a.cx + b.cx) / 2, (a.cy + b.cy) / 2, g.ref);
    return;
  }
  const it = sel && item(sel);
  if (!g || !it) return;
  if (g.tipo === 'pinza') {
    if (punteros.size < 2) return;
    const [a, b] = Array.from(punteros.values());
    const f = Math.hypot(b.x - a.x, b.y - a.y) / g.D0;
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    escalar(it, g, f);
    it.x = g.x0 + (m.x - g.m0.x); it.y = g.y0 + (m.y - g.m0.y);
    it.rot = imanAngulo(g.rot0 + (Math.atan2(b.y - a.y, b.x - a.x) - g.A0) * 180 / Math.PI);
  } else if (g.tipo === 'mover') {
    it.x = g.x0 + (p.x - g.p0.x); it.y = g.y0 + (p.y - g.p0.y);
  } else if (g.tipo === 'esq') {
    escalar(it, g, Math.hypot(p.x - g.x0, p.y - g.y0) / g.d0);
  } else if (g.tipo === 'rot') {
    it.rot = imanAngulo(g.rot0 + (Math.atan2(p.y - g.y0, p.x - g.x0) - g.ang0) * 180 / Math.PI);
  } else if (g.crop0) {
    recortarCon(it, g, p);
  }
  refrescarUno(it);
});
function recortarCon(it, g, p) {
  const th = it.rot * Math.PI / 180, c = Math.cos(th), sn = Math.sin(th);
  const dx = p.x - g.p0.x, dy = p.y - g.p0.y;
  const dxL = dx * c + dy * sn, dyL = -dx * sn + dy * c;
  const cr = { ...g.crop0 };
  // lado de la imagen original que corresponde al borde que se ve (con espejo, izquierda y derecha se invierten)
  let lado, delta;
  if (g.tipo === 'cl') { lado = it.flip ? 'r' : 'l'; delta = dxL / g.FW; }
  else if (g.tipo === 'cr') { lado = it.flip ? 'l' : 'r'; delta = -dxL / g.FW; }
  else if (g.tipo === 'ct') { lado = 't'; delta = dyL / g.FH; }
  else { lado = 'b'; delta = -dyL / g.FH; }
  const opuesto = { l: 'r', r: 'l', t: 'b', b: 't' }[lado];
  const max = 1 - cr[opuesto] - MIN_FRAC;
  let frac = Math.min(max, Math.max(0, g.crop0[lado] + delta));
  if (frac < 0.012) frac = 0;                                   // imán: sin recorte
  const mitad = 1 - cr[opuesto] - 0.5;                          // imán: queda justo la mitad
  if (mitad > 0 && Math.abs(frac - mitad) < 0.012) frac = mitad;
  cr[lado] = frac;
  it.crop = cr;
  it.w = g.FW * (1 - cr.l - cr.r);
  // que el borde opuesto quede quieto
  const G = geo(it);
  const Q = puntoMundo(it, g.anc[0] * G.iw / 2, g.anc[1] * G.ih / 2);
  it.x += g.P.x - Q.x; it.y += g.P.y - Q.y;
}
function escalar(it, g, f) {
  if (!esFoto(it)) { it.tam = clamp(g.tam0 * f, MIN_TAM, MAX_TAM); return; }
  const G = geo({ ...it, w: g.w0 });
  it.w = g.w0 * Math.max(f, MIN_CM / Math.min(G.iw, G.ih));
}
function soltar(e) {
  if (!punteros.has(e.pointerId)) return;
  punteros.delete(e.pointerId);
  if (gesto && gesto.tipo === 'pinza' && punteros.size === 1) {
    const it = item(sel); const p = Array.from(punteros.values())[0];
    if (it) gesto = iniciarGesto(it, 'mover', aCm({ clientX: p.cx, clientY: p.cy }));
  } else if (gesto && gesto.tipo === 'vpinza' && punteros.size === 1) {
    gesto = gestoPaneo(Array.from(punteros.values())[0]);
  } else if (punteros.size === 0) {
    if (gesto && gesto.tipo !== 'pan' && gesto.tipo !== 'vpinza') guardar();
    gesto = null;
  }
}
elWrap.addEventListener('pointerup', soltar);
elWrap.addEventListener('pointercancel', soltar);
// Doble toque: en una foto, recortar; en un texto, escribir.
function dobleToque(id) {
  const it = item(id); if (!it) return;
  seleccionar(id);
  if (esFoto(it)) entrarRecorte(!recorte);
  else { const inp = $('#t-texto'); inp.focus(); inp.select(); }
}
// Rueda del mouse = zoom de la vista hacia el cursor (nunca cambia el tamaño de lo que hay en el cartel).
elWrap.addEventListener('wheel', (e) => {
  e.preventDefault();
  const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
  zoomVista(vz * Math.exp(-d * 0.0015), e.clientX, e.clientY);
}, { passive: false });
document.addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('input, select, textarea, [contenteditable]')) return;
  if (!$('#modal').hidden) { if (e.key === 'Escape') cerrarModal(); return; }
  if (!$('#modal-pdf').hidden) { if (e.key === 'Escape') $('#modal-pdf').hidden = true; return; }
  if ($('#vista-armar').hidden || $('#app').hidden) return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && (k === 'z' || k === 'y')) {
    e.preventDefault();
    if (k === 'y' || e.shiftKey) rehacer(); else deshacer();
    return;
  }
  if (!sel) return;
  if (e.key === 'Escape') { if (recorte) entrarRecorte(false); else seleccionar(null); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); accion('quitar'); }
  else if (e.key === 'Enter' && recorte) entrarRecorte(false);
});

// ---- Barra de elemento ----
function accion(a) {
  const it = sel && item(sel); if (!it) return;
  const lista = items(), i = lista.indexOf(it);
  if (a === 'frente') { lista.splice(i, 1); lista.push(it); }
  else if (a === 'fondo') { lista.splice(i, 1); lista.unshift(it); }
  else if (a === 'duplicar') {
    const c = JSON.parse(JSON.stringify(it)); c.id = uid(); c.x += 2; c.y += 2;
    lista.splice(i + 1, 0, c); seleccionar(c.id);
  }
  else if (a === 'espejo') { if (esFoto(it)) it.flip = !it.flip; }
  else if (a === 'recortar') { entrarRecorte(true); return; }
  else if (a === 'recortar-fin') { entrarRecorte(false); guardar(); return; }
  else if (a === 'sin-recorte') {
    const c = puntoMundo(it, 0, 0);
    it.crop = { l: 0, t: 0, r: 0, b: 0 }; it.w = geo(it).FW;
    it.x = c.x; it.y = c.y;
  }
  else if (a === 'quitar') { lista.splice(i, 1); seleccionar(null); if (modo === 'grupo') pintarFotos(); }
  render(); pintarBarraItem(); guardar();
}
$('#barra-item').addEventListener('click', (e) => { const b = e.target.closest('[data-acc]'); if (b) accion(b.dataset.acc); });
$('#b-nuevo').addEventListener('click', () => {
  if (!est.items.length) return;
  if (!confirm('¿Sacar todo lo que pusiste en el cartel? (Si lo publicaste, sigue en Propuestas.)')) return;
  est = nuevoDiseno(); sel = null; recorte = false; pintarBarraItem(); render(); guardar(); pintarFotos(); revisarMedida();
});

// ================= Cambio de medida =================
// Cada diseño guarda la medida con la que se hizo. Si el organizador la cambió, se pregunta (nunca se toca solo).
function revisarMedida() {
  const b = $('#aviso-medida');
  if (modo !== 'grupo' || !est) { b.hidden = true; return; }
  const m = est.cartel, a = medidaActual();
  if (mismaMedida(m, a)) { b.hidden = true; return; }
  if (!est.items.length) { est.cartel = a; guardarLocal(); b.hidden = true; return; }
  $('#aviso-medida-txt').textContent = `Tu diseño es de un cartel de ${descMedida(m)} y ahora el cartel es de ${descMedida(a)}.`;
  b.hidden = false;
}
function ajustarMedida() {
  const m = est.cartel, a = medidaActual();
  const kx = a.ancho / m.ancho, ky = a.alto / m.alto, k = Math.min(kx, ky);
  for (const it of est.items) {
    it.x *= kx; it.y *= ky;
    if (esFoto(it)) it.w = Math.max(MIN_CM, it.w * k); else it.tam = clamp(it.tam * k, MIN_TAM, MAX_TAM);
  }
  est.cartel = a;
  guardar(); rearmarTodo();
  aviso('Listo. Si no te gusta, tocá Deshacer.', 3500);
}
$('#b-medida-ajustar').addEventListener('click', ajustarMedida);
$('#b-medida-dejar').addEventListener('click', () => { est.cartel = medidaActual(); guardar(); revisarMedida(); });

// ================= Exportar y publicar =================
const aBlob = (c, tipo, q) => new Promise((ok, mal) => c.toBlob(b => b ? ok(b) : mal(new Error('no se pudo generar la imagen')), tipo, q));
let lienzoActual = null, blobActual = null, urlActual = null, pngActual = null;
const hayPortapapeles = () => !!(window.isSecureContext && navigator.clipboard && navigator.clipboard.write && window.ClipboardItem);
const nombreArchivo = 'cartel.jpg';

$('#b-exportar').addEventListener('click', async () => {
  const b = $('#b-exportar'); b.disabled = true; b.textContent = 'Guardando…';
  try {
    seleccionar(null);
    lienzoActual = await dibujarCartel(2400);
    blobActual = await aBlob(lienzoActual, 'image/jpeg', 0.9);
    pngActual = null; // el PNG se genera al copiar (o antes, en segundo plano)
    if (urlActual) URL.revokeObjectURL(urlActual);
    urlActual = URL.createObjectURL(blobActual);
    $('#modal-img').src = urlActual;
    $('#m-descargar').href = urlActual;
    $('#m-descargar').download = nombreArchivo;
    const archivo = new File([blobActual], nombreArchivo, { type: 'image/jpeg' });
    let puedeCompartir = false; try { puedeCompartir = !!(navigator.canShare && navigator.canShare({ files: [archivo] })); } catch {}
    $('#m-compartir').hidden = !puedeCompartir;
    $('#m-copiar').hidden = !hayPortapapeles();
    estadoModal('Guardando en Propuestas…');
    $('#modal').hidden = false;
    if (hayPortapapeles()) setTimeout(() => { if (lienzoActual) pngPromesa(); }, 50);
    publicar(lienzoActual); // en segundo plano; el estado se ve abajo de la imagen
  } catch (e) { alert('No se pudo armar la imagen: ' + e.message); }
  b.disabled = false; b.textContent = 'Publicar';
  const sp = document.createElement('span'); sp.className = 'txt-largo'; sp.textContent = ' y guardar'; b.appendChild(sp);
});
// Publica (o actualiza, si ya es tuya) la propuesta con una vista previa de 1400 px.
let publicando = null;
async function publicar(grande) {
  if (publicando) await publicando.catch(() => {});
  publicando = (async () => {
    const k = 1400 / Math.max(grande.width, grande.height);
    const c = document.createElement('canvas'); c.width = Math.round(grande.width * k); c.height = Math.round(grande.height * k);
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(grande, 0, 0, c.width, c.height);
    const preview = c.toDataURL('image/jpeg', 0.85);
    const diseno = { v: 4, cartel: medidaActual(), items: est.items };
    const r = await api('POST', '/api/propuestas', { id: est.id, llave, nombre, diseno, preview });
    est.id = r.id; est.cartel = diseno.cartel; guardarLocal(); revisarMedida();
    return r;
  })();
  try {
    const r = await publicando;
    estadoModal(r.v > 1 ? 'Guardado en Propuestas (actualizado).' : 'Guardado en Propuestas.');
    cargarPropuestas();
  } catch (e) { estadoModal('No se pudo guardar en Propuestas: ' + e.message, true); }
  finally { publicando = null; }
}
function pngPromesa() {
  if (!pngActual) { pngActual = aBlob(lienzoActual, 'image/png'); pngActual.catch(() => { pngActual = null; }); }
  return pngActual;
}
function estadoModal(t, mal) { const p = $('#modal-estado'); p.textContent = t; p.classList.toggle('mal', !!mal); }
function cerrarModal() { $('#modal').hidden = true; }
$('#m-cerrar').addEventListener('click', cerrarModal);
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') cerrarModal(); });
$('#m-copiar').addEventListener('click', () => {
  // El ClipboardItem se crea en el mismo toque, con una promesa del PNG (así funciona en Safari).
  let p;
  try {
    const ci = new ClipboardItem({ 'image/png': pngPromesa() });
    p = navigator.clipboard.write([ci]);
  } catch (e) { p = Promise.reject(e); }
  estadoModal('Copiando…');
  p.then(() => estadoModal('Listo, imagen copiada. Pegala en WhatsApp o donde quieras.'))
   .catch((e) => {
     console.warn('copiar', e);
     estadoModal('No se pudo copiar la imagen en este navegador. Mantené apretada la imagen de arriba para copiarla o guardarla, o usá Descargar.', true);
   });
});
$('#m-compartir').addEventListener('click', async () => {
  try { await navigator.share({ files: [new File([blobActual], nombreArchivo, { type: 'image/jpeg' })], title: cartel.titulo || 'Mi cartel' }); }
  catch (e) { if (e.name !== 'AbortError') estadoModal('No se pudo compartir. Probá con Descargar.', true); }
});

// ================= Propuestas =================
function haceCuanto(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'recién'; if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60); if (h < 24) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
}
const etiqueta = (t, extra) => { const e = document.createElement('span'); e.className = 'etiqueta' + (extra ? ' ' + extra : ''); e.textContent = t; return e; };
async function cargarPropuestas() {
  let lista;
  try { lista = await api('GET', '/api/propuestas'); } catch { return; }
  $('#n-prop').textContent = lista.length ? `(${lista.length})` : '';
  if ($('#vista-propuestas').hidden) return;
  const g = $('#grilla-prop'); g.textContent = '';
  if (!lista.length) { const p = document.createElement('p'); p.className = 'vacio-prop'; p.textContent = 'Todavía nadie publicó. Armá la tuya en "Armar" y tocá "Publicar y guardar".'; g.appendChild(p); return; }
  for (const x of lista) {
    const med = x.medida && x.medida.ancho > 0 && x.medida.alto > 0 ? x.medida : medidaActual();
    const anterior = !mismaMedida(med, cartel);
    const card = document.createElement('article'); card.className = 'prop';
    const url = '/propuestas/' + encodeURIComponent(x.archivo) + '?v=' + x.v;
    const a = document.createElement('a'); a.className = 'img'; a.href = url; a.target = '_blank'; a.rel = 'noopener';
    a.style.setProperty('--prop-ar', `${med.ancho} / ${med.alto}`);
    const img = document.createElement('img'); img.loading = 'lazy'; img.alt = 'Cartel de ' + x.nombre; img.src = url; a.appendChild(img);
    const info = document.createElement('div'); info.className = 'info';
    const n = document.createElement('b'); n.textContent = x.nombre;
    const t = document.createElement('span'); t.textContent = haceCuanto(x.ts);
    info.append(n);
    if (x.mia) info.append(etiqueta('tuya'));
    if (anterior) { const e = etiqueta('cartel anterior', 'anterior'); e.title = `Hecha para un cartel de ${descMedida(med)}`; info.append(e); }
    info.append(t);
    const acc = document.createElement('div'); acc.className = 'acciones';
    const base = document.createElement('button'); base.className = 'btn'; base.textContent = x.mia ? 'Seguir editando' : 'Usar como base';
    base.addEventListener('click', () => usarComoBase(x));
    acc.append(base);
    if (x.mia || yo.admin) {
      const del = document.createElement('button'); del.className = 'btn peligro'; del.textContent = 'Borrar';
      del.addEventListener('click', async () => { if (!confirm('¿Borrar esta propuesta?')) return; try { await api('DELETE', '/api/propuestas/' + x.id); if (est.id === x.id) { est.id = null; guardarLocal(); } cargarPropuestas(); } catch (e) { alert(e.message); } });
      acc.append(del);
    }
    card.append(a, info, acc); g.appendChild(card);
  }
}
async function usarComoBase(x) {
  if (!confirm(x.mia ? '¿Abrir esta propuesta para seguir editándola? Reemplaza lo que tenés en pantalla.' : `¿Copiar el cartel de ${x.nombre} para armar el tuyo? Reemplaza lo que tenés en pantalla.`)) return;
  try {
    const r = await fetch('/propuestas/' + encodeURIComponent(x.id + '.json'), { cache: 'no-store' });
    if (!r.ok) throw new Error('no se encontró');
    const d = await r.json();
    if (!disenoValido(d)) throw new Error('es de una versión anterior y no se puede editar acá');
    est = normalizar({ ...d, v: 4, id: x.mia ? x.id : null });
    sel = null; recorte = false;
    await mostrarVista('armar');
    reiniciarHistoria(); guardarLocal(); rearmarTodo();
  } catch (e) { alert('No se pudo abrir: ' + e.message); }
}

// imprimir.js se carga después (defer): se arranca cuando está todo.
document.addEventListener('DOMContentLoaded', iniciar);
