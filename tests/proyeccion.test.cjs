'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loadApp,fixture} = require('./helpers.cjs');
const cerca = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, a + ' ≠ ' + b);

test('proyectar capitaliza mes a mes con tasa anual efectiva', async () => {
  const app = await loadApp([fixture()]);
  cerca(app.run('proyectar(0, 100, 0, 1)'), 1200);
  cerca(app.run('proyectar(1000, 0, 6, 10)'), 1000 * Math.pow(1.06, 10));
  const r = Math.pow(1.06, 1/12) - 1;
  cerca(app.run('proyectar(0, 100, 6, 1)'), 100 * 0.06 / r);
});

test('la tarjeta usa el CLP y el TC del último depósito y el valor de mercado si existe', async () => {
  const app = await loadApp([fixture({monto:25, clp:25000, tc:990}), fixture({monto:50, clp:50000, tc:1000.4, fecha:'01/02/2026'})]);
  assert.equal(Number(app.element('proy-clp').value), 50000);
  assert.equal(Number(app.element('proy-tc').value), 1000);
  let html = app.element('proy-tabla').innerHTML;
  for (const t of ['10','25','40','Aportado','4% anual','6% anual','8% anual']) assert.ok(html.includes(t), t);
  // 75 USD iniciales + 50 USD/mes por 10 años: el aportado es 6.075.
  assert.ok(html.includes('$6,075.00'));
  assert.match(app.element('proy-nota').textContent, /\(valor estimado\)/);
  for (const e of ['VOO','VXUS','VWO','XLE','GLDM','VNQ']) app.element('v-'+e).value = e === 'VOO' ? '100' : '0';
  app.element('v-mes').value = '2026-12';
  await app.run('guardarValores()');
  assert.match(app.element('proy-nota').textContent, /Parte de \$100\.00 \(valor de mercado de diciembre de 2026\)/);
});

test('tipo de cambio inválido avisa y no muestra tabla; cerrar sesión limpia la tarjeta', async () => {
  const app = await loadApp([fixture()]);
  app.element('proy-tc').value = '0';
  app.run('renderProyeccion()');
  assert.equal(app.element('proy-tabla').innerHTML, '');
  assert.match(app.element('proy-nota').textContent, /mayor que cero/);
  await app.changeUser(null);
  assert.equal(app.element('proy-tabla').innerHTML, '');
  assert.equal(app.element('proy-nota').textContent, '');
});
