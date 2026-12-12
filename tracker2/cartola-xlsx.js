/* Lector del Excel "Últimos movimientos" de la cuenta corriente Santander. Sin red y sin librerías.
 * Un .xlsx es un zip con XML: se descomprime con DecompressionStream y se leen las celdas.
 * Rechaza el archivo si los saldos de la columna "Saldo" no encadenan con los montos. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CartolaXlsx = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MAX_ARCHIVO = 2 * 1024 * 1024, MAX_XML = 8 * 1024 * 1024, MAX_FILAS = 2000;
  function fail(msg) { throw new Error(msg); }

  async function inflar(bytes) {
    const flujo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = flujo.getReader(), partes = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_XML) { await reader.cancel(); fail('El archivo Excel es demasiado grande'); }
      partes.push(value);
    }
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of partes) { out.set(p, pos); pos += p.length; }
    return out;
  }

  // Devuelve { 'ruta/dentro.xml': Uint8Array } solo de las hojas y textos compartidos.
  async function descomprimir(buffer) {
    const b = new Uint8Array(buffer), v = new DataView(buffer);
    if (b.length < 22 || v.getUint32(0, true) !== 0x04034b50) fail('El archivo no es un Excel (.xlsx)');
    let fin = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (v.getUint32(i, true) === 0x06054b50) { fin = i; break; }
    }
    if (fin < 0) fail('El archivo Excel está dañado');
    const cantidad = v.getUint16(fin + 10, true);
    let pos = v.getUint32(fin + 16, true);
    const out = {}, td = new TextDecoder();
    for (let n = 0; n < cantidad; n++) {
      if (v.getUint32(pos, true) !== 0x02014b50) fail('El archivo Excel está dañado');
      const metodo = v.getUint16(pos + 10, true), comprimido = v.getUint32(pos + 20, true);
      const largoNombre = v.getUint16(pos + 28, true), largoExtra = v.getUint16(pos + 30, true), largoComent = v.getUint16(pos + 32, true);
      const local = v.getUint32(pos + 42, true);
      const nombre = td.decode(b.subarray(pos + 46, pos + 46 + largoNombre));
      pos += 46 + largoNombre + largoExtra + largoComent;
      if (nombre !== 'xl/sharedStrings.xml' && !/^xl\/worksheets\/sheet\d+\.xml$/.test(nombre)) continue;
      if (v.getUint32(local, true) !== 0x04034b50) fail('El archivo Excel está dañado');
      const inicio = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const datos = b.subarray(inicio, inicio + comprimido);
      if (metodo === 0) out[nombre] = datos;
      else if (metodo === 8) out[nombre] = await inflar(datos);
      else fail('El archivo Excel usa una compresión no soportada');
    }
    return out;
  }

  const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const decodificar = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ENTIDADES[e] ?? m;
  });
  const textos = xml => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(m => decodificar(m[1])).join('');
  const columna = ref => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

  // Filas de la primera hoja como listas de textos (celdas vacías = '').
  function filasDeHoja(xmlHoja, compartidos) {
    const filas = [];
    for (const f of xmlHoja.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const fila = [];
      for (const c of f[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /\br="([A-Z]+\d+)"/.exec(c[1]), tipo = /\bt="(\w+)"/.exec(c[1]);
        if (!ref) continue;
        const cuerpo = c[2] || '', v = /<v>([\s\S]*?)<\/v>/.exec(cuerpo);
        let valor = '';
        if (tipo && tipo[1] === 'inlineStr') valor = textos(cuerpo);
        else if (v && tipo && tipo[1] === 's') valor = compartidos[Number(v[1])] ?? '';
        else if (v) valor = decodificar(v[1]);
        fila[columna(ref[1])] = valor.trim();
      }
      filas.push(Array.from(fila, x => x ?? ''));
      if (filas.length > MAX_FILAS) fail('El archivo tiene demasiadas filas');
    }
    return filas;
  }

  async function leerArchivo(archivo) {
    if (!archivo || archivo.size > MAX_ARCHIVO) fail('El archivo supera 2 MB');
    const partes = await descomprimir(await archivo.arrayBuffer());
    const hoja = partes['xl/worksheets/sheet1.xml'];
    if (!hoja) fail('El Excel no tiene una hoja de movimientos');
    const td = new TextDecoder(), compartidos = partes['xl/sharedStrings.xml']
      ? [...td.decode(partes['xl/sharedStrings.xml']).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m => textos(m[1])) : [];
    return filasDeHoja(td.decode(hoja), compartidos);
  }

  function monto(texto, que) {
    const t = String(texto).trim();
    if (t === '') return 0;
    const limpio = /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t;
    if (!/^\d{1,12}$/.test(limpio)) fail(`Monto inválido en ${que}`);
    return Number(limpio);
  }
  function fecha(texto) {
    const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(texto).trim());
    if (!m) fail('Fecha inválida en el Excel: ' + String(texto).slice(0, 20));
    const iso = `${m[3]}-${m[2]}-${m[1]}`, d = new Date(iso + 'T00:00:00Z');
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) fail('Fecha inválida en el Excel: ' + m[0]);
    return iso;
  }

  // Convierte las filas en la misma forma que entrega CartolaSantander.parse.
  function parseFilas(filas) {
    const idx = filas.findIndex(f => /^fecha$/i.test(f[0] || '') && /detalle/i.test(f[1] || '') &&
      /cargo/i.test(f[2] || '') && /abono/i.test(f[3] || '') && /saldo/i.test(f[4] || ''));
    if (idx < 0) fail('El Excel no tiene las columnas Fecha, Detalle, Cargo, Abono y Saldo');
    const datos = filas.slice(idx + 1).filter(f => f.some(x => x !== ''));
    if (!datos.length) fail('El Excel no trae movimientos');
    // El banco las entrega de la más nueva a la más antigua: se ordenan de la más antigua a la más nueva.
    const lista = datos.map((f, i) => {
      const donde = `la fila ${idx + 2 + i}`;
      const cargo = monto(f[2], donde), abono = monto(f[3], donde), saldo = monto(f[4], donde);
      if (!cargo === !abono) fail('No se pudo leer el monto de ' + donde);
      return { date: fecha(f[0]), description: String(f[1] || '').replace(/\s+/g, ' ').trim().slice(0, 100), cargo, abono, saldo };
    }).reverse();
    // Cada saldo debe ser el anterior más abonos menos cargos; si no, falta o sobra algo.
    for (let i = 1; i < lista.length; i++) {
      if (lista[i - 1].saldo + lista[i].abono - lista[i].cargo !== lista[i].saldo) {
        fail('Los saldos del Excel no encadenan en el movimiento del ' + lista[i].date.split('-').reverse().join('-') +
          '; no se importó nada');
      }
    }
    const vistos = new Map();
    const movimientos = lista.map(m => {
      const direccion = m.cargo ? 'out' : 'in', amount = m.cargo || m.abono;
      const base = ['xlsx', m.date, direccion, amount, m.description].join('|');
      const n = (vistos.get(base) || 0) + 1;
      vistos.set(base, n);
      return { date: m.date, description: m.description, direction: direccion, amount, saldo: m.saldo, externalId: `${base}|${n}`.slice(0, 160) };
    });
    return resumen(movimientos, lista[0].saldo + lista[0].cargo - lista[0].abono);
  }

  function resumen(movimientos, saldoInicial) {
    const salidas = movimientos.reduce((s, m) => s + (m.direction === 'out' ? m.amount : 0), 0);
    const entradas = movimientos.reduce((s, m) => s + (m.direction === 'in' ? m.amount : 0), 0);
    return {
      desde: movimientos[0].date, hasta: movimientos[movimientos.length - 1].date, saldoInicial,
      saldoFinal: movimientos[movimientos.length - 1].saldo, entradas, salidas, movimientos, fuente: 'excel'
    };
  }

  // Las cartolas en PDF ya cubren los días hasta su fecha final: del Excel solo entra lo posterior.
  function soloPosterior(cartola, transactions) {
    const pdf = transactions.filter(t => t.provider === 'santander' && !String(t.externalId).startsWith('xlsx|'));
    const corte = pdf.reduce((m, t) => t.date > m ? t.date : m, '');
    const nuevos = cartola.movimientos.filter(m => m.date > corte);
    if (!nuevos.length) return { cartola: null, corte, omitidos: cartola.movimientos.length };
    const primero = cartola.movimientos.indexOf(nuevos[0]);
    const saldoInicial = primero === 0 ? cartola.saldoInicial
      : cartola.movimientos[primero - 1].saldo;
    return { cartola: resumen(nuevos, saldoInicial), corte, omitidos: cartola.movimientos.length - nuevos.length };
  }

  return Object.freeze({ leerArchivo, parseFilas, soloPosterior, filasDeHoja });
});
