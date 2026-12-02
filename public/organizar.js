'use strict';
// Pestaña Organizar: solo se baja en la PC que corre el servidor.
// Usa el mismo editor que "Armar", con modo = 'base': los elementos son los textos del cartel.
const organizar = (() => {
  const MSG_GRUPO = (url, clave) => `¡Armemos el cartel! Entrá a ${url} · clave: ${clave}. Subí tus fotos, armá tu versión y publicala.`;
  let ajustes = { clave: '', horas: 48 };
  let tunel = { estado: 'cerrado' };
  let tPut = 0, enVuelo = null, otraVez = false, iniciado = false, tTunel = 0;

  const nota = (sel, t, mal) => { const p = $(sel); p.textContent = t || ''; p.classList.toggle('mal', !!mal); };
  const guardado = (t, mal) => nota('#o-guardado', t, mal);

  // ---- Guardar el cartel (PUT diferido) ----
  const limpio = (t) => ({ id: t.id, texto: t.texto, fuente: t.fuente, color: t.color,
    x: clamp(t.x, -1000, 1000), y: clamp(t.y, -1000, 1000), tam: clamp(t.tam, 0.2, 500), rot: ((t.rot % 360) + 360) % 360 > 180 ? ((t.rot % 360) + 360) % 360 - 360 : ((t.rot % 360) + 360) % 360 });
  function programar() { clearTimeout(tPut); tPut = setTimeout(enviar, 600); guardado('Guardando…'); }
  async function enviar(extra) {
    tPut = 0;
    if (enVuelo) { otraVez = true; return enVuelo; }
    enVuelo = (async () => {
      try {
        const r = await api('PUT', '/api/cartel', { titulo: cartel.titulo, ancho: cartel.ancho, alto: cartel.alto, banda: cartel.banda, textos: cartel.textos.map(limpio), ...(extra || {}) });
        aplicarRespuesta(r, false);
        guardado('Guardado. El grupo lo ve en menos de un minuto.');
      } catch (e) { guardado('No se pudo guardar: ' + e.message, true); }
    })();
    await enVuelo; enVuelo = null;
    if (otraVez) { otraVez = false; return enviar(); }
  }
  // Del servidor se toman rev y fondo; los textos quedan como están en pantalla (se pueden estar moviendo).
  async function aplicarRespuesta(r, conTextos) {
    if (!r) return;
    cartel.rev = r.rev; cartel.fondo = r.fondo;
    if (conTextos) { cartel.textos = r.textos.map(normalizarTexto); cartel.ancho = r.ancho; cartel.alto = r.alto; cartel.titulo = r.titulo; }
    pintarFondo();
    await prepararCartel();
    baseClave = ''; render();
  }

  // ---- 1. Cartel ----
  function pintarCartel() {
    if (document.activeElement !== $('#o-titulo')) $('#o-titulo').value = cartel.titulo || '';
    $('#o-ancho').value = cartel.ancho; $('#o-alto').value = cartel.alto; $('#o-banda').value = cartel.banda;
    $('#o-aplicar-medida').disabled = true;
    pintarFondo();
  }
  function pintarFondo() {
    const img = cartel.fondo.tipo === 'imagen';
    $('#o-fondo-color').checked = !img; $('#o-fondo-imagen').checked = img;
    if (!img) $('#o-color').value = cartel.fondo.color;
    $('#o-quitar-fondo').hidden = !img;
  }
  $('#o-titulo').addEventListener('input', (e) => { cartel.titulo = e.target.value.slice(0, 80); pintarTitulo(); programar(); });
  $('#o-titulo').addEventListener('change', () => { if (!cartel.titulo.trim()) { cartel.titulo = 'Cartel de fotos'; pintarCartel(); pintarTitulo(); } });

  const leerCm = (sel) => Math.round(parseFloat(String($(sel).value).replace(',', '.')) * 100) / 100;
  const medidaPedida = () => ({ ancho: leerCm('#o-ancho'), alto: leerCm('#o-alto'), banda: leerCm('#o-banda') });
  async function cambiarMedida() {
    const m = medidaPedida(), a = m.ancho, l = m.alto, b = m.banda;
    if (!(a >= 10 && a <= 500 && l >= 10 && l <= 500)) { guardado('La medida tiene que estar entre 10 y 500 cm.', true); return; }
    const maxB = Math.floor((Math.min(a, l) / 2 - 1) * 100) / 100;
    if (!(b >= 0 && b <= maxB)) { guardado(`El grosor de las bandas tiene que estar entre 0 y ${n1(maxB)} cm.`, true); return; }
    if (mismaMedida(m, cartel)) { pintarCartel(); return; }
    let n = 0; try { n = (await api('GET', '/api/estado')).propuestas || 0; } catch {}
    if (n && !confirm(`Ya hay ${n} propuesta${n > 1 ? 's' : ''} hecha${n > 1 ? 's' : ''} para el cartel de ${descMedida(cartel)}. Van a quedar marcadas como "cartel anterior" y cada uno va a poder ajustar la suya. ¿Cambiar la medida igual?`)) { pintarCartel(); return; }
    // Tus textos acompañan el cambio de tamaño (se puede deshacer).
    const kx = a / cartel.ancho, ky = l / cartel.alto, k = Math.min(kx, ky);
    for (const t of cartel.textos) { t.x *= kx; t.y *= ky; t.tam = clamp(t.tam * k, MIN_TAM, MAX_TAM); }
    cartel.ancho = a; cartel.alto = l; cartel.banda = b;
    vz = 1; guardar(); rearmarTodo(); pintarZoom(); pintarCartel();
  }
  const marcarCambio = () => { $('#o-aplicar-medida').disabled = mismaMedida(medidaPedida(), cartel); };
  for (const id of ['#o-ancho', '#o-alto', '#o-banda']) {
    $(id).addEventListener('input', marcarCambio);
    $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') cambiarMedida(); });
  }
  $('#o-aplicar-medida').addEventListener('click', cambiarMedida);

  async function fondoColor(color) {
    try {
      const r = cartel.fondo.tipo === 'imagen'
        ? await api('DELETE', '/api/cartel/fondo', { color })
        : (await flush(), await api('PUT', '/api/cartel', { titulo: cartel.titulo, ancho: cartel.ancho, alto: cartel.alto, banda: cartel.banda, textos: cartel.textos.map(limpio), fondo: { tipo: 'color', color } }));
      await aplicarRespuesta(r, false);
      guardado('Fondo guardado.');
    } catch (e) { guardado('No se pudo cambiar el fondo: ' + e.message, true); pintarFondo(); }
  }
  async function flush() { if (tPut) { clearTimeout(tPut); await enviar(); } else if (enVuelo) await enVuelo; }
  $('#o-color').addEventListener('change', (e) => fondoColor(e.target.value));
  $('#o-fondo-color').addEventListener('change', () => fondoColor($('#o-color').value));
  $('#o-fondo-imagen').addEventListener('change', () => { if (cartel.fondo.tipo !== 'imagen') { pintarFondo(); $('#o-subir-fondo').click(); } });
  $('#o-quitar-fondo').addEventListener('click', () => fondoColor($('#o-color').value));

  // SVG: se normaliza una vez acá (width/height desde el viewBox y preserveAspectRatio="none") para que se estire igual en todos lados.
  function normalizarSvg(txt) {
    const doc = new DOMParser().parseFromString(txt, 'image/svg+xml');
    const raiz = doc.documentElement;
    if (!raiz || raiz.nodeName.toLowerCase() !== 'svg' || doc.getElementsByTagName('parsererror').length) throw new Error('no se pudo leer el SVG');
    let vb = (raiz.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    if (vb.length !== 4 || !(vb[2] > 0) || !(vb[3] > 0) || vb.some(v => !isFinite(v))) {
      const w = parseFloat(raiz.getAttribute('width')), h = parseFloat(raiz.getAttribute('height'));
      if (!(w > 0 && h > 0)) throw new Error('el SVG no tiene viewBox ni medidas');
      vb = [0, 0, w, h];
      raiz.setAttribute('viewBox', vb.join(' '));
    }
    raiz.setAttribute('width', String(vb[2])); raiz.setAttribute('height', String(vb[3]));
    raiz.setAttribute('preserveAspectRatio', 'none');
    return { svg: new XMLSerializer().serializeToString(doc), conTextos: doc.getElementsByTagName('text').length > 0 };
  }
  const leer = (file, como) => new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => mal(new Error('no se pudo leer el archivo')); r[como](file); });
  $('#o-subir-fondo').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0]; e.target.value = '';
    if (!file) { pintarFondo(); return; }
    guardado('Subiendo el fondo…');
    try {
      let cuerpo, aviso2 = '';
      if (/svg/i.test(file.type) || /\.svg$/i.test(file.name)) {
        const n = normalizarSvg(await leer(file, 'readAsText'));
        cuerpo = { svg: n.svg };
        if (n.conTextos) aviso2 = ' Ojo: el SVG tiene textos; si no se ven bien, pasalos a trazos (curvas) antes de subirlo.';
      } else {
        const img = await decodificar(file);
        const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
        const png = file.type === 'image/png';
        if (Math.max(iw, ih) > 4000 || file.size > 6e6 || !/^image\/(png|jpeg|webp)$/.test(file.type)) cuerpo = { imagen: reducir(img, 4000, 0.9, png ? 'image/png' : 'image/jpeg').url };
        else cuerpo = { imagen: await leer(file, 'readAsDataURL') };
        if (img.close) img.close();
      }
      await flush();
      await aplicarRespuesta(await api('POST', '/api/cartel/fondo', cuerpo), false);
      guardado('Fondo guardado.' + aviso2, !!aviso2);
    } catch (err) { guardado('No se pudo subir el fondo: ' + err.message, true); pintarFondo(); }
  });
  $('#o-texto').addEventListener('click', agregarTexto);

  // ---- 2. Clave ----
  function pintarClave() {
    if (document.activeElement !== $('#o-clave')) $('#o-clave').value = ajustes.clave || '';
    $('#o-horas').value = ajustes.horas;
    if (!ajustes.clave) nota('#o-clave-estado', 'Todavía no hay clave: sin clave el grupo no puede entrar.', true);
    pintarTunel();
  }
  async function guardarAjustes(cambios, ok) {
    try {
      ajustes = await api('PUT', '/api/ajustes', cambios);
      yo.configurado = !!ajustes.clave;
      nota('#o-clave-estado', ok); pintarClave();
    } catch (e) { nota('#o-clave-estado', e.message, true); }
  }
  $('#o-guardar-clave').addEventListener('click', () => {
    const c = $('#o-clave').value.trim();
    if (!c) { nota('#o-clave-estado', 'Escribí una clave.', true); return; }
    guardarAjustes({ clave: c }, 'Clave guardada.' + (ajustes.clave && ajustes.clave !== c ? ' Los que ya habían entrado tienen que poner la nueva.' : ''));
  });
  $('#o-clave').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#o-guardar-clave').click(); });
  $('#o-horas').addEventListener('change', (e) => {
    const h = Math.round(+e.target.value);
    guardarAjustes({ horas: h }, `El link se cierra solo a las ${h} horas de abrirlo.`);
  });

  // ---- 3. Link ----
  const fecha = (ms) => new Date(ms).toLocaleString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  let qrHecho = '';
  function pintarTunel() {
    const t = tunel, e = t.estado;
    $('#t-cerrado').hidden = e !== 'cerrado';
    $('#t-abriendo').hidden = e !== 'abriendo';
    $('#t-abierto').hidden = e !== 'abierto';
    $('#t-sin').hidden = e !== 'sin-cloudflared';
    $('#t-error').hidden = e !== 'error';
    $('#o-abrir').disabled = !ajustes.clave;
    nota('#o-abrir-nota', ajustes.clave ? 'Se abre un link público (por cloudflared) para que el grupo entre desde el celu.' : 'Primero poné la clave del grupo.');
    if (e === 'abierto' && t.url) {
      const a = $('#o-url'); a.href = t.url; a.textContent = t.url;
      if (qrHecho !== t.url) { try { QR.dibujar($('#o-qr'), t.url); qrHecho = t.url; } catch (err) { console.error(err); } }
      nota('#o-cierra', t.cierra ? `Se cierra solo el ${fecha(t.cierra)}` : '');
    }
    if (e === 'sin-cloudflared') {
      $('#o-instalar').textContent = t.instalar || 'Instalá cloudflared y probá de nuevo.';
    }
    if (e === 'error') $('#o-error').textContent = t.error || 'No se pudo abrir el link.';
  }
  async function leerTunel() {
    clearTimeout(tTunel);
    try { tunel = await api('GET', '/api/tunel'); pintarTunel(); } catch {}
    if (vista === 'org') tTunel = setTimeout(leerTunel, tunel.estado === 'abriendo' ? 1500 : 10000);
  }
  async function accionTunel(ruta) {
    nota('#o-tunel-msg', '');
    try { tunel = await api('POST', ruta); pintarTunel(); }
    catch (e) { nota('#o-tunel-msg', e.message, true); }
    leerTunel();
  }
  $('#o-abrir').addEventListener('click', () => accionTunel('/api/tunel/abrir'));
  $('#o-reintentar').addEventListener('click', () => accionTunel('/api/tunel/abrir'));
  $('#o-reintentar2').addEventListener('click', () => accionTunel('/api/tunel/abrir'));
  $('#o-cerrar').addEventListener('click', () => { if (confirm('¿Cerrar el link? Nadie más va a poder entrar hasta que lo abras de nuevo.')) accionTunel('/api/tunel/cerrar'); });
  async function copiar(texto, ok) {
    try { await navigator.clipboard.writeText(texto); nota('#o-tunel-msg', ok); }
    catch {
      // Sin portapapeles: se deja seleccionado para copiar a mano.
      const ta = document.createElement('textarea'); ta.value = texto; document.body.appendChild(ta); ta.select();
      let hecho = false; try { hecho = document.execCommand('copy'); } catch {}
      ta.remove();
      nota('#o-tunel-msg', hecho ? ok : 'No se pudo copiar. Copialo a mano: ' + texto, !hecho);
    }
  }
  $('#o-copiar').addEventListener('click', () => copiar(MSG_GRUPO(tunel.url, ajustes.clave), 'Mensaje copiado. Pegalo en el grupo.'));
  $('#o-copiar-cmd').addEventListener('click', () => copiar(tunel.instalar || '', 'Comando copiado.'));

  // ---- 4. Datos ----
  async function leerEstado() {
    try {
      const d = await api('GET', '/api/estado');
      nota('#o-datos', `${d.fotos} foto${d.fotos === 1 ? '' : 's'} · ${d.propuestas} propuesta${d.propuestas === 1 ? '' : 's'}. Todo se guarda en ${d.datos}`);
    } catch {}
  }

  async function mostrar() {
    if (!iniciado) {
      iniciado = true;
      try { aplicarCartel(await api('GET', '/api/cartel')); await prepararCartel(); } catch {}
      try { ajustes = await api('GET', '/api/ajustes'); } catch {}
      reiniciarHistoria();
    }
    pintarCartel(); pintarClave(); leerTunel(); leerEstado();
  }
  return {
    mostrar,
    // Cambió algo del cartel en el editor (o por deshacer).
    alCambiar(cambiaMedida) {
      if (cambiaMedida) { pintarCartel(); vz = 1; }
      programar();
    },
    pendiente: () => !!(tPut || enVuelo),
  };
})();
window.organizar = organizar;
