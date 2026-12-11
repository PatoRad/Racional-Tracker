/* Tarjeta de tope semanal y fondo en Inicio. */
(function () {
  'use strict';
  const app = window.Tracker2App;
  if (!app) return;
  const Core = window.FinanceCore, P = window.Presupuesto, Fijos = window.PagosFijos;
  const $ = id => document.getElementById(id);
  const pesos = n => (n < 0 ? '−' : '') + Core.formatMinor(Math.abs(n));
  const corta = iso => iso.slice(8) + '/' + iso.slice(5, 7);

  function config() {
    try { return P.validar(app.ajustes()?.get('presupuesto')); }
    catch { return null; }
  }
  function hoy() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // Movimientos ya reconocidos como pago fijo en los meses que toca el ciclo.
  function excluidos(transactions) {
    let fijos = [];
    try { fijos = (app.ajustes()?.get('pagos-fijos') || []).map(Fijos.validar); }
    catch { /* lista dañada: no se excluye nada */ }
    const meses = new Set(transactions.map(t => t.date.slice(0, 7)));
    return new Set([...meses].flatMap(m => Fijos.estado(fijos, transactions, m).map(f => f.movId).filter(Boolean)));
  }

  function linea(texto, clase = 'helper') {
    const p = document.createElement('p');
    p.className = clase;
    p.textContent = texto;
    return p;
  }

  function render() {
    for (const id of ['fijos-open', 'import-open']) $(id).disabled = !app.ready();
    const card = $('presupuesto-card');
    card.hidden = $('page-title').textContent !== 'Inicio';
    if (card.hidden) return;
    const body = $('presupuesto-body');
    const c = config();
    if (!c) {
      body.replaceChildren(linea('Define tu día de pago, tu tope semanal y tu meta con "Ajustar".', 'muted'));
      return;
    }
    const { accounts, transactions } = app.read();
    const fecha = $('presupuesto-fecha').value || hoy();
    const r = P.semanas(fecha, c, accounts, transactions, excluidos(transactions));
    const s = r.actual;
    const nodos = [
      linea(`Semana del ${corta(s.desde)} al ${corta(s.hasta)} · ciclo ${corta(r.desde)} a ${corta(r.hasta)}`, 'muted-label'),
      linea(s.disponible >= 0 ? `Te quedan ${pesos(s.disponible)}` : `Te pasaste por ${pesos(-s.disponible)}`,
        'big-number ' + (s.disponible >= 0 ? 'positive' : 'negative')),
      linea(`Gastado ${pesos(s.gastado)} de ${pesos(s.base)}` + (s.descuento ? `, menos ${pesos(s.descuento)} arrastrados` : '') + '.')
    ];
    if (r.datosHasta < s.hasta && r.datosHasta < fecha) {
      nodos.push(linea(r.datosHasta ? `Atención: solo hay movimientos hasta el ${corta(r.datosHasta)}. Importa tu cartola para ver el total real.` : 'Aún no hay movimientos.', 'warning'));
    }
    if (c.meta) {
      const f = P.fondo(c);
      const barra = document.createElement('progress');
      barra.max = 100;
      barra.value = f.porcentaje;
      barra.setAttribute('aria-label', 'Avance del fondo de emergencia');
      nodos.push(linea(`Fondo de emergencia: ${pesos(f.saldo)} de ${pesos(f.meta)} (${f.porcentaje} %). Falta ${pesos(f.falta)}.`), barra);
    }
    body.replaceChildren(...nodos);
  }

  const numero = id => Number($(id).value.replace(/[.$\s]/g, ''));
  $('presupuesto-ajustar').addEventListener('click', () => {
    const c = config();
    $('presupuesto-form').reset();
    if (c) {
      $('pre-dia').value = c.diaPago; $('pre-tope').value = c.tope;
      $('pre-meta').value = c.meta; $('pre-fondo').value = c.fondo;
    }
    $('presupuesto-error').hidden = true;
    $('presupuesto-dialog').showModal();
  });
  $('presupuesto-form').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      const c = P.validar({ diaPago: numero('pre-dia'), tope: numero('pre-tope'), meta: numero('pre-meta'), fondo: numero('pre-fondo') });
      const ajustes = app.ajustes();
      if (!ajustes) throw new Error('Inicia sesión antes de guardar');
      await ajustes.set('presupuesto', c);
      $('presupuesto-dialog').close();
      render();
    } catch (e) {
      $('presupuesto-error').textContent = e.message;
      $('presupuesto-error').hidden = false;
    }
  });
  $('presupuesto-fecha').addEventListener('change', render);
  new MutationObserver(render).observe($('page-content'), { childList: true });
  $('fijos-dialog').addEventListener('close', render);
  render();
})();
