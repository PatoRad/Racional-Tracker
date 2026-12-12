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

test('editar trata el signo del monto igual que agregar', async () => {
  const app = await loadApp([fixture({tipo:'compra', etf:'VOO', monto:100, acciones:1, desc:'Compra VOO'}), fixture({tipo:'rendimiento', monto:10, desc:'Ajuste'})]);
  app.run('openEdit(0)');
  app.element('m-monto').value = '-50'; app.element('m-fecha').value = '2026-01-01';
  app.run('saveEdit()');
  assert.equal(app.run('records[0].monto'), 50);
  // El rendimiento sí puede ser negativo.
  app.run('openEdit(1)');
  app.element('m-monto').value = '-7'; app.element('m-fecha').value = '2026-01-01';
  app.run('saveEdit()');
  assert.equal(app.run('records[1].monto'), -7);
  assert.equal(app.alerts.length, 0);
});

test('la tabla no busca cada fila en toda la lista y sus botones apuntan al movimiento correcto', async () => {
  const lista = Array.from({length:300}, (_, i) => fixture({monto:i+1, desc:'Mov '+i, fecha:String(1+i%28).padStart(2,'0')+'/'+String(1+i%12).padStart(2,'0')+'/2026'}));
  const app = await loadApp(lista);
  const busquedas = app.run(`(() => { let n = 0; const o = Array.prototype.indexOf;
    Array.prototype.indexOf = function(...a) { if (this === records) n++; return o.apply(this, a); };
    try { renderTabla(); } finally { Array.prototype.indexOf = o; } return n; })()`);
  assert.equal(busquedas, 0);
  const html = app.element('tbody').innerHTML;
  for (const fila of html.split('<tr>').slice(1, 20)) {
    const idx = Number(fila.match(/data-accion="editar" data-idx="(\d+)"/)[1]);
    assert.ok(fila.includes('>' + app.run('records[' + idx + '].desc') + '<'), 'fila ' + idx);
    assert.ok(fila.includes('data-accion="borrar" data-idx="' + idx + '"'));
  }
});

test('escribir la meta actualiza el progreso sin redibujar gráficos', async () => {
  const app = await loadApp([fixture({monto:1000})]);
  let graficos = 0;
  app.context.Chart = class { constructor() { graficos++; } destroy() {} };
  app.element('meta-inp').value = '4000';
  app.run('guardarMeta()');
  assert.equal(graficos, 0);
  assert.equal(app.element('prog-pct').textContent, '25%');
  assert.equal(app.element('prog-wrap').style.display, 'block');
  app.element('meta-inp').value = '';
  app.run('guardarMeta()');
  assert.equal(app.element('prog-wrap').style.display, 'none');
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

test('CSP sin scripts en línea: script-src no permite unsafe-inline y no hay manejadores on*= ni <script> con código', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const scriptSrc = csp.split(';').map(s => s.trim()).find(s => s.startsWith('script-src ')).split(/\s+/);
  assert.ok(!scriptSrc.includes("'unsafe-inline'"), 'script-src sin unsafe-inline');
  assert.deepEqual(html.match(/\son[a-z]+\s*=/gi), null);
  assert.deepEqual(html.match(/<script(?![^>]*\ssrc=)[^>]*>/gi), null, 'todo <script> carga un archivo');
  assert.match(html, /<script src="app\.js"><\/script>\s*<\/body>/);
  // El HTML que genera la app tampoco usa manejadores en línea.
  const app = await loadApp([fixture()]);
  app.run("valuaciones = [{mes:'2026-12', fecha:'2026-12-01', valores:{VOO:1}}]; refresh();");
  for (const id of ['tbody', 'valores-historial', 'valores-resumen', 'etf-list', 'costos-body', 'stat-row'])
    assert.doesNotMatch(app.element(id).innerHTML, /\son[a-z]+\s*=/i, id);
});

test('cada data-accion, data-cambio y data-entrada tiene su función en el despachador', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const app = await loadApp([fixture()]);
  app.run("valuaciones = [{mes:'2026-12', fecha:'2026-12-01', valores:{VOO:1}}]; refresh();");
  const fuentes = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8') +
    app.element('tbody').innerHTML + app.element('valores-historial').innerHTML;
  for (const [attr, mapa] of [['data-accion', 'ACCIONES'], ['data-cambio', 'CAMBIOS'], ['data-entrada', 'ENTRADAS']]) {
    const nombres = [...fuentes.matchAll(new RegExp(attr + '="([^"]+)"', 'g'))].map(m => m[1]);
    assert.ok(nombres.length > 0, attr);
    for (const n of nombres) assert.equal(app.run('typeof ' + mapa + '[' + JSON.stringify(n) + ']'), 'function', attr + '=' + n);
  }
});

test('el despachador llama a la acción del elemento más cercano y respeta el fondo del modal', async () => {
  const app = await loadApp([fixture({monto:100}), fixture({monto:50, fecha:'02/01/2026'})], {confirm:false});
  const el = (attrs, dataset = {}) => ({getAttribute: a => attrs[a], dataset});
  const evento = target => ({target: {closest: () => target}, preventDefault() {}});
  app.run('var clickDe = despachar(ACCIONES, "data-accion")');
  // Borrar la fila 1 (cancelado por confirm:false): debe preguntar por ese movimiento.
  app.context.__e = evento(el({'data-accion':'borrar'}, {idx:'1'}));
  app.run('clickDe(__e)');
  assert.match(app.calls.confirmations.at(-1), /\$50\.00/);
  // Fondo del modal: solo cierra si el clic fue en el propio fondo.
  app.run('openEdit(0)');
  assert.equal(app.element('m-etf-otro-wrap').style.display, 'none');
  const fondo = el({'data-accion':'fondoModal'});
  app.context.__e = evento(fondo);
  app.run('clickDe(__e)');
  assert.equal(app.run('editIdx'), 0, 'clic dentro del modal no lo cierra');
  fondo.closest = () => fondo;
  app.context.__e = {target: fondo, preventDefault() {}};
  app.run('clickDe(__e)');
  assert.equal(app.run('editIdx'), -1, 'clic en el fondo lo cierra');
  // Un nombre desconocido o heredado de Object.prototype no ejecuta nada ni falla.
  for (const n of ['noExiste', 'constructor', 'toString', '__proto__']) {
    app.context.__e = evento(el({'data-accion':n}));
    assert.doesNotThrow(() => app.run('clickDe(__e)'), n);
  }
  // Cambio: mostrar "Otro" en el modal.
  app.context.__e = evento(Object.assign(el({'data-cambio':'mostrarOtroModal'}), {value:'OTRO'}));
  app.run('despachar(CAMBIOS, "data-cambio")(__e)');
  assert.equal(app.element('m-etf-otro-wrap').style.display, '');
});
