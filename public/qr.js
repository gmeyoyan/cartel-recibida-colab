'use strict';
/*
 * Generador de códigos QR reducido: modo byte (UTF-8), corrección de errores M, versiones 1 a 10.
 * Adaptado de "QR Code generator library" de Project Nayuki (https://www.nayuki.io/page/qr-code-generator-library).
 *
 * Copyright (c) Project Nayuki. (MIT License)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 * - The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software.
 * - The Software is provided "as is", without warranty of any kind, express or
 *   implied, including but not limited to the warranties of merchantability,
 *   fitness for a particular purpose and noninfringement. In no event shall the
 *   authors or copyright holders be liable for any claim, damages or other
 *   liability, whether in an action of contract, tort or otherwise, arising from,
 *   out of or in connection with the Software or the use or other dealings in the
 *   Software.
 */
const QR = (() => {
  // Por versión (índice 1..10), nivel M.
  const ECC_POR_BLOQUE = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  const BLOQUES = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  const FORMATO_M = 0; // bits de formato del nivel M

  const bit = (x, i) => ((x >>> i) & 1) !== 0;

  function modulosDatos(ver) {
    let r = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const n = Math.floor(ver / 7) + 2;
      r -= (25 * n - 10) * n - 55;
      if (ver >= 7) r -= 36;
    }
    return r;
  }
  const codewordsDatos = (ver) => Math.floor(modulosDatos(ver) / 8) - ECC_POR_BLOQUE[ver] * BLOQUES[ver];

  // ---- Reed-Solomon sobre GF(2^8/0x11D) ----
  function mult(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
    return z;
  }
  function divisor(grado) {
    const r = new Array(grado).fill(0); r[grado - 1] = 1;
    let raiz = 1;
    for (let i = 0; i < grado; i++) {
      for (let j = 0; j < r.length; j++) { r[j] = mult(r[j], raiz); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
      raiz = mult(raiz, 0x02);
    }
    return r;
  }
  function resto(datos, div) {
    const r = div.map(() => 0);
    for (const b of datos) {
      const f = b ^ r.shift(); r.push(0);
      div.forEach((c, i) => { r[i] ^= mult(c, f); });
    }
    return r;
  }

  function codificar(texto) {
    const bytes = Array.from(new TextEncoder().encode(String(texto)));
    let ver = 1;
    for (; ver <= 10; ver++) {
      const bitsCuenta = ver <= 9 ? 8 : 16;
      if (4 + bitsCuenta + bytes.length * 8 <= codewordsDatos(ver) * 8) break;
    }
    if (ver > 10) throw new Error('El texto es muy largo para el QR');
    const size = ver * 4 + 17;

    // ---- bits de datos ----
    const bits = [];
    const poner = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    poner(4, 4); poner(bytes.length, ver <= 9 ? 8 : 16);
    for (const b of bytes) poner(b, 8);
    const capacidad = codewordsDatos(ver) * 8;
    poner(0, Math.min(4, capacidad - bits.length));
    poner(0, (8 - bits.length % 8) % 8);
    for (let p = 0xEC; bits.length < capacidad; p ^= 0xEC ^ 0x11) poner(p, 8);
    const datos = [];
    for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; datos.push(b); }

    // ---- corrección de errores e intercalado ----
    const nBloques = BLOQUES[ver], eccLen = ECC_POR_BLOQUE[ver];
    const totales = Math.floor(modulosDatos(ver) / 8);
    const cortos = nBloques - totales % nBloques, largoCorto = Math.floor(totales / nBloques);
    const div = divisor(eccLen), bloques = [];
    for (let i = 0, k = 0; i < nBloques; i++) {
      const d = datos.slice(k, k + largoCorto - eccLen + (i < cortos ? 0 : 1));
      k += d.length;
      const e = resto(d, div);
      if (i < cortos) d.push(0);
      bloques.push(d.concat(e));
    }
    const final = [];
    for (let i = 0; i < bloques[0].length; i++) {
      bloques.forEach((b, j) => { if (i !== largoCorto - eccLen || j >= cortos) final.push(b[i]); });
    }

    // ---- matriz ----
    const mod = [], func = [];
    for (let i = 0; i < size; i++) { mod.push(new Array(size).fill(false)); func.push(new Array(size).fill(false)); }
    const fijar = (x, y, v) => { mod[y][x] = v; func[y][x] = true; };
    for (let i = 0; i < size; i++) { fijar(6, i, i % 2 === 0); fijar(i, 6, i % 2 === 0); }
    const buscador = (x, y) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy)), xx = x + dx, yy = y + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) fijar(xx, yy, d !== 2 && d !== 4);
      }
    };
    buscador(3, 3); buscador(size - 4, 3); buscador(3, size - 4);
    const pos = [];
    if (ver > 1) {
      const n = Math.floor(ver / 7) + 2;
      const paso = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
      pos.push(6);
      for (let p = size - 7; pos.length < n; p -= paso) pos.splice(1, 0, p);
    }
    for (let i = 0; i < pos.length; i++) for (let j = 0; j < pos.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) fijar(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    const formato = (mascara) => {
      const d = (FORMATO_M << 3) | mascara;
      let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const b = ((d << 10) | r) ^ 0x5412;
      for (let i = 0; i <= 5; i++) fijar(8, i, bit(b, i));
      fijar(8, 7, bit(b, 6)); fijar(8, 8, bit(b, 7)); fijar(7, 8, bit(b, 8));
      for (let i = 9; i < 15; i++) fijar(14 - i, 8, bit(b, i));
      for (let i = 0; i < 8; i++) fijar(size - 1 - i, 8, bit(b, i));
      for (let i = 8; i < 15; i++) fijar(8, size - 15 + i, bit(b, i));
      fijar(8, size - 8, true);
    };
    formato(0);
    if (ver >= 7) {
      let r = ver; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
      const b = (ver << 12) | r;
      for (let i = 0; i < 18; i++) { const v = bit(b, i), a = size - 11 + i % 3, c = Math.floor(i / 3); fijar(a, c, v); fijar(c, a, v); }
    }
    // datos en zigzag
    let i = 0;
    for (let der = size - 1; der >= 1; der -= 2) {
      if (der === 6) der = 5;
      for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
        const x = der - j, arriba = ((der + 1) & 2) === 0, y = arriba ? size - 1 - v : v;
        if (!func[y][x] && i < final.length * 8) { mod[y][x] = bit(final[i >>> 3], 7 - (i & 7)); i++; }
      }
    }

    // ---- máscara: la de menor penalidad ----
    const invierte = (m, x, y) => [
      (x + y) % 2 === 0, y % 2 === 0, x % 3 === 0, (x + y) % 3 === 0,
      (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, x * y % 2 + x * y % 3 === 0,
      (x * y % 2 + x * y % 3) % 2 === 0, ((x + y) % 2 + x * y % 3) % 2 === 0][m];
    const aplicar = (m) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!func[y][x] && invierte(m, x, y)) mod[y][x] = !mod[y][x]; };
    const penalidad = () => {
      let p = 0, oscuros = 0;
      const corridas = (get) => {
        for (let a = 0; a < size; a++) {
          let run = 1;
          for (let b = 1; b <= size; b++) {
            if (b < size && get(a, b) === get(a, b - 1)) run++;
            else { if (run >= 5) p += 3 + run - 5; run = 1; }
          }
          // patrón tipo buscador 1:1:3:1:1 con 4 claros a un costado
          for (let b = 0; b + 10 < size; b++) {
            const s = []; for (let t = 0; t < 11; t++) s.push(get(a, b + t) ? 1 : 0);
            const k = s.join('');
            if (k === '10111010000' || k === '00001011101') p += 40;
          }
        }
      };
      corridas((a, b) => mod[a][b]); corridas((a, b) => mod[b][a]);
      for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
        const c = mod[y][x];
        if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) p += 3;
      }
      for (const fila of mod) for (const c of fila) if (c) oscuros++;
      const total = size * size;
      p += (Math.ceil(Math.abs(oscuros * 20 - total * 10) / total) - 1) * 10;
      return p;
    };
    let mejor = 0, minP = Infinity;
    for (let m = 0; m < 8; m++) {
      aplicar(m); formato(m);
      const p = penalidad();
      if (p < minP) { minP = p; mejor = m; }
      aplicar(m); // deshace (XOR)
    }
    aplicar(mejor); formato(mejor);
    return { size, version: ver, oscuro: (x, y) => x >= 0 && x < size && y >= 0 && y < size && mod[y][x] };
  }

  // Dibuja el QR en un canvas, con 4 módulos de margen blanco.
  function dibujar(canvas, texto) {
    const q = codificar(texto), borde = 4, n = q.size + borde * 2;
    const escala = Math.max(1, Math.floor(Math.min(canvas.width, canvas.height) / n));
    const lado = n * escala, off = Math.floor((Math.min(canvas.width, canvas.height) - lado) / 2);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++)
      if (q.oscuro(x, y)) ctx.fillRect(off + (x + borde) * escala, off + (y + borde) * escala, escala, escala);
    return q;
  }
  return { codificar, dibujar };
})();
