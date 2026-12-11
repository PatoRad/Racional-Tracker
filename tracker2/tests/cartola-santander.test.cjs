const test = require('node:test');
const assert = require('node:assert/strict');
const Cartola = require('../cartola-santander.js');
const Core = require('../finance-core.js');

// Datos 100 % inventados. x = borde izquierdo; las columnas de montos quedan en 400, 500 y 600.
const t = (str, x, y, w = 40) => ({ str, x, y, w });
function pagina({ filas, resumen = ['10.000', '0', '5.000', '0', '3.000', '0', '12.000'] }) {
  return [
    t('B A N C O  S A N T A N D E R  C H I L E', 10, 800, 200),
    t('1', 10, 780, 5), t('29/12/2026', 100, 780), t('31/01/2027', 160, 780),
    t('CARGOS', 380, 700), t('ABONOS', 480, 700), t('SALDO', 580, 700),
    ...filas.flatMap(([fecha, glosa, doc, columna, monto], i) => {
      const y = 680 - i * 12;
      return [t(fecha, 10, y, 25), t('Centro', 40, y), t(glosa, 90, y, 200), t(doc, 300, y),
        t(monto, columna === 'cargo' ? 380 : 480, y), t('99.999', 580, y)];
    }),
    ...resumen.map((v, i) => t(v, 10 + i * 80, 100, 30))
  ];
}
const filas = [
  ['30/12', 'Compra Nacional MD TIENDA FICTICIA', '1111111', 'cargo', '1.500'],
  ['30/12', 'Compra Nacional MD TIENDA FICTICIA', '1111111', 'cargo', '1.500'],
  ['02/01', '0000000000 Transf. EMPRESA FICTICIA', '2222222', 'abono', '5.000']
];

test('lee cargos y abonos, resuelve el año y distingue compras repetidas', () => {
  const r = Cartola.parse([pagina({ filas })]);
  assert.deepEqual(r.movimientos.map(m => [m.date, m.direction, m.amount]),
    [['2026-12-30', 'out', 1500], ['2026-12-30', 'out', 1500], ['2027-01-02', 'in', 5000]]);
  assert.equal(r.movimientos[0].description, 'Compra Nacional MD TIENDA FICTICIA');
  assert.equal(new Set(r.movimientos.map(m => m.externalId)).size, 3);
  assert.deepEqual([r.salidas, r.entradas, r.saldoFinal], [3000, 5000, 12000]);
});

test('no importa si los totales no cuadran con el banco', () => {
  assert.throws(() => Cartola.parse([pagina({ filas: filas.slice(1) })]), /no cuadran/);
});

test('rechaza otros archivos', () => {
  assert.throws(() => Cartola.parse([[t('Otro documento', 1, 1)]]), /Santander/);
});

test('importar dos veces no duplica y el libro queda válido', () => {
  const r = Cartola.parse([pagina({ filas })]);
  const cuentas = [{ id: 'santander', name: 'Santander', type: 'checking', currency: 'CLP', openingBalance: r.saldoInicial }];
  let n = 0;
  const id = () => 'mov-' + (++n);
  const primera = Cartola.toTransactions(r, 'santander', [], id);
  assert.equal(primera.length, 3);
  assert.equal(Core.calculateBalances(cuentas, primera).santander, r.saldoFinal);
  assert.equal(Cartola.toTransactions(r, 'santander', primera, id).length, 0);
});
