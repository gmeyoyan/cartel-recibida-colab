// Cartel de fotos: servidor local, sin dependencias (Node 18 o más nuevo).
// Uso:  node server.js [--puerto 8080] [--datos ./datos]
// Todo lo demás (medidas, fondo, textos, clave, link) se configura en http://localhost:<puerto>.
// Fotos, propuestas y ajustes quedan en la carpeta de datos. Las fotos que copies a mano
// en <datos>/fotos aparecen solas en la galería.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { crearTunel } = require('./tunel');

// ---- Opciones de línea de comandos ----
const USO = 'Uso: node server.js [--puerto 8080] [--datos carpeta]';
const opciones = { puerto: '8080', datos: path.join(__dirname, 'datos') };
{
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    const m = /^--(puerto|datos)(?:=(.*))?$/.exec(a[i]);
    if (!m) { console.log(USO); process.exit(a[i] === '--help' || a[i] === '-h' ? 0 : 1); }
    const v = m[2] !== undefined ? m[2] : a[++i];
    if (!v) { console.log(USO); process.exit(1); }
    opciones[m[1]] = v;
  }
}
const PUERTO = Number(opciones.puerto);
if (!Number.isInteger(PUERTO) || PUERTO < 1 || PUERTO > 65535) { console.log(`Puerto inválido: ${opciones.puerto}\n${USO}`); process.exit(1); }

// ---- Límites ----
const MAX_FOTOS = 400;
const MAX_PROPUESTAS = 300;
const MAX_BYTES = 1536 * 1024 * 1024;
const FOTOS_HORA = 120;              // subidas por hora por IP
const PROP_HORA = 60;
const LOGIN_IP = 8;                  // intentos fallidos por 15 min
const LOGIN_GLOBAL = 100;
const VENTANA_LOGIN = 15 * 60e3;
const HORA = 60 * 60e3;
const MAX_CUERPO = 30e6;
const MAX_SVG = 5e6;
const MAX_SUBIDAS_SIMULTANEAS = 8;

// ---- Carpetas ----
const PUBLIC = path.join(__dirname, 'public');
const DATOS = path.resolve(opciones.datos);
const DIR_FOTOS = path.join(DATOS, 'fotos');
const DIR_PROP = path.join(DATOS, 'propuestas');
const DIR_FONDOS = path.join(DATOS, 'fondos');
const META_FOTOS = path.join(DATOS, 'fotos.json');
const META_PROP = path.join(DATOS, 'propuestas.json');
const ARCH_CARTEL = path.join(DATOS, 'cartel.json');
const ARCH_AJUSTES = path.join(DATOS, 'ajustes.json');
for (const d of [DATOS, DIR_FOTOS, DIR_PROP, DIR_FONDOS]) fs.mkdirSync(d, { recursive: true });

function leerJSON(f, def) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } }
function guardarJSON(f, v) { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(v, null, 1)); fs.renameSync(t, f); }

const SECRETO = (() => {
  const f = path.join(DATOS, '.secreto');
  try { const s = fs.readFileSync(f, 'utf8').trim(); if (s.length >= 32) return s; } catch {}
  const s = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(f, s); return s;
})();
const hmac = (s) => crypto.createHmac('sha256', SECRETO).update(s).digest();
const hashLlave = (l) => crypto.createHmac('sha256', SECRETO).update('llave:' + l).digest('hex');
const iguales = (a, b) => crypto.timingSafeEqual(
  crypto.createHash('sha256').update(String(a)).digest(),
  crypto.createHash('sha256').update(String(b)).digest());

// ---- Ajustes (solo admin): clave del grupo (obligatoria, sin valor por defecto) y horas del link ----
const ajustes = { clave: '', horas: 48 }; // el link se cierra solo a las 48 h por defecto
{
  const a = leerJSON(ARCH_AJUSTES, {});
  if (typeof a.clave === 'string' && claveValida(a.clave)) ajustes.clave = a.clave;
  if (horasValidas(a.horas)) ajustes.horas = a.horas;
}
function claveValida(c) { return typeof c === 'string' && c.length >= 4 && c.length <= 64 && !/[\u0000-\u001f\u007f]/.test(c); }
function horasValidas(h) { return typeof h === 'number' && Number.isFinite(h) && h >= 1 && h <= 720; }

// Sesión: "<vence>.<firma>", firmada con el secreto y la clave (si cambia la clave, se invalidan).
const DURACION_SESION = 24 * HORA;
const firmaSesion = (vence) => hmac('sesion:' + vence + ':' + ajustes.clave).toString('hex');
const nuevaSesion = () => { const v = Date.now() + DURACION_SESION; return v + '.' + firmaSesion(v); };
function sesionValida(t) {
  const m = /^(\d{10,16})\.([a-f0-9]{64})$/.exec(t || '');
  if (!m || +m[1] < Date.now() || !ajustes.clave) return false;
  return crypto.timingSafeEqual(Buffer.from(m[2], 'hex'), Buffer.from(firmaSesion(m[1]), 'hex'));
}

// ---- Cartel: medidas en cm, todo medido desde arriba a la izquierda ----
const FUENTES = new Set(['lilita', 'anton', 'pacifico', 'fredoka', 'dmsans']);
const CARTEL_INICIAL = {
  v: 1, rev: 1, titulo: 'Cartel de fotos', ancho: 100, alto: 70, banda: 13,
  fondo: { tipo: 'color', color: '#2f5aa8' },
  textos: [
    { id: 't1', texto: 'Lic. Compu', fuente: 'lilita', color: '#ffffff', x: 50, y: 6.5, tam: 8, rot: 0 },
    { id: 't2', texto: 'Juan Carlos', fuente: 'lilita', color: '#ffd23f', x: 50, y: 63.5, tam: 8, rot: 0 },
  ],
};
let cartel = null; // se carga más abajo, cuando ya están las funciones de validación

const esColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
function numero(v, min, max, que) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new ErrorCliente(400, `${que}: valor inválido`);
  return Math.round(v * 100) / 100;
}
// Valida un cartel completo. `fondoActual` se conserva si el fondo pedido es una imagen
// (las imágenes solo se cambian por /api/cartel/fondo).
function validarCartel(b, fondoActual) {
  if (!b || typeof b !== 'object') throw new ErrorCliente(400, 'Cartel inválido');
  const ancho = numero(b.ancho, 10, 500, 'Ancho');
  const alto = numero(b.alto, 10, 500, 'Alto');
  // banda: grosor del marco (cm), igual en los cuatro lados; 0 = cartel lleno, sin hueco.
  const maxBanda = Math.floor((Math.min(ancho, alto) / 2 - 1) * 100) / 100;
  let banda;
  if (b.banda === undefined) {
    const actual = cartel ? cartel.banda : CARTEL_INICIAL.banda;
    banda = typeof actual === 'number' && actual >= 0 && actual <= maxBanda ? actual : 0;
  } else if (typeof b.banda !== 'number' || !Number.isFinite(b.banda) || b.banda < 0 || b.banda > maxBanda) {
    throw new ErrorCliente(400, `El grosor de las bandas tiene que estar entre 0 y ${String(maxBanda).replace('.', ',')} cm`);
  } else banda = Math.round(b.banda * 100) / 100;
  if (!Array.isArray(b.textos) || b.textos.length > 50) throw new ErrorCliente(400, 'Puede haber hasta 50 textos');
  const ids = new Set();
  const textos = b.textos.map((t, i) => {
    if (!t || typeof t !== 'object') throw new ErrorCliente(400, 'Texto inválido');
    if (typeof t.texto !== 'string' || t.texto.length > 200) throw new ErrorCliente(400, 'Cada texto puede tener hasta 200 caracteres');
    if (!FUENTES.has(t.fuente)) throw new ErrorCliente(400, 'Fuente desconocida');
    if (!esColor(t.color)) throw new ErrorCliente(400, 'Color inválido');
    let id = typeof t.id === 'string' && /^[\w-]{1,32}$/.test(t.id) && !ids.has(t.id) ? t.id : 't' + (i + 1) + '-' + nuevoId().slice(0, 6);
    ids.add(id);
    return {
      id, texto: t.texto.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ''), fuente: t.fuente, color: t.color.toLowerCase(),
      x: numero(t.x, -1000, 1000, 'Posición'), y: numero(t.y, -1000, 1000, 'Posición'),
      tam: numero(t.tam, 0.2, 500, 'Tamaño'), rot: numero(t.rot, -360, 360, 'Giro'),
    };
  });
  let fondo = fondoActual;
  if (b.fondo && b.fondo.tipo === 'color') {
    if (!esColor(b.fondo.color)) throw new ErrorCliente(400, 'Color de fondo inválido');
    fondo = { tipo: 'color', color: b.fondo.color.toLowerCase() };
  }
  const fondoOk = fondo && ((fondo.tipo === 'color' && esColor(fondo.color)) ||
    (fondo.tipo === 'imagen' && /^fondo-\d+\.(png|jpg|webp|svg)$/.test(fondo.archivo || '')));
  if (!fondoOk) fondo = { ...CARTEL_INICIAL.fondo };
  return { v: 1, rev: cartel ? cartel.rev : 1, titulo: limpiar(b.titulo, 80) || 'Cartel de fotos', ancho, alto, banda, fondo, textos };
}
function guardarCartel(nuevo) {
  const viejo = cartel.fondo;
  cartel = { ...nuevo, rev: cartel.rev + 1 };
  guardarJSON(ARCH_CARTEL, cartel);
  // Borrar la imagen de fondo anterior si ya no se usa
  if (viejo.tipo === 'imagen' && (cartel.fondo.tipo !== 'imagen' || cartel.fondo.archivo !== viejo.archivo)) {
    try { fs.unlinkSync(path.join(DIR_FONDOS, path.basename(viejo.archivo))); } catch {}
  }
  return cartel;
}
// SVG de fondo: se sirve dentro de <img> y con CSP sandbox, pero igual se rechaza lo activo.
function svgAceptable(s) {
  return typeof s === 'string' && s.length <= MAX_SVG && /<svg[\s>]/i.test(s) &&
    !/<script|foreignObject|[\s"'/]on[a-z]+\s*=|javascript:/i.test(s);
}

// ---- Fotos y propuestas ----
let fotos = leerJSON(META_FOTOS, []);
let propuestas = leerJSON(META_PROP, []);
if (!Array.isArray(fotos)) fotos = [];
if (!Array.isArray(propuestas)) propuestas = [];

const EXT_FOTOS = new Set(['.jpg', '.jpeg', '.jfif', '.png', '.webp', '.gif']);
const EXT_PROP = new Set(['.json', '.jpg', '.png', '.webp']);
const EXT_FONDOS = new Set(['.png', '.jpg', '.webp', '.svg']);

// Fotos dejadas a mano en datos/fotos (por ejemplo, exportadas de un grupo de WhatsApp)
function escanear() {
  const conocidas = new Set(fotos.flatMap(f => [f.archivo, f.miniatura]));
  let cambios = false;
  for (const a of fs.readdirSync(DIR_FOTOS)) {
    if (a.startsWith('.') || !EXT_FOTOS.has(path.extname(a).toLowerCase()) || conocidas.has(a)) continue;
    let st; try { st = fs.statSync(path.join(DIR_FOTOS, a)); } catch { continue; }
    if (!st.isFile()) continue;
    fotos.push({
      id: 'c' + crypto.createHash('md5').update(a).digest('hex').slice(0, 15),
      archivo: a, miniatura: a, nombre: 'grupo', ts: st.mtimeMs, w: 0, h: 0,
    });
    cambios = true;
  }
  // quitar del índice las que se borraron a mano
  const antes = fotos.length;
  fotos = fotos.filter(f => fs.existsSync(path.join(DIR_FOTOS, f.archivo)));
  if (cambios || fotos.length !== antes) guardarJSON(META_FOTOS, fotos);
}
escanear();

function tamanoDatos() {
  let t = 0;
  for (const d of [DIR_FOTOS, DIR_PROP]) {
    for (const a of fs.readdirSync(d)) { try { t += fs.statSync(path.join(d, a)).size; } catch {} }
  }
  return t;
}

// ---- HTTP ----
const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.jfif': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

const CABECERAS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; '),
};
const CSP_SVG = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

// Archivos públicos (sin clave). Nada fuera de esta lista sale de public/.
const ESTATICOS = {
  '/': 'index.html', '/estilos.css': 'estilos.css', '/cartel.js': 'cartel.js',
  '/imprimir.js': 'imprimir.js', '/organizar.js': 'organizar.js', '/qr.js': 'qr.js',
};
const SIN_CACHE = 'no-cache';
const CACHE_FUENTES = 'public, max-age=31536000, immutable';
const CACHE_PRIVADO = 'private, max-age=604800';

// ---- Límites en memoria (ventanas deslizantes de timestamps) ----
const registros = new Map(); // clave -> [ts...]
function contar(clave, ventana) {
  const ahora = Date.now();
  const l = (registros.get(clave) || []).filter(t => ahora - t < ventana);
  if (l.length) registros.set(clave, l); else registros.delete(clave);
  return l.length;
}
function anotar(clave) { const l = registros.get(clave) || []; l.push(Date.now()); registros.set(clave, l); return l.length; }
setInterval(() => { for (const k of [...registros.keys()]) contar(k, k.startsWith('login') ? VENTANA_LOGIN : HORA); }, 5 * 60e3).unref();

function ipCliente(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (cf) return String(cf).trim().slice(0, 64);
  return (req.socket.remoteAddress || '?').replace(/^::ffff:/, '');
}

function cookies(req) {
  const o = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) { try { o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch {} }
  });
  return o;
}

// Admin = el navegador de esta misma PC. Además de venir de loopback sin cabeceras de proxy
// (el túnel agrega las suyas), el Host tiene que ser local (contra DNS rebinding) y los
// cambios tienen que venir de la misma página (contra CSRF desde otra pestaña).
const HOSTS_LOCALES = new Set([`localhost:${PUERTO}`, `127.0.0.1:${PUERTO}`, `[::1]:${PUERTO}`]);
const CABECERAS_PROXY = ['cf-connecting-ip', 'cf-ray', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded'];
function esAdmin(req) {
  const ip = req.socket.remoteAddress || '';
  if (ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1') return false;
  if (CABECERAS_PROXY.some(h => req.headers[h] !== undefined)) return false;
  if (!HOSTS_LOCALES.has(String(req.headers.host || '').toLowerCase())) return false;
  const sitio = req.headers['sec-fetch-site'];
  if (req.method !== 'GET' && req.method !== 'HEAD' && sitio !== undefined && sitio !== 'same-origin') return false;
  return true;
}
const autorizado = (req) => esAdmin(req) || sesionValida(cookies(req).sesion);

function json(res, code, v) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(v));
}
class ErrorCliente extends Error { constructor(code, msg) { super(msg); this.code = code; } }
function leerCuerpo(req, max) {
  return new Promise((ok, mal) => {
    const largo = parseInt(req.headers['content-length'] || '0', 10);
    if (largo > max) { req.resume(); return mal(new ErrorCliente(413, 'El archivo es demasiado grande')); }
    const partes = []; let n = 0, cortado = false;
    req.on('data', c => {
      if (cortado) return;
      n += c.length;
      if (n > max) { cortado = true; partes.length = 0; mal(new ErrorCliente(413, 'El archivo es demasiado grande')); req.resume(); }
      else partes.push(c);
    });
    req.on('end', () => { if (!cortado) ok(Buffer.concat(partes)); });
    req.on('error', mal);
  });
}
async function leerJSONCuerpo(req, max) {
  const tipo = String(req.headers['content-type'] || '').toLowerCase();
  if (!tipo.startsWith('application/json')) { req.resume(); throw new ErrorCliente(415, 'Se esperaba JSON'); }
  const buf = await leerCuerpo(req, max);
  let v; try { v = JSON.parse(buf.toString('utf8')); } catch { throw new ErrorCliente(400, 'Datos inválidos'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ErrorCliente(400, 'Datos inválidos');
  return v;
}
// Decodifica un data URL y verifica el tipo real por los primeros bytes (no por lo que dice el texto).
function dataURLaBuffer(s) {
  if (typeof s !== 'string') return null;
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(s);
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 12) return null;
  let ext = null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
  else if (buf.readUInt32BE(0) === 0x89504e47) ext = 'png';
  else if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') ext = 'webp';
  return ext ? { buf, ext } : null;
}
function limpiar(s, n) { return String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n); }
function nuevoId() { return crypto.randomBytes(8).toString('hex'); }

function noEncontrado(res) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('No encontrado'); }
function servirArchivo(res, dir, nombre, { cache = SIN_CACHE, permitidas, extra } = {}) {
  let n; try { n = decodeURIComponent(nombre); } catch { return noEncontrado(res); }
  const ext = path.extname(n).toLowerCase();
  // Sin rutas, sin ocultos, sin "archivo:flujo" de NTFS, sin caracteres raros; solo extensiones permitidas.
  if (!n || n !== path.basename(n) || n.startsWith('.') || /[\\/:*?"<>|\u0000-\u001f]/.test(n) ||
      (permitidas && !permitidas.has(ext))) return noEncontrado(res);
  const f = path.join(dir, n);
  fs.stat(f, (e, st) => {
    if (e || !st.isFile()) return noEncontrado(res);
    res.writeHead(200, {
      'Content-Type': TIPOS[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cache,
      ...extra,
    });
    fs.createReadStream(f).on('error', () => res.destroy()).pipe(res);
  });
}

let subiendo = 0;
async function conCupo(res, fn) {
  if (subiendo >= MAX_SUBIDAS_SIMULTANEAS) return json(res, 503, { error: 'El servidor está ocupado, probá de nuevo en un rato' });
  subiendo++;
  try { return await fn(); } finally { subiendo--; }
}

cartel = (() => {
  const c = leerJSON(ARCH_CARTEL, null);
  try { if (c && Number.isInteger(c.rev)) return { ...validarCartel(c, c.fondo), rev: c.rev }; }
  catch (e) { console.log(`[cartel] ${ARCH_CARTEL} es inválido (${e.message}); se usa el cartel inicial.`); }
  return structuredClone(CARTEL_INICIAL);
})();

const tunel = crearTunel({ puerto: PUERTO });

// Rutas que solo puede usar el organizador (desde esta PC).
function rutaDeAdmin(M, p) {
  return p === '/api/ajustes' || p === '/api/estado' || p === '/api/tunel' || p.startsWith('/api/tunel/') ||
    p === '/api/cartel/fondo' || (p === '/api/cartel' && M !== 'GET') || (M === 'DELETE' && p.startsWith('/api/fotos/'));
}

async function manejar(req, res) {
  for (const [k, v] of Object.entries(CABECERAS)) res.setHeader(k, v);
  try {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    const M = req.method;
    const ip = ipCliente(req);
    let m;

    // ---- Estáticos (sin clave) ----
    if (M === 'GET' && ESTATICOS[p]) return servirArchivo(res, PUBLIC, ESTATICOS[p]);
    if (M === 'GET' && (m = /^\/fuentes\/([a-z0-9][a-z0-9-]*\.woff2|OFL\.txt)$/.exec(p)))
      return servirArchivo(res, path.join(PUBLIC, 'fuentes'), m[1], { cache: m[1].endsWith('.woff2') ? CACHE_FUENTES : SIN_CACHE });

    if (M === 'GET' && p === '/api/yo') return json(res, 200, { admin: esAdmin(req), configurado: !!ajustes.clave });

    if (M === 'POST' && p === '/api/login') {
      if (!ajustes.clave) { req.resume(); return json(res, 503, { error: 'El organizador todavía no terminó de configurar.' }); }
      const admin = esAdmin(req);
      if (contar('login:' + ip, VENTANA_LOGIN) >= LOGIN_IP)
        return json(res, 429, { error: 'Demasiados intentos con clave equivocada. Esperá 15 minutos y probá de nuevo.' });
      if (!admin && contar('login*', VENTANA_LOGIN) >= LOGIN_GLOBAL)
        return json(res, 429, { error: 'Hubo demasiados intentos fallidos y el ingreso quedó bloqueado un rato. Probá en unos minutos.' });
      const b = await leerJSONCuerpo(req, 4096);
      if (!iguales(typeof b.clave === 'string' ? b.clave : '', ajustes.clave)) {
        const n = anotar('login:' + ip), g = anotar('login*');
        console.log(`[login] clave incorrecta desde ${ip} (${n}/${LOGIN_IP} de esa IP, ${g}/${LOGIN_GLOBAL} en total, 15 min)`);
        return json(res, 403, { error: 'Esa clave no es. Pedila en el grupo.' });
      }
      registros.delete('login:' + ip);
      const seguro = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      res.setHeader('Set-Cookie', `sesion=${nuevaSesion()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${seguro}`);
      return json(res, 200, { ok: true });
    }

    if (rutaDeAdmin(M, p) && !esAdmin(req))
      return json(res, 403, { error: 'Esto solo se puede hacer desde la compu que corre el servidor.' });
    if (!autorizado(req)) return json(res, 401, { error: 'Falta la clave' });

    // ---- Cartel ----
    if (M === 'GET' && p === '/api/cartel') return json(res, 200, cartel);
    if (M === 'GET' && p.startsWith('/cartel/')) {
      const svg = p.toLowerCase().endsWith('.svg');
      return servirArchivo(res, DIR_FONDOS, p.slice(8), { cache: CACHE_PRIVADO, permitidas: EXT_FONDOS, extra: svg ? { 'Content-Security-Policy': CSP_SVG } : {} });
    }
    if (M === 'PUT' && p === '/api/cartel') {
      const b = await leerJSONCuerpo(req, 1e6);
      const c = guardarCartel(validarCartel(b, cartel.fondo));
      console.log(`[cartel] guardado (rev ${c.rev}, ${c.ancho}×${c.alto} cm, banda ${c.banda} cm, ${c.textos.length} textos)`);
      return json(res, 200, c);
    }
    if (M === 'POST' && p === '/api/cartel/fondo') {
      const b = await leerJSONCuerpo(req, MAX_CUERPO);
      let buf, ext;
      if (typeof b.svg === 'string') {
        if (!svgAceptable(b.svg)) return json(res, 400, { error: 'Ese SVG no se puede usar (tiene scripts, eventos o no es un SVG).' });
        buf = Buffer.from(b.svg, 'utf8'); ext = 'svg';
      } else {
        const img = dataURLaBuffer(b.imagen);
        if (!img) return json(res, 400, { error: 'No es una imagen válida (PNG, JPG, WEBP o SVG)' });
        ({ buf, ext } = img);
      }
      const archivo = `fondo-${cartel.rev + 1}.${ext}`;
      fs.writeFileSync(path.join(DIR_FONDOS, archivo), buf);
      const c = guardarCartel({ ...cartel, fondo: { tipo: 'imagen', archivo } });
      console.log(`[cartel] fondo nuevo ${archivo} (${Math.round(buf.length / 1024)} KB)`);
      return json(res, 200, c);
    }
    if (M === 'DELETE' && p === '/api/cartel/fondo') {
      let color = CARTEL_INICIAL.fondo.color;
      if (String(req.headers['content-type'] || '').startsWith('application/json')) {
        const b = await leerJSONCuerpo(req, 4096);
        if (b.color !== undefined) { if (!esColor(b.color)) return json(res, 400, { error: 'Color inválido' }); color = b.color.toLowerCase(); }
      } else req.resume();
      return json(res, 200, guardarCartel({ ...cartel, fondo: { tipo: 'color', color } }));
    }

    // ---- Ajustes, túnel y estado (solo admin) ----
    if (M === 'GET' && p === '/api/ajustes') return json(res, 200, { ...ajustes });
    if (M === 'PUT' && p === '/api/ajustes') {
      const b = await leerJSONCuerpo(req, 4096);
      if (b.clave !== undefined && !claveValida(b.clave)) return json(res, 400, { error: 'La clave tiene que tener entre 4 y 64 caracteres.' });
      if (b.horas !== undefined && !horasValidas(b.horas)) return json(res, 400, { error: 'Las horas tienen que estar entre 1 y 720.' });
      if (b.clave !== undefined && b.clave !== ajustes.clave) { ajustes.clave = b.clave; console.log('[ajustes] clave cambiada (se cerraron las sesiones)'); }
      if (b.horas !== undefined && b.horas !== ajustes.horas) { ajustes.horas = b.horas; tunel.reprogramar(b.horas); }
      guardarJSON(ARCH_AJUSTES, ajustes);
      return json(res, 200, { ...ajustes });
    }
    if (M === 'GET' && p === '/api/tunel') return json(res, 200, tunel.estado());
    if (M === 'POST' && p === '/api/tunel/abrir') {
      req.resume();
      if (!ajustes.clave) return json(res, 409, { error: 'Primero poné la clave del grupo.' });
      return json(res, 200, tunel.abrir(ajustes.horas));
    }
    if (M === 'POST' && p === '/api/tunel/cerrar') { req.resume(); return json(res, 200, tunel.cerrar()); }
    if (M === 'GET' && p === '/api/estado') return json(res, 200, { fotos: fotos.length, propuestas: propuestas.length, datos: DATOS });

    // ---- Fotos ----
    if (M === 'GET' && p === '/api/fotos') { escanear(); return json(res, 200, fotos.slice().sort((a, b) => b.ts - a.ts)); }

    if (M === 'POST' && p === '/api/fotos') {
      if (contar('foto:' + ip, HORA) >= FOTOS_HORA)
        return json(res, 429, { error: `Llegaste al límite de ${FOTOS_HORA} fotos por hora. Probá más tarde.` });
      if (fotos.length >= MAX_FOTOS)
        return json(res, 507, { error: `Ya hay ${MAX_FOTOS} fotos, que es el máximo. No se pueden subir más.` });
      return await conCupo(res, async () => {
        anotar('foto:' + ip);
        const b = await leerJSONCuerpo(req, MAX_CUERPO);
        const full = dataURLaBuffer(b.full), mini = dataURLaBuffer(b.thumb);
        if (!full || !mini) return json(res, 400, { error: 'No es una imagen válida (solo JPG, PNG o WEBP)' });
        if (fotos.length >= MAX_FOTOS)
          return json(res, 507, { error: `Ya hay ${MAX_FOTOS} fotos, que es el máximo. No se pueden subir más.` });
        if (tamanoDatos() + full.buf.length + mini.buf.length > MAX_BYTES)
          return json(res, 507, { error: 'Se llenó el espacio del servidor. No se pueden subir más fotos.' });
        const id = nuevoId();
        const f = {
          id, archivo: `${id}.${full.ext}`, miniatura: `${id}_m.${mini.ext}`,
          nombre: limpiar(b.nombre, 40) || 'Anónimo', ts: Date.now(),
          w: Math.max(0, b.w | 0), h: Math.max(0, b.h | 0),
        };
        fs.writeFileSync(path.join(DIR_FOTOS, f.miniatura), mini.buf);
        fs.writeFileSync(path.join(DIR_FOTOS, f.archivo), full.buf);
        fotos.push(f); guardarJSON(META_FOTOS, fotos);
        console.log(`[foto] ${ip} "${f.nombre}" subió ${f.archivo} (${Math.round(full.buf.length / 1024)} KB; ${contar('foto:' + ip, HORA)}/${FOTOS_HORA} esta hora; ${fotos.length}/${MAX_FOTOS} fotos)`);
        return json(res, 200, f);
      });
    }

    if (M === 'DELETE' && (m = /^\/api\/fotos\/([\w-]+)$/.exec(p))) {
      const f = fotos.find(x => x.id === m[1]);
      if (!f) return json(res, 404, { error: 'No existe' });
      for (const a of new Set([f.archivo, f.miniatura])) { try { fs.unlinkSync(path.join(DIR_FOTOS, path.basename(a))); } catch {} }
      fotos = fotos.filter(x => x !== f); guardarJSON(META_FOTOS, fotos);
      console.log(`[foto] borrada ${f.id}`);
      return json(res, 200, { ok: true });
    }

    if (M === 'GET' && p.startsWith('/fotos/')) return servirArchivo(res, DIR_FOTOS, p.slice(7), { cache: CACHE_PRIVADO, permitidas: EXT_FOTOS });

    // ---- Propuestas (carteles armados por cada uno) ----
    if (M === 'GET' && p === '/api/propuestas') {
      const l = req.headers['x-llave'];
      const h = l ? hashLlave(String(l)) : null;
      return json(res, 200, propuestas.slice().sort((a, b) => b.ts - a.ts)
        .map(({ llave, ...x }) => ({ ...x, mia: !!h && llave === h })));
    }

    if (M === 'POST' && p === '/api/propuestas') {
      if (contar('prop:' + ip, HORA) >= PROP_HORA)
        return json(res, 429, { error: `Llegaste al límite de ${PROP_HORA} publicaciones por hora. Probá más tarde.` });
      return await conCupo(res, async () => {
        anotar('prop:' + ip);
        const b = await leerJSONCuerpo(req, MAX_CUERPO);
        const prev = dataURLaBuffer(b.preview);
        if (!prev) return json(res, 400, { error: 'Falta la imagen del cartel (o no es JPG, PNG o WEBP)' });
        const llave = limpiar(b.llave, 64);
        if (llave.length < 16) return json(res, 400, { error: 'Falta la llave' });
        const mc = b.diseno && typeof b.diseno === 'object' && b.diseno.cartel;
        let medida;
        try {
          medida = { ancho: numero(mc && mc.ancho, 10, 500, 'Ancho'), alto: numero(mc && mc.alto, 10, 500, 'Alto') };
          medida.banda = mc.banda === undefined ? 0 : numero(mc.banda, 0, Math.min(medida.ancho, medida.alto) / 2, 'Banda');
        }
        catch { return json(res, 400, { error: 'Al diseño le falta la medida del cartel' }); }
        const diseno = JSON.stringify(b.diseno);
        if (diseno.length > 500000) return json(res, 400, { error: 'Diseño demasiado grande' });
        let id = typeof b.id === 'string' && /^[a-f0-9]{16}$/.test(b.id) ? b.id : null;
        let previa = id && propuestas.find(x => x.id === id);
        if (previa && previa.llave !== hashLlave(llave)) { previa = null; id = null; } // no es tuya: se guarda como nueva
        if (!previa && propuestas.length >= MAX_PROPUESTAS)
          return json(res, 507, { error: `Ya hay ${MAX_PROPUESTAS} propuestas, que es el máximo. Podés actualizar una tuya.` });
        if (tamanoDatos() + prev.buf.length + diseno.length > MAX_BYTES)
          return json(res, 507, { error: 'Se llenó el espacio del servidor. No se pueden guardar más propuestas.' });
        if (!id || !previa) id = nuevoId();
        const v = previa ? previa.v + 1 : 1;
        const archivo = `${id}.${prev.ext}`;
        if (previa && previa.archivo !== archivo) { try { fs.unlinkSync(path.join(DIR_PROP, path.basename(previa.archivo))); } catch {} }
        fs.writeFileSync(path.join(DIR_PROP, archivo), prev.buf);
        fs.writeFileSync(path.join(DIR_PROP, `${id}.json`), diseno);
        const entrada = { id, nombre: limpiar(b.nombre, 40) || 'Anónimo', ts: Date.now(), archivo, v, medida, llave: hashLlave(llave) };
        propuestas = propuestas.filter(x => x.id !== id).concat(entrada);
        guardarJSON(META_PROP, propuestas);
        console.log(`[propuesta] ${ip} "${entrada.nombre}" ${previa ? 'actualizó' : 'publicó'} ${id} (${contar('prop:' + ip, HORA)}/${PROP_HORA} esta hora; ${propuestas.length}/${MAX_PROPUESTAS} propuestas)`);
        return json(res, 200, { id, v, medida });
      });
    }

    if (M === 'DELETE' && (m = /^\/api\/propuestas\/([a-f0-9]{16})$/.exec(p))) {
      const x = propuestas.find(y => y.id === m[1]);
      if (!x) return json(res, 404, { error: 'No existe' });
      const l = req.headers['x-llave'];
      if (!esAdmin(req) && !(l && x.llave === hashLlave(String(l)))) return json(res, 403, { error: 'Solo podés borrar tus propuestas' });
      for (const a of [x.archivo, `${x.id}.json`]) { try { fs.unlinkSync(path.join(DIR_PROP, path.basename(a))); } catch {} }
      propuestas = propuestas.filter(y => y !== x); guardarJSON(META_PROP, propuestas);
      console.log(`[propuesta] ${ip} borró ${x.id}`);
      return json(res, 200, { ok: true });
    }

    if (M === 'GET' && p.startsWith('/propuestas/')) return servirArchivo(res, DIR_PROP, p.slice(12), { permitidas: EXT_PROP });

    json(res, 404, { error: 'No encontrado' });
  } catch (e) {
    if (e instanceof ErrorCliente) { if (!res.headersSent) json(res, e.code, { error: e.message }); return; }
    console.error('[error]', e && e.message);
    if (!res.headersSent) json(res, 500, { error: 'Error del servidor' });
  }
}

// Red de seguridad: una promesa rechazada en una petición no debe tumbar el servidor.
process.on('unhandledRejection', (e) => console.error('[error]', e && e.message));

// Escucha solo en esta PC (el túnel entra por 127.0.0.1); también en ::1 por si "localhost" es IPv6.
const servidor = http.createServer(manejar);
servidor.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE'
    ? `[error] El puerto ${PUERTO} está ocupado. Probá con: node server.js --puerto ${PUERTO + 1}`
    : `[error] No se pudo escuchar en el puerto ${PUERTO}: ${e.message}`);
  process.exit(1);
});
servidor.listen(PUERTO, '127.0.0.1', () => {
  console.log(`Abrí http://localhost:${PUERTO} en esta compu para organizar el cartel.`);
  console.log(`Datos: ${DATOS}`);
  if (!ajustes.clave) console.log('Falta poner la clave del grupo (pestaña Organizar).');
});
const v6 = http.createServer(manejar);
v6.on('error', () => {});
v6.listen(PUERTO, '::1');
