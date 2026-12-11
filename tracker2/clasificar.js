/* Clasificación de movimientos importados. Puro: sin red, sin DOM.
 * Primero manda lo que la persona ya eligió para la misma glosa; si no hay, una regla general. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Clasificar = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // Cuentas propias: mover plata entre ellas no es gasto ni ingreso.
  const PROPIAS = Object.freeze({ 'Racional': 'savings', 'Mercado Pago': 'savings', 'Mach': 'wallet', 'Efectivo': 'cash' });

  // Los giros quedan como gasto: el efectivo no se registra después y debe contar en el tope.
  // "MERPAGO*comercio" es una compra, no un traspaso a la cuenta Mercado Pago.
  const REGLAS_SALIDA = [
    [/RACIONAL|TRASPASO A CUENTA DE OTRO BANCO/, { destino: 'Racional' }],
    [/GIRO /, { category: 'Efectivo' }],
    [/PEDIDOSYA|UBER ?EATS|RAPPI/, { category: 'Delivery' }],
    [/BOTIL|BOTIOL|TABACO/, { category: 'Botillería y tabaco' }],
    [/FARM|CRUZ VERDE|SALCOBRAND|AHUMADA/, { category: 'Salud' }],
    [/STEAM|TWITCH|CRUNCHYROLL|APPLE\.COM|SPOTIFY|NETFLIX/, { category: 'Entretenimiento' }],
    [/SANTA ISABEL|STA ISABEL|LIDER|JUMBO|UNIMARC/, { category: 'Alimentación' }],
    [/\bEFE\b|METRO|UBER|CABIFY/, { category: 'Transporte' }],
    [/COM\.MANTENCION|RECUP COM/, { category: 'Servicios' }]
  ];

  function clave(glosa) {
    return String(glosa).toUpperCase().replace(/^COMPRA (NACIONAL|INTERNACIONAL) MD /, '').replace(/ \d+$/, '').trim();
  }
  const esSalida = (t, cuentaId) => t.type === 'expense' || (t.type === 'transfer' && t.fromId === cuentaId);

  // El banco usa el mismo texto para traspasos a destinos distintos: ahí también debe coincidir el monto.
  function parecidos(a, b) {
    const k = clave(a.note);
    return clave(b.note) === k && (!/^TRASPASO /.test(k) || a.amount === b.amount);
  }

  // Devuelve {category} o {destino}. `tx` es el movimiento recién leído (gasto o ingreso).
  function sugerir(tx, accounts, previos) {
    const k = clave(tx.note), salida = tx.type === 'expense';
    // Manda la elección del movimiento más reciente por fecha: el orden de la lista no es cronológico.
    let elegida = null, fecha = '';
    for (const p of previos) {
      if (p.source !== 'bank_import' || p.date < fecha || !parecidos(tx, p) || esSalida(p, tx.accountId) !== salida) continue;
      if (p.type !== 'transfer') { elegida = { category: p.category }; fecha = p.date; continue; }
      const otra = accounts.find(a => a.id === (salida ? p.toId : p.fromId));
      if (otra && PROPIAS[otra.name]) { elegida = { destino: otra.name }; fecha = p.date; }
    }
    if (elegida) return elegida;
    if (salida) {
      const regla = REGLAS_SALIDA.find(([re]) => re.test(k));
      if (regla) return { ...regla[1] };
    }
    return { category: tx.category };
  }

  // Aplica una elección sobre un movimiento importado; `cuentaId` es la cuenta de la cartola.
  function aplicar(tx, cuentaId, eleccion, destinoId) {
    const salida = tx.type === 'expense' || tx.fromId === cuentaId;
    const { accountId, fromId, toId, ...base } = tx;
    if (eleccion.destino) {
      return { ...base, type: 'transfer', category: '',
        fromId: salida ? cuentaId : destinoId, toId: salida ? destinoId : cuentaId };
    }
    return { ...base, type: salida ? 'expense' : 'income', category: eleccion.category, accountId: cuentaId };
  }

  // Devuelve la cuenta propia por nombre, creándola con saldo cero si falta.
  function asegurarCuenta(Core, accounts, transactions, nombre) {
    const existente = accounts.find(a => a.name === nombre && a.currency === 'CLP');
    if (existente) return { id: existente.id, accounts };
    const id = 'propia-' + nombre.toLowerCase().replace(/[^a-z]+/g, '-');
    return { id, accounts: Core.addAccount(accounts, transactions, { id, name: nombre, type: PROPIAS[nombre], currency: 'CLP', openingBalance: 0 }) };
  }

  return Object.freeze({ PROPIAS, clave, parecidos, sugerir, aplicar, asegurarCuenta });
});
