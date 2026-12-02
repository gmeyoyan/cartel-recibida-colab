// Prueba de humo de la API, sin dependencias: `npm test`.
// Levanta el servidor en un puerto libre con una carpeta de datos temporal y lo recorre por HTTP.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { crearTunel } = require('../tunel');

const RAIZ = path.join(__dirname, '..');
let PUERTO, servidor, datos;
let pasaron = 0;

function puertoLibre() {
  return new Promise((ok, mal) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
    s.on('error', mal);
  });
}

// PNG sintético de w×h de un color (sin librerías).
const TABLA_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;
});
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = TABLA_CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function bloque(tipo, datos) {
  const t = Buffer.from(tipo, 'latin1'), largo = Buffer.alloc(4), crc = Buffer.alloc(4);
  largo.writeUInt32BE(datos.length); crc.writeUInt32BE(crc32(Buffer.concat([t, datos])));
  return Buffer.concat([largo, t, datos, crc]);
}
function png(w, h, [r, g, b]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const fila = Buffer.concat([Buffer.from([0]), Buffer.from(Array(w).fill([r, g, b]).flat())]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloque('IHDR', ihdr), bloque('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(fila)))), bloque('IEND', Buffer.alloc(0))]);
}
const dataURL = (buf, tipo = 'image/png') => `data:${tipo};base64,${buf.toString('base64')}`;

// Petición HTTP. Por defecto llega como admin (loopback + Host local).
// `remoto: true` imita al túnel (cabecera cf-connecting-ip).
function pedir(metodo, ruta, { cuerpo, cabeceras = {}, cookie, remoto } = {}) {
  const h = { Host: `localhost:${PUERTO}`, ...cabeceras };
  if (remoto) h['CF-Connecting-IP'] = remoto === true ? '203.0.113.1' : remoto;
  if (cookie) h.Cookie = cookie;
  let datosCuerpo;
  if (cuerpo !== undefined) { datosCuerpo = Buffer.from(JSON.stringify(cuerpo)); h['Content-Type'] = 'application/json'; h['Content-Length'] = datosCuerpo.length; }
  return new Promise((ok, mal) => {
    const r = http.request({ host: '127.0.0.1', port: PUERTO, method: metodo, path: ruta, headers: h }, (res) => {
      const partes = [];
      res.on('data', (c) => partes.push(c));
      res.on('end', () => {
        const cuerpo = Buffer.concat(partes);
        let j = null; try { j = JSON.parse(cuerpo.toString('utf8')); } catch {}
        ok({ status: res.statusCode, headers: res.headers, cuerpo, json: j });
      });
    });
    r.on('error', mal);
    r.end(datosCuerpo);
  });
}

async function prueba(nombre, fn) {
  try { await fn(); pasaron++; console.log(`  ok  ${nombre}`); }
  catch (e) { console.log(`  MAL ${nombre}\n      ${e.message}`); throw e; }
}
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function hasta(cond, ms, que) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { if (await cond()) return; await esperar(50); }
  throw new Error('Tiempo agotado esperando: ' + que);
}

async function main() {
  PUERTO = await puertoLibre();
  datos = fs.mkdtempSync(path.join(os.tmpdir(), 'cartel-humo-'));
  servidor = spawn(process.execPath, [path.join(RAIZ, 'server.js'), '--puerto', String(PUERTO), '--datos', datos], { stdio: ['ignore', 'pipe', 'pipe'] });
  let salida = '';
  servidor.stdout.on('data', (c) => { salida += c; });
  servidor.stderr.on('data', (c) => { salida += c; });
  await hasta(() => salida.includes('Abrí http://localhost:'), 10000, 'que arranque el servidor');
  console.log(`Servidor en el puerto ${PUERTO}, datos en ${datos}`);

  await prueba('arranque: mensaje para el organizador', async () => {
    assert.ok(salida.includes(`Abrí http://localhost:${PUERTO} en esta compu para organizar el cartel.`));
  });

  await prueba('CSP sin unsafe-inline en scripts ni Google', async () => {
    const r = await pedir('GET', '/');
    assert.strictEqual(r.status, 200);
    const csp = r.headers['content-security-policy'];
    const script = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('script-src'));
    assert.strictEqual(script, "script-src 'self'");
    assert.ok(!/google/i.test(csp), csp);
    assert.ok(/frame-ancestors 'none'/.test(csp));
    assert.strictEqual(r.headers['x-content-type-options'], 'nosniff');
  });

  await prueba('estáticos: solo la lista permitida', async () => {
    for (const ruta of ['/server.js', '/package.json', '/index.html', '/../server.js', '/%2e%2e/server.js',
      '/fuentes/..%2f..%2fserver.js', '/fuentes/x.ttf', '/datos/ajustes.json'])
      assert.strictEqual((await pedir('GET', ruta)).status, 404, ruta);
  });

  await prueba('sin clave: /api/yo, login 503, túnel 409', async () => {
    assert.deepStrictEqual((await pedir('GET', '/api/yo')).json, { admin: true, configurado: false });
    assert.deepStrictEqual((await pedir('GET', '/api/yo', { remoto: true })).json, { admin: false, configurado: false });
    const l = await pedir('POST', '/api/login', { cuerpo: { clave: 'algo' }, remoto: true });
    assert.strictEqual(l.status, 503);
    assert.strictEqual(l.json.error, 'El organizador todavía no terminó de configurar.');
    assert.strictEqual((await pedir('POST', '/api/tunel/abrir')).status, 409);
    assert.strictEqual((await pedir('GET', '/api/fotos', { remoto: true })).status, 401);
  });

  await prueba('ajustes: validación y guardado', async () => {
    assert.deepStrictEqual((await pedir('GET', '/api/ajustes')).json, { clave: '', horas: 48 });
    assert.strictEqual((await pedir('PUT', '/api/ajustes', { cuerpo: { clave: 'abc' } })).status, 400);
    assert.strictEqual((await pedir('PUT', '/api/ajustes', { cuerpo: { horas: 0 } })).status, 400);
    assert.strictEqual((await pedir('PUT', '/api/ajustes', { cuerpo: { horas: 721 } })).status, 400);
    const r = await pedir('PUT', '/api/ajustes', { cuerpo: { clave: 'secreta1', horas: 24 } });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json, { clave: 'secreta1', horas: 24 });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(datos, 'ajustes.json'), 'utf8')), { clave: 'secreta1', horas: 24 });
    assert.strictEqual((await pedir('GET', '/api/yo')).json.configurado, true);
  });

  const rutasAdmin = [['GET', '/api/ajustes'], ['PUT', '/api/ajustes'], ['GET', '/api/estado'], ['GET', '/api/tunel'],
    ['POST', '/api/tunel/abrir'], ['POST', '/api/tunel/cerrar'], ['PUT', '/api/cartel'], ['POST', '/api/cartel/fondo'],
    ['DELETE', '/api/cartel/fondo'], ['DELETE', '/api/fotos/abc']];

  let cookie;
  await prueba('login remoto y lockout (8 fallidos → 429)', async () => {
    for (let i = 0; i < 8; i++)
      assert.strictEqual((await pedir('POST', '/api/login', { cuerpo: { clave: 'mal' + i }, remoto: '198.51.100.7' })).status, 403);
    assert.strictEqual((await pedir('POST', '/api/login', { cuerpo: { clave: 'secreta1' }, remoto: '198.51.100.7' })).status, 429);
    const r = await pedir('POST', '/api/login', { cuerpo: { clave: 'secreta1' }, remoto: true });
    assert.strictEqual(r.status, 200);
    cookie = r.headers['set-cookie'][0].split(';')[0];
    assert.ok(/^sesion=\d+\.[a-f0-9]{64}$/.test(cookie), cookie);
    assert.strictEqual((await pedir('GET', '/api/fotos', { remoto: true, cookie })).status, 200);
    assert.deepStrictEqual((await pedir('GET', '/api/yo', { remoto: true, cookie })).json, { admin: false, configurado: true });
  });

  await prueba('rutas de admin: remoto, Host ajeno, proxy y cross-site → 403', async () => {
    for (const [m, r] of rutasAdmin) {
      const cuerpo = m === 'GET' ? undefined : {};
      assert.strictEqual((await pedir(m, r, { cuerpo, remoto: true, cookie })).status, 403, `remoto ${m} ${r}`);
      assert.strictEqual((await pedir(m, r, { cuerpo, cabeceras: { Host: `evil.example:${PUERTO}` } })).status, 403, `Host ${m} ${r}`);
      assert.strictEqual((await pedir(m, r, { cuerpo, cabeceras: { 'X-Forwarded-For': '1.2.3.4' } })).status, 403, `XFF ${m} ${r}`);
    }
    assert.strictEqual((await pedir('PUT', '/api/ajustes', { cuerpo: { horas: 24 }, cabeceras: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.strictEqual((await pedir('PUT', '/api/ajustes', { cuerpo: { horas: 24 }, cabeceras: { 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
    assert.strictEqual((await pedir('GET', '/api/ajustes', { cabeceras: { Host: `127.0.0.1:${PUERTO}` } })).status, 200);
    assert.strictEqual((await pedir('GET', '/api/yo', { cabeceras: { Host: `evil.example:${PUERTO}` } })).json.admin, false);
  });

  const rojo = png(8, 6, [220, 30, 40]);
  let foto;
  await prueba('fotos: PNG sintético, PNG falso 400, path traversal 404', async () => {
    const r = await pedir('POST', '/api/fotos', { remoto: true, cookie, cuerpo: { full: dataURL(rojo), thumb: dataURL(rojo), nombre: 'Prueba', w: 8, h: 6 } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    foto = r.json;
    const g = await pedir('GET', '/fotos/' + foto.archivo, { remoto: true, cookie });
    assert.strictEqual(g.status, 200);
    assert.strictEqual(g.headers['content-type'], 'image/png');
    assert.ok(g.cuerpo.equals(rojo));
    const falso = dataURL(Buffer.from('esto no es un png, es texto nomás'));
    assert.strictEqual((await pedir('POST', '/api/fotos', { remoto: true, cookie, cuerpo: { full: falso, thumb: falso } })).status, 400);
    for (const ruta of ['/fotos/..%2f.secreto', '/fotos/..%5cajustes.json', '/fotos/%2e%2e%2fajustes.json', '/propuestas/..%2fpropuestas.json',
      '/cartel/..%2fcartel.json', '/fotos/' + foto.archivo + ':flujo'])
      assert.strictEqual((await pedir('GET', ruta, { remoto: true, cookie })).status, 404, ruta);
    assert.strictEqual((await pedir('GET', '/fotos/' + foto.archivo, { remoto: true })).status, 401);
    assert.strictEqual((await pedir('DELETE', '/api/fotos/' + foto.id, { remoto: true, cookie })).status, 403);
  });

  await prueba('propuestas: dueño, medida y borrar ajena 403', async () => {
    const llave = 'llave-de-prueba-123456', otra = 'otra-llave-distinta-999';
    const base = { nombre: 'Ana', llave, preview: dataURL(rojo) };
    assert.strictEqual((await pedir('POST', '/api/propuestas', { remoto: true, cookie, cuerpo: { ...base, diseno: { v: 4, items: [] } } })).status, 400);
    const r = await pedir('POST', '/api/propuestas', { remoto: true, cookie, cuerpo: { ...base, diseno: { v: 4, cartel: { ancho: 60, alto: 40, banda: 8 }, items: [] } } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const { id } = r.json;
    const l = await pedir('GET', '/api/propuestas', { remoto: true, cookie, cabeceras: { 'X-Llave': llave } });
    const p = l.json.find((x) => x.id === id);
    assert.deepStrictEqual(p.medida, { ancho: 60, alto: 40, banda: 8 });
    assert.strictEqual(p.mia, true);
    assert.ok(!('llave' in p));
    const l2 = await pedir('GET', '/api/propuestas', { remoto: true, cookie, cabeceras: { 'X-Llave': otra } });
    assert.strictEqual(l2.json.find((x) => x.id === id).mia, false);
    const d = await pedir('GET', `/propuestas/${id}.json`, { remoto: true, cookie });
    assert.deepStrictEqual(d.json.cartel, { ancho: 60, alto: 40, banda: 8 });
    assert.strictEqual((await pedir('DELETE', '/api/propuestas/' + id, { remoto: true, cookie, cabeceras: { 'X-Llave': otra } })).status, 403);
    assert.strictEqual((await pedir('DELETE', '/api/propuestas/' + id, { remoto: true, cookie, cabeceras: { 'X-Llave': llave } })).status, 200);
  });

  await prueba('cartel: inicial, validaciones y guardado', async () => {
    const c0 = (await pedir('GET', '/api/cartel', { remoto: true, cookie })).json;
    assert.strictEqual(c0.titulo, 'Cartel de fotos');
    assert.strictEqual(c0.rev, 1);
    assert.deepStrictEqual([c0.ancho, c0.alto, c0.banda], [100, 70, 13]);
    assert.deepStrictEqual(c0.fondo, { tipo: 'color', color: '#f4efe6' });
    assert.strictEqual((await pedir('GET', '/api/cartel', { remoto: true })).status, 401);
    const t = { id: 't1', texto: 'Hola', fuente: 'anton', color: '#112233', x: 30, y: 10, tam: 5, rot: 0 };
    const ok = { titulo: 'Cumple', ancho: 60, alto: 40, textos: [t] };
    const malos = [
      { ...ok, ancho: 5 }, { ...ok, alto: 501 }, { ...ok, ancho: '60' },
      { ...ok, banda: -1 }, { ...ok, banda: 19.5 }, { ...ok, banda: '5' },
      { ...ok, textos: [{ ...t, fuente: 'comic' }] }, { ...ok, textos: [{ ...t, color: 'red' }] },
      { ...ok, textos: [{ ...t, texto: 'x'.repeat(201) }] }, { ...ok, textos: Array(51).fill(t) },
      { ...ok, textos: [{ ...t, x: NaN }] }, { ...ok, fondo: { tipo: 'color', color: 'azul' } }, { ...ok, textos: 'no' },
    ];
    for (const b of malos) assert.strictEqual((await pedir('PUT', '/api/cartel', { cuerpo: b })).status, 400, JSON.stringify(b).slice(0, 80));
    const r = await pedir('PUT', '/api/cartel', { cuerpo: { ...ok, fondo: { tipo: 'color', color: '#AABBCC' } } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.rev, 2);
    assert.strictEqual(r.json.banda, 13); // sin banda en el pedido, se conserva si entra
    assert.deepStrictEqual(r.json.fondo, { tipo: 'color', color: '#aabbcc' });
    assert.deepStrictEqual(r.json.textos, [t]);
    assert.strictEqual((await pedir('GET', '/api/cartel', { remoto: true, cookie })).json.ancho, 60);
    const b0 = await pedir('PUT', '/api/cartel', { cuerpo: { ...ok, banda: 0 } });
    assert.strictEqual(b0.json.banda, 0);
    const b19 = await pedir('PUT', '/api/cartel', { cuerpo: { ...ok, banda: 19 } });
    assert.strictEqual(b19.status, 200, JSON.stringify(b19.json));
    assert.strictEqual(b19.json.banda, 19);
    const mal = await pedir('PUT', '/api/cartel', { cuerpo: { ...ok, banda: 20 } });
    assert.strictEqual(mal.status, 400);
    assert.match(mal.json.error, /grosor de las bandas/);
  });

  await prueba('cartel: fondo PNG, SVG con script 400, SVG con CSP sandbox', async () => {
    const azul = png(4, 3, [10, 20, 200]);
    const r = await pedir('POST', '/api/cartel/fondo', { cuerpo: { imagen: dataURL(azul) } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.deepStrictEqual(r.json.fondo, { tipo: 'imagen', archivo: 'fondo-5.png' });
    assert.strictEqual(r.json.ancho, 60);
    const g = await pedir('GET', '/cartel/fondo-5.png', { remoto: true, cookie });
    assert.strictEqual(g.status, 200);
    assert.ok(g.cuerpo.equals(azul));
    // Un PUT del cartel conserva la imagen de fondo
    const p = await pedir('PUT', '/api/cartel', { cuerpo: { titulo: 'Cumple', ancho: 60, alto: 40, textos: [] } });
    assert.deepStrictEqual(p.json.fondo, { tipo: 'imagen', archivo: 'fondo-5.png' });
    const malos = ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
      '<svg><foreignObject></foreignObject></svg>', '<svg><a href="javascript:alert(1)"/></svg>', 'no es svg'];
    for (const svg of malos) assert.strictEqual((await pedir('POST', '/api/cartel/fondo', { cuerpo: { svg } })).status, 400, svg);
    assert.strictEqual((await pedir('POST', '/api/cartel/fondo', { cuerpo: { imagen: dataURL(Buffer.from('nada de png acá')) } })).status, 400);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40"><rect width="60" height="40" fill="#fc0"/></svg>';
    const s = await pedir('POST', '/api/cartel/fondo', { cuerpo: { svg } });
    assert.strictEqual(s.status, 200);
    const archivo = s.json.fondo.archivo;
    assert.ok(/^fondo-\d+\.svg$/.test(archivo), archivo);
    assert.ok(!fs.existsSync(path.join(datos, 'fondos', 'fondo-5.png')), 'el fondo anterior se borra');
    const gs = await pedir('GET', '/cartel/' + archivo, { remoto: true, cookie });
    assert.strictEqual(gs.status, 200);
    assert.strictEqual(gs.headers['content-type'], 'image/svg+xml');
    assert.ok(/sandbox/.test(gs.headers['content-security-policy']));
    assert.ok(/default-src 'none'/.test(gs.headers['content-security-policy']));
    assert.strictEqual(gs.cuerpo.toString(), svg);
    const d = await pedir('DELETE', '/api/cartel/fondo', { cuerpo: { color: '#123456' } });
    assert.deepStrictEqual(d.json.fondo, { tipo: 'color', color: '#123456' });
    assert.ok(!fs.existsSync(path.join(datos, 'fondos', archivo)));
  });

  await prueba('estado del admin', async () => {
    const r = await pedir('GET', '/api/estado');
    assert.deepStrictEqual(r.json, { fotos: 1, propuestas: 0, datos });
    const t = (await pedir('GET', '/api/tunel')).json;
    assert.strictEqual(t.estado, 'cerrado');
    assert.strictEqual(typeof t.instalar, 'string');
  });

  await prueba('cambiar la clave invalida la cookie', async () => {
    assert.strictEqual((await pedir('PUT', '/api/ajustes', { cuerpo: { clave: 'otra-clave' } })).status, 200);
    assert.strictEqual((await pedir('GET', '/api/fotos', { remoto: true, cookie })).status, 401);
    assert.strictEqual((await pedir('POST', '/api/login', { cuerpo: { clave: 'secreta1' }, remoto: '192.0.2.50' })).status, 403);
    assert.strictEqual((await pedir('POST', '/api/login', { cuerpo: { clave: 'otra-clave' }, remoto: '192.0.2.50' })).status, 200);
  });

  // ---- Túnel con un cloudflared falso ----
  const falso = path.join(__dirname, 'cloudflared-falso.js');
  const nuevo = () => crearTunel({ puerto: PUERTO, bin: process.execPath, args: [falso], log: () => {} });

  await prueba('túnel: abrir, link y cerrar', async () => {
    const t = nuevo();
    assert.strictEqual(t.abrir(1).estado, 'abriendo');
    await hasta(() => t.estado().estado === 'abierto', 10000, 'túnel abierto');
    const e = t.estado();
    assert.strictEqual(e.url, 'https://prueba-falsa-uno.trycloudflare.com');
    assert.ok(Math.abs(e.cierra - e.desde - 3600e3) < 5);
    assert.strictEqual(t.cerrar().estado, 'cerrado');
    assert.strictEqual(t.estado().url, null);
  });

  await prueba('túnel: auto-cierre y reprogramar', async () => {
    const t = nuevo();
    t.abrir(1);
    await hasta(() => t.estado().estado === 'abierto', 10000, 'túnel abierto');
    t.reprogramar(0.4 / 3600); // 0,4 s desde que se abrió
    await hasta(() => t.estado().estado === 'cerrado', 5000, 'auto-cierre');
  });

  await prueba('túnel: sin cloudflared', async () => {
    const t = crearTunel({ puerto: PUERTO, bin: path.join(datos, 'no-existe-cloudflared'), log: () => {} });
    t.abrir(1);
    await hasta(() => t.estado().estado === 'sin-cloudflared', 5000, 'sin-cloudflared');
    assert.ok(t.estado().instalar.length > 0);
  });

  await prueba('túnel: si cloudflared se cae, queda en error', async () => {
    const t = crearTunel({ puerto: PUERTO, bin: process.execPath, args: ['-e', 'process.exit(3)'], log: () => {} });
    t.abrir(1);
    await hasta(() => t.estado().estado === 'error', 5000, 'error');
    assert.ok(/código 3/.test(t.estado().error), t.estado().error);
  });
}

main().then(() => {
  console.log(`\n${pasaron} pruebas bien.`);
}, (e) => {
  console.error(e && e.stack);
  process.exitCode = 1;
}).finally(() => {
  if (servidor) servidor.kill();
  if (datos) setTimeout(() => { try { fs.rmSync(datos, { recursive: true, force: true }); } catch {} }, 300);
});
