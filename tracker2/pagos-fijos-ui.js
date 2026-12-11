/* Pantalla de pagos fijos. */
(function () {
  'use strict';
  const app = window.Tracker2App;
  if (!app) return;
  const Core = window.FinanceCore, Fijos = window.PagosFijos;
  const $ = id => document.getElementById(id);
  function cargar() {
    try { return (app.ajustes()?.get('pagos-fijos') || []).map(Fijos.validar); }
    catch { return []; }
  }
  async function guardar(lista) {
    try {
      const ajustes = app.ajustes();
      if (!ajustes) throw new Error('Inicia sesión antes de guardar');
      // Basta con dos años de meses marcados a mano.
      await ajustes.set('pagos-fijos', lista.map(f => ({ ...f, pagados: f.pagados.slice(-24) })));
    } catch (e) {
      app.toast(e.message || 'No se pudo guardar');
    }
    render();
  }
  const mes = () => $('month-selector').value;

  function boton(texto, clase, accion) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-small ' + clase;
    b.textContent = texto;
    b.addEventListener('click', accion);
    return b;
  }

  function render() {
    const lista = cargar();
    const estados = Fijos.estado(lista, app.read().transactions, mes());
    const pendientes = estados.filter(f => !f.pagado);
    const total = pendientes.reduce((s, f) => s + f.monto, 0);
    $('fijos-open').textContent = pendientes.length ? `Pagos fijos (${pendientes.length})` : 'Pagos fijos';
    $('fijos-summary').textContent = `${mes()}: ${pendientes.length} ${pendientes.length === 1 ? 'pendiente' : 'pendientes'} por ${Core.formatMinor(total)}.`;
    $('fijos-list').replaceChildren(...estados.map(f => {
      const row = document.createElement('div');
      row.className = 'list-row';
      const main = document.createElement('div');
      main.className = 'tx-main';
      const nombre = document.createElement('strong');
      nombre.textContent = f.nombre;
      const detalle = document.createElement('span');
      detalle.textContent = f.origen === 'movimiento' ? 'Pagado: aparece en tus movimientos'
        : f.origen === 'manual' ? 'Pagado: marcado a mano' : 'Pendiente';
      main.append(nombre, detalle);
      const monto = document.createElement('span');
      monto.className = 'tx-amount ' + (f.pagado ? 'positive' : 'negative');
      monto.textContent = Core.formatMinor(f.monto);
      const acciones = document.createElement('div');
      acciones.className = 'tx-actions';
      if (f.origen !== 'movimiento') {
        acciones.append(boton(f.pagado ? 'Deshacer' : 'Pagado', 'btn-secondary',
          () => guardar(cargar().map(x => x.id === f.id ? Fijos.alternar(x, mes()) : x))));
      }
      acciones.append(boton('Quitar', 'btn-danger', () => {
        if (window.confirm(`¿Quitar "${f.nombre}" de los pagos fijos?`)) guardar(cargar().filter(x => x.id !== f.id));
      }));
      row.append(main, monto, acciones);
      return row;
    }));
  }

  $('fijos-open').addEventListener('click', () => { $('fijos-error').hidden = true; render(); $('fijos-dialog').showModal(); });
  $('fijos-form').addEventListener('submit', event => {
    event.preventDefault();
    try {
      const fijo = Fijos.validar({
        id: 'fijo-' + Date.now().toString(36), nombre: $('fijo-nombre').value.trim(),
        monto: Number($('fijo-monto').value.replace(/[.$\s]/g, '')), texto: $('fijo-texto').value.trim(), pagados: []
      });
      guardar(cargar().concat(fijo));
      $('fijos-form').reset();
      $('fijos-error').hidden = true;
    } catch (e) {
      $('fijos-error').textContent = e.message;
      $('fijos-error').hidden = false;
    }
  });
  $('month-selector').addEventListener('change', render);
  // El contenido se redibuja después de importar o guardar: actualizar el contador.
  new MutationObserver(render).observe($('page-content'), { childList: true });
  render();
})();
