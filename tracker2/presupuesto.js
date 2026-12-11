/* Tope semanal contado de sueldo a sueldo y avance del fondo de emergencia. Puro.
 * Cuenta los gastos en pesos; no cuenta traspasos, lo pagado desde "Mach" (cuentas fijas)
 * ni los movimientos reconocidos como pago fijo. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Presupuesto = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DIA = 86400000;
  const ms = iso => Date.parse(iso + 'T00:00:00Z');
  const iso = t => new Date(t).toISOString().slice(0, 10);

  function validar(c) {
    const entero = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
    if (!c || !entero(c.diaPago, 1, 28)) throw new Error('El día de pago debe estar entre 1 y 28');
    if (!entero(c.tope, 1, 1e12)) throw new Error('El tope semanal debe ser un número entero de pesos');
    if (!entero(c.meta, 0, 1e12) || !entero(c.fondo, 0, 1e12)) throw new Error('Revisa los montos del fondo');
    return c;
  }

  function diaDePago(year, month, dia) { return Date.UTC(year, month, dia); }

  // El ciclo parte en el último sueldo importado; si no hay uno reciente, en el día de pago.
  function ciclo(hoy, diaPago, transactions) {
    const t = ms(hoy), d = new Date(t);
    const sueldos = transactions
      .filter(x => x.type === 'income' && x.category === 'Sueldo' && x.date <= hoy && t - ms(x.date) <= 35 * DIA)
      .map(x => x.date).sort();
    let inicio;
    if (sueldos.length) inicio = ms(sueldos[sueldos.length - 1]);
    else {
      inicio = diaDePago(d.getUTCFullYear(), d.getUTCMonth(), diaPago);
      if (inicio > t) inicio = diaDePago(d.getUTCFullYear(), d.getUTCMonth() - 1, diaPago);
    }
    // El siguiente pago es el primer "día de pago" a más de dos semanas del inicio.
    const i = new Date(inicio);
    let fin = diaDePago(i.getUTCFullYear(), i.getUTCMonth(), diaPago);
    for (let m = 1; fin - inicio <= 14 * DIA; m++) fin = diaDePago(i.getUTCFullYear(), i.getUTCMonth() + m, diaPago);
    // Si el siguiente pago ya pasó y no se importó, no se estira el ciclo anterior.
    if (t >= fin) return ciclo(hoy, diaPago, []);
    return { desde: iso(inicio), hasta: iso(fin - DIA) };
  }

  function semanas(hoy, config, accounts, transactions, excluidos = new Set()) {
    validar(config);
    const { desde, hasta } = ciclo(hoy, config.diaPago, transactions);
    const cuentas = new Set(accounts.filter(a => a.currency === 'CLP' && a.name !== 'Mach').map(a => a.id));
    const gastos = transactions.filter(x => x.type === 'expense' && cuentas.has(x.accountId) && !excluidos.has(x.id));
    const lista = [];
    let exceso = 0;
    for (let a = ms(desde); a <= ms(hasta); a += 7 * DIA) {
      const b = Math.min(a + 6 * DIA, ms(hasta));
      const dias = (b - a) / DIA + 1;
      const base = Math.round(config.tope * dias / 7);
      const gastado = gastos.filter(x => ms(x.date) >= a && ms(x.date) <= b).reduce((s, x) => s + x.amount, 0);
      const disponible = base - exceso - gastado;
      lista.push({ desde: iso(a), hasta: iso(b), dias, base, descuento: exceso, gastado, disponible });
      // Lo que se pasó se descuenta de la semana siguiente; lo que sobra no se acumula.
      exceso = Math.max(0, -disponible);
    }
    const actual = lista.find(s => s.desde <= hoy && hoy <= s.hasta);
    const datosHasta = transactions.reduce((m, x) => x.date > m ? x.date : m, '');
    return { desde, hasta, semanas: lista, actual, datosHasta };
  }

  function fondo(config) {
    validar(config);
    const falta = Math.max(0, config.meta - config.fondo);
    return { saldo: config.fondo, meta: config.meta, falta, porcentaje: config.meta ? Math.min(100, Math.floor(config.fondo * 100 / config.meta)) : 0 };
  }

  return Object.freeze({ validar, ciclo, semanas, fondo });
});
