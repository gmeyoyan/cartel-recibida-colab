// Túnel rápido de Cloudflare: lanza `cloudflared tunnel --url http://127.0.0.1:<puerto>`,
// lee el link *.trycloudflare.com de su salida y lo cierra solo pasadas N horas.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const HORA = 60 * 60e3;
const ESPERA_LINK = 60e3;   // si en este tiempo no aparece el link, es error
const GRACIA = 8e3;         // con el link visto, se da por abierto aunque no aparezca "Registered"

const INSTALAR = {
  win32: 'winget install --id Cloudflare.cloudflared',
  darwin: 'brew install cloudflared',
}[process.platform] || 'Bajalo de https://github.com/cloudflare/cloudflared/releases';

// Todos los cloudflared lanzados: se matan al salir para no dejar procesos huérfanos.
const hijos = new Set();
function matarTodos() { for (const h of hijos) { try { h.kill(); } catch {} } hijos.clear(); }
process.on('exit', matarTodos);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(s, () => { matarTodos(); process.exit(0); });
}

// Busca el binario en el PATH y después en las rutas típicas de instalación.
function buscarBinario() {
  const win = process.platform === 'win32';
  const nombre = win ? 'cloudflared.exe' : 'cloudflared';
  const env = process.env;
  const fijas = win
    ? [path.join(env.ProgramFiles || 'C:\\Program Files', 'cloudflared'),
       path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'cloudflared'),
       env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')]
    : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
  const dirs = (env.PATH || env.Path || '').split(path.delimiter).concat(fijas).filter(Boolean);
  for (const d of dirs) {
    const f = path.join(d, nombre);
    try { if (fs.statSync(f).isFile()) return f; } catch {}
  }
  return null;
}

// bin y args son opcionales (las pruebas usan un cloudflared falso).
function crearTunel({ puerto, bin, args, log = console.log } = {}) {
  const vacio = (estado, error = null) => ({ estado, url: null, desde: null, cierra: null, error });
  let e = vacio('cerrado');
  let hijo = null;
  let tEspera = null, tGracia = null, tCierre = null;

  const estado = () => ({ ...e, instalar: INSTALAR });

  function terminar(nuevo, error) {
    const h = hijo; hijo = null;
    if (h) { hijos.delete(h); try { h.kill(); } catch {} }
    for (const t of [tEspera, tGracia, tCierre]) clearTimeout(t);
    e = vacio(nuevo, error);
  }

  // setTimeout admite hasta ~24 días; para plazos más largos se encadena.
  function programarCierre() {
    clearTimeout(tCierre);
    const falta = e.cierra - Date.now();
    if (falta <= 0) { log('[túnel] Pasó el tiempo: se cerró el link.'); return terminar('cerrado'); }
    tCierre = setTimeout(programarCierre, Math.min(falta, 2 ** 31 - 1));
    tCierre.unref();
  }

  function abrir(horas) {
    if (hijo) return estado(); // ya está abriendo o abierto
    const exe = bin || buscarBinario();
    if (!exe) { e = vacio('sin-cloudflared'); return estado(); }
    const a = args || ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${puerto}`];
    let h;
    try { h = spawn(exe, a, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); }
    catch (err) { e = vacio('error', 'No se pudo lanzar cloudflared: ' + err.message); return estado(); }
    hijo = h; hijos.add(h);
    const ahora = Date.now();
    e = { estado: 'abriendo', url: null, desde: ahora, cierra: ahora + horas * HORA, error: null };
    programarCierre();

    let registrado = false, ultima = '';
    const listo = () => {
      if (hijo !== h || e.estado !== 'abriendo' || !e.url) return;
      clearTimeout(tEspera); clearTimeout(tGracia);
      e.estado = 'abierto';
      log(`[túnel] Abierto: ${e.url}`);
    };
    const linea = (l) => {
      if (l.trim()) ultima = l.trim().slice(0, 300);
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(l);
      if (m && !e.url && !/^https:\/\/api\./i.test(m[0])) {
        e.url = m[0];
        if (registrado) listo();
        else { tGracia = setTimeout(listo, GRACIA); tGracia.unref(); }
      }
      if (/Registered tunnel connection/i.test(l)) { registrado = true; listo(); }
    };
    // cloudflared escribe en stderr; se leen las dos salidas por línea completa.
    for (const flujo of [h.stdout, h.stderr]) {
      let resto = '';
      flujo.setEncoding('utf8');
      flujo.on('data', (c) => {
        if (hijo !== h) return;
        const partes = (resto + c).split(/\r?\n/);
        resto = partes.pop().slice(-4000);
        partes.forEach(linea);
      });
    }
    h.on('error', (err) => {
      hijos.delete(h);
      if (hijo !== h) return;
      if (err.code === 'ENOENT') terminar('sin-cloudflared');
      else terminar('error', 'No se pudo lanzar cloudflared: ' + err.message);
    });
    h.on('exit', (code) => {
      hijos.delete(h);
      if (hijo !== h) return;
      terminar('error', `cloudflared se cerró (código ${code}). ${ultima}`.trim());
    });
    tEspera = setTimeout(() => {
      if (hijo === h && e.estado === 'abriendo')
        terminar('error', 'cloudflared no dio un link en 60 segundos. ¿Hay internet?');
    }, ESPERA_LINK);
    tEspera.unref();
    return estado();
  }

  function cerrar() {
    if (hijo) log('[túnel] Cerrado.');
    terminar('cerrado');
    return estado();
  }

  // Cambia las horas de un link ya abierto (cuentan desde que se abrió).
  function reprogramar(horas) {
    if (!hijo) return estado();
    e.cierra = e.desde + horas * HORA;
    programarCierre();
    return estado();
  }

  return { abrir, cerrar, reprogramar, estado };
}

module.exports = { crearTunel, buscarBinario, INSTALAR };
