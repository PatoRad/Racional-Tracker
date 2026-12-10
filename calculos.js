// Motor de cálculos del portafolio: funciones puras, sin pantalla, sin Firebase ni estado global.
// Reciben los movimientos (y las valuaciones mensuales) y devuelven números. index.html solo dibuja.
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RacionalCalculos = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';
  // Objetivos del dueño: suman 99% y se normalizan proporcionalmente a 100%. No cambiarlos sin que lo pida.
  const ETF_TARGET_INPUT = Object.freeze({VOO:35,VXUS:18,VWO:19,XLE:11,GLDM:8,VNQ:8});
  const ETF_TARGET_SUM = Object.values(ETF_TARGET_INPUT).reduce((a,b)=>a+b,0);
  const ETF_TARGET = Object.freeze(Object.fromEntries(Object.entries(ETF_TARGET_INPUT).map(([e,w])=>[e,w*100/ETF_TARGET_SUM])));
  const esEtfObjetivo = etf => Object.prototype.hasOwnProperty.call(ETF_TARGET, etf);

  // Fechas DD/MM/AAAA (o DD-MM-AAAA) en hora local; la hora HH:MM es opcional.
  const parseDate = s => { const p=s.split(/[\/-]/); return new Date(p[2],p[1]-1,p[0]); };
  const parseFechaHora = r => {
    const d = parseDate(r.fecha);
    if (r.hora) { const [hh,mm] = r.hora.split(':').map(Number); d.setHours(hh,mm,0,0); }
    return d;
  };

  // Única fórmula del valor estimado (no es valor de mercado):
  // aportes - retiros + rendimiento + dividendos - comisiones.
  // La rentabilidad simple se mide sobre el capital neto (aportes - retiros).
  function totales(lista) {
    const sum = t => lista.filter(r=>r.tipo===t).reduce((s,r)=>s+r.monto,0);
    const aportes = sum('aporte'), retiros = sum('retiro'), comis = sum('comision');
    const rendPrecio = sum('rendimiento'), dividendos = sum('dividendo');
    const rend = rendPrecio + dividendos;
    const valorBruto = aportes - retiros + rend - comis;
    const capitalNeto = aportes - retiros;
    return {aportes, retiros, comis, rendPrecio, dividendos, rend, capitalNeto, valorBruto,
      valor: Math.max(0, valorBruto), pct: capitalNeto > 0 ? rend/capitalNeto*100 : 0};
  }

  const totalValuacion = v => Object.values(v.valores).reduce((s,x) => s + x, 0);
  const ultimaValuacion = valuaciones => valuaciones[valuaciones.length-1] || null;

  // Regla del proyecto: todo el aporte va al ETF con mayor brecha positiva respecto de su objetivo.
  // Desempate (igual que la skill rebalanceo-mensual): si otros quedan a menos de 1 punto de la
  // mayor brecha, gana el de menor peso actual en la cartera. Nunca sugiere vender.
  function recomendarCompra(valores) {
    const etfs = Object.keys(ETF_TARGET), total = etfs.reduce((s,e) => s + (valores[e] || 0), 0);
    const candidatos = etfs.map(e => ({etf:e, brecha: ETF_TARGET[e] / 100 * total - (valores[e] || 0),
      pct: total > 0 ? (valores[e] || 0) / total * 100 : 0})).filter(c => c.brecha > 0.005);
    if (!candidatos.length) return null;
    const puntos = c => ETF_TARGET[c.etf] - c.pct, max = Math.max(...candidatos.map(puntos));
    return candidatos.filter(c => max - puntos(c) < 1).reduce((a, b) => b.pct < a.pct ? b : a);
  }

  // Capital neto (depósitos - retiros) registrado hasta el último día del mes AAAA-MM.
  function capitalNetoAl(lista, mes) {
    const [y,m] = mes.split('-').map(Number), fin = new Date(y, m, 1).getTime();
    return totales(lista.filter(r => { const t = parseFechaHora(r).getTime(); return Number.isFinite(t) && t < fin; })).capitalNeto;
  }

  // Costo promedio por ETF objetivo, en orden cronológico; las ventas descuentan al costo promedio.
  function calcCostoPromedio(lista) {
    const res = {};
    let sinAcc = 0;
    lista
      .filter(r => (r.tipo === 'compra' || r.tipo === 'venta') && r.etf && esEtfObjetivo(r.etf))
      .sort((a, b) => parseFechaHora(a) - parseFechaHora(b))
      .forEach(r => {
        if (!r.acciones) { sinAcc++; return; }
        const x = res[r.etf] || (res[r.etf] = { acc: 0, costo: 0 });
        if (r.tipo === 'compra') { x.acc += r.acciones; x.costo += r.monto; }
        else {
          const prom = x.acc > 0 ? x.costo / x.acc : 0;
          const q = Math.min(r.acciones, x.acc);
          x.acc -= q; x.costo -= prom * q;
        }
      });
    return { res, sinAcc };
  }

  // Estimación por costo remanente; no dispone de precios actuales de mercado.
  function calcEtfReal(lista) {
    const posicion = {}, acciones = {}, sinAcciones = {};
    const { res } = calcCostoPromedio(lista);
    lista.filter(r => (r.tipo === 'compra' || r.tipo === 'venta') && r.etf && esEtfObjetivo(r.etf))
      .forEach(r => {
        if (r.acciones > 0) return;
        sinAcciones[r.etf] = (sinAcciones[r.etf] || 0) + (r.tipo === 'compra' ? r.monto : -r.monto);
      });
    Object.keys(ETF_TARGET).forEach(etf => {
      const costo = res[etf] && res[etf].acc > 0 ? res[etf].costo : 0;
      posicion[etf] = Math.max(0,costo + (sinAcciones[etf] || 0));
      acciones[etf] = res[etf] ? Math.max(0,res[etf].acc) : 0;
    });
    const totalCompras = Object.values(posicion).reduce((a,b)=>a+b,0);
    const pcts = {};
    Object.keys(ETF_TARGET).forEach(e => { pcts[e] = totalCompras > 0 ? posicion[e] / totalCompras * 100 : 0; });
    return { pcts, compras: posicion, totalCompras, acciones };
  }

  // Último valor de mercado guardado (de Racional) y ganancia real sobre el capital neto; null si no hay.
  function resumenMercado(lista, valuaciones) {
    const ultimo = ultimaValuacion(valuaciones);
    if (!ultimo) return null;
    const total = totalValuacion(ultimo), capital = totales(lista).capitalNeto, gan = total - capital;
    return {mes: ultimo.mes, fecha: ultimo.fecha, total, gan, pct: capital > 0 ? gan / capital * 100 : null};
  }

  // Con un valor de mercado guardado, el XIRR termina ese día con ese valor y solo cuenta los
  // depósitos y retiros hasta entonces. Sin él, usa el valor estimado al último movimiento.
  function calcXIRR(lista, valuaciones) {
    const m = resumenMercado(lista, valuaciones), flujos = [];
    const [cy, cm, cd] = m ? m.fecha.split('-').map(Number) : [];
    const corte = m ? new Date(cy, cm - 1, cd, 23, 59, 59) : null;
    lista.forEach(r => {
      const t = parseFechaHora(r);
      if (corte && t > corte) return;
      if (r.tipo === 'aporte') flujos.push({ t, v: -r.monto });
      else if (r.tipo === 'retiro') flujos.push({ t, v: r.monto });
    });
    if (!flujos.length) return null;
    const valor = m ? m.total : totales(lista).valor;
    const fin = corte || new Date(Math.max(...lista.map(r => parseFechaHora(r).getTime())));
    if (isNaN(fin.getTime())) return null;
    flujos.push({ t: fin, v: valor });
    if (flujos.some(f => isNaN(f.t.getTime()))) return null;
    const t0 = Math.min(...flujos.map(f => f.t.getTime()));
    const dias = (fin.getTime() - t0) / 86400000;
    if (dias < 30 || valor <= 0) return null;
    const npv = r => flujos.reduce((s, f) => s + f.v / Math.pow(1 + r, (f.t.getTime() - t0) / 86400000 / 365), 0);
    let lo = -0.99, hi = 10;
    if (npv(lo) * npv(hi) > 0) return null;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid;
    }
    return { rate: (lo + hi) / 2 * 100, dias: Math.round(dias), fin, mercado: m };
  }

  // Constancia: meses con al menos un depósito. La racha cuenta meses seguidos hacia atrás; el mes en
  // curso suma si ya tiene depósito y, si aún no llega (llega cerca del día 27), no la corta.
  function constancia(lista, hoy = new Date()) {
    const meses = new Set(lista.filter(r => r.tipo === 'aporte').map(r => { const [, m, y] = r.fecha.split('/'); return y + '-' + m; }));
    const clave = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0');
    const actual = clave(hoy);
    let racha = 0;
    const d = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    if (!meses.has(actual)) d.setMonth(d.getMonth() - 1);
    while (meses.has(clave(d))) { racha++; d.setMonth(d.getMonth() - 1); }
    const ultimos = [];
    for (let i = 11; i >= 0; i--) { const x = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1); ultimos.push({mes: clave(x), si: meses.has(clave(x))}); }
    const primero = [...meses].sort()[0] || null;
    let total = 0;
    if (primero) { const [py, pm] = primero.split('-').map(Number); total = (hoy.getFullYear() - py) * 12 + hoy.getMonth() + 1 - pm + (meses.has(actual) ? 1 : 0); }
    return {racha, ultimos, actual, conDeposito: meses.size, total, primero};
  }

  // Proyección de largo plazo: valor inicial + aporte mensual, capitalizando mes a mes a una tasa anual fija.
  function proyectar(inicial, mensual, tasaAnual, anos) {
    const r = Math.pow(1 + tasaAnual / 100, 1 / 12) - 1, n = anos * 12, f = Math.pow(1 + r, n);
    return inicial * f + (r ? mensual * (f - 1) / r : mensual * n);
  }

  // Una sola "foto" del portafolio: decide en un único lugar si se usa el valor de mercado del
  // último mes guardado o el valor estimado por movimientos, para que todas las tarjetas coincidan.
  // - mercado: hay al menos un mes guardado (KPIs, Rendimiento, XIRR, proyección).
  // - distribucion.porMercado: ese mes además suma más de 0 (Portafolio, costos y recomendación).
  function fotoPortafolio(lista, valuaciones) {
    const t = totales(lista), mercado = resumenMercado(lista, valuaciones);
    const ultimo = ultimaValuacion(valuaciones), etfs = Object.keys(ETF_TARGET);
    const totalMercado = ultimo ? totalValuacion(ultimo) : 0, porMercado = totalMercado > 0;
    const costo = calcEtfReal(lista);
    const pcts = porMercado ? Object.fromEntries(etfs.map(e => [e, (ultimo.valores[e] || 0) / totalMercado * 100])) : costo.pcts;
    return {
      totales: t,
      mercado,
      fuente: mercado ? 'mercado' : 'estimado',
      valor: mercado ? mercado.total : t.valor,
      ganancia: mercado ? mercado.gan : t.rend,
      gananciaPct: mercado ? mercado.pct : t.pct,
      ultimaValuacion: ultimo,
      distribucion: {porMercado, pcts, hayDatos: porMercado || costo.totalCompras > 0, acciones: costo.acciones,
        valoresMercado: porMercado ? ultimo.valores : null},
      recomendacion: porMercado ? recomendarCompra(ultimo.valores) : null
    };
  }

  return {ETF_TARGET_INPUT, ETF_TARGET, parseDate, parseFechaHora, totales, totalValuacion, recomendarCompra,
    capitalNetoAl, calcCostoPromedio, calcEtfReal, resumenMercado, calcXIRR, constancia, proyectar, fotoPortafolio};
});
