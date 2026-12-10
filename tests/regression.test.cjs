'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loadApp,fixture} = require('./helpers.cjs');

test('base: la aplicacion inicializa en entorno aislado sin Firebase real', async () => {
  const app = await loadApp();
  assert.equal(app.mockWrites.length, 0);
  assert.equal(app.run('typeof updateKPIs'), 'function');
});

test('base: la descripcion de un movimiento se escapa para HTML', async () => {
  const app = await loadApp([fixture({ desc: '<img src=x onerror=alert(1)>' })]);
  app.run('renderTabla()');
  assert.match(app.element('tbody').innerHTML, /&lt;img src=x/);
});

test('P1: los rendimientos negativos deben mostrarse con signo menos', async () => {
  const app = await loadApp([
    fixture(),
    fixture({ tipo: 'rendimiento', monto: -20, desc: 'Perdida sintetica' })
  ]);
  app.run('updateKPIs()');
  assert.equal(app.element('kr').textContent, '-$20.00');
});

test('P1: una venta parcial rentable no debe eliminar posiciones que siguen abiertas', async () => {
  const app = await loadApp([
    fixture({ tipo: 'compra', monto: 100, acciones: 2, etf: 'VOO' }),
    fixture({ tipo: 'venta', monto: 120, acciones: 1, etf: 'VOO', fecha: '01/02/2026' })
  ]);
  const cost = app.run('calcCostoPromedio()');
  const allocation = app.run('calcEtfReal()');
  assert.equal(cost.res.VOO.acc, 1, 'Queda una accion VOO');
  assert.ok(allocation.compras.VOO > 0, 'La posicion remanente debe ser mayor que cero');
});

test('P1: la hora importada no debe inyectar etiquetas HTML en la tabla', async () => {
  const app = await loadApp([
    fixture({ hora: '12:00<img src=x onerror=alert(1)>' })
  ]);
  app.run('renderTabla()');
  assert.doesNotMatch(app.element('tbody').innerHTML, /<img\b/i);
});

test('P1: importar JSON con montos invalidos no debe reemplazar los registros', async () => {
  const app = await loadApp([fixture()]);
  app.context.upload = {
    contents: JSON.stringify({
      records: [{ tipo: 'aporte', monto: 'no-es-numero', fecha: '01/01/2026', desc: 'Invalido' }]
    })
  };
  app.run("importarJSON({target:{files:[upload],value:'ficticio.json'}})");
  assert.equal(app.run('records[0].monto'), 100, 'La importacion invalida debe rechazarse');
});

test('P2: las ponderaciones objetivo declaradas deben sumar 100%', async () => {
  const app = await loadApp();
  assert.equal(app.run('Object.values(ETF_TARGET).reduce((a,b) => a+b, 0)'), 100);
});

test('P1: valida movimientos reales en formato antes de importar', async () => {
  const app = await loadApp();
  const valido = fixture();
  app.context.candidato = valido;
  assert.equal(app.run('validarMovimiento(candidato)'), true);
  app.context.candidato = fixture({ fecha: '31/02/2026' });
  assert.equal(app.run('validarMovimiento(candidato)'), false);
  app.context.candidato = fixture({ hora: '12:00<img src=x>' });
  assert.equal(app.run('validarMovimiento(candidato)'), false);
});


test('nombre de activo heredado de Object.prototype no contamina cálculos ni prototipos', async () => {
  const app = await loadApp([fixture({tipo:'compra',etf:'__proto__',acciones:1})]);
  app.run('calcCostoPromedio()');
  assert.equal(app.run("Object.prototype.hasOwnProperty.call(Object.prototype,'acc')"),false);
  assert.equal(app.run("Object.prototype.hasOwnProperty.call(Object.prototype,'costo')"),false);
  assert.equal(app.run('calcEtfReal().totalCompras'),0);
});
test('valor estimado usa una sola fórmula en KPI, panel de rendimiento y ajuste', async () => {
  const app = await loadApp([
    fixture({ monto: 1000 }),
    fixture({ tipo: 'retiro', monto: 400, desc: 'Traspaso sintético', fecha: '01/02/2026' }),
    fixture({ tipo: 'rendimiento', monto: 50, desc: 'Ajuste sintético', fecha: '01/03/2026' }),
    fixture({ tipo: 'dividendo', monto: 10, desc: 'Dividendo sintético', fecha: '01/03/2026', etf: 'VOO' }),
    fixture({ tipo: 'comision', monto: 5, desc: 'Comisión sintética', fecha: '01/03/2026' })
  ]);
  const t = app.run('totales()');
  assert.equal(t.valor, 655);
  app.run('refresh()');
  assert.equal(app.element('kv').textContent, '$655.00');
  assert.match(app.element('stat-row').innerHTML, /\$655\.00/);
});

test('rentabilidad simple se calcula sobre capital neto (aportes - retiros)', async () => {
  const app = await loadApp([
    fixture({ monto: 1000 }),
    fixture({ tipo: 'retiro', monto: 400, desc: 'Traspaso sintético', fecha: '01/02/2026' }),
    fixture({ tipo: 'rendimiento', monto: 60, desc: 'Ajuste sintético', fecha: '01/03/2026' })
  ]);
  app.run('updateKPIs()');
  assert.equal(app.element('kr-pct').textContent, '+10.00%');
  app.run('renderRendimiento()');
  assert.match(app.element('stat-row2').innerHTML, /\+10\.00%/);
});

test('sin capital neto positivo la rentabilidad simple no se divide por cero', async () => {
  const app = await loadApp([
    fixture({ monto: 100 }),
    fixture({ tipo: 'retiro', monto: 100, desc: 'Retiro sintético', fecha: '01/02/2026' }),
    fixture({ tipo: 'rendimiento', monto: 5, desc: 'Ajuste sintético', fecha: '01/03/2026' })
  ]);
  app.run('updateKPIs()');
  assert.equal(app.element('kr-pct').textContent, '+0.00%');
});


test('index.html declara una CSP que limita scripts, conexiones y frames', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
  assert.ok(csp, 'Falta la meta CSP');
  const dir = name => (csp.split(';').map(s => s.trim()).find(s => s.startsWith(name + ' ')) || '').split(/\s+/).slice(1);
  assert.deepEqual(dir('default-src'), ["'self'"]);
  assert.deepEqual(dir('object-src'), ["'none'"]);
  assert.ok(!csp.includes("'unsafe-eval'"));
  for (const d of ['script-src', 'connect-src', 'frame-src']) assert.ok(!dir(d).includes('*') && !dir(d).some(s => s.startsWith('https://*')), d + ' sin comodines');
  for (const src of [...html.matchAll(/<script src="(https:[^"]+)"/g)].map(m => new URL(m[1]).origin)) assert.ok(dir('script-src').includes(src), 'script-src permite ' + src);
  assert.ok(dir('connect-src').includes('https://firestore.googleapis.com'));
});

test('menú lateral: abre, cambia de sección, se cierra y se oculta sin sesión', async () => {
  const app = await loadApp([fixture()]);
  assert.equal(app.element('menu-btn').hidden, false);
  app.run('abrirMenu()');
  assert.equal(app.element('menu').inert, false);
  assert.equal(app.element('menu-overlay').hidden, false);
  assert.equal(app.element('menu-btn').ariaExpanded, 'true');
  app.element('sec-aportes').classList = {add(){},remove(){},toggle(){},contains(){return false;}};
  app.run("go('aportes', {textContent:'Aportes', classList:{add(){}}})");
  assert.equal(app.element('menu-actual').textContent, 'Aportes');
  assert.equal(app.element('menu').inert, true);
  assert.equal(app.element('menu-overlay').hidden, true);
  await app.changeUser(null);
  assert.equal(app.element('menu-btn').hidden, true);
  app.run('abrirMenu()');
  assert.equal(app.element('menu-overlay').hidden, true);
});

test('Rendimiento ya no registra ajustes desde el valor actual: remite a los valores mensuales', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /registrarRendimientoAuto|valor-actual-inp/);
  assert.match(html, /id="valor-actual-nota"[\s\S]*Portafolio → Valores de mercado/);
});

test('rendimiento y rentabilidad simple descuentan comisiones, igual que el valor estimado', async () => {
  const app = await loadApp([
    fixture({ monto: 1000 }),
    fixture({ tipo: 'comision', monto: 50, desc: 'Comisión sintética', fecha: '01/02/2026' })
  ]);
  app.run('refresh()');
  assert.equal(app.element('kv').textContent, '$950.00');
  assert.equal(app.element('kr').textContent, '-$50.00');
  assert.equal(app.element('kr-pct').textContent, '-5.00%');
  assert.match(app.element('stat-row').innerHTML, /Rendimiento neto[\s\S]*-\$50\.00/);
  assert.match(app.element('stat-row2').innerHTML, /-5\.00%/);
});

test('XIRR sobre 1000% anual se calcula en vez de quedar en blanco', async () => {
  // 1000 → 1250 en 31 días: unos 1.270% anual.
  const app = await loadApp([fixture({ monto: 1000, fecha: '01/01/2026' }),
    fixture({ tipo: 'rendimiento', monto: 250, desc: 'Ajuste sintético', fecha: '01/02/2026' })]);
  const x = JSON.parse(JSON.stringify(app.run('calcXIRR()')));
  assert.ok(x && x.rate > 1000, 'XIRR ' + (x && x.rate));
  assert.match(app.element('xirr-nota').textContent, /poco confiable/);
});
