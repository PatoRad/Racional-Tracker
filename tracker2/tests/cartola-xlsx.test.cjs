const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const Xlsx = require('../cartola-xlsx.js');
const Cartola = require('../cartola-santander.js');
const Core = require('../finance-core.js');

// Todo inventado. Se arma un .xlsx mínimo (zip con hoja y textos compartidos) para probar el lector real.
function crc32(buf) {
  let c, crc = ~0;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; }
  return ~crc >>> 0;
}
function zip(archivos, metodo = 8) {
  const locales = [], centrales = [];
  let pos = 0;
  for (const [nombre, texto] of Object.entries(archivos)) {
    const crudo = Buffer.from(texto), dato = metodo === 8 ? zlib.deflateRawSync(crudo) : crudo, n = Buffer.from(nombre);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(metodo, 8);
    l.writeUInt32LE(crc32(crudo), 14); l.writeUInt32LE(dato.length, 18); l.writeUInt32LE(crudo.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(metodo, 10);
    c.writeUInt32LE(crc32(crudo), 16); c.writeUInt32LE(dato.length, 20); c.writeUInt32LE(crudo.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(pos, 42);
    locales.push(l, n, dato); centrales.push(c, n);
    pos += 30 + n.length + dato.length;
  }
  const cd = Buffer.concat(centrales), fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(centrales.length / 2, 8); fin.writeUInt16LE(centrales.length / 2, 10);
  fin.writeUInt32LE(cd.length, 12); fin.writeUInt32LE(pos, 16);
  return Buffer.concat([...locales, cd, fin]);
}
function xlsx(filas, metodo) {
  const textos = [];
  const idx = s => { let i = textos.indexOf(s); if (i < 0) { textos.push(s); i = textos.length - 1; } return i; };
  const L = 'ABCDE';
  const hoja = '<worksheet><sheetData>' + filas.map((f, r) => `<row r="${r + 1}">` +
    f.map((v, c) => v === '' ? `<c r="${L[c]}${r + 1}" s="1"/>` : `<c r="${L[c]}${r + 1}" t="s"><v>${idx(v)}</v></c>`).join('') + '</row>').join('') + '</sheetData></worksheet>';
  const comp = '<sst>' + textos.map(t => `<si><t>${t.replace(/&/g, '&amp;')}</t></si>`).join('') + '</sst>';
  return zip({ 'xl/worksheets/sheet1.xml': hoja, 'xl/sharedStrings.xml': comp }, metodo);
}
const archivo = buf => ({ size: buf.length, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) });
const ENC = ['Titular inventado', 'Cuenta Corriente: 0-000-00-00000-0', ['Fecha', 'Detalle', 'Monto cargo ($)', 'Monto abono ($)', 'Saldo ($)']];
// Más nuevo primero, como lo entrega el banco. Saldo inicial 30.500.
const BUENAS = [
  ['05-12-2026', 'COMPRA TIENDA & CIA', '2500', '', '24500'],
  ['04-12-2026', 'ABONO SUELDO', '', '10000', '27000'],
  ['04-12-2026', 'COMPRA TIENDA & CIA', '2500', '', '17000'],
  ['01-12-2026', 'COMPRA KIOSCO', '500', '', '19500'],
  ['30-11-2026', 'COMPRA KIOSCO', '500', '', '20000'],
  ['29-11-2026', 'GIRO', '10000', '', '20500']
];
const conEncabezado = cuerpo => [['Titular inventado', '', '', '', ''], ['Cuenta Corriente: 0-000-00-00000-0', '', '', '', ''], ENC[2], ...cuerpo];

test('lee un .xlsx real (zip + XML), con textos compartidos y entidades', async () => {
  for (const metodo of [8, 0]) {
    const filas = await Xlsx.leerArchivo(archivo(xlsx(conEncabezado(BUENAS), metodo)));
    assert.equal(filas[3][1], 'COMPRA TIENDA & CIA');
    assert.equal(filas.length, 9);
  }
});

test('los saldos que encadenan dan movimientos del más antiguo al más nuevo', async () => {
  const c = Xlsx.parseFilas(await Xlsx.leerArchivo(archivo(xlsx(conEncabezado(BUENAS)))));
  assert.equal(c.desde, '2026-11-29'); assert.equal(c.hasta, '2026-12-05');
  assert.equal(c.saldoInicial, 30500); assert.equal(c.saldoFinal, 24500);
  assert.equal(c.salidas, 16000); assert.equal(c.entradas, 10000);
  assert.equal(c.saldoInicial + c.entradas - c.salidas, c.saldoFinal);
  // Dos compras idénticas el mismo día no se confunden.
  const ids = c.movimientos.map(m => m.externalId);
  assert.equal(new Set(ids).size, ids.length);
});

test('un saldo que no encadena o un dato raro se rechaza sin importar nada', () => {
  const rota = BUENAS.map(f => [...f]); rota[2][4] = '17001';
  assert.throws(() => Xlsx.parseFilas(conEncabezado(rota)), /no encadenan/);
  assert.throws(() => Xlsx.parseFilas(conEncabezado([['05-12-2026', 'X', '10.5', '', '1']])), /Monto inválido/);
  assert.throws(() => Xlsx.parseFilas(conEncabezado([['31-02-2026', 'X', '1', '', '1']])), /Fecha inválida/);
  assert.throws(() => Xlsx.parseFilas(conEncabezado([['05-12-2026', 'X', '', '', '1']])), /monto/);
  assert.throws(() => Xlsx.parseFilas([['otra', 'cosa']]), /columnas/);
  assert.throws(() => Xlsx.parseFilas(conEncabezado([])), /no trae movimientos/);
});

test('un archivo que no es Excel o está dañado falla con un mensaje claro', async () => {
  await assert.rejects(Xlsx.leerArchivo(archivo(Buffer.from('%PDF-1.4 no soy excel'))), /no es un Excel/);
  const dañado = xlsx(conEncabezado(BUENAS)); dañado.writeUInt32LE(0, dañado.length - 22);
  await assert.rejects(Xlsx.leerArchivo(archivo(dañado)), /dañado/);
  await assert.rejects(Xlsx.leerArchivo({ size: 3 * 1024 * 1024 }), /2 MB/);
});

test('lo que ya vino en una cartola PDF no se repite: del Excel solo entra lo posterior', () => {
  const c = Xlsx.parseFilas(conEncabezado(BUENAS));
  const pdf = [{ provider: 'santander', externalId: '2026-11-30|1|out|500|x|1', date: '2026-11-30' }];
  const r = Xlsx.soloPosterior(c, pdf);
  assert.equal(r.corte, '2026-11-30'); assert.equal(r.omitidos, 2);
  assert.equal(r.cartola.movimientos.length, 4);
  assert.equal(r.cartola.saldoInicial, 20000);
  assert.equal(r.cartola.saldoInicial + r.cartola.entradas - r.cartola.salidas, r.cartola.saldoFinal);
  assert.equal(Xlsx.soloPosterior(c, [{ provider: 'santander', externalId: 'a', date: '2026-12-05' }]).cartola, null);
  // Sin cartolas previas entra todo.
  assert.equal(Xlsx.soloPosterior(c, []).cartola.movimientos.length, 6);
});

test('importar el mismo Excel dos veces no duplica, y el saldo de la cuenta cuadra con el banco', () => {
  const c = Xlsx.parseFilas(conEncabezado(BUENAS));
  const dest = Cartola.cuentaDestino(Core, c, [], []);
  let n = 0;
  const nuevos = Cartola.toTransactions(c, dest.account.id, [], () => 'id-' + (++n));
  assert.equal(nuevos.length, 6);
  assert.equal(Core.calculateBalances(dest.accounts, nuevos)[dest.account.id], c.saldoFinal);
  assert.equal(Cartola.toTransactions(c, dest.account.id, nuevos, () => 'otro').length, 0);
  // Un Excel más nuevo que se solapa solo agrega lo que falta.
  const masNuevo = Xlsx.parseFilas(conEncabezado([['06-12-2026', 'COMPRA KIOSCO', '500', '', '24000'], ...BUENAS]));
  assert.equal(Cartola.toTransactions(masNuevo, dest.account.id, nuevos, () => 'z').length, 1);
});
