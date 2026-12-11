const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../clasificar.js');
const F = require('../pagos-fijos.js');
const Core = require('../finance-core.js');

const cuentas = [{ id: 'santander', name: 'Santander', type: 'checking', currency: 'CLP', openingBalance: 100000 }];
const tx = (id, note, type = 'expense', amount = 1000) => ({
  id, date: '2026-12-02', amount, accountId: 'santander', type, note,
  category: type === 'expense' ? 'Otros gastos' : 'Otros ingresos',
  source: 'bank_import', provider: 'santander', externalId: id
});

test('reglas generales', () => {
  const s = note => C.sugerir(tx('a-1', note), cuentas, []);
  assert.deepEqual(s('Compra Nacional MD DL*PEDIDOSYA LOCAL'), { category: 'Delivery' });
  assert.deepEqual(s('Compra Nacional MD BOTILLERIA FICTICIA'), { category: 'Botillería y tabaco' });
  assert.deepEqual(s('Traspaso a Cuenta de Otro Banco'), { destino: 'Racional' });
  assert.deepEqual(s('*/Giro Nacional MD'), { category: 'Efectivo' });
  assert.deepEqual(s('Compra Nacional MD MERPAGO*TIENDA'), { category: 'Otros gastos' });
});

test('una transferencia a cuenta propia no cuenta como gasto', () => {
  const r = C.asegurarCuenta(Core, cuentas, [], 'Racional');
  const t = C.aplicar(tx('a-1', 'Traspaso a Cuenta de Otro Banco', 'expense', 5000), 'santander', { destino: 'Racional' }, r.id);
  const resumen = Core.overview(r.accounts, [t], '2026-12');
  assert.equal(resumen.expense, 0);
  assert.equal(resumen.balances.santander, 95000);
  assert.equal(resumen.balances[r.id], 5000);
  const vuelta = C.aplicar(t, 'santander', { category: 'Compras' }, null);
  assert.deepEqual([vuelta.type, vuelta.accountId, vuelta.toId], ['expense', 'santander', undefined]);
});

test('aprende la última elección para la misma glosa y solo en el mismo sentido', () => {
  const previo = { ...tx('a-1', 'Compra Nacional MD TIENDA X 123'), category: 'Compras' };
  assert.deepEqual(C.sugerir(tx('a-2', 'Compra Nacional MD TIENDA X 456'), cuentas, [previo]), { category: 'Compras' });
  assert.deepEqual(C.sugerir(tx('a-3', 'Compra Nacional MD TIENDA X', 'income'), cuentas, [previo]), { category: 'Otros ingresos' });
});

test('pagos fijos: pendiente, detectado una sola vez o marcado a mano', () => {
  const fijo = (id, texto) => ({ id, nombre: id, monto: 1000, texto, pagados: [] });
  const fijos = [fijo('uno', 'servicio'), fijo('dos', 'servicio'), fijo('tres', '')];
  const movs = [tx('a-1', 'Pago SERVICIO ficticio')];
  assert.deepEqual(F.estado(fijos, movs, '2026-12').map(f => f.origen), ['movimiento', null, null]);
  assert.equal(F.estado([F.alternar(fijos[2], '2026-12')], movs, '2026-12')[0].origen, 'manual');
  assert.equal(F.estado([F.alternar(fijos[2], '2026-12')], movs, '2027-01')[0].pagado, false);
  assert.throws(() => F.validar({ ...fijos[0], monto: 1.5 }), /entero/);
});

test('el texto genérico de traspaso se aprende por monto y manda la fecha, no el orden', () => {
  const C = require('../clasificar.js');
  const cuentas = [{ id: 'santander', name: 'Santander' }, { id: 'r', name: 'Racional' }, { id: 'm', name: 'Mach' }];
  const previo = (date, amount, toId) => ({ type: 'transfer', source: 'bank_import', note: 'Traspaso a Cuenta de Otro Banco', date, amount, fromId: 'santander', toId });
  const nuevo = amount => ({ type: 'expense', note: 'Traspaso a Cuenta de Otro Banco', amount, accountId: 'santander', category: 'Otros gastos' });
  const previos = [previo('2026-12-01', 200, 'm'), previo('2026-12-02', 100, 'r'), previo('2026-11-01', 100, 'm')];
  assert.deepEqual(C.sugerir(nuevo(200), cuentas, previos), { destino: 'Mach' });
  assert.deepEqual(C.sugerir(nuevo(100), cuentas, previos), { destino: 'Racional' });
  assert.equal(C.parecidos(nuevo(100), nuevo(200)), false);
});
