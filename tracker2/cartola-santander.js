/* Lector de cartola de cuenta corriente Santander. Puro: sin red, sin DOM.
 * Entrada: una lista por página de textos {str, x, y, w}. Si los totales no cuadran con los
 * del banco, lanza un error en vez de importar a medias. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CartolaSantander = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MONTO = /^\d{1,3}(\.\d{3})*$/;
  const numero = s => Number(s.replace(/\./g, ''));
  function fail(msg) { throw new Error(msg); }

  // Agrupa los textos de una página en líneas, de arriba hacia abajo (y de PDF crece hacia arriba).
  function lineas(items) {
    const out = [];
    for (const it of items.filter(i => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x)) {
      const last = out[out.length - 1];
      if (last && Math.abs(last.y - it.y) <= 2) last.items.push(it);
      else out.push({ y: it.y, items: [it] });
    }
    for (const l of out) {
      l.items.sort((a, b) => a.x - b.x);
      l.text = l.items.map(i => i.str.trim()).join(' ').replace(/\s+/g, ' ');
    }
    return out;
  }

  // Posición horizontal de las columnas de montos, tomada del encabezado de la tabla.
  function columnas(ls) {
    const centro = (re) => {
      for (const l of ls) for (const i of l.items) {
        if (re.test(i.str.trim())) return i.x + i.w / 2;
      }
      return null;
    };
    const cargos = centro(/^CARGOS$/), abonos = centro(/^ABONOS$/), saldo = centro(/^SALDO$/);
    return cargos === null || abonos === null || saldo === null ? null : { cargos, abonos, saldo };
  }

  function fechaIso(ddmm, desde, hasta) {
    const [d, m] = ddmm.split('/');
    for (const year of [hasta.slice(0, 4), desde.slice(0, 4)]) {
      const iso = `${year}-${m}-${d}`;
      if (iso >= desde && iso <= hasta) return iso;
    }
    return fail('Hay un movimiento con fecha fuera del período de la cartola');
  }

  function parse(pages) {
    const todas = pages.map(lineas);
    const texto = todas.flat().map(l => l.text).join('\n');
    if (!/SANTANDER/i.test(texto.replace(/ /g, ''))) fail('El archivo no parece una cartola Santander');
    const periodo = texto.match(/(\d{2})\/(\d{2})\/(\d{4}) (\d{2})\/(\d{2})\/(\d{4})/);
    if (!periodo) fail('No se encontró el período de la cartola');
    const desde = `${periodo[3]}-${periodo[2]}-${periodo[1]}`;
    const hasta = `${periodo[6]}-${periodo[5]}-${periodo[4]}`;

    // Resumen: saldo inicial, depósitos, otros abonos, cheques, otros cargos, impuestos, saldo final.
    const resumenLinea = todas.flat().map(l => l.text.split(' '))
      .find(p => p.length === 7 && p.every(t => /^-?\d{1,3}(\.\d{3})*$/.test(t)));
    if (!resumenLinea) fail('No se encontró el resumen de saldos');
    const [saldoInicial, depositos, otrosAbonos, cheques, otrosCargos, impuestos, saldoFinal] = resumenLinea.map(numero);

    const movimientos = [];
    const vistos = new Map();
    let fin = false;
    for (const ls of todas) {
      const col = columnas(ls);
      for (const l of ls) {
        if (/Resumen de Comisiones/i.test(l.text)) fin = true;
        if (fin) break;
        if (!/^\d{2}\/\d{2}$/.test(l.items[0].str.trim().split(/\s+/)[0])) continue;
        if (!col) fail('No se encontraron las columnas de la tabla de movimientos');
        let cargo = 0, abono = 0;
        const descripcion = [];
        let documento = '';
        for (const it of l.items.slice(1)) {
          const s = it.str.trim();
          const c = it.x + it.w / 2;
          if (MONTO.test(s) && c > col.cargos - (col.abonos - col.cargos) / 2) {
            const cerca = Object.keys(col).reduce((a, b) => Math.abs(col[b] - c) < Math.abs(col[a] - c) ? b : a);
            if (cerca === 'cargos') cargo = numero(s);
            else if (cerca === 'abonos') abono = numero(s);
          } else if (/^\d{7}$/.test(s)) documento = s;
          else descripcion.push(s);
        }
        if (!cargo === !abono) fail('No se pudo leer el monto de un movimiento del ' + l.text.slice(0, 5));
        const date = fechaIso(l.items[0].str.trim().slice(0, 5), desde, hasta);
        // La primera palabra es la sucursal; no aporta a la descripción.
        const glosa = descripcion.join(' ').replace(/\s+/g, ' ')
          .replace(/^.*?(?=Compra |\d{10} Transf|\*\/Giro|Traspaso |COM\.|RECUP )/, '').slice(0, 100);
        const direccion = cargo ? 'out' : 'in';
        const amount = cargo || abono;
        // Dos compras idénticas el mismo día son válidas: se numeran.
        const base = [date, documento, direccion, amount, glosa].join('|');
        const n = (vistos.get(base) || 0) + 1;
        vistos.set(base, n);
        movimientos.push({ date, description: glosa, direction: direccion, amount, externalId: `${base}|${n}`.slice(0, 160) });
      }
    }
    const salidas = movimientos.reduce((s, m) => s + (m.direction === 'out' ? m.amount : 0), 0);
    const entradas = movimientos.reduce((s, m) => s + (m.direction === 'in' ? m.amount : 0), 0);
    if (salidas !== cheques + otrosCargos + impuestos || entradas !== depositos + otrosAbonos ||
        saldoInicial + entradas - salidas !== saldoFinal) {
      fail('Los movimientos leídos no cuadran con los totales del banco; no se importó nada');
    }
    return { desde, hasta, saldoInicial, saldoFinal, entradas, salidas, movimientos };
  }

  // Convierte lo leído en movimientos del libro, omitiendo los ya importados.
  function toTransactions(cartola, accountId, transactions, newId) {
    const ya = new Set(transactions.filter(t => t.provider === 'santander').map(t => t.externalId));
    return cartola.movimientos.filter(m => !ya.has(m.externalId)).map(m => ({
      id: newId(), date: m.date, amount: m.amount, accountId,
      type: m.direction === 'out' ? 'expense' : 'income',
      category: m.direction === 'out' ? 'Otros gastos' : 'Otros ingresos',
      note: m.description, source: 'bank_import', provider: 'santander', externalId: m.externalId
    }));
  }

  // Cuenta "Santander" para la cartola. El saldo inicial se toma de la cartola más antigua importada.
  function cuentaDestino(Core, cartola, accounts, transactions) {
    const inicial = Math.max(0, cartola.saldoInicial);
    const existente = accounts.find(a => a.name === 'Santander' && a.currency === 'CLP');
    if (!existente) {
      const account = { id: 'santander', name: 'Santander', type: 'checking', currency: 'CLP', openingBalance: inicial };
      return { account, accounts: Core.addAccount(accounts, transactions, account) };
    }
    const suyos = transactions.filter(t => [t.accountId, t.fromId, t.toId].includes(existente.id));
    const anterior = suyos.every(t => t.source === 'bank_import' && t.date >= cartola.hasta);
    if (!anterior) return { account: existente, accounts };
    const account = { ...existente, openingBalance: inicial };
    return { account, accounts: accounts.map(a => a.id === account.id ? account : a) };
  }

  return Object.freeze({ parse, toTransactions, cuentaDestino });
});
