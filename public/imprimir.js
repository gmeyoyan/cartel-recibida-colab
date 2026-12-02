'use strict';
// Fotos para imprimir: un PDF con cada foto a su tamaño real, más una hoja con el mapa de dónde va cada una.
// Usa lo de cartel.js (est, cartel, geo, dibujarCartel, cargarImg, aBlob, ...).

// Escritor de PDF mínimo: páginas con JPEG (DCTDecode), líneas y texto Helvetica (WinAnsi).
const PT = 72 / 2.54; // puntos por cm
const PAPELES = { a4: { n: 'A4', w: 21, h: 29.7 }, a3: { n: 'A3', w: 29.7, h: 42 }, carta: { n: 'Carta', w: 21.59, h: 27.94 } };
const f2 = (v) => (Math.round(v * 100) / 100).toString();
// Texto a WinAnsi (Latin-1 + los pocos símbolos que hacen falta); lo demás se reemplaza.
function winAnsi(s) {
  let o = '';
  for (const ch of String(s)) {
    let c = ch.codePointAt(0);
    if (ch === '→') { o += '->'; continue; }
    if (ch === '≈') { o += '~'; continue; }
    if (ch === '–' || ch === '—') { o += '-'; continue; }
    if (ch === '’' || ch === '‘') { o += "'"; continue; }
    if (ch === '“' || ch === '”') { o += '"'; continue; }
    if (c > 255) c = 63; // ?
    const t = String.fromCharCode(c);
    o += (t === '(' || t === ')' || t === '\\') ? '\\' + t : t;
  }
  return o;
}
class PDF {
  constructor() { this.objs = []; this.pages = []; this.imgs = []; }
  obj(partes) { this.objs.push(partes); return this.objs.length; } // número de objeto (1..)
  imagen(jpegBytes, wpx, hpx) {
    const id = this.obj([`<< /Type /XObject /Subtype /Image /Width ${wpx} /Height ${hpx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`, jpegBytes, '\nendstream']);
    const nombre = 'Im' + (this.imgs.length + 1); this.imgs.push({ id, nombre });
    return nombre;
  }
  pagina(wcm, hcm) { const p = { w: wcm * PT, h: hcm * PT, hcm, ops: [], usa: new Set() }; this.pages.push(p); return p; }
  // coordenadas en cm desde arriba a la izquierda
  dibujarImagen(p, nombre, x, y, w, h, girada) {
    p.usa.add(nombre);
    const X = x * PT, Yb = (p.hcm - y - h) * PT, W = w * PT, Hh = h * PT;
    // girada: la imagen (ancho w', alto h') ocupa una caja de h' x w' rotada 90° (antihorario)
    if (girada) p.ops.push(`q 0 ${f2(Hh)} ${f2(-W)} 0 ${f2(X + W)} ${f2(Yb)} cm /${nombre} Do Q`);
    else p.ops.push(`q ${f2(W)} 0 0 ${f2(Hh)} ${f2(X)} ${f2(Yb)} cm /${nombre} Do Q`);
  }
  linea(p, x1, y1, x2, y2, gris, anchoPt) {
    p.ops.push(`q ${gris} G ${anchoPt} w ${f2(x1 * PT)} ${f2((p.hcm - y1) * PT)} m ${f2(x2 * PT)} ${f2((p.hcm - y2) * PT)} l S Q`);
  }
  rect(p, x, y, w, h, gris, anchoPt) {
    p.ops.push(`q ${gris} G ${anchoPt} w ${f2(x * PT)} ${f2((p.hcm - y - h) * PT)} ${f2(w * PT)} ${f2(h * PT)} re S Q`);
  }
  // y = línea de base en cm desde arriba; negrita opcional; color gris 0..1 o [r,g,b]
  texto(p, x, y, tam, s, negrita, color) {
    const c = Array.isArray(color) ? color.join(' ') + ' rg' : (color == null ? 0 : color) + ' g';
    p.ops.push(`q BT ${c} /${negrita ? 'F2' : 'F1'} ${tam} Tf ${f2(x * PT)} ${f2((p.hcm - y) * PT)} Td (${winAnsi(s)}) Tj ET Q`);
  }
  generar() {
    const fuente = this.obj(['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']);
    const fuenteN = this.obj(['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']);
    const idPages = this.objs.length + 1; this.objs.push(null);
    const kids = [];
    for (const p of this.pages) {
      const cont = p.ops.join('\n');
      const idC = this.obj([`<< /Length ${cont.length} >>\nstream\n`, cont, '\nendstream']);
      const xo = this.imgs.filter(i => p.usa.has(i.nombre)).map(i => `/${i.nombre} ${i.id} 0 R`).join(' ');
      kids.push(this.obj([`<< /Type /Page /Parent ${idPages} 0 R /MediaBox [0 0 ${f2(p.w)} ${f2(p.h)}] /Contents ${idC} 0 R /Resources << /Font << /F1 ${fuente} 0 R /F2 ${fuenteN} 0 R >> /XObject << ${xo} >> >> >>`]));
    }
    this.objs[idPages - 1] = [`<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`];
    const cat = this.obj([`<< /Type /Catalog /Pages ${idPages} 0 R >>`]);
    // armar bytes (los textos son Latin-1: 1 char = 1 byte)
    const partes = [], offs = []; let n = 0;
    const add = (x) => { const b = typeof x === 'string' ? latin1(x) : x; partes.push(b); n += b.length; };
    add('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    this.objs.forEach((o, i) => { offs.push(n); add(`${i + 1} 0 obj\n`); for (const x of o) add(x); add('\nendobj\n'); });
    const xref = n;
    add(`xref\n0 ${this.objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
    add(`trailer\n<< /Size ${this.objs.length + 1} /Root ${cat} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(partes, { type: 'application/pdf' });
  }
}
function latin1(s) { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; }
async function canvasAJpeg(c, q) { return new Uint8Array(await (await aBlob(c, 'image/jpeg', q)).arrayBuffer()); }

// Dónde va cada foto: con marco, en qué banda; sin marco, tercios del cartel. Siempre con los cm.
function dondeVa(it) {
  const cm = `(centro a ${n1(it.x)} cm del borde izq. y ${n1(it.y)} cm de arriba)`;
  if (cartel.banda > 0) {
    const d = { arriba: it.y, abajo: cartel.alto - it.y, izquierda: it.x, derecha: cartel.ancho - it.x };
    const lado = Object.keys(d).reduce((a, k) => (d[k] < d[a] ? k : a));
    if (d[lado] > cartel.banda) return `sobre el hueco ${cm}`;
    if (lado === 'arriba' || lado === 'abajo') return `banda de ${lado}, a ${n1(it.x)} cm de la esquina izquierda ${cm}`;
    return `banda ${lado}, a ${n1(it.y)} cm de la esquina de arriba ${cm}`;
  }
  return dondeVaTercios(it);
}
function dondeVaTercios(it) {
  const tx = it.x / cartel.ancho, ty = it.y / cartel.alto;
  const v = ty < 1 / 3 ? 'arriba' : ty > 2 / 3 ? 'abajo' : 'al medio';
  const h = tx < 1 / 3 ? 'a la izquierda' : tx > 2 / 3 ? 'a la derecha' : 'al centro';
  const zona = v === 'al medio' && h === 'al centro' ? 'en el centro' : `${v}, ${h}`;
  return `${zona} (centro a ${n1(it.x)} cm del borde izq. y ${n1(it.y)} cm de arriba)`;
}
function anguloTexto(r) {
  let a = ((r % 360) + 540) % 360 - 180;
  a = Math.round(a);
  return a === 0 ? '0°' : (a > 0 ? '+' : '') + a + '°';
}

// Empaquetado en estantes: cada caja ocupa w x (h + rótulo); se permite girar 90° si conviene.
const ROTULO = 0.5, SEP = 0.4, MARGEN_HOJA = 1;
function empaquetar(lista, papel) {
  const AW = papel.w - 2 * MARGEN_HOJA, AH = papel.h - 2 * MARGEN_HOJA;
  const cajas = lista.map(f => {
    // si no entra en la hoja ni derecha ni girada, se achica (y se avisa)
    const e1 = Math.min(AW / f.w, (AH - ROTULO) / f.h), e2 = Math.min(AW / f.h, (AH - ROTULO) / f.w);
    const escala = Math.min(1, Math.max(e1, e2));
    return { f, w: f.w * escala, h: f.h * escala, escala };
  }).sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || Math.min(b.w, b.h) - Math.min(a.w, a.h));
  const paginas = [];
  let pag = null, x = 0, y = 0, alto = 0;
  const hojaNueva = () => { pag = []; paginas.push(pag); x = 0; y = 0; alto = 0; };
  hojaNueva();
  for (const c of cajas) {
    const ops = [{ w: c.w, h: c.h, girada: false }, { w: c.h, h: c.w, girada: true }]
      .filter(o => o.w <= AW + 1e-6 && o.h + ROTULO <= AH + 1e-6);
    // 1) en el estante actual: primero las que no lo hacen más alto, la más angosta
    let elegida = ops.filter(o => x + o.w <= AW + 1e-6 && y + Math.max(alto, o.h + ROTULO) <= AH + 1e-6)
      .sort((a, b) => (Math.max(alto, a.h + ROTULO) - Math.max(alto, b.h + ROTULO)) || (a.w - b.w))[0];
    if (!elegida) {
      // 2) estante nuevo (o 3) hoja nueva), acostada si así el estante queda más bajo
      if (x > 0) { y += alto + SEP; x = 0; alto = 0; }
      const baja = ops.slice().sort((a, b) => a.h - b.h);
      elegida = baja.find(o => y + o.h + ROTULO <= AH + 1e-6);
      if (!elegida) { hojaNueva(); elegida = baja[0]; }
    } else if (x === 0) {
      elegida = ops.filter(o => y + o.h + ROTULO <= AH + 1e-6).sort((a, b) => a.h - b.h)[0] || elegida;
    }
    pag.push({ ...c, ...elegida, x: MARGEN_HOJA + x, y: MARGEN_HOJA + y });
    x += elegida.w + SEP; alto = Math.max(alto, elegida.h + ROTULO);
  }
  return paginas.filter(p => p.length);
}

// Foto recortada/espejada a 300 dpi (sin pasar la resolución de la original)
async function fotoParaImprimir(it) {
  const img = await cargarImg(urlFoto(it.src));
  if (!img) throw new Error('no se pudo cargar una foto');
  const g = geo(it);
  const nw = img.naturalWidth, nh = img.naturalHeight;
  const sw = g.cw * nw, sh = g.ch * nh;                 // píxeles de la parte visible
  const quiere = g.iw / 2.54 * 300;                     // píxeles de ancho a 300 dpi
  const k = Math.min(1, quiere / sw);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  if (it.flip) { x.translate(c.width, 0); x.scale(-1, 1); }
  x.drawImage(img, it.crop.l * nw, it.crop.t * nh, sw, sh, 0, 0, c.width, c.height);
  return { jpeg: await canvasAJpeg(c, 0.92), wpx: c.width, hpx: c.height, dpi: c.width / (g.iw / 2.54), ampliada: quiere / sw };
}

const fotosDelDiseno = () => est.items.filter(esFoto);

async function armarPDF(claveP, progreso) {
  const papel = PAPELES[claveP] || PAPELES.a4;
  const pdf = new PDF();
  const lista = fotosDelDiseno();
  const avisos = [];
  // ---- mapa: el cartel entero con un número en cada foto ----
  progreso('Armando el mapa…');
  const mini = await dibujarCartel(1600);
  const k = mini.k, mx = mini.getContext('2d');
  lista.forEach((it, i) => {
    const cx = it.x * k, cy = it.y * k, r = 26;
    mx.beginPath(); mx.arc(cx, cy, r, 0, Math.PI * 2); mx.fillStyle = '#ffffff'; mx.fill();
    mx.lineWidth = 5; mx.strokeStyle = '#c8508a'; mx.stroke();
    mx.fillStyle = '#23213a'; mx.font = 'bold 30px Helvetica, Arial, sans-serif'; mx.textAlign = 'center'; mx.textBaseline = 'middle';
    mx.fillText(String(i + 1), cx, cy + 1);
  });
  const imMapa = pdf.imagen(await canvasAJpeg(mini, 0.88), mini.width, mini.height);
  let p = pdf.pagina(papel.w, papel.h);
  const M = MARGEN_HOJA, AW = papel.w - 2 * M;
  pdf.texto(p, M, M + 0.6, 16, `${cartel.titulo || 'Cartel'} — fotos para imprimir`, true);
  pdf.texto(p, M, M + 1.25, 9.5, `Imprimí al 100 % / tamaño real, sin "ajustar a la página". Papel: ${papel.n}. ${lista.length} foto${lista.length > 1 ? 's' : ''}. Cartel de ${descMedida(cartel)}.`, false, 0.2);
  // el mapa ocupa el ancho, salvo que el cartel sea muy alto
  let mw = AW, mh = mw * cartel.alto / cartel.ancho;
  const maxH = papel.h * 0.55;
  if (mh > maxH) { mh = maxH; mw = mh * cartel.ancho / cartel.alto; }
  const my = M + 1.7;
  pdf.dibujarImagen(p, imMapa, M, my, mw, mh, false);
  pdf.rect(p, M, my, mw, mh, 0.8, 0.5);
  // regla de control de 10 cm
  let y = my + mh + 1.1;
  pdf.texto(p, M, y - 0.35, 8.5, 'Regla de control: medila con una regla de verdad, tiene que dar 10 cm.', false, 0.25);
  pdf.linea(p, M, y, M + 10, y, 0, 0.8);
  for (let i = 0; i <= 20; i++) {
    const xx = M + i * 0.5, largo = i % 2 === 0 ? 0.35 : 0.2;
    pdf.linea(p, xx, y, xx, y + largo, 0, 0.6);
    if (i % 2 === 0) pdf.texto(p, xx - (i >= 20 ? 0.12 : 0.05), y + 0.7, 7, String(i / 2));
  }
  pdf.texto(p, M + 10.4, y + 0.3, 8, '10 cm', true);
  y += 1.6;
  pdf.texto(p, M, y, 11, 'Dónde va cada foto', true);
  y += 0.6;
  const lineas = lista.map((it, i) => {
    const g = geo(it);
    return `#${i + 1} → ${dondeVa(it)} · ${n1(g.iw)} × ${n1(g.ih)} cm · rotación ≈ ${anguloTexto(it.rot)}${it.flip ? ' · espejada' : ''}`;
  });
  for (const l of lineas) {
    if (y > papel.h - M - 0.3) { p = pdf.pagina(papel.w, papel.h); y = M + 0.5; }
    pdf.texto(p, M, y, 8.5, l);
    y += 0.5;
  }
  // ---- fotos a tamaño real ----
  const fotosPrep = [];
  for (let i = 0; i < lista.length; i++) {
    progreso(`Preparando ${lista.length} foto${lista.length > 1 ? 's' : ''}… (${i + 1}/${lista.length})`);
    const it = lista[i], g = geo(it);
    const r = await fotoParaImprimir(it);
    const nombreImg = pdf.imagen(r.jpeg, r.wpx, r.hpx);
    if (r.ampliada > 1.5) avisos.push(`La foto #${i + 1} puede salir pixelada (${Math.round(r.dpi)} dpi a ese tamaño).`);
    fotosPrep.push({ n: i + 1, w: g.iw, h: g.ih, img: nombreImg });
    await new Promise(ok => setTimeout(ok, 0));
  }
  progreso('Acomodando en las hojas…');
  for (const hoja of empaquetar(fotosPrep, papel)) {
    const q = pdf.pagina(papel.w, papel.h);
    for (const c of hoja) {
      pdf.dibujarImagen(q, c.f.img, c.x, c.y, c.w, c.h, c.girada);
      // marcas de corte en las esquinas (afuera de la foto)
      const L = 0.35, d = 0.08;
      for (const [cx, sx] of [[c.x, -1], [c.x + c.w, 1]]) for (const [cy, sy] of [[c.y, -1], [c.y + c.h, 1]]) {
        pdf.linea(q, cx + sx * d, cy, cx + sx * (d + L), cy, 0.7, 0.3);
        pdf.linea(q, cx, cy + sy * d, cx, cy + sy * (d + L), 0.7, 0.3);
      }
      const ow = c.girada ? c.h : c.w, oh = c.girada ? c.w : c.h; // medidas de la foto derecha
      let rot = `#${c.f.n} · ${n1(ow)} × ${n1(oh)} cm`;
      if (c.escala < 0.999) rot += ` (reducida al ${Math.round(c.escala * 100)} %: no entra en ${papel.n})`;
      if (c.girada) rot += ' · girada en la hoja';
      pdf.texto(q, c.x, c.y + c.h + 0.38, 7, rot, false, 0.3);
      if (c.escala < 0.999) avisos.push(`La foto #${c.f.n} no entra en ${papel.n} y se achicó al ${Math.round(c.escala * 100)} %.` + (claveP === 'a3' ? '' : ' Probá con A3.'));
    }
  }
  progreso('Generando el PDF…');
  return { blob: pdf.generar(), avisos, hojas: pdf.pages.length };
}

// ---- diálogo ----
const esIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ARCHIVO_PDF = 'fotos-para-imprimir.pdf';
let urlPDF = null;
function abrirDialogoPDF() {
  const n = fotosDelDiseno().length;
  if (!n) { aviso('Primero agregá fotos al cartel (tocá una foto de la lista).', 3500); return; }
  $('#pdf-estado').textContent = `${n} foto${n > 1 ? 's' : ''} a tamaño real, más una hoja con el mapa de dónde va cada una.`;
  $('#pdf-estado').classList.remove('mal');
  $('#pdf-avisos').textContent = '';
  $('#pdf-link').hidden = true;
  $('#pdf-generar').disabled = false;
  const pap = ls.get('cartel.papel'); if (PAPELES[pap]) $('#pdf-papel').value = pap;
  $('#modal-pdf').hidden = false;
}
$('#b-pdf').addEventListener('click', abrirDialogoPDF);
$('#m-pdf').addEventListener('click', () => { cerrarModal(); abrirDialogoPDF(); });
$('#pdf-cerrar').addEventListener('click', () => { $('#modal-pdf').hidden = true; });
$('#modal-pdf').addEventListener('click', (e) => { if (e.target.id === 'modal-pdf') $('#modal-pdf').hidden = true; });
$('#pdf-generar').addEventListener('click', async () => {
  const b = $('#pdf-generar'); b.disabled = true;
  const st = $('#pdf-estado'); st.classList.remove('mal');
  const papel = $('#pdf-papel').value; ls.set('cartel.papel', papel);
  try {
    const r = await armarPDF(papel, (t) => { st.textContent = t; });
    if (urlPDF) URL.revokeObjectURL(urlPDF);
    urlPDF = URL.createObjectURL(r.blob);
    const a = $('#pdf-link');
    a.href = urlPDF;
    if (esIOS) { a.removeAttribute('download'); a.target = '_blank'; a.textContent = 'Abrir el PDF'; }
    else { a.download = ARCHIVO_PDF; a.removeAttribute('target'); a.textContent = 'Descargar de nuevo'; a.click(); }
    a.hidden = false;
    st.textContent = `Listo: ${r.hojas} hoja${r.hojas > 1 ? 's' : ''} (${(r.blob.size / 1048576).toFixed(1).replace('.', ',')} MB).` + (esIOS ? ' Tocá "Abrir el PDF" y compartilo o imprimilo desde ahí.' : ` Se descargó "${ARCHIVO_PDF}".`);
    const av = $('#pdf-avisos'); av.textContent = '';
    for (const t of r.avisos) { const li = document.createElement('li'); li.textContent = t; av.appendChild(li); }
  } catch (e) { console.error(e); st.textContent = 'No se pudo armar el PDF: ' + e.message; st.classList.add('mal'); }
  b.disabled = false;
});
