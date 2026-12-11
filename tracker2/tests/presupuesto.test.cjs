const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../presupuesto.js');

const config = { diaPago: 26, tope: 7000, meta: 100000, fondo: 25000 };
const cuentas = [
  { id: 'banco', name: 'Santander', currency: 'CLP' },
  { id: 'mach', name: 'Mach', currency: 'CLP' },
  { id: 'usd', name: 'Dólares', currency: 'USD' }
];
const gasto = (id, date, amount, accountId = 'banco') => ({ id, date, amount, accountId, type: 'expense', category: 'Compras' });

test('ciclo de sueldo a sueldo, cruzando de año', () => {
  assert.deepEqual(P.ciclo('2027-01-10', 26, []), { desde: '2026-12-26', hasta: '2027-01-25' });
  assert.deepEqual(P.ciclo('2026-12-26', 26, []), { desde: '2026-12-26', hasta: '2027-01-25' });
});

test('el sueldo importado manda, aunque llegue antes o después', () => {
  const sueldo = date => [{ id: 's', date, amount: 1, type: 'income', category: 'Sueldo', accountId: 'banco' }];
  assert.deepEqual(P.ciclo('2026-12-30', 26, sueldo('2026-12-23')), { desde: '2026-12-23', hasta: '2027-01-25' });
  assert.deepEqual(P.ciclo('2026-12-30', 26, sueldo('2026-12-28')), { desde: '2026-12-28', hasta: '2027-01-25' });
  assert.deepEqual(P.ciclo('2026-12-30', 26, sueldo('2026-11-26')), { desde: '2026-12-26', hasta: '2027-01-25' });
});

test('descuenta el exceso, prorratea la última semana y excluye lo que no corresponde', () => {
  const movs = [
    gasto('a', '2026-11-26', 10000), gasto('b', '2026-12-03', 1000), gasto('c', '2026-12-03', 500, 'mach'),
    gasto('d', '2026-12-03', 500, 'usd'), gasto('fijo', '2026-12-04', 900),
    { id: 't', date: '2026-12-03', amount: 5000, type: 'transfer', fromId: 'banco', toId: 'mach' }
  ];
  const r = P.semanas('2026-12-04', config, cuentas, movs, new Set(['fijo']));
  assert.deepEqual([r.actual.base, r.actual.descuento, r.actual.gastado, r.actual.disponible], [7000, 3000, 1000, 3000]);
  assert.equal(r.semanas.length, 5);
  assert.deepEqual([r.semanas[4].dias, r.semanas[4].base], [2, 2000]);
  assert.equal(r.datosHasta, '2026-12-04');
});

test('fondo de emergencia y validación', () => {
  assert.deepEqual(P.fondo(config), { saldo: 25000, meta: 100000, falta: 75000, porcentaje: 25 });
  assert.throws(() => P.validar({ ...config, diaPago: 31 }), /entre 1 y 28/);
});
