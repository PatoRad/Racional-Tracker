// Catálogo del portafolio: única fuente de los ETF (objetivo, nombre, color), de los tipos de
// movimiento y de qué es un movimiento válido. Lo usan index.html y account-store.js.
// firestore.rules no puede leer este archivo: tests/catalogo.test.cjs vigila que coincidan.
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RacionalCatalogo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';
  // Objetivos en % (suman 99 y se normalizan a 100). No cambiarlos sin que el dueño lo pida.
  const ETFS = [
    {simbolo:'VOO',  objetivo:35, nombre:'S&P 500',      color:'#c9a34e'},
    {simbolo:'VXUS', objetivo:18, nombre:'Int\'l ex-US', color:'#7aa2f7'},
    {simbolo:'VWO',  objetivo:19, nombre:'Em. Markets',  color:'#d97706'},
    {simbolo:'XLE',  objetivo:11, nombre:'Energía',      color:'#dc2626'},
    {simbolo:'GLDM', objetivo:8,  nombre:'Oro',          color:'#eab308'},
    {simbolo:'VNQ',  objetivo:8,  nombre:'Real Estate',  color:'#8b5cf6'},
  ];
  const SIMBOLOS = ETFS.map(e => e.simbolo);
  const por = campo => Object.freeze(Object.fromEntries(ETFS.map(e => [e.simbolo, e[campo]])));
  const TIPOS = ['aporte','compra','venta','rendimiento','dividendo','retiro','comision','rebalanceo'];
  // Campos que se guardan en la nube por movimiento (el id es el nombre del documento).
  const CAMPOS = ['tipo','monto','desc','fecha','hora','clp','tc','etf','acciones','orden'];

  function validarMovimiento(r) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
    if (Object.keys(r).some(key => key !== 'id' && !CAMPOS.includes(key))) return false;
    if (r.id !== undefined && (typeof r.id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(r.id))) return false;
    if (r.orden !== undefined && (!Number.isSafeInteger(r.orden) || r.orden < 0 || r.orden > 1e15)) return false;
    if (!TIPOS.includes(r.tipo) || typeof r.monto !== 'number' || !Number.isFinite(r.monto) || Math.abs(r.monto) > 1e12) return false;
    if (r.tipo !== 'rendimiento' && r.monto <= 0) return false;
    if (typeof r.desc !== 'string' || !r.desc.trim() || r.desc.length > 500) return false;
    if (typeof r.fecha !== 'string') return false;
    const parts = r.fecha.split('/');
    if (parts.length !== 3 || parts[0].length !== 2 || parts[1].length !== 2 || parts[2].length !== 4 || parts.some(x => [...x].some(ch => ch < '0' || ch > '9'))) return false;
    const [dd,mm,yyyy] = parts.map(Number);
    if (yyyy < 1900 || yyyy > 2200) return false;
    const fecha = new Date(yyyy,mm-1,dd);
    if (fecha.getFullYear() !== yyyy || fecha.getMonth() !== mm-1 || fecha.getDate() !== dd) return false;
    if (r.hora !== undefined) {
      if (typeof r.hora !== 'string') return false;
      if (r.hora) {
        const horas = r.hora.split(':');
        if (horas.length !== 2 || horas.some(x => x.length !== 2 || [...x].some(ch => ch < '0' || ch > '9')) || Number(horas[0]) > 23 || Number(horas[1]) > 59) return false;
      }
    }
    if (r.etf !== undefined && (typeof r.etf !== 'string' || r.etf.length > 30)) return false;
    for (const key of ['clp','tc','acciones']) {
      if (r[key] !== undefined && (typeof r[key] !== 'number' || !Number.isFinite(r[key]) || r[key] < 0 || r[key] > 1e12)) return false;
    }
    return true;
  }

  return Object.freeze({ETFS:Object.freeze(ETFS.map(e => Object.freeze(e))), SIMBOLOS:Object.freeze(SIMBOLOS),
    OBJETIVOS:por('objetivo'), NOMBRES:por('nombre'), COLORES:por('color'),
    TIPOS:Object.freeze(TIPOS), CAMPOS:Object.freeze(CAMPOS), validarMovimiento});
});
