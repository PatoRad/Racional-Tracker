'use strict';
// Motor de cálculos sin navegador ni Firebase: solo datos sintéticos.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../calculos.js');

const mov = (tipo, monto, fecha, extra = {}) => ({tipo, monto, desc:'sintético', fecha, hora:'', clp:0, tc:0, etf:'', acciones:0, ...extra});
const lista = [
  mov('aporte', 1000, '05/01/2026'),
  mov('compra', 600, '06/01/2026', {etf:'VOO', acciones:2}),
  mov('compra', 300, '06/01/2026', {etf:'VXUS', acciones:5}),
  mov('dividendo', 10, '10/03/2026', {etf:'VOO'}),
  mov('comision', 2, '10/03/2026'),
  mov('aporte', 500, '05/04/2026'),
  mov('retiro', 100, '20/04/2026'),
];
const valuacion = (mes, fecha, valores) => ({mes, fecha, valores});

test('el motor se carga sin navegador y no toca variables globales', () => {
  assert.equal(typeof globalThis.document, 'undefined');
  assert.equal(globalThis.RacionalCalculos, undefined);
  assert.equal(typeof C.fotoPortafolio, 'function');
});

test('los objetivos siguen siendo los del dueño y se normalizan a 100%', () => {
  assert.deepEqual({...C.ETF_TARGET_INPUT}, {VOO:35,VXUS:18,VWO:19,XLE:11,GLDM:8,VNQ:8});
  const suma = Object.values(C.ETF_TARGET).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(suma - 100) < 1e-9);
  assert.ok(Math.abs(C.ETF_TARGET.VOO - 35 * 100 / 99) < 1e-9);
  assert.ok(Object.isFrozen(C.ETF_TARGET));
});

test('totales: valor estimado = aportes - retiros + rendimiento + dividendos - comisiones', () => {
  const t = C.totales(lista);
  assert.equal(t.aportes, 1500); assert.equal(t.retiros, 100); assert.equal(t.capitalNeto, 1400);
  assert.equal(t.valor, 1500 - 100 + 10 - 2);
  assert.ok(Math.abs(t.pct - 10 / 1400 * 100) < 1e-9);
});

test('las funciones no modifican la lista que reciben', () => {
  const copia = JSON.parse(JSON.stringify(lista));
  C.fotoPortafolio(lista, [valuacion('2026-04', '2026-04-28', {VOO:700, VXUS:310, VWO:0, XLE:0, GLDM:0, VNQ:0})]);
  C.calcCostoPromedio(lista); C.calcXIRR(lista, []); C.constancia(lista, new Date(2026, 3, 30));
  assert.deepEqual(lista, copia);
});

test('foto sin valores mensuales usa el valor estimado y la distribución por costo', () => {
  const f = C.fotoPortafolio(lista, []);
  assert.equal(f.fuente, 'estimado'); assert.equal(f.mercado, null);
  assert.equal(f.valor, C.totales(lista).valor);
  assert.equal(f.ganancia, C.totales(lista).rend);
  assert.equal(f.distribucion.porMercado, false); assert.equal(f.distribucion.hayDatos, true);
  assert.ok(Math.abs(f.distribucion.pcts.VOO - 600 / 900 * 100) < 1e-9);
  assert.equal(f.recomendacion, null);
});

test('foto con un mes guardado: valor, ganancia, distribución y compra salen del mismo mes', () => {
  const vals = [
    valuacion('2026-03', '2026-03-28', {VOO:650, VXUS:300, VWO:0, XLE:0, GLDM:0, VNQ:0}),
    valuacion('2026-04', '2026-04-28', {VOO:700, VXUS:310, VWO:0, XLE:0, GLDM:0, VNQ:0}),
  ];
  const f = C.fotoPortafolio(lista, vals);
  assert.equal(f.fuente, 'mercado');
  assert.equal(f.valor, 1010); assert.equal(f.ganancia, 1010 - 1400);
  assert.equal(f.mercado.mes, '2026-04');
  assert.equal(f.distribucion.porMercado, true);
  assert.ok(Math.abs(f.distribucion.pcts.VOO - 700 / 1010 * 100) < 1e-9);
  assert.deepEqual(f.recomendacion, C.recomendarCompra(vals[1].valores));
  assert.equal(f.recomendacion.etf, 'VWO');
  // La tarjeta de XIRR usa el mismo valor de mercado que la foto.
  assert.equal(C.calcXIRR(lista, vals).mercado.total, f.valor);
});

test('un mes guardado en cero cuenta como mercado para el valor pero no para la distribución', () => {
  const f = C.fotoPortafolio(lista, [valuacion('2026-04', '2026-04-28', {VOO:0, VXUS:0, VWO:0, XLE:0, GLDM:0, VNQ:0})]);
  assert.equal(f.fuente, 'mercado'); assert.equal(f.valor, 0);
  assert.equal(f.distribucion.porMercado, false); assert.equal(f.distribucion.valoresMercado, null);
  assert.equal(f.recomendacion, null);
});

test('capital neto al cierre de un mes ignora movimientos posteriores', () => {
  assert.equal(C.capitalNetoAl(lista, '2026-03'), 1000);
  assert.equal(C.capitalNetoAl(lista, '2026-04'), 1400);
});
