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
  for (const t of ['10','25','40','Sin rentabilidad','4% anual','6% anual','8% anual']) assert.ok(html.includes(t), t);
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

test('constancia: racha de meses seguidos, mes en curso pendiente y meses sin depósito', async () => {
  const dep = f => fixture({fecha:f});
  // Depósitos ene-feb 2026, falta mar, abr-nov 2026; diciembre aún no llega.
  const fechas = ['27/01/2026','27/02/2026','27/04/2026','27/05/2026','27/06/2026','27/07/2026','27/08/2026','27/09/2026','27/10/2026','03/11/2026','27/11/2026'];
  const app = await loadApp(fechas.map(dep));
  const c = JSON.parse(JSON.stringify(app.run('constancia(new Date(2026,11,4))')));
  assert.equal(c.racha, 8);            // abr..nov, diciembre pendiente no la corta
  assert.equal(c.conDeposito, 10);     // meses distintos (nov tiene 2 depósitos)
  assert.equal(c.total, 11);           // ene..nov
  assert.equal(c.ultimos.length, 12);
  assert.deepEqual(c.ultimos.map(u => u.si).join(''), [true,true,false,true,true,true,true,true,true,true,true,false].join(''));
  // Con el depósito de diciembre la racha y el total suman uno.
  const c2 = JSON.parse(JSON.stringify(app.run("records.push(" + JSON.stringify({...dep('27/12/2026'), id:'synthetic-dic00', orden:99}) + "); constancia(new Date(2026,11,28))")));
  assert.equal(c2.racha, 9);
  assert.equal(c2.total, 12);
  // Un mes sin depósito en el pasado corta la racha.
  assert.equal(JSON.parse(JSON.stringify(app.run('constancia(new Date(2027,2,5))'))).racha, 0);
});

test('constancia: la tarjeta muestra 12 meses y el resumen', async () => {
  const app = await loadApp([fixture({fecha:'27/11/2026'})]);
  assert.equal((app.element('const-meses').innerHTML.match(/class="const-mes/g) || []).length, 12);
  assert.match(app.element('const-nota').textContent, /Racha actual: \d+ mes/);
  assert.match(app.element('const-nota').textContent, /desde noviembre de 2026/);
});

test('constancia: un depósito con fecha futura no cuenta', async () => {
  const app = await loadApp([fixture({fecha:'10/11/2026'}), fixture({fecha:'10/12/2026'}), fixture({fecha:'10/01/2062'})]);
  const c = JSON.parse(JSON.stringify(app.run('constancia(new Date(2026,11,15))')));
  assert.equal(c.conDeposito, 2);
  assert.equal(c.total, 2);
  assert.equal(c.racha, 2);
});
