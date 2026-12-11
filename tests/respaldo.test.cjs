'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loadApp,fixture} = require('./helpers.cjs');
const valores = {VOO:420,VXUS:180,VWO:205,XLE:125,GLDM:95,VNQ:80};
const CLAVE = /^libro:v2:.+:user-a:ultimo-respaldo$/;
function llenar(app, mes) {
  app.element('v-mes').value = mes;
  for (const [e,n] of Object.entries(valores)) app.element('v-'+e).value = String(n);
}
const ofertas = app => app.calls.confirmations.filter(m => /Descargar ahora un respaldo/.test(m));

test('al guardar los valores del mes ofrece un respaldo con movimientos y valores, y recuerda la fecha', async () => {
  const app = await loadApp([fixture()]);
  llenar(app, '2026-12');
  await app.run('guardarValores()');
  assert.equal(ofertas(app).length, 1);
  assert.match(ofertas(app)[0], /Aún no descargas un respaldo/);
  const link = app.downloads.find(d => d.download);
  assert.match(link.download, /^libro-portafolio-\d{4}-\d{2}-\d{2}\.json$/);
  const data = JSON.parse(app.downloads.find(d => d.parts).parts[0]);
  assert.equal(data.records.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(data.valuaciones[0].valores)), valores);
  const clave = [...app.storage.keys()].find(k => CLAVE.test(k));
  assert.equal(app.storage.get(clave), app.run('hoyISO()'));
  assert.match(app.element('respaldo-info').textContent, /Último respaldo descargado: \d{2}\/\d{2}\/\d{4}/);
  // Un segundo guardado el mismo día no vuelve a ofrecerlo.
  llenar(app, '2026-11');
  await app.run('guardarValores()');
  assert.equal(ofertas(app).length, 1);
});

test('vuelve a ofrecerlo pasados 25 días y no descarga si se rechaza', async () => {
  const app = await loadApp([fixture()], {confirm:false});
  const clave = 'libro:v2:' + app.run('firebaseConfig.projectId') + ':user-a:ultimo-respaldo';
  app.storage.set(clave, '2026-12-01');
  app.run('ofrecerRespaldo(new Date(2026,11,26))');
  assert.equal(ofertas(app).length, 0);
  app.run('ofrecerRespaldo(new Date(2026,11,27))');
  assert.equal(ofertas(app).length, 1);
  assert.match(ofertas(app)[0], /último respaldo es del 01\/12\/2026/);
  assert.equal(app.downloads.length, 0);
  assert.equal(app.storage.get(clave), '2026-12-01');
});

test('exportar antes de que cargue el portafolio no descarga un respaldo vacío ni marca la fecha', async () => {
  const app = await loadApp([fixture()], {queryDeferred:new Promise(() => {})});
  assert.equal(app.store.loaded, false);
  app.run('exportarJSON()');
  assert.equal(app.downloads.length, 0);
  assert.equal([...app.storage.keys()].some(k => k.endsWith(':ultimo-respaldo')), false);
  assert.match(app.alerts.at(-1), /Espera a que cargue/);
});

test('mientras el portafolio no carga no exporta un respaldo vacío ni registra la fecha', async () => {
  const app = await loadApp([fixture()]);
  app.run('store.backup(store.records)');
  app.db.listeners.get(app.store.meta.path).error(Error('unavailable'));
  // Simula una sesión cuya primera carga nunca terminó: vista vacía y sin cambios locales.
  app.run('store.loaded = false; store.records = []; records = [];');
  app.run('exportarJSON()');
  assert.equal(app.downloads.length, 0);
  assert.match(app.alerts.at(-1), /Espera a que cargue tu portafolio/);
  assert.equal([...app.storage.keys()].some(k => CLAVE.test(k)), false);
  // Una copia local recuperada sí se puede exportar aunque la nube no responda.
  app.run('store.restore()');
  app.run('exportarJSON()');
  assert.equal(JSON.parse(app.downloads.find(d => d.parts).parts[0]).records.length, 1);
  assert.equal([...app.storage.keys()].some(k => CLAVE.test(k)), true);
});
