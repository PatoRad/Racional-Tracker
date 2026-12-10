'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const catalogo = require('../catalogo.js');
const {loadApp} = require('./helpers.cjs');
const root = path.join(__dirname, '..');
const reglas = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const lista = texto => [...texto.matchAll(/'([^']+)'/g)].map(m => m[1]);
const funcion = nombre => reglas.slice(reglas.indexOf('function ' + nombre), reglas.indexOf('\n    }', reglas.indexOf('function ' + nombre)));

test('catálogo: objetivos sin cambios, suman 99 y cada ETF tiene nombre y color', () => {
  assert.deepEqual({...catalogo.OBJETIVOS}, {VOO:35,VXUS:18,VWO:19,XLE:11,GLDM:8,VNQ:8});
  assert.equal(Object.values(catalogo.OBJETIVOS).reduce((a,b) => a+b, 0), 99);
  for (const e of catalogo.ETFS) {
    assert.ok(e.nombre, e.simbolo);
    assert.match(e.color, /^#[0-9a-f]{6}$/);
  }
  assert.throws(() => { catalogo.ETFS[0].objetivo = 50; });
  assert.throws(() => { catalogo.OBJETIVOS.VOO = 50; });
  assert.throws(() => { catalogo.NOMBRES.VOO = 'x'; });
  assert.throws(() => { catalogo.COLORES.VOO = '#000000'; });
  assert.equal(catalogo.OBJETIVOS.VOO, 35);
});

test('firestore.rules acepta exactamente los ETF del catálogo en valuaciones', () => {
  const v = funcion('isValidValuation');
  assert.deepEqual(lista(v.match(/v\.keys\(\)\.hasOnly\(\[([^\]]+)\]\)/)[1]), [...catalogo.SIMBOLOS]);
  // Cada ETF tiene su chequeo de monto.
  for (const e of catalogo.SIMBOLOS) assert.match(v, new RegExp("!\\('" + e + "' in v\\) \\|\\| isAmount\\(v\\." + e + "\\)"));
});

test('firestore.rules acepta exactamente los tipos y campos del catálogo en movimientos', () => {
  const m = funcion('isValidMovement');
  assert.deepEqual(lista(m.match(/data\.keys\(\)\.hasOnly\(\[([^\]]+)\]\)/)[1]), [...catalogo.CAMPOS]);
  assert.deepEqual(lista(m.match(/data\.keys\(\)\.hasAll\(\[([^\]]+)\]\)/)[1]), [...catalogo.CAMPOS]);
  assert.deepEqual(lista(m.match(/data\.tipo in \[([^\]]+)\]/)[1]), [...catalogo.TIPOS]);
});

test('index.html no repite la lista de ETF: menús y casillas salen del catálogo', async () => {
  const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].at(-1)[1];
  for (const e of catalogo.SIMBOLOS) {
    assert.doesNotMatch(html, new RegExp('<option value="' + e + '"'), e);
    assert.doesNotMatch(html, new RegExp('id="v-' + e + '"'), e);
    assert.doesNotMatch(script, new RegExp("'" + e + "'"), e);
  }
  assert.ok(html.indexOf('src="catalogo.js"') < html.indexOf('src="account-store.js"'));
  const app = await loadApp();
  const opciones = app.element('f-etf').innerHTML;
  assert.equal(opciones, app.element('m-etf').innerHTML);
  assert.deepEqual([...opciones.matchAll(/value="([^"]+)"/g)].map(m => m[1]), [...catalogo.SIMBOLOS, 'OTRO']);
  assert.deepEqual([...app.element('v-etfs').innerHTML.matchAll(/id="v-([^"]+)"/g)].map(m => m[1]), [...catalogo.SIMBOLOS]);
});

test('la app y el guardado usan la misma validación y la misma lista de ETF', async () => {
  const app = await loadApp();
  assert.equal(app.run('validarMovimiento === RacionalCatalogo.validarMovimiento'), true);
  assert.equal(app.run('RacionalStorage.VALUATION_ETFS === RacionalCatalogo.SIMBOLOS'), true);
  assert.deepEqual(JSON.parse(app.run('JSON.stringify(Object.keys(ETF_TARGET))')), [...catalogo.SIMBOLOS]);
});
