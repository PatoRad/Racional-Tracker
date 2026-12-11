'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loadApp,fixture,user,settle,FakeTimestamp} = require('./helpers.cjs');
const {validValuation} = require('../account-store.js');
const VAL = 'users/user-a/portfolios/main/valuaciones/';
const valores = {VOO:420,VXUS:180,VWO:205,XLE:125,GLDM:95,VNQ:80};
const plain = value => JSON.parse(JSON.stringify(value));
function llenar(app, mes, v) {
  app.element('v-mes').value = mes;
  for (const [e,n] of Object.entries(v)) app.element('v-'+e).value = String(n);
}

test('validValuation replica las reglas: mes, ETFs y montos', () => {
  assert.equal(validValuation('2026-12', valores), true);
  assert.equal(validValuation('2026-12', {VOO:0}), true);
  for (const mes of ['2026-13','2026-1','1999-12','',null]) assert.equal(validValuation(mes, valores), false);
  for (const v of [{}, {SPY:1}, {VOO:-1}, {VOO:'1'}, {VOO:NaN}, {VOO:Infinity}, {VOO:1e12+1}, [1], null])
    assert.equal(validValuation('2026-12', v), false);
});

test('guardar valores escribe solo en valuaciones y no toca movimientos ni revisión', async () => {
  const app = await loadApp([fixture({monto:1000})]);
  llenar(app, '2026-12', valores);
  await app.run('guardarValores()');
  const doc = app.db.data.get(VAL+'2026-12');
  assert.deepEqual(plain(doc.valores), valores);
  assert.ok(doc.fecha instanceof FakeTimestamp);
  assert.equal(doc.fecha.toDate().getUTCHours(), 0);
  assert.equal(app.db.data.get('users/user-a/portfolios/main').revision, 1);
  assert.equal(app.mockWrites.filter(w => w.path.includes('/movements/')).length, 0);
  assert.equal(app.run('valuaciones.length'), 1);
});

test('la tarjeta muestra valor de mercado, ganancia real y recomienda el ETF con mayor brecha', async () => {
  const app = await loadApp([fixture({monto:1000})]);
  llenar(app, '2026-12', valores);
  await app.run('guardarValores()');
  const html = app.element('valores-resumen').innerHTML;
  assert.match(html, /\$1,105\.00/);
  assert.match(html, /\+\$105\.00 \(\+10\.5%\)/);
  assert.match(html, /entero a <b>VXUS<\/b>/);
  assert.equal(plain(app.run("recomendarCompra({VOO:0,VXUS:100,VWO:100,XLE:100,GLDM:100,VNQ:100})")).etf, 'VOO');
  assert.equal(app.run("recomendarCompra({VOO:35.35,VXUS:18.18,VWO:19.19,XLE:11.11,GLDM:8.08,VNQ:8.08})"), null);
});

test('recomendación: casi empate (menos de 1 punto) gana el de menor peso; si no, la mayor brecha', async () => {
  const app = await loadApp([fixture()]);
  const rec = v => plain(app.run('recomendarCompra(' + JSON.stringify(v) + ')'));
  // VWO brecha 2,31 y VXUS 2,30 puntos: gana VXUS por tener menor peso (15,9% vs 16,9%).
  const empate = rec({VOO:148.14,VXUS:61.73,VWO:65.62,XLE:40.65,GLDM:44.66,VNQ:27.99});
  assert.equal(empate.etf, 'VXUS');
  assert.ok(Math.abs(empate.brecha - 8.96) < 0.01);
  // VWO brecha 3 puntos y VNQ 1,5: diferencia >= 1, gana VWO aunque VNQ pese menos.
  assert.equal(rec({VOO:35.35,VXUS:18.18,VWO:16.19,XLE:11.11,GLDM:12.59,VNQ:6.58}).etf, 'VWO');
});

test('el historial pone mayúscula solo a la primera letra del mes', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /\.val-mes::first-letter\{text-transform:uppercase\}/);
  assert.doesNotMatch(html, /text-transform:capitalize/);
});

test('valores incompletos o inválidos no se guardan', async () => {
  const app = await loadApp([fixture()]);
  llenar(app, '2026-12', {...valores, VNQ:''});
  await app.run('guardarValores()');
  llenar(app, '2026-12', {...valores, XLE:-5});
  await app.run('guardarValores()');
  assert.equal(app.db.data.has(VAL+'2026-12'), false);
  assert.equal(app.alerts.length, 2);
});

test('reemplazar un mes pide confirmación y cancelar no escribe', async () => {
  const app = await loadApp([fixture()], {confirm:false});
  app.db.data.set(VAL+'2026-11', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,10,30))), valores});
  await app.run('cargarValuaciones(true)');
  llenar(app, '2026-11', {...valores, VOO:999});
  await app.run('guardarValores()');
  assert.equal(app.db.data.get(VAL+'2026-11').valores.VOO, 420);
  assert.match(app.calls.confirmations.at(-1), /Reemplazarlos/);
});

test('al iniciar sesión carga el historial ordenado e ignora documentos inválidos', async () => {
  const app = await loadApp([fixture()]);
  const fecha = new FakeTimestamp(new Date(Date.UTC(2026,9,31)));
  app.db.data.set(VAL+'2026-12', {fecha, valores});
  app.db.data.set(VAL+'2026-10', {fecha, valores:{VOO:10}});
  app.db.data.set(VAL+'2026-11', {fecha, valores:{SPY:10}});
  app.db.data.set(VAL+'mal', {fecha, valores});
  await app.run('cargarValuaciones(true)');
  assert.deepEqual(plain(app.run('valuaciones.map(v => v.mes)')), ['2026-10','2026-12']);
  app.element('v-mes').value = '2026-12';
  app.run('llenarValores()');
  assert.equal(app.element('v-VOO').value, 420);
});

test('el formulario parte en el mes en curso', async () => {
  const app = await loadApp([fixture()]);
  app.db.data.set(VAL+'2020-01', {fecha:new FakeTimestamp(new Date(Date.UTC(2020,0,31))), valores});
  await app.run('cargarValuaciones(true)');
  assert.equal(app.element('v-mes').value, app.run('mesActual()'));
  assert.equal(app.element('v-VOO').value, '');
});

test('cambiar de mes con valores escritos sin guardar pide confirmación', async () => {
  const app = await loadApp([fixture()], {confirm:false});
  app.db.data.set(VAL+'2020-01', {fecha:new FakeTimestamp(new Date(Date.UTC(2020,0,31))), valores});
  await app.run('cargarValuaciones(true)');
  const actual = app.run('mesActual()');
  app.element('v-VOO').value = '123';
  app.run("cambiarMesValores('2020-01')");
  assert.match(app.calls.confirmations.at(-1), /no están guardados/);
  assert.equal(app.element('v-mes').value, actual);
  assert.equal(app.element('v-VOO').value, '123');
  // Sin cambios por guardar no pregunta: ver un mes guardado y volver.
  app.element('v-VOO').value = '';
  const antes = app.calls.confirmations.length;
  app.run("editarValores('2020-01')");
  assert.equal(app.element('v-VOO').value, 420);
  app.run('cambiarMesValores(mesActual())');
  assert.equal(app.calls.confirmations.length, antes);
  assert.equal(app.element('v-mes').value, actual);
});

test('desde el día 27 pide actualizar los valores si son de antes del depósito', async () => {
  const app = await loadApp([fixture()]);
  const aviso = (y, m, d) => app.run('avisoValores(new Date(' + y + ',' + (m - 1) + ',' + d + '))');
  assert.equal(aviso(2026, 12, 28), '');  // sin valores guardados no avisa (la tarjeta ya invita a ingresarlos)
  app.db.data.set(VAL+'2026-12', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,11,4))), valores});
  await app.run('cargarValuaciones(true)');
  assert.equal(aviso(2026, 12, 26), '');
  assert.match(aviso(2026, 12, 27), /class="val-aviso"[\s\S]*<b>diciembre de 2026<\/b>[\s\S]*del 04\/12\/2026/);
  assert.equal(aviso(2027, 1, 10), '');
  assert.match(aviso(2027, 1, 28), /<b>enero de 2027<\/b>/);
  // Valores guardados el día del depósito o después: no avisa.
  app.db.data.set(VAL+'2026-12', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,11,27))), valores});
  await app.run('cargarValuaciones(true)');
  assert.equal(aviso(2026, 12, 28), '');
  assert.match(aviso(2027, 1, 27), /del 27\/12\/2026/);
  // Corregir un mes antiguo después del 27 no cuenta como actualizar el mes en curso.
  app.db.data.set(VAL+'2026-11', {fecha:new FakeTimestamp(new Date(Date.UTC(2027,0,28))), valores});
  await app.run('cargarValuaciones(true)');
  assert.match(aviso(2027, 1, 28), /<b>enero de 2027<\/b>[\s\S]*del 27\/12\/2026/);
});

test('eliminar un mes borra solo esa valuación tras confirmar', async () => {
  const app = await loadApp([fixture()]);
  llenar(app, '2026-12', valores);
  await app.run('guardarValores()');
  await app.run("eliminarValores('2026-12')");
  assert.equal(app.db.data.has(VAL+'2026-12'), false);
  assert.equal(app.run('valuaciones.length'), 0);
  assert.equal(app.db.data.size >= 2, true);
});

test('error de red al guardar avisa y no rompe la vista', async () => {
  const app = await loadApp([fixture()], {failWrite:true});
  llenar(app, '2026-12', valores);
  await app.run('guardarValores()');
  assert.match(app.element('store-status').textContent, /No se pudieron guardar los valores/);
  assert.equal(app.run('valuaciones.length'), 0);
});

test('cerrar sesión limpia los valores mensuales de la vista', async () => {
  const app = await loadApp([fixture()]);
  llenar(app, '2026-12', valores);
  await app.run('guardarValores()');
  await app.changeUser(null);
  assert.equal(app.run('valuaciones.length'), 0);
  assert.equal(app.element('v-VOO').value, '');
});

test('con valor de mercado guardado, los indicadores muestran valor de mercado y ganancia real', async () => {
  const app = await loadApp([fixture({monto:1000})]);
  assert.equal(app.element('kv-label').textContent, 'Valor estimado');
  llenar(app, '2026-12', valores);
  await app.run('guardarValores()');
  assert.equal(app.element('kv-label').textContent, 'Valor de mercado');
  assert.equal(app.element('kv').textContent, '$1,105.00');
  assert.match(app.element('kv-sub').textContent, /según Racional · diciembre de 2026/);
  assert.equal(app.element('kr-label').textContent, 'Ganancia real');
  assert.equal(app.element('kr').textContent, '+$105.00');
  assert.equal(app.element('kr-pct').textContent, '+10.50%');
  const hero = app.element('stat-row').innerHTML, minor = app.element('stat-row2').innerHTML;
  assert.match(hero, /Valor de mercado · diciembre de 2026[\s\S]*\$1,105\.00/);
  assert.match(hero, /Ganancia real[\s\S]*\+\$105\.00/);
  assert.match(minor, /Valor estimado \(contable\)[\s\S]*\$1,000\.00/);
  // Al borrar el mes vuelve a lo contable.
  await app.run("eliminarValores('2026-12')");
  assert.equal(app.element('kv-label').textContent, 'Valor estimado');
  assert.equal(app.element('kv').textContent, '$1,000.00');
  assert.equal(app.element('kr-label').textContent, 'Rendimiento');
});

test('XIRR usa el valor de mercado a su fecha e ignora depósitos posteriores', async () => {
  const app = await loadApp([fixture({monto:1000}), fixture({monto:500, fecha:'15/01/2027'})]);
  const sinMercado = plain(app.run('calcXIRR()'));
  assert.equal(sinMercado.mercado, null);
  app.db.data.set(VAL+'2026-12', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,11,31))), valores:{VOO:1100}});
  await app.run('cargarValuaciones(true)');
  const x = plain(app.run('calcXIRR()'));
  assert.equal(x.mercado.mes, '2026-12');
  assert.ok(x.rate > 9.9 && x.rate < 10.2, 'XIRR ' + x.rate);
  assert.ok(Math.abs(x.dias - 365) <= 1, "días " + x.dias);
  assert.match(app.element('xirr-nota').textContent, /valor de mercado de diciembre de 2026 \(\$1,100\.00/);
  // Diciembre cargado tarde (el 20/01): el corte sigue siendo fin de diciembre, sin el depósito del 15/01.
  app.db.data.set(VAL+'2026-12', {fecha:new FakeTimestamp(new Date(Date.UTC(2027,0,20))), valores:{VOO:1100}});
  await app.run('cargarValuaciones(true)');
  const tarde = plain(app.run('calcXIRR()'));
  assert.ok(tarde.rate > 9.9 && tarde.rate < 10.2, 'XIRR ' + tarde.rate);
});

test('la ganancia real solo resta los depósitos hasta la fecha de los valores guardados', async () => {
  // Valores guardados el 20/11; el depósito del 27/11 y el de enero no están en esos valores.
  const app = await loadApp([fixture({monto:1000, fecha:'01/10/2026'}), fixture({monto:500, fecha:'27/11/2026'}),
    fixture({monto:300, fecha:'27/01/2027'})]);
  app.db.data.set(VAL+'2026-10', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,11,5))), valores:{VOO:1050}});
  app.db.data.set(VAL+'2026-11', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,10,20))), valores:{VOO:1100}});
  await app.run('cargarValuaciones(true)');
  const m = plain(app.run('resumenMercado()'));
  assert.equal(m.gan, 100);
  assert.equal(m.pct, 10);
  assert.equal(app.element('kr').textContent, '+$100.00');
  const resumen = app.element('valores-resumen').innerHTML;
  assert.match(resumen, /Capital neto aportado<\/span><b>\$1,000\.00/);
  assert.match(resumen, /\+\$100\.00 \(\+10\.0%\)/);
  // Octubre se cargó tarde (en diciembre): su corte es el fin de octubre, sin el depósito de noviembre.
  const hist = app.element('valores-historial').innerHTML;
  assert.match(hist.split('val-row').find(f => f.includes('octubre')), /\+\$50\.00/);
  assert.match(hist.split('val-row').find(f => f.includes('noviembre')), /\+\$100\.00/);
});

test('Portafolio muestra la distribución por valor de mercado y marca el próximo aporte', async () => {
  const app = await loadApp([fixture({monto:1000}), fixture({tipo:'compra', etf:'VOO', monto:900, acciones:2, desc:'Compra VOO'})]);
  // Sin valores guardados: por costo (todo en VOO).
  assert.match(app.element('etf-base').textContent, /costo de compra/);
  assert.match(app.element('etf-list').innerHTML, />100\.0%</);
  assert.doesNotMatch(app.element('etf-list').innerHTML, /próximo aporte/);
  llenar(app, '2026-12', valores);
  await app.run('guardarValores()');
  const html = app.element('etf-list').innerHTML;
  assert.match(app.element('etf-base').textContent, /valor de mercado de diciembre de 2026/);
  assert.match(app.element('alloc-title').textContent, /valor de mercado vs\. objetivo/);
  assert.match(html, />38\.0%</);   // VOO 420 / 1105
  assert.match(html, />16\.3%</);   // VXUS 180 / 1105
  assert.equal((html.match(/próximo aporte/g) || []).length, 1);
  assert.match(html.split('etf-row').find(f => f.includes('>VXUS<')), /próximo aporte/);
});

test('el gráfico de Rendimiento va mes a mes y suma el valor de mercado de cada mes guardado', async () => {
  const app = await loadApp([fixture({monto:1000}), fixture({monto:100, fecha:'15/03/2026'}), fixture({monto:50, fecha:'20/03/2026'})]);
  const configs = [];
  app.context.Chart = class { constructor(el, cfg) { configs.push(cfg); } destroy() {} };
  app.run('renderRendimiento()');
  let line = configs.filter(c => c.type === 'line').at(-1);
  assert.equal(line.data.datasets.length, 2);
  assert.deepEqual(plain(line.data.labels), ['ene 26','feb 26','mar 26']);
  // Un punto por mes con el saldo al cierre; febrero sin movimientos repite enero.
  assert.deepEqual(plain(line.data.datasets[0].data), [1000, 1000, 1150]);
  assert.match(app.element('line-title').textContent, /vs\. valor estimado/);
  app.db.data.set(VAL+'2026-02', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,1,27))), valores:{VOO:990}});
  app.db.data.set(VAL+'2026-05', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,4,27))), valores});
  await app.run('cargarValuaciones(true)');
  line = configs.filter(c => c.type === 'line').at(-1);
  assert.equal(line.data.datasets.length, 3);
  // El eje llega hasta el último mes guardado aunque no tenga movimientos.
  assert.deepEqual(plain(line.data.labels), ['ene 26','feb 26','mar 26','abr 26','may 26']);
  assert.deepEqual(plain(line.data.datasets[2].data), [null, 990, null, null, 1105]);
  // Los puntos de mercado no alteran las series contables.
  assert.deepEqual(plain(line.data.datasets[0].data), [1000, 1000, 1150, 1150, 1150]);
  assert.equal(line.options.plugins.tooltip.callbacks.title([{dataIndex:4}]), 'Mayo de 2026');
  assert.match(app.element('line-title').textContent, /valor de mercado en el tiempo/);
});

test('con todos los valores en 0 no dice que los ETF están en su objetivo', async () => {
  const app = await loadApp([fixture({monto:1000})]);
  llenar(app, '2026-12', {VOO:0,VXUS:0,VWO:0,XLE:0,GLDM:0,VNQ:0});
  await app.run('guardarValores()');
  const html = app.element('valores-resumen').innerHTML;
  assert.doesNotMatch(html, /están en su objetivo/);
  assert.match(html, /Todos los valores de diciembre de 2026 son 0/);
});

test('la línea de capital del gráfico descuenta los retiros', async () => {
  const app = await loadApp([fixture({monto:1000}), fixture({tipo:'retiro', monto:300, desc:'Retiro sintético', fecha:'10/02/2026'})]);
  const configs = [];
  app.context.Chart = class { constructor(el, cfg) { configs.push(cfg); } destroy() {} };
  app.run('renderRendimiento()');
  const line = configs.filter(c => c.type === 'line').at(-1);
  assert.match(line.data.datasets[0].label, /Capital neto/);
  assert.deepEqual(plain(line.data.datasets[0].data), [1000, 700]);
  assert.deepEqual(plain(line.data.datasets[1].data), [1000, 700]);
});

test('la tabla de costos muestra valor y ganancia por ETF con el último mes guardado', async () => {
  const app = await loadApp([
    fixture({monto:1000}),
    fixture({tipo:'compra', etf:'VOO', monto:400, acciones:1, fecha:'02/01/2026'}),
    fixture({tipo:'compra', etf:'VXUS', monto:200, acciones:2, fecha:'03/01/2026'}),
  ]);
  let html = app.element('costos-body').innerHTML;
  assert.doesNotMatch(html, /Ganancia/);
  assert.equal(app.element('costos-titulo').textContent, 'Costo promedio y tipo de cambio');
  llenar(app, '2026-12', {VOO:450, VXUS:180, VWO:0, XLE:0, GLDM:0, VNQ:25});
  await app.run('guardarValores()');
  html = app.element('costos-body').innerHTML;
  assert.match(app.element('costos-titulo').textContent, /Ganancia por ETF/);
  const fila = e => html.split('<tr>').find(f => f.includes('>' + e + '<'));
  assert.match(fila('VOO'), /\$450\.00/);
  assert.match(fila('VOO'), /\+\$50\.00<br><span[^>]*>\+12\.5%/);
  assert.match(fila('VXUS'), /-\$20\.00<br><span[^>]*>-10\.0%/);
  // Un ETF con valor pero sin compras con acciones muestra su valor sin inventar ganancia.
  assert.match(fila('VNQ'), /\$25\.00<\/td><td class="right mono dim">—/);
  assert.equal(fila('VWO'), undefined);
  // Total: solo ETF con costo conocido (VOO y VXUS): costo 600, valor 630. VNQ no suma ganancia inventada.
  assert.match(fila('Total'), /\$600\.00.*\$630\.00.*\+\$30\.00/);
  assert.match(html, /El total no incluye VNQ porque no tiene acciones registradas/);
  assert.match(html, /Valor según Racional en diciembre de 2026/);
  assert.match(html, /Solo cuenta las acciones que tienes hoy; la ganancia real de arriba también incluye lo ganado en ventas pasadas y los dividendos/);
});

test('importar un respaldo restaura también los valores mensuales, con confirmación', async () => {
  // Exportar desde una cuenta con un mes guardado.
  const origen = await loadApp([fixture({monto:1000})]);
  llenar(origen, '2026-11', valores);
  await origen.run('guardarValores()');
  origen.run('exportarJSON()');
  const archivo = origen.downloads.filter(d => d.parts).at(-1).parts[0];
  // Importar en la misma cuenta, con la nube vacía de valores.
  const app = await loadApp([fixture({monto:5})]);
  app.context.upload = {contents: archivo};
  app.run("importarJSON({target:{files:[upload],value:'r.json'}})");
  await settle(); await settle();
  assert.match(app.calls.confirmations.at(-1), /trae 1 mes\(es\) de valores de mercado/);
  const doc = app.db.data.get(VAL+'2026-11');
  assert.deepEqual(plain(doc.valores), valores);
  assert.equal(app.run('valuaciones.length'), 1);
  assert.equal(app.run('records[0].monto'), 1000);
});

test('valores mensuales inválidos en el respaldo no se restauran y los movimientos sí', async () => {
  const app = await loadApp([fixture({monto:5})]);
  const malo = {version:2, ownerUid:'user-a', records:[fixture({monto:7})], valuaciones:[{mes:'1999-12', fecha:'1999-12-01', valores}]};
  app.context.upload = {contents: JSON.stringify(malo)};
  app.run("importarJSON({target:{files:[upload],value:'r.json'}})");
  await settle(); await settle();
  assert.match(app.alerts.at(-1), /no son válidos y no se restauraron/);
  assert.equal([...app.db.data.keys()].some(k => k.includes('/valuaciones/')), false);
  assert.equal(app.run('records[0].monto'), 7);
});

// Retiene la próxima lectura de valuaciones con los datos de ese momento hasta llamar a soltar().
function retenerLectura(app) {
  const original = app.db.collection.bind(app.db);
  let soltar = null;
  app.db.collection = p => {
    const c = original(p);
    if (!p.endsWith('/valuaciones') || soltar) return c;
    const vieja = c.get();
    let liberar; const retenida = new Promise(r => { liberar = () => r(vieja); });
    soltar = liberar;
    return {...c, get: () => retenida};
  };
  return () => soltar();
}

test('una lectura vieja que termina después de guardar no borra el mes recién guardado', async () => {
  const app = await loadApp([fixture({monto:1000})]);
  const soltar = retenerLectura(app);
  const pendiente = app.run('cargarValuaciones(true)');   // lee antes de guardar (sin el mes)
  llenar(app, '2026-12', valores);
  await app.run('guardarValores()');
  soltar(); await pendiente; await settle();
  assert.deepEqual(plain(app.run('valuaciones.map(v => v.mes)')), ['2026-12']);
  assert.equal(app.element('kv-label').textContent, 'Valor de mercado');
});

test('valores de otra cuenta que llegan tarde no aparecen tras cambiar de usuario', async () => {
  const app = await loadApp([fixture()]);
  app.db.data.set(VAL+'2026-12', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,11,4))), valores});
  const soltar = retenerLectura(app);
  const pendiente = app.run('cargarValuaciones(true)');
  await app.changeUser(user('user-b'));
  soltar(); await pendiente; await settle();
  assert.equal(app.run('valuaciones.length'), 0);
  assert.doesNotMatch(app.element('valores-historial').innerHTML, /diciembre/);
});

test('si falla la carga de valores avisa en la tarjeta y reintenta con la siguiente sincronización', async () => {
  const app = await loadApp([fixture({monto:1000})]);
  app.db.data.set(VAL+'2026-12', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,11,4))), valores});
  const original = app.db.collection.bind(app.db);
  app.db.collection = p => p.endsWith('/valuaciones') ? {...original(p), get: async () => { throw Error('offline'); }} : original(p);
  await app.run('cargarValuaciones(true)');
  assert.match(app.element('valores-resumen').innerHTML, /No se pudieron cargar los valores mensuales/);
  // La siguiente carga correcta de movimientos vuelve a pedir los valores y la tarjeta se recupera sola.
  app.db.collection = original;
  await app.snapshot([fixture({monto:1000}), fixture({monto:5})]);
  assert.deepEqual(plain(app.run('valuaciones.map(v => v.mes)')), ['2026-12']);
  assert.doesNotMatch(app.element('valores-resumen').innerHTML, /No se pudieron cargar/);
  assert.match(app.element('valores-resumen').innerHTML, /\$1,105\.00/);
});

test('un depósito posterior a la fecha de los valores no se resta de la ganancia real', async () => {
  // Valores guardados el 04/12 (incluyen el depósito de 1000); el depósito del 27/12 aún no está en ellos.
  const app = await loadApp([fixture({monto:1000, fecha:'01/12/2026'}), fixture({monto:300, fecha:'27/12/2026'})]);
  app.db.data.set(VAL+'2026-12', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,11,4))), valores});
  await app.run('cargarValuaciones(true)');
  const m = plain(app.run('resumenMercado()'));
  assert.equal(m.gan, 105);
  assert.equal(app.element('kr').textContent, '+$105.00');
  assert.match(app.element('valores-resumen').innerHTML, /Ganancia real<\/span><b[^>]*>\+\$105\.00 \(\+10\.5%\)/);
  // El historial del mes usa el mismo corte que la tarjeta.
  assert.match(app.element('valores-historial').innerHTML, /\+\$105\.00/);
});

test('valores de un mes guardados al mes siguiente cortan al fin de su mes', async () => {
  const app = await loadApp([fixture({monto:1000, fecha:'15/11/2026'}), fixture({monto:300, fecha:'01/12/2026'})]);
  app.db.data.set(VAL+'2026-11', {fecha:new FakeTimestamp(new Date(Date.UTC(2026,11,3))), valores});
  await app.run('cargarValuaciones(true)');
  assert.equal(plain(app.run('resumenMercado()')).gan, 105);
});
