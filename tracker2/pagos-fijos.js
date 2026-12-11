/* Pagos fijos del mes: pendientes hasta que aparezcan en los movimientos o se marquen a mano. Puro. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PagosFijos = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

  function validar(f) {
    if (!f || typeof f.id !== 'string' || !f.id) throw new Error('Pago fijo inválido');
    if (typeof f.nombre !== 'string' || !f.nombre.trim() || f.nombre.length > 60) throw new Error('Escribe un nombre');
    if (!Number.isSafeInteger(f.monto) || f.monto < 1 || f.monto > 1e12) throw new Error('El monto debe ser un número entero de pesos');
    if (typeof f.texto !== 'string' || f.texto.length > 60) throw new Error('Texto de búsqueda inválido');
    if (!Array.isArray(f.pagados) || !f.pagados.every(m => MES.test(m))) throw new Error('Pago fijo inválido');
    return f;
  }

  // Cada movimiento sirve para un solo pago fijo.
  function estado(fijos, transactions, mes) {
    const usados = new Set();
    return fijos.map(f => {
      validar(f);
      const texto = f.texto.trim().toUpperCase();
      const mov = texto && transactions.find(t => t.type !== 'income' && t.type !== 'yield' && !usados.has(t.id) &&
        t.date.startsWith(mes) && t.note.toUpperCase().includes(texto));
      if (mov) usados.add(mov.id);
      const origen = mov ? 'movimiento' : f.pagados.includes(mes) ? 'manual' : null;
      return { ...f, pagado: origen !== null, origen, movId: mov ? mov.id : null };
    });
  }

  function alternar(f, mes) {
    return { ...f, pagados: f.pagados.includes(mes) ? f.pagados.filter(m => m !== mes) : f.pagados.concat(mes) };
  }

  return Object.freeze({ validar, estado, alternar });
});
