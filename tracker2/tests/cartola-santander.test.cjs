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

test('editar un movimiento importado no permite que se duplique al reimportar', () => {
  const r = Cartola.parse([pagina({ filas })]);
  let n = 0;
  const [original, ...resto] = Cartola.toTransactions(r, 'santander', [], () => 'mov-' + (++n));
  const editado = Core.keepOrigin(original, { id: original.id, type: 'expense', amount: original.amount,
    date: original.date, note: 'Otra glosa', category: 'Compras', accountId: 'santander', source: 'manual' });
  assert.equal(Cartola.toTransactions(r, 'santander', [editado, ...resto], () => 'x').length, 0);
});

test('una cartola anterior corrige el saldo inicial; una posterior no lo toca', () => {
  const r = Cartola.parse([pagina({ filas })]);
  const cuenta = { id: 'santander', name: 'Santander', type: 'checking', currency: 'CLP', openingBalance: 99 };
  const mov = date => [{ id: 'mov-9', date, amount: 1, accountId: 'santander', type: 'expense', category: 'Compras',
    note: 'x', source: 'bank_import', provider: 'santander', externalId: 'z' }];
  assert.equal(Cartola.cuentaDestino(Core, r, [cuenta], mov('2027-02-10')).account.openingBalance, 10000);
  assert.equal(Cartola.cuentaDestino(Core, r, [cuenta], mov('2026-12-01')).account.openingBalance, 99);
});

test('el aporte a Racional no es gasto ni se suma a los saldos de Finanzas', () => {
  const cuentas = [{ id: 'santander', name: 'Santander', type: 'checking', currency: 'CLP', openingBalance: 100 },
    { id: 'propia-racional', name: 'Racional', type: 'savings', currency: 'CLP', openingBalance: 0 }];
  const movs = [{ id: 'mov-1', date: '2026-12-02', type: 'transfer', amount: 40, fromId: 'santander', toId: 'propia-racional',
    category: '', note: 'x', source: 'manual' }];
  const r = Core.overview(cuentas, movs, '2026-12');
  assert.deepEqual([r.available, r.savings, r.assets, r.expense], [60, 0, 60, 0]);
});

test('los montos aceptan puntos de miles y rechazan lo ambiguo', () => {
  assert.equal(Core.parseMinor('$ 50.000'), 50000);
  assert.equal(Core.parseMinor('1.234.567'), 1234567);
  assert.equal(Core.parseMinor('50000'), 50000);
  assert.equal(Core.parseMinor('10,5', 'USD'), 1050);
  for (const malo of ['10.50', '10,000', '1.0000', '', 'abc']) assert.throws(() => Core.parseMinor(malo));
});

test('ajustar saldo cambia el saldo inicial y no crea movimientos', () => {
  const cuentas = [{ id: 'mach', name: 'Mach', type: 'wallet', currency: 'CLP', openingBalance: 0 }];
  const movs = [{ id: 'mov-1', date: '2026-12-02', type: 'income', amount: 40, accountId: 'mach', category: 'Otros ingresos', note: 'x', source: 'manual' }];
  const ajustadas = Core.adjustBalance(cuentas, movs, 'mach', 100);
  assert.equal(Core.calculateBalances(ajustadas, movs).mach, 100);
  assert.throws(() => Core.adjustBalance(cuentas, movs, 'mach', 10), /no puede ser tan bajo/);
});

test('restaurar en tandas conserva cuentas extra y llega al contenido del respaldo', () => {
  const cuenta = id => ({ id, name: id, type: 'wallet', currency: 'CLP', openingBalance: 0 });
  const mov = (id, amount) => ({ id, date: '2026-12-02', type: 'income', amount, accountId: 'aaa', category: 'Otros ingresos', note: id, source: 'manual' });
  const actual = { accounts: [cuenta('aaa'), cuenta('extra')], transactions: Array.from({ length: 450 }, (_, i) => mov('viejo-' + i, 1)) };
  const respaldo = { accounts: [cuenta('aaa')], transactions: Array.from({ length: 430 }, (_, i) => mov('nuevo-' + i, 2)) };
  const pasos = Core.planRestore(actual, respaldo);
  let antes = actual;
  for (const p of pasos) {
    const ids = new Set(p.transactions.map(t => t.id)), previos = new Set(antes.transactions.map(t => t.id));
    const cambios = [...ids].filter(i => !previos.has(i)).length + [...previos].filter(i => !ids.has(i)).length;
    assert.ok(cambios <= 200);
    antes = p;
  }
  assert.deepEqual(antes.transactions, respaldo.transactions);
  assert.deepEqual(antes.accounts.map(a => a.id), ['aaa', 'extra']);
});

test('el respaldo incluye ajustes y los respaldos sin ajustes siguen sirviendo', async () => {
  const Backup = require('../finance-backup.js');
  const libro = Core.demoData();
  const ajustes = { presupuesto: { diaPago: 5, tope: 1000, meta: 0, fondo: 0 } };
  const con = await Backup.importBackup(Core, await Backup.exportBackup(Core, libro, 'demo-only', ajustes));
  assert.deepEqual(con.settings, ajustes);
  const sin = await Backup.importBackup(Core, await Backup.exportBackup(Core, libro));
  assert.equal(sin.settings, undefined);
});
