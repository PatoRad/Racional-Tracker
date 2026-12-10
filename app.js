// Lógica de la aplicación (antes en línea en index.html). Archivo aparte para que la CSP no necesite 'unsafe-inline'.
let records = [], tabFiltro = 'todos', sortOrden = 'recientes', editIdx = -1;
let allocChart = null, lineChart = null;

const ETF_TARGET_INPUT = {VOO:35,VXUS:18,VWO:19,XLE:11,GLDM:8,VNQ:8};
const ETF_TARGET_SUM = Object.values(ETF_TARGET_INPUT).reduce((a,b)=>a+b,0);
const ETF_TARGET = Object.fromEntries(Object.entries(ETF_TARGET_INPUT).map(([e,w])=>[e,w*100/ETF_TARGET_SUM]));
const ETF_NAMES  = {VOO:'S&P 500',VXUS:'Int\'l ex-US',VWO:'Em. Markets',XLE:'Energía',GLDM:'Oro',VNQ:'Real Estate'};
const ETF_COLORS = {VOO:'#c9a34e',VXUS:'#7aa2f7',VWO:'#d97706',XLE:'#dc2626',GLDM:'#eab308',VNQ:'#8b5cf6'};

function setSt(msg, color, ms) {
  const el = document.getElementById('store-status');
  el.textContent = msg; el.style.color = color || 'var(--muted)';
  if(ms) setTimeout(()=>{ if(el.textContent===msg) el.textContent=''; }, ms);
}

// ── SINCRONIZACIÓN EN LA NUBE (Firebase Firestore) ─────────────────────────
const firebaseConfig = {
  apiKey: "AIzaSyCQpz0nRrB--a3d4obYsDeHGkvq4BXWuo4",
  authDomain: "contabilidad-4f074.firebaseapp.com",
  projectId: "contabilidad-4f074",
  storageBucket: "contabilidad-4f074.firebasestorage.app",
  messagingSenderId: "741866902877",
  appId: "1:741866902877:web:191716e734a4793b40c4b4"
};
let store = null, auth = null, sesion = null, closing = false, authEpoch = 0;
let colaGuardado = Promise.resolve();
function guardarRespaldo(lista) { return store ? store.backup(lista) : false; }
function puedeEditar() {
  if (!store || !store.uid || !store.loaded || closing) {
    alert('Espera a que cargue tu portafolio antes de editar.');
    return false;
  }
  return true;
}
function limpiarVistaPrivada() {
  records = []; closeModal();
  for (const id of ['f-desc','f-monto','f-clp','f-tc','f-hora','f-acciones','f-etf-otro','m-desc','m-monto','m-clp','m-tc','m-hora','m-acciones','m-etf-otro','meta-inp','v-mes','v-VOO','v-VXUS','v-VWO','v-XLE','v-GLDM','v-VNQ','proy-clp','proy-tc']) {
    document.getElementById(id).value = '';
  }
  valuaciones = []; valuacionesUid = null; mesValores = null;
  document.getElementById('form-wrap').style.display = 'none';
  refresh();
}
async function iniciarServicios() {
  const cfg = window.RACIONAL_CONFIG || {};
  if (!cfg.appCheckSiteKey || cfg.requireAppCheck !== true) {
    document.getElementById('signin-btn').disabled = true;
    document.getElementById('auth-message').textContent = 'La sincronización segura aún no está habilitada. Conserva tus respaldos de la versión anterior.';
    setSt('Configuración de acceso pendiente', 'var(--muted)');
    return;
  }
  try {
    firebase.initializeApp(firebaseConfig);
    firebase.appCheck().activate(new firebase.appCheck.ReCaptchaEnterpriseProvider(cfg.appCheckSiteKey), true);
    const db = firebase.firestore();
    auth = firebase.auth();
    await auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
    store = new RacionalStorage.AccountStore({
      db, storage:localStorage, uuid:() => crypto.randomUUID(),
      timestamp:date => firebase.firestore.Timestamp.fromDate(date),
      validate:validarMovimiento, projectId:firebaseConfig.projectId,
      onState:state => {
        records = state.records;
        document.getElementById('app-main').hidden = !state.uid;
        document.getElementById('private-actions').hidden = !state.uid;
        document.getElementById('menu-btn').hidden = !state.uid;
        if (!state.uid) abrirMenu(false);
        document.getElementById('auth-panel').hidden = !!state.uid;
        document.getElementById('sync-actions').hidden = !state.attention;
        document.getElementById('sync-push').hidden = !state.unsynced;
        document.getElementById('sync-msg').textContent = state.unsynced ? 'Tus cambios locales no están en la nube.' : 'No se pudo sincronizar con la nube.';
        document.getElementById('sync-reload').textContent = state.unsynced ? 'Descartar y recargar desde la nube' : 'Reintentar';
        if (state.uid) { cargarMeta(); if (state.ready) cargarValuaciones(); }
        refresh();
        setSt(state.message, state.error ? 'var(--red)' : 'var(--muted)');
      }
    });
    auth.onAuthStateChanged(async user => {
      const generation = ++authEpoch;
      if ((sesion && sesion.uid) !== (user && user.uid)) {
        limpiarVistaPrivada(); sesion = null; store.setUser(null);
        document.getElementById('account-label').textContent = '';
      }
      document.getElementById('signout-btn').hidden = !user;
      let accepted = null;
      try {
        if (user) {
          const token = await user.getIdTokenResult(true);
          const candidate = {uid:user.uid, email:user.email, displayName:user.displayName,
            emailVerified:user.emailVerified, providerData:user.providerData,
            trackerAccess:token.claims.trackerAccess === true};
          if (store.validUser(candidate)) accepted = candidate;
        }
      } catch(error) { /* Se mantiene el acceso cerrado si no se verifica el permiso. */ }
      if (generation !== authEpoch) return;
      if (!accepted && sesion) limpiarVistaPrivada();
      sesion = accepted;
      document.getElementById('account-label').textContent = accepted ? (accepted.displayName || accepted.email || 'Mi cuenta') : '';
      store.setUser(accepted);
      if (user && !accepted) document.getElementById('auth-message').textContent = 'Esta cuenta todavía no está habilitada. Usa una cuenta de Google verificada y autorizada.';
    }, () => {
      authEpoch++;
      limpiarVistaPrivada(); sesion = null; store.setUser(null);
      document.getElementById('account-label').textContent = '';
      document.getElementById('signout-btn').hidden = true;
      document.getElementById('auth-message').textContent = 'No se pudo verificar la sesión. Vuelve a iniciar sesión.';
    });
    document.getElementById('signin-btn').disabled = false;
    document.getElementById('auth-message').textContent = 'Tu sesión se cerrará al cerrar esta pestaña. Los respaldos locales permanecen en este navegador.';
  } catch(error) {
    document.getElementById('signin-btn').disabled = true;
    document.getElementById('auth-message').textContent = 'No se pudo iniciar el acceso seguro. Recarga la página o conserva tus respaldos.';
  }
}
async function iniciarSesion() {
  if (!auth || closing) return;
  document.getElementById('signin-btn').disabled = true;
  try {
    await auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({prompt:'select_account'});
    await auth.signInWithPopup(provider);
  } catch(error) {
    document.getElementById('auth-message').textContent = 'No se completó el inicio de sesión. Revisa tu conexión o vuelve a intentarlo.';
  } finally { document.getElementById('signin-btn').disabled = false; }
}
async function cerrarSesion() {
  if (!auth || closing) return;
  if (store.dirty) {
    if (!guardarRespaldo(records)) { alert('Exporta JSON antes de salir: no se pudo guardar el respaldo local.'); return; }
    if (!confirm('Hay cambios locales pendientes. Se conservarán en el respaldo de esta cuenta. ¿Cerrar sesión?')) return;
  }
  closing = true;
  try { await store.queue; await auth.signOut(); }
  catch(error) { setSt('No se pudo cerrar la sesión. Inténtalo de nuevo.', 'var(--red)'); }
  finally { closing = false; }
}
function save() {
  if (!store || !store.uid || closing) return Promise.resolve(false);
  colaGuardado = store.save(records);
  return colaGuardado;
}
function validarLista(lista) {
  return Array.isArray(lista) && lista.length <= 10000 && lista.every(validarMovimiento);
}
// La meta del portafolio se guarda solo en este navegador, separada por proyecto y cuenta.
function claveMeta() { return store && store.uid ? 'libro:v2:' + firebaseConfig.projectId + ':' + store.uid + ':meta' : null; }
function guardarMeta() {
  const clave = claveMeta(), valor = document.getElementById('meta-inp').value;
  // Misma regla que al cargarla: una meta inválida no se guarda (antes desaparecía al recargar).
  const n = Number(valor), valida = valor !== '' && Number.isFinite(n) && n > 0 && n <= 1e12;
  if (clave) { try { if (valida) localStorage.setItem(clave, valor); else localStorage.removeItem(clave); } catch(error) { /* Sin almacenamiento local la meta dura hasta recargar. */ } }
  renderMeta();
}
function cargarMeta() {
  const clave = claveMeta(), inp = document.getElementById('meta-inp');
  if (!clave || inp.value) return;
  try {
    const valor = localStorage.getItem(clave), n = Number(valor);
    if (valor && Number.isFinite(n) && n > 0 && n <= 1e12) inp.value = valor;
  } catch(error) { /* Sin almacenamiento local no hay meta guardada. */ }
}
let sincronizando = false;
async function recargarDesdeNube() {
  if (!store || !store.uid || closing || sincronizando) return false;
  if (store.dirty && !confirm('Se descartarán los cambios que no están en la nube y se cargará la versión de la nube. Tu copia local queda disponible en "Recuperar respaldo". ¿Continuar?')) return false;
  sincronizando = true;
  try { return await store.resync(); } finally { sincronizando = false; }
}
async function subirCopiaLocal() {
  if (!store || !store.uid || closing || sincronizando) return false;
  if (!confirm('Se reemplazará lo que está en la nube por tu copia local de ' + records.length + ' movimientos. Si hiciste cambios desde otro dispositivo, esos cambios se perderán. Si tienes dudas, cancela y usa "Exportar JSON" primero. ¿Continuar?')) return false;
  sincronizando = true;
  try {
    const ok = await store.pushLocal();
    if (ok) setSt('✔ Copia local subida a la nube', 'var(--green)', 2500);
    return ok;
  } finally { sincronizando = false; }
}
function recuperarRespaldo(anterior = false) {
  if (!store || !store.uid) { alert('Inicia sesión para recuperar el respaldo de tu cuenta.'); return; }
  if (!confirm('¿Recuperar el respaldo en la vista local? No se enviará automáticamente a la nube. Exporta JSON antes de recargar.')) return;
  try { store.restore(anterior); }
  catch(error) { alert('No hay un respaldo válido de esta cuenta disponible.'); }
}
// ── VALORES DE MERCADO MENSUALES (copiados de Racional) ─────────────────────
// Se guardan en valuaciones/{AAAA-MM}, aparte de los movimientos: no cambian el valor estimado.
let valuaciones = [], valuacionesUid = null, cargandoValuaciones = false;
const mesActual = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0'); };
function nombreMes(mes) {
  const [y,m] = mes.split('-').map(Number);
  return new Date(y, m-1, 1).toLocaleDateString('es-CL', {month:'long', year:'numeric'});
}
const totalValuacion = v => Object.values(v.valores).reduce((s,x) => s + x, 0);
// Regla del proyecto: todo el aporte va al ETF con mayor brecha positiva respecto de su objetivo.
// Desempate (igual que la skill rebalanceo-mensual): si otros quedan a menos de 1 punto de la
// mayor brecha, gana el de menor peso actual en la cartera.
function recomendarCompra(valores) {
  const etfs = Object.keys(ETF_TARGET), total = etfs.reduce((s,e) => s + (valores[e] || 0), 0);
  const candidatos = etfs.map(e => ({etf:e, brecha: ETF_TARGET[e] / 100 * total - (valores[e] || 0),
    pct: total > 0 ? (valores[e] || 0) / total * 100 : 0})).filter(c => c.brecha > 0.005);
  if (!candidatos.length) return null;
  const puntos = c => ETF_TARGET[c.etf] - c.pct, max = Math.max(...candidatos.map(puntos));
  return candidatos.filter(c => max - puntos(c) < 1).reduce((a, b) => b.pct < a.pct ? b : a);
}
// Capital neto (depósitos - retiros) registrado hasta el corte de una valuación: el fin del día en que se
// guardó o, si se guardó después (un mes cargado tarde), el fin de su mes. Los depósitos posteriores no
// están en esos valores y no deben restarse a la ganancia.
function corteValuacion(v) {
  const [y,m] = v.mes.split('-').map(Number), [fy,fm,fd] = String(v.fecha || '').split('-').map(Number);
  const finMes = new Date(y, m, 1).getTime(), finDia = new Date(fy, fm - 1, fd + 1).getTime();
  return Number.isFinite(finDia) ? Math.min(finMes, finDia) : finMes;
}
function capitalNetoAl(v) {
  const fin = corteValuacion(v);
  return totales(records.filter(r => { const t = parseFechaHora(r).getTime(); return Number.isFinite(t) && t < fin; })).capitalNeto;
}
async function cargarValuaciones(forzar = false) {
  if (!store || !store.uid || cargandoValuaciones || (!forzar && valuacionesUid === store.uid)) return;
  const uid = store.uid; cargandoValuaciones = true; valuacionesUid = uid;
  try {
    const lista = await store.loadValuations();
    if (lista && store.uid === uid) { valuaciones = lista; llenarValores(); updateKPIs(); renderPortafolio(); renderRendimiento(); renderValores(); }
  } catch(error) {
    // El error se muestra en la tarjeta para no tapar el estado de sincronización de los movimientos.
    if (store.uid === uid) { valuacionesUid = null; document.getElementById('valores-resumen').innerHTML = '<p class="val-nota" style="color:var(--red)">No se pudieron cargar los valores mensuales. Recarga la página para reintentar.</p>'; }
  } finally { cargandoValuaciones = false; }
}
// El depósito automático llega cerca del día 27 y la compra se hace ese día o el siguiente.
// Desde ese día, si no hay valores guardados después del depósito, se pide actualizarlos antes de comprar.
const DIA_DEPOSITO = 27;
function avisoValores(hoy = new Date()) {
  if (!valuaciones.length || hoy.getDate() < DIA_DEPOSITO) return '';
  const mes = hoy.getFullYear() + '-' + String(hoy.getMonth()+1).padStart(2,'0');
  // Solo cuentan los valores del mes en curso: corregir un mes antiguo no reemplaza la actualización.
  const delMes = valuaciones.find(v => v.mes === mes);
  if (delMes && delMes.fecha >= mes + '-' + DIA_DEPOSITO) return '';
  const [y,m,d] = (delMes || valuaciones[valuaciones.length-1]).fecha.split('-');
  return '<div class="val-aviso" role="status">Ya debería haber llegado tu depósito del día ' + DIA_DEPOSITO +
    '. Antes de comprar, actualiza los valores de <b>' + nombreMes(mes) + '</b> con el "Valor Inversión" de Racional' +
    ' (los últimos guardados son del ' + d + '/' + m + '/' + y + ').</div>';
}
function llenarValores() {
  const inp = document.getElementById('v-mes');
  // Por defecto el mes en curso: si ya tiene valores se muestran; si no, el formulario queda listo para ingresarlos.
  if (!inp.value) inp.value = mesActual();
  const v = valuaciones.find(x => x.mes === inp.value);
  for (const e of Object.keys(ETF_TARGET)) document.getElementById('v-'+e).value = v && v.valores[e] !== undefined ? v.valores[e] : '';
  mesValores = inp.value;
}
// Mes cuyos valores muestra el formulario. Cambiar de mes con valores escritos sin guardar pide confirmación.
let mesValores = null;
function valoresSinGuardar() {
  const v = valuaciones.find(x => x.mes === mesValores);
  return Object.keys(ETF_TARGET).some(e => {
    const raw = String(document.getElementById('v-'+e).value).trim();
    return raw !== '' && (!v || Number(raw) !== v.valores[e]);
  });
}
function cambiarMesValores(mes) {
  const inp = document.getElementById('v-mes');
  if (mesValores && mes !== mesValores && valoresSinGuardar() &&
      !confirm('Los valores escritos para ' + nombreMes(mesValores) + ' no están guardados. ¿Cambiar de mes y descartarlos?')) {
    inp.value = mesValores; return;
  }
  inp.value = mes; llenarValores();
}
async function guardarValores() {
  if (!puedeEditar()) return;
  const mes = document.getElementById('v-mes').value, valores = {};
  for (const e of Object.keys(ETF_TARGET)) {
    const raw = String(document.getElementById('v-'+e).value).trim(), n = Number(raw);
    if (raw === '' || !Number.isFinite(n) || n < 0 || n > 1e12) { alert('Ingresa el valor de ' + e + ' en USD (usa 0 si no tienes ese ETF).'); return; }
    valores[e] = Math.round(n * 100) / 100;
  }
  if (!RacionalStorage.validValuation(mes, valores)) { alert('Elige un mes válido.'); return; }
  if (valuaciones.some(v => v.mes === mes) && !confirm('Ya hay valores guardados para ' + nombreMes(mes) + '. ¿Reemplazarlos?')) return;
  const btn = document.getElementById('v-guardar'); btn.disabled = true;
  try {
    await store.saveValuation(mes, valores);
    await cargarValuaciones(true);
    setSt('✔ Valores de ' + nombreMes(mes) + ' guardados', 'var(--green)', 2500);
    ofrecerRespaldo();
  } catch(error) {
    setSt('No se pudieron guardar los valores. Revisa tu conexión e inténtalo de nuevo.', 'var(--red)');
  } finally { btn.disabled = false; }
}
async function eliminarValores(mes) {
  if (!puedeEditar() || !valuaciones.some(v => v.mes === mes)) return;
  if (!confirm('¿Eliminar los valores de ' + nombreMes(mes) + '? Tus movimientos no cambian.')) return;
  try { await store.deleteValuation(mes); await cargarValuaciones(true); }
  catch(error) { setSt('No se pudieron eliminar los valores. Inténtalo de nuevo.', 'var(--red)'); }
}
function editarValores(mes) { cambiarMesValores(mes); }
function renderValores() {
  const resumen = document.getElementById('valores-resumen'), hist = document.getElementById('valores-historial');
  const ultimo = valuaciones[valuaciones.length-1];
  if (!ultimo) {
    resumen.innerHTML = '<p class="val-nota">Ingresa una vez al mes los valores por ETF que muestra Racional para ver tu valor de mercado, tu ganancia real y a qué ETF va el próximo aporte.</p>';
    hist.innerHTML = ''; return;
  }
  const total = totalValuacion(ultimo), capital = capitalNetoAl(ultimo), gan = total - capital;
  const ganPct = capital > 0 ? ' (' + (gan >= 0 ? '+' : '') + (gan / capital * 100).toFixed(1) + '%)' : '';
  const color = gan >= 0 ? 'var(--green)' : 'var(--red)';
  const rec = recomendarCompra(ultimo.valores);
  resumen.innerHTML = avisoValores() + '<div class="val-kpis">' +
    '<div class="val-kpi"><span>Valor de mercado · ' + nombreMes(ultimo.mes) + '</span><b>' + fmtU(total) + '</b></div>' +
    '<div class="val-kpi"><span>Capital neto aportado</span><b>' + fmtSignedU(capital) + '</b></div>' +
    '<div class="val-kpi"><span>Ganancia real</span><b style="color:' + color + '">' + (gan >= 0 ? '+' : '-') + fmtU(gan) + ganPct + '</b></div>' +
    '</div>' +
    (rec ? '<div class="val-rec">Próximo aporte, entero a <b>' + rec.etf + '</b> · está en ' + rec.pct.toFixed(1) + '% (objetivo ' + ETF_TARGET[rec.etf].toFixed(1) + '%) y le faltan ' + fmtU(rec.brecha) + ' para llegar.' +
      '<div class="val-nota">Calculado con los valores de ' + nombreMes(ultimo.mes) + '. Si el mercado se movió mucho, actualízalos antes de comprar. Nunca sugiere vender.</div></div>'
      : '<div class="val-rec">' + (total > 0 ? 'Todos los ETF están en su objetivo.' : 'Todos los valores de ' + nombreMes(ultimo.mes) + ' son 0: ingresa el "Valor Inversión" de cada ETF para calcular el próximo aporte.') + '</div>') +
    '<p class="val-nota">La ganancia real compara el valor de tus ETF con tus depósitos menos retiros registrados hasta la fecha de esos valores; no incluye saldo sin invertir.</p>';
  hist.innerHTML = valuaciones.slice().reverse().map(v => {
    const t = totalValuacion(v), g = t - capitalNetoAl(v);
    return '<div class="val-row"><span class="val-mes">' + nombreMes(v.mes) + '</span>' +
      '<span class="val-num">' + fmtU(t) + '</span>' +
      '<span class="val-num" style="color:' + (g >= 0 ? 'var(--green)' : 'var(--red)') + '">' + (g >= 0 ? '+' : '-') + fmtU(g) + '</span>' +
      '<button class="btn-edit" title="Editar" aria-label="Editar valores de ' + nombreMes(v.mes) + '" data-accion="editarValores" data-mes="' + v.mes + '">✎</button>' +
      '<button class="btn-del" title="Eliminar" aria-label="Eliminar valores de ' + nombreMes(v.mes) + '" data-accion="eliminarValores" data-mes="' + v.mes + '">✕</button></div>';
  }).join('');
}

// Fecha (AAAA-MM-DD local) de la última descarga de respaldo, guardada solo en este navegador por cuenta.
function claveRespaldo() { return store && store.uid ? 'libro:v2:' + firebaseConfig.projectId + ':' + store.uid + ':ultimo-respaldo' : null; }
function hoyISO(d = new Date()) { return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); }
function ultimoRespaldo() {
  const clave = claveRespaldo();
  try { const v = clave && localStorage.getItem(clave); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; } catch(error) { return null; }
}
function renderRespaldoInfo() {
  const el = document.getElementById('respaldo-info'), f = ultimoRespaldo();
  el.textContent = !store || !store.uid ? '' : f ? 'Último respaldo descargado: ' + f.split('-').reverse().join('/') : 'Aún no descargas un respaldo en este navegador.';
}
function exportarJSON() {
  if (!store || !store.uid) return;
  // Sin una carga completa ni cambios locales la vista está vacía: un archivo así no es un respaldo.
  if (!store.loaded && !store.dirty) { alert('Espera a que cargue tu portafolio antes de exportar: aún no hay movimientos que respaldar.'); return; }
  // Incluye los valores mensuales; Importar JSON restaura los movimientos y, con confirmación, los valores.
  const blob = new Blob([JSON.stringify({version:2, ownerUid:store.uid, exportado:hoyISO(), records, valuaciones}, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'libro-portafolio-' + hoyISO() + '.json'; a.click();
  // Liberar el archivo de inmediato puede cancelar la descarga en algunos navegadores (Safari).
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  const clave = claveRespaldo();
  try { if (clave && records.length) localStorage.setItem(clave, hoyISO()); } catch(error) { /* Sin almacenamiento local no se recuerda la fecha. */ }
  renderRespaldoInfo();
}
// Al guardar los valores del mes se ofrece un respaldo si el último tiene más de 25 días o no existe.
function ofrecerRespaldo(hoy = new Date()) {
  const f = ultimoRespaldo();
  if (f) {
    const [y,m,d] = f.split('-').map(Number);
    if ((hoy - new Date(y, m-1, d)) / 86400000 <= 25) return;
  }
  if (confirm((f ? 'Tu último respaldo es del ' + f.split('-').reverse().join('/') + '.' : 'Aún no descargas un respaldo en este navegador.') +
    ' ¿Descargar ahora un respaldo JSON de tus movimientos y valores?')) exportarJSON();
}
const TIPOS_VALIDOS = new Set(['aporte','compra','venta','rendimiento','dividendo','retiro','comision','rebalanceo']);
function validarMovimiento(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
  if (Object.keys(r).some(key => !['id','orden','tipo','monto','desc','fecha','hora','clp','tc','etf','acciones'].includes(key))) return false;
  if (r.id !== undefined && (typeof r.id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(r.id))) return false;
  if (r.orden !== undefined && (!Number.isSafeInteger(r.orden) || r.orden < 0 || r.orden > 1e15)) return false;
  if (!TIPOS_VALIDOS.has(r.tipo) || typeof r.monto !== 'number' || !Number.isFinite(r.monto) || Math.abs(r.monto) > 1e12) return false;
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
function normalizarFechaLegada(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  let day,month,year;
  const legacy = /^(\d{1,2})([\/-])(\d{1,2})\2(\d{4})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (legacy) { day=Number(legacy[1]); month=Number(legacy[3]); year=Number(legacy[4]); }
  else if (iso) { year=Number(iso[1]); month=Number(iso[2]); day=Number(iso[3]); }
  else return null;
  if (year<1900 || year>2200) return null;
  const date = new Date(Date.UTC(year,month-1,day));
  if (date.getUTCFullYear()!==year || date.getUTCMonth()!==month-1 || date.getUTCDate()!==day) return null;
  return String(day).padStart(2,'0')+'/'+String(month).padStart(2,'0')+'/'+year;
}
function motivoFechaImportacion(value) {
  if (value == null || (typeof value==='string' && !value.trim())) return 'ausente';
  if (typeof value !== 'string') return 'tipo incompatible';
  if (normalizarFechaLegada(value) !== null) return 'formato no canónico';
  if (/^\d{1,2}([\/-])\d{1,2}\1\d{4}$/.test(value.trim()) || /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return 'calendario o rango inválido';
  return 'formato incompatible';
}
function resumenErroresImportacion(lista) {
  const campos = ['id','orden','tipo','monto','desc','fecha','hora','clp','tc','etf','acciones'];
  const counts = new Map();
  const add = key => counts.set(key, (counts.get(key) || 0) + 1);
  const base = {tipo:'rendimiento',monto:1,desc:'Comprobación local',fecha:'01/01/2000'};
  for (const r of lista) {
    if (validarMovimiento(r)) continue;
    if (!r || typeof r !== 'object' || Array.isArray(r)) { add('estructura'); continue; }
    if (Object.keys(r).some(key => !campos.includes(key))) add('campos adicionales');
    for (const campo of campos) {
      const sample = {...base, [campo]:r[campo]};
      if (campo === 'monto' && TIPOS_VALIDOS.has(r.tipo)) sample.tipo = r.tipo;
      if (!validarMovimiento(sample)) add(campo==='fecha' ? 'fecha ('+motivoFechaImportacion(r.fecha)+')' : campo);
    }
  }
  return [...counts].map(([field,count]) => field + ': ' + count).join('; ');
}
// Valores mensuales de un respaldo de esta cuenta (versión 2). Se restauran aparte de los movimientos,
// con confirmación, y solo si todos son válidos; reemplazan los meses que coincidan.
async function importarValuaciones(data, epoch) {
  const lista = data && data.version === 2 && Array.isArray(data.valuaciones) ? data.valuaciones : [];
  if (!lista.length) return;
  const validas = lista.length <= 1200 && lista.every(v => v && typeof v === 'object' && typeof v.fecha === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v.fecha) && v.fecha >= '2000-01-01' && RacionalStorage.validValuation(v.mes, v.valores));
  if (!validas) { alert('Los valores mensuales del archivo no son válidos y no se restauraron. Los movimientos sí se importaron.'); return; }
  if (!confirm('El respaldo también trae ' + lista.length + ' mes(es) de valores de mercado. ¿Restaurarlos? Reemplazan los meses que ya tengas guardados con la misma fecha de mes.')) return;
  let ok = 0;
  try {
    for (const v of lista) {
      if (store.epoch !== epoch) return;
      const [y, m, d] = v.fecha.split('-').map(Number);
      await store.saveValuation(v.mes, {...v.valores}, new Date(y, m - 1, d));
      ok++;
    }
    setSt('✔ Importado, con ' + ok + ' mes(es) de valores', 'var(--green)', 2500);
  } catch(error) {
    setSt('Se restauraron ' + ok + ' de ' + lista.length + ' meses de valores. Vuelve a importar el archivo para completar.', 'var(--red)');
  } finally {
    if (store.epoch === epoch) await cargarValuaciones(true);
  }
}
function importarJSON(ev) {
  if (!puedeEditar()) return;
  const epoch = store.epoch;
  const file = ev.target.files[0]; if (!file) return;
  ev.target.value = '';
  if (file.size && file.size > 2*1024*1024) { alert('El archivo supera 2 MB.'); return; }
  const reader = new FileReader();
  reader.onload = async e => {
    if (store.epoch !== epoch) return;
    try {
      const data = JSON.parse(e.target.result);
      if (data && data.version !== undefined && (data.version !== 2 || data.ownerUid !== store.uid)) {
        alert('Este respaldo pertenece a otra cuenta o usa un formato incompatible.'); return;
      }
      if (!data || !Array.isArray(data.records)) {
        alert('El archivo no contiene la lista "records" de un respaldo compatible. No se importó nada.'); return;
      }
      if (data.records.length > 10000) {
        alert('El respaldo supera 10000 movimientos. No se importó nada.'); return;
      }
      let dateFormatChanges = 0;
      const imported = data.records.map(r => {
        if (data.version !== undefined || !r || typeof r !== 'object' || Array.isArray(r)) return r;
        const fecha = normalizarFechaLegada(r.fecha);
        if (fecha === null || fecha === r.fecha) return r;
        dateFormatChanges++;
        return {...r,fecha};
      });
      if (!imported.every(validarMovimiento)) {
        alert('Archivo con movimientos inválidos. Revisión local (campo: filas afectadas): ' + resumenErroresImportacion(imported) + '. No se importó nada. No compartas los valores de tus movimientos.');
        return;
      }
      let normalized;
      try { normalized = store.normalize(imported); }
      catch { alert('El respaldo contiene identificadores duplicados o un orden incompatible. No se importó nada.'); return; }
      const dateNotice = dateFormatChanges ? 'Se normalizará solo el formato de '+dateFormatChanges+' fecha(s) del respaldo antiguo, conservando día, mes y año. El archivo original no se modifica.\n\n' : '';
      if (!confirm(dateNotice + 'Esto reemplaza tus ' + records.length + ' movimientos actuales por los ' + imported.length + ' del archivo. ¿Continuar?')) return;
      if (records.length && !guardarRespaldo(records)) {
        alert("Exporta JSON antes de importar: no hay respaldo local disponible."); return;
      }
      records = normalized;
      refresh();
      const ok = await save();
      if (!ok) {
        alert('No se guardó en la nube. Exporta la importación local antes de recargar; la copia previa sigue en el respaldo anterior.');
        return;
      }
      setSt('✔ Importado','var(--green)',2500);
      await importarValuaciones(data, epoch);
    } catch (err) { alert('Archivo JSON inválido.'); }
  };
  reader.onerror = () => { if (store.epoch === epoch) alert('No se pudo leer el archivo. No se modificaron tus movimientos.'); };
  reader.readAsText(file);
  ev.target.value = '';
}

// ── HELPERS ─────────────────────────────────────────────────────────────
const fmtU = n => '$' + Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const fmtSignedU = n => (n < 0 ? '-' : '') + fmtU(n);
const hoy  = () => { const d=new Date(); return String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear(); };
const toInput = s => { const p=(s||'').split(/[\/-]/); return p.length===3?`${p[2]}-${p[1]}-${p[0]}`:''; };
const fromInput = v => { if(!v) return hoy(); const [y,m,d]=v.split('-'); return `${d}/${m}/${y}`; };
const fmtFecha = s => String(s || '').replace(/-/g,'/');
const parseDate = s => { const p=s.split(/[\/-]/); return new Date(p[2],p[1]-1,p[0]); };
const parseFechaHora = r => {
  const d = parseDate(r.fecha);
  if (r.hora) { const [hh,mm] = r.hora.split(':').map(Number); d.setHours(hh,mm,0,0); }
  return d;
};

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const TYPE_COLORS = {aporte:'var(--gold)',compra:'var(--blue)',venta:'var(--red)',rendimiento:'#b794f6',dividendo:'var(--green)',retiro:'var(--red)',comision:'var(--muted)',rebalanceo:'var(--muted)'};
const TYPE_LABELS = {aporte:'Depósito',compra:'Compra',venta:'Venta',rendimiento:'Rendimiento',dividendo:'Dividendo',retiro:'Retiro',comision:'Comisión',rebalanceo:'Rebalanceo'};
const TYPE_SIGN   = {aporte:'+',compra:'+',venta:'−',rendimiento:r=>r.monto>=0?'+':'−',dividendo:'+',retiro:'−',comision:'−',rebalanceo:'±'};

function toggleForm() {
  const f = document.getElementById('form-wrap'), b = document.getElementById('btn-nuevo');
  const abrir = f.style.display === 'none';
  f.style.display = abrir ? 'flex' : 'none';
  b.textContent = abrir ? 'Cerrar' : '+ Nuevo movimiento';
}

function refresh() { updateKPIs(); renderTabla(); renderPortafolio(); renderRendimiento(); renderValores(); }

// Única fórmula del valor estimado (no es valor de mercado):
// aportes - retiros + rendimiento + dividendos - comisiones.
// La rentabilidad simple (rendimiento neto de comisiones) se mide sobre el capital neto (aportes - retiros).
function totales(lista = records) {
  const sum = t => lista.filter(r=>r.tipo===t).reduce((s,r)=>s+r.monto,0);
  const aportes = sum('aporte'), retiros = sum('retiro'), comis = sum('comision');
  const rendPrecio = sum('rendimiento'), dividendos = sum('dividendo');
  const rend = rendPrecio + dividendos;
  const valorBruto = aportes - retiros + rend - comis;
  const capitalNeto = aportes - retiros;
  // Rendimiento neto = rendimiento + dividendos - comisiones: lo que el valor estimado gana sobre el capital neto.
  const rendNeto = rend - comis;
  return {aportes, retiros, comis, rendPrecio, dividendos, rend, rendNeto, capitalNeto, valorBruto,
    valor: Math.max(0, valorBruto), pct: capitalNeto > 0 ? rendNeto/capitalNeto*100 : 0};
}

function updateKPIs() {
  const {aportes, rendNeto, comis, valor, pct} = totales();
  const nA = records.filter(r=>r.tipo==='aporte').length;
  document.getElementById('ki').textContent    = fmtU(aportes);
  document.getElementById('ki-sub').textContent = nA + ' depósito' + (nA!==1?'s':'');
  // Con un valor de mercado guardado se muestra la ganancia real; si no, el rendimiento contable.
  const m = resumenMercado(), g = m ? m.gan : rendNeto, gp = m ? m.pct : pct;
  document.getElementById('kr-label').textContent = m ? 'Ganancia real' : 'Rendimiento';
  document.getElementById('kr').textContent    = (g>=0?'+':'')+fmtSignedU(g);
  document.getElementById('kr').className      = 'kpi-val '+(g>=0?'g':'r');
  document.getElementById('kr-pct').textContent = gp === null ? '—' : (gp>=0?'+':'')+gp.toFixed(2)+'%';
  document.getElementById('kv-label').textContent = m ? 'Valor de mercado' : 'Valor estimado';
  document.getElementById('kv').textContent    = fmtU(m ? m.total : valor);
  document.getElementById('kv-sub').textContent = m ? 'según Racional · ' + nombreMes(m.mes) : 'portafolio total';
  document.getElementById('kc').textContent    = fmtU(comis);
}

function renderTabla() {
  document.querySelectorAll('.ftab[data-t]').forEach(b => {
    const t = b.dataset.t;
    b.style.display = (t === 'todos' || t === tabFiltro || records.some(r => r.tipo === t)) ? '' : 'none';
  });
  const tb = document.getElementById('tbody');
  let list = tabFiltro==='todos' ? records.slice() : records.filter(r=>r.tipo===tabFiltro);
  if (!list.length) { tb.innerHTML='<tr><td colspan="5" class="empty">Sin movimientos aún</td></tr>'; return; }
  list.sort((a,b)=> sortOrden==='recientes' ? parseFechaHora(b)-parseFechaHora(a) : parseFechaHora(a)-parseFechaHora(b));
  const indice = new Map(records.map((r, i) => [r, i]));   // evita buscar cada fila con indexOf (lento con miles)
  tb.innerHTML = list.map(r => {
    const idx = indice.get(r);
    const col = TYPE_COLORS[r.tipo] || 'var(--muted)';
    const pill = `<span class="tipo-pill" style="color:${col};border-color:color-mix(in srgb, ${col} 35%, transparent);background:color-mix(in srgb, ${col} 10%, transparent)">${esc(TYPE_LABELS[r.tipo]||r.tipo)}</span>`;
    const sign = typeof TYPE_SIGN[r.tipo]==='function' ? TYPE_SIGN[r.tipo](r) : (TYPE_SIGN[r.tipo]||'');
    const etfCol = ETF_COLORS[r.etf] || 'var(--muted)';
    const desc = esc(r.desc), etfTxt = esc(r.etf);
    const notaYaMencionaEtf = r.etf && (r.desc||'').toLowerCase().includes(r.etf.toLowerCase());
    const clpTc = r.clp ? 'CLP '+Math.round(r.clp).toLocaleString('es-CL')+(r.tc ? ' · TC '+r.tc.toLocaleString('es-CL') : '') : '';
    return `<tr>
      <td class="dim">${esc(fmtFecha(r.fecha))}${r.hora ? ' <span style="color:var(--faint);font-size:11px">'+esc(r.hora)+'</span>' : ''}</td>
      <td>${desc}${r.etf && !notaYaMencionaEtf ? ' <span class="mono" style="font-size:11px;color:'+etfCol+'">'+etfTxt+'</span>' : ''}${clpTc ? '<div class="mov-sub">'+clpTc+'</div>' : ''}<div class="tipo-inline">${pill}</div></td>
      <td>${pill}</td>
      <td class="right mono" style="color:${col}">${sign}${fmtU(Math.abs(r.monto))}${r.acciones ? '<div style="font-size:10px;color:var(--faint);font-weight:400">'+r.acciones+' acc.</div>' : ''}</td>
      <td class="right" style="white-space:nowrap">
        <button class="btn-edit" data-accion="editar" data-idx="${idx}">editar</button>
        <button class="btn-del" data-accion="borrar" data-idx="${idx}">borrar</button>
      </td>
    </tr>`;
  }).join('');
}

function ordenar(o) {
  sortOrden = o;
  document.getElementById('sort-recientes').classList.toggle('on', o==='recientes');
  document.getElementById('sort-antiguos').classList.toggle('on', o==='antiguos');
  renderTabla();
}

function autoNota() {
  const tipo = document.getElementById('f-tipo').value;
  if (tipo === 'compra' || tipo === 'venta' || tipo === 'dividendo') {
    const etf = document.getElementById('f-etf').value;
    const otro = document.getElementById('f-etf-otro').value.trim();
    const nombre = etf === 'OTRO' ? (otro || 'Otro') : etf;
    document.getElementById('f-etf-otro-wrap').style.display = etf === 'OTRO' ? '' : 'none';
    const prefijo = tipo === 'venta' ? 'Venta' : tipo === 'dividendo' ? 'Dividendo' : 'Compra';
    document.getElementById('f-desc').value = prefijo + ' ' + nombre;
  }
}

function toggleClpFields() {
  const tipo = document.getElementById('f-tipo').value;
  const isAporte = tipo === 'aporte';
  const needsClpTc = tipo === 'aporte' || tipo === 'retiro';
  const needsEtf = tipo === 'compra' || tipo === 'venta' || tipo === 'dividendo';
  const needsAcciones = tipo === 'compra' || tipo === 'venta';
  document.getElementById('f-clp-wrap').style.display  = needsClpTc ? '' : 'none';
  document.getElementById('f-tc-wrap').style.display   = needsClpTc ? '' : 'none';
  document.getElementById('f-etf-wrap').style.display  = needsEtf ? '' : 'none';
  if (!needsEtf) document.getElementById('f-etf-otro-wrap').style.display = 'none';
  document.getElementById('f-acciones-wrap').style.display = needsAcciones ? '' : 'none';
  if (!needsAcciones) document.getElementById('f-acciones').value = '';
  document.getElementById('f-monto-label').textContent = needsClpTc ? '= Monto (USD)' : 'Monto (USD)';
  if (!needsClpTc) { document.getElementById('f-clp').value=''; document.getElementById('f-tc').value=''; }
  if (needsEtf) {
    const etf = document.getElementById('f-etf').value;
    const prefijo = tipo==='venta' ? 'Venta ' : tipo==='dividendo' ? 'Dividendo ' : 'Compra ';
    document.getElementById('f-desc').value = prefijo + etf;
  } else { document.getElementById('f-desc').value = ''; }
}

function calcUSD() {
  const clp = parseFloat(document.getElementById('f-clp').value)||0;
  const tc  = parseFloat(document.getElementById('f-tc').value)||0;
  if (clp > 0 && tc > 0) document.getElementById('f-monto').value = (clp/tc).toFixed(2);
}

// Una fecha posterior a hoy suele ser un error de tipeo (por ejemplo el año) y desordena XIRR y gráficos.
function confirmarFechaFutura(fecha, ahora = new Date()) {
  const finHoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() + 1).getTime();
  return parseDate(fecha).getTime() < finHoy || confirm('La fecha ' + fecha + ' es posterior a hoy. ¿Guardar igual?');
}

function agregar() {
  if (!puedeEditar()) return;
  const desc  = document.getElementById('f-desc').value.trim();
  const monto = Number(document.getElementById('f-monto').value);
  if (!desc)  { alert('Escribe una nota.'); return; }
  if (!Number.isFinite(monto) || (document.getElementById('f-tipo').value !== 'rendimiento' && monto <= 0)) { alert('Ingresa un monto válido en USD.'); return; }
  const tipo  = document.getElementById('f-tipo').value;
  const fecha = fromInput(document.getElementById('f-fecha').value);
  const hora  = document.getElementById('f-hora').value || '';
  const clp   = parseFloat(document.getElementById('f-clp').value)||0;
  const tc    = parseFloat(document.getElementById('f-tc').value)||0;
  let etf = '';
  if (tipo === 'compra' || tipo === 'venta' || tipo === 'dividendo') {
    const etfVal = document.getElementById('f-etf').value;
    etf = etfVal === 'OTRO' ? (document.getElementById('f-etf-otro').value.trim() || 'Otro') : etfVal;
  }
  const acciones = (tipo === 'compra' || tipo === 'venta') ? (parseFloat(document.getElementById('f-acciones').value)||0) : 0;
  const nuevo = {tipo, monto: tipo === 'rendimiento' ? monto : Math.abs(monto), desc, fecha, hora, clp, tc, etf, acciones};
  if (!validarMovimiento(nuevo)) { alert('Movimiento inválido: revisa fecha, monto y unidades.'); return; }
  if (!confirmarFechaFutura(fecha)) return;
  records.push(nuevo);
  save(); refresh();
  document.getElementById('f-desc').value='';
  document.getElementById('f-clp').value='';
  document.getElementById('f-tc').value='';
  document.getElementById('f-monto').value='';
  document.getElementById('f-hora').value='';
  document.getElementById('f-acciones').value='';
  document.getElementById('f-etf-otro').value='';
  document.getElementById('f-etf-otro-wrap').style.display = document.getElementById('f-etf').value==='OTRO' ? '' : 'none';
  autoNota();   // compras, ventas y dividendos seguidos conservan su nota automática ("Compra VOO")
}

function eliminar(i) {
  if (!puedeEditar() || !Number.isInteger(i) || !records[i]) return;
  const r = records[i];
  const detalle = fmtFecha(r.fecha) + ' · ' + (TYPE_LABELS[r.tipo] || r.tipo) + ' · ' + fmtSignedU(r.monto) + ' USD\n' + r.desc;
  if (!confirm('¿Eliminar este movimiento?\n\n' + detalle)) return;
  records.splice(i,1); save(); refresh();
}

function toggleModalFields() {
  const tipo = document.getElementById('m-tipo').value;
  const needsClpTc = tipo === 'aporte' || tipo === 'retiro';
  const needsEtf = tipo === 'compra' || tipo === 'venta' || tipo === 'dividendo';
  const needsAcciones = tipo === 'compra' || tipo === 'venta';
  document.getElementById('m-clp-wrap').style.display = needsClpTc ? '' : 'none';
  document.getElementById('m-tc-wrap').style.display  = needsClpTc ? '' : 'none';
  document.getElementById('m-etf-wrap').style.display = needsEtf ? '' : 'none';
  document.getElementById('m-acciones-wrap').style.display = needsAcciones ? '' : 'none';
  if (!needsEtf) document.getElementById('m-etf-otro-wrap').style.display = 'none';
}

let editRecordId = null, editOriginal = null;
function openEdit(i) {
  if (!puedeEditar() || !records[i]) return;
  editRecordId = records[i].id; editOriginal = JSON.stringify(records[i]);
  editIdx=i; const r=records[i];
  document.getElementById('m-desc').value  = r.desc||'';
  document.getElementById('m-monto').value = r.monto||0;
  document.getElementById('m-tipo').value  = r.tipo||'aporte';
  document.getElementById('m-clp').value   = r.clp||'';
  document.getElementById('m-tc').value    = r.tc||'';
  document.getElementById('m-fecha').value = toInput(r.fecha);
  document.getElementById('m-hora').value  = r.hora||'';
  document.getElementById('m-acciones').value = r.acciones||'';
  const etfConocido = ['VOO','VXUS','VWO','XLE','GLDM','VNQ'].includes(r.etf);
  document.getElementById('m-etf').value = r.etf ? (etfConocido ? r.etf : 'OTRO') : 'VOO';
  document.getElementById('m-etf-otro').value = (r.etf && !etfConocido) ? r.etf : '';
  toggleModalFields();
  if (r.etf && !etfConocido) document.getElementById('m-etf-otro-wrap').style.display = '';
  document.getElementById('overlay').classList.add('on');
}
function closeModal() { document.getElementById('overlay').classList.remove('on'); editIdx=-1; }
function saveEdit() {
  if (!puedeEditar() || editIdx < 0) return;
  editIdx = records.findIndex(record => record.id === editRecordId);
  if (editIdx < 0 || JSON.stringify(records[editIdx]) !== editOriginal) {
    alert('Este movimiento cambió en otra sesión. Ábrelo de nuevo antes de editar.'); closeModal(); return;
  }
  const fv=document.getElementById('m-fecha').value;
  let fd=hoy(); if(fv){const [y,m,d]=fv.split('-');fd=`${d}/${m}/${y}`;}
  const tipo = document.getElementById('m-tipo').value;
  let etf = '';
  if (tipo === 'compra' || tipo === 'venta' || tipo === 'dividendo') {
    const etfVal = document.getElementById('m-etf').value;
    etf = etfVal === 'OTRO' ? (document.getElementById('m-etf-otro').value.trim() || 'Otro') : etfVal;
  }
  // CLP y TC solo aplican a depósitos y retiros; si el campo está oculto no se guarda.
  const usaClpTc = tipo === 'aporte' || tipo === 'retiro';
  // Igual que al agregar: el signo solo importa en rendimiento; en el resto se guarda el valor absoluto.
  const montoIn = Number(document.getElementById('m-monto').value);
  if (!Number.isFinite(montoIn) || (tipo !== 'rendimiento' && montoIn === 0)) { alert('Ingresa un monto válido en USD.'); return; }
  const editado = {
    ...records[editIdx],
    desc:  document.getElementById('m-desc').value.trim()||records[editIdx].desc,
    monto: tipo === 'rendimiento' ? montoIn : Math.abs(montoIn),
    tipo:  tipo,
    clp:   usaClpTc ? (parseFloat(document.getElementById('m-clp').value)||0) : 0,
    tc:    usaClpTc ? (parseFloat(document.getElementById('m-tc').value)||0) : 0,
    fecha: fd,
    hora:  document.getElementById('m-hora').value || '',
    acciones: (tipo==='compra'||tipo==='venta') ? (parseFloat(document.getElementById('m-acciones').value)||0) : 0,
    etf:   etf,
  };
  if (!validarMovimiento(editado)) { alert('Movimiento inválido.'); return; }
  if (editado.fecha !== records[editIdx].fecha && !confirmarFechaFutura(editado.fecha)) return;
  records[editIdx] = editado;
  save(); refresh(); closeModal();
}

function filtrar(tab, el) {
  tabFiltro=tab;
  document.querySelectorAll('.ftab').forEach(t=>t.classList.remove('on'));
  el.classList.add('on'); renderTabla();
}

function go(sec, el) {
  document.querySelectorAll('.section').forEach(s=>s.classList.remove('on'));
  document.querySelectorAll('.tab').forEach(t=>t.classList.remove('on'));
  document.getElementById('sec-'+sec).classList.add('on');
  el.classList.add('on');
  document.getElementById('menu-actual').textContent = el.textContent;
  abrirMenu(false);
  if(sec==='portafolio')   renderPortafolio();
  if(sec==='rendimiento')  renderRendimiento();
}
// Menú lateral corredizo: inert evita que el teclado llegue a los botones con el menú cerrado.
function abrirMenu(abrir = true) {
  const menu = document.getElementById('menu'), btn = document.getElementById('menu-btn');
  if (abrir && btn.hidden) return;
  if (abrir) renderRespaldoInfo();
  menu.classList.toggle('open', abrir);
  menu.inert = !abrir;
  document.getElementById('menu-overlay').hidden = !abrir;
  btn.ariaExpanded = String(abrir);
  if (abrir) { const actual = document.querySelectorAll('#menu .tab.on')[0]; if (actual) actual.focus(); }
  else if (menu.contains && menu.contains(document.activeElement)) btn.focus();
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') abrirMenu(false); });

function calcEtfReal() {
  // Estimación por costo remanente; no dispone de precios actuales de mercado.
  const posicion = {}, acciones = {}, sinAcciones = {};
  const { res } = calcCostoPromedio();
  records.filter(r => (r.tipo === 'compra' || r.tipo === 'venta') && r.etf && Object.prototype.hasOwnProperty.call(ETF_TARGET,r.etf))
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

function calcCostoPromedio() {
  const res = {};
  let sinAcc = 0;
  records
    .filter(r => (r.tipo === 'compra' || r.tipo === 'venta') && r.etf && Object.prototype.hasOwnProperty.call(ETF_TARGET,r.etf))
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

function renderCostos() {
  const body = document.getElementById('costos-body');
  if (!body) return;
  const { res, sinAcc } = calcCostoPromedio();
  // Con un mes guardado, cada ETF compara su valor según Racional con lo pagado por las acciones que tiene.
  const ultimo = valuaciones[valuaciones.length-1], mercado = ultimo && totalValuacion(ultimo) > 0 ? ultimo.valores : null;
  const etfs = Object.keys(ETF_TARGET).filter(e => (res[e] && res[e].acc > 0) || (mercado && mercado[e] > 0));
  const ganancia = (valor, costo) => {
    const g = valor - costo, color = g >= 0 ? 'var(--green)' : 'var(--red)';
    return '<td class="right mono" style="color:' + color + '">' + (g >= 0 ? '+' : '-') + fmtU(Math.abs(g)) +
      (costo > 0 ? '<br><span style="font-size:10.5px">' + (g >= 0 ? '+' : '') + (g / costo * 100).toFixed(1) + '%</span>' : '') + '</td>';
  };
  document.getElementById('costos-titulo').textContent = mercado ? 'Ganancia por ETF, costo y tipo de cambio' : 'Costo promedio y tipo de cambio';
  let html = '';
  if (etfs.length) {
    let totalCosto = 0, totalValor = 0;
    const sinCosto = [];
    html += '<div class="tbl-wrap" style="margin-bottom:12px"><table><thead><tr><th>ETF</th><th class="right">Acciones</th><th class="right">Costo</th><th class="right col-prom">Prom./acc.</th>' +
      (mercado ? '<th class="right">Valor</th><th class="right">Ganancia</th>' : '') + '</tr></thead><tbody>' +
      etfs.map(e => {
        const x = res[e] && res[e].acc > 0 ? res[e] : null, valor = mercado ? mercado[e] || 0 : 0;
        // El total solo compara ETF con costo conocido: sumar el valor de uno sin costo inventaría ganancia.
        if (x) { totalCosto += x.costo; totalValor += valor; } else if (valor > 0) sinCosto.push(e);
        return '<tr><td class="mono" style="color:' + ETF_COLORS[e] + ';font-weight:600">' + e + '</td>' +
          '<td class="right mono dim">' + (x ? x.acc.toFixed(8).replace(/0+$/, '').replace(/\.$/, '') : '—') + '</td>' +
          '<td class="right mono">' + (x ? fmtU(x.costo) : '—') + '</td>' +
          '<td class="right mono col-prom">' + (x ? fmtU(x.costo / x.acc) : '—') + '</td>' +
          (mercado ? '<td class="right mono">' + fmtU(valor) + '</td>' + (x ? ganancia(valor, x.costo) : '<td class="right mono dim">—</td>') : '') + '</tr>';
      }).join('') +
      (mercado ? '<tr><td style="font-weight:600">Total</td><td></td><td class="right mono">' + fmtU(totalCosto) + '</td><td class="col-prom"></td>' +
        '<td class="right mono">' + fmtU(totalValor) + '</td>' + ganancia(totalValor, totalCosto) + '</tr>' : '') +
      '</tbody></table></div>';
    if (mercado) html += '<div style="font-size:11.5px;color:var(--faint);margin-bottom:12px">Valor según Racional en ' + nombreMes(ultimo.mes) +
      '. La ganancia compara ese valor con lo que pagaste por las acciones que tienes (costo promedio).' +
      (sinCosto.length ? ' El total no incluye ' + sinCosto.join(', ') + ' porque no tiene' + (sinCosto.length > 1 ? 'n' : '') + ' acciones registradas.' : '') +
      ' Solo cuenta las acciones que tienes hoy; la ganancia real de arriba también incluye lo ganado en ventas pasadas y los dividendos. Es para seguimiento: la estrategia nunca vende.</div>';
  } else {
    html += '<div class="dim" style="margin-bottom:12px">Registra compras con el campo "Acciones" para ver el costo promedio.</div>';
  }
  if (sinAcc > 0) {
    html += '<div style="font-size:11.5px;color:var(--faint);margin-bottom:12px">' + sinAcc + ' compra' + (sinAcc !== 1 ? 's' : '') + '/venta' + (sinAcc !== 1 ? 's' : '') + ' sin acciones registradas no entran en este cálculo.</div>';
  }
  const dep = records.filter(r => r.tipo === 'aporte');
  const conTc = dep.filter(r => r.clp > 0 && r.tc > 0 && r.monto > 0);
  const clpTot = conTc.reduce((s, r) => s + r.clp, 0);
  const usdTot = conTc.reduce((s, r) => s + r.monto, 0);
  const aportes = dep.reduce((s, r) => s + r.monto, 0);
  const comis = records.filter(r => r.tipo === 'comision').reduce((s, r) => s + r.monto, 0);
  const comisPct = aportes > 0 ? comis / aportes * 100 : 0;
  html += '<div class="stat-row" style="grid-template-columns:1fr 1fr;margin-bottom:0">' +
    '<div class="stat"><div class="stat-label">TC promedio depósitos</div><div class="stat-val" style="font-size:16px">' +
      (usdTot > 0 ? '$' + Math.round(clpTot / usdTot).toLocaleString('es-CL') : '—') + '</div>' +
      (conTc.length ? '<div class="dim" style="margin-top:4px;font-size:11px">' + conTc.length + ' de ' + dep.length + ' depósitos con CLP y TC</div>' : '') + '</div>' +
    '<div class="stat"><div class="stat-label">Comisiones / aportado</div><div class="stat-val" style="font-size:16px;color:var(--muted)">' + comisPct.toFixed(2) + '%</div>' +
      '<div class="dim" style="margin-top:4px;font-size:11px">' + fmtU(comis) + ' en total</div></div></div>';
  body.innerHTML = html;
}

function renderPortafolio() {
  const etfs = Object.keys(ETF_TARGET);
  const costo = calcEtfReal(), acciones = costo.acciones;
  // Con un mes guardado, la distribución usa el valor de mercado de Racional (los mismos números que
  // deciden la compra); sin él, se estima por el costo de las compras.
  const ultimo = valuaciones[valuaciones.length-1], totalMercado = ultimo ? totalValuacion(ultimo) : 0;
  const mercado = totalMercado > 0;
  const pcts = mercado ? Object.fromEntries(etfs.map(e => [e, (ultimo.valores[e] || 0) / totalMercado * 100])) : costo.pcts;
  const hayCompras = mercado || costo.totalCompras > 0;
  const rec = mercado ? recomendarCompra(ultimo.valores) : null;
  document.getElementById('etf-base').textContent = mercado
    ? 'Distribución por valor de mercado de ' + nombreMes(ultimo.mes) + ', según Racional.'
    : hayCompras ? 'Distribución estimada por costo de compra. Guarda los valores del mes para verla a valor de mercado.' : '';
  const titulo = mercado ? 'Distribución por valor de mercado vs. objetivo (%)' : 'Asignación estimada por costo remanente vs. objetivo (%)';
  document.getElementById('alloc-title').textContent = titulo;
  document.getElementById('alloc-canvas').ariaLabel = titulo + ' por ETF';

  document.getElementById('etf-list').innerHTML = etfs.map(e => {
    const realPct = hayCompras ? pcts[e] : 0;
    const objPct  = ETF_TARGET[e];
    const gap     = realPct - objPct;
    const col     = ETF_COLORS[e];
    const gapColor = Math.abs(gap) < 1 ? 'var(--muted)' : gap > 0 ? 'var(--blue)' : 'var(--gold)';
    const gapStr  = hayCompras ? (gap>=0?'+':'')+gap.toFixed(1)+'pp' : '—';
    const barPct  = hayCompras ? Math.min(realPct/40*100,100) : Math.min(objPct/40*100,100);
    const accStr  = acciones[e] ? Math.max(0,acciones[e]).toFixed(8).replace(/0+$/,'').replace(/\.$/,'') + ' acc.' : '';
    return `<div class="etf-row">
      <span class="etf-ticker" style="color:${col}">${e}</span>
      <span class="etf-name-col dim">${ETF_NAMES[e]}${rec && rec.etf === e ? ' <span class="etf-rec">próximo aporte</span>' : ''}${accStr ? '<br><span style=\"font-size:10px;color:var(--faint)\">'+accStr+'</span>' : ''}</span>
      <div class="etf-bar-wrap"><div class="etf-bar" style="width:${barPct}%;background:${col}"></div><div class="etf-marker" style="left:${objPct/40*100}%" title="Objetivo ${objPct.toFixed(1)}%"></div></div>
      <div class="etf-pcts">
        <span class="etf-real">${hayCompras ? realPct.toFixed(1)+'%' : objPct.toFixed(1)+'%'}</span>
        <span class="etf-obj">${hayCompras ? 'obj.'+objPct.toFixed(1)+'%' : 'obj.'}</span>
        <span style="color:${gapColor};font-size:11px;min-width:42px;text-align:right">${gapStr}</span>
      </div>
    </div>`;
  }).join('');

  if(allocChart){allocChart.destroy();allocChart=null;}
  allocChart = new Chart(document.getElementById('alloc-canvas'),{
    type:'bar',
    data:{ labels:etfs, datasets:[
      { label:'Real %', data: etfs.map(e=> hayCompras ? Math.round(pcts[e]*10)/10 : 0), backgroundColor: etfs.map(e=>ETF_COLORS[e]), borderWidth:0, borderRadius:3 },
      { label:'Objetivo %', data: etfs.map(e=>ETF_TARGET[e]), backgroundColor: etfs.map(e=>ETF_COLORS[e]+'44'), borderWidth:1, borderColor: etfs.map(e=>ETF_COLORS[e]+'99'), borderRadius:3 },
    ]},
    options:{
      responsive:true,maintainAspectRatio:false,
      plugins:{ legend:{ display:true, labels:{color:'#8b8f9c',font:{family:'Inter',size:11},boxWidth:10,padding:14} } },
      scales:{
        x:{ticks:{color:'#8b8f9c',font:{family:'Inter',size:11}},grid:{color:'rgba(255,255,255,.05)'}},
        y:{ticks:{color:'#8b8f9c',font:{family:'JetBrains Mono',size:11},callback:v=>v+'%'},grid:{color:'rgba(255,255,255,.05)'},max:45}
      }
    }
  });

  const nota = document.getElementById('portafolio-nota');
  if(nota) nota.style.display = hayCompras ? 'none' : 'block';
  renderCostos();
}

// Último valor de mercado guardado (de Racional) y ganancia real sobre el capital neto; null si no hay.
function resumenMercado() {
  const ultimo = valuaciones[valuaciones.length-1];
  if (!ultimo) return null;
  const total = totalValuacion(ultimo), capital = capitalNetoAl(ultimo), gan = total - capital;
  return {mes: ultimo.mes, fecha: ultimo.fecha, total, gan, pct: capital > 0 ? gan / capital * 100 : null};
}

// Con un valor de mercado guardado, el XIRR termina ese día con ese valor y solo cuenta los
// depósitos y retiros hasta entonces. Sin él, usa el valor estimado al último movimiento.
function calcXIRR() {
  const m = resumenMercado(), flujos = [];
  // Mismo corte que la ganancia real: fin del día en que se guardaron los valores, sin pasar del fin de su mes.
  const corte = m ? new Date(corteValuacion(valuaciones[valuaciones.length-1]) - 1000) : null;
  records.forEach(r => {
    const t = parseFechaHora(r);
    if (corte && t > corte) return;
    if (r.tipo === 'aporte') flujos.push({ t, v: -r.monto });
    else if (r.tipo === 'retiro') flujos.push({ t, v: r.monto });
  });
  if (!flujos.length) return null;
  const valor = m ? m.total : totales().valor;
  const fin = corte || new Date(Math.max(...records.map(r => parseFechaHora(r).getTime())));
  if (isNaN(fin.getTime())) return null;
  flujos.push({ t: fin, v: valor });
  if (flujos.some(f => isNaN(f.t.getTime()))) return null;
  const t0 = Math.min(...flujos.map(f => f.t.getTime()));
  const dias = (fin.getTime() - t0) / 86400000;
  if (dias < 30 || valor <= 0) return null;
  const npv = r => flujos.reduce((s, f) => s + f.v / Math.pow(1 + r, (f.t.getTime() - t0) / 86400000 / 365), 0);
  // Hasta 100 (10.000% anual): con historias cortas una ganancia chica se anualiza muy alto y antes quedaba en "—".
  let lo = -0.99, hi = 100;
  if (npv(lo) * npv(hi) > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid;
  }
  return { rate: (lo + hi) / 2 * 100, dias: Math.round(dias), fin, mercado: m };
}

// Constancia: meses con al menos un depósito. La racha cuenta meses seguidos hacia atrás; el mes en
// curso suma si ya tiene depósito y, si aún no llega (llega cerca del día 27), no la corta.
function constancia(hoy = new Date()) {
  const clave = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0');
  const actual = clave(hoy);
  // Un depósito con fecha futura (por ejemplo, un año mal escrito) no cuenta como mes con depósito.
  const meses = new Set(records.filter(r => r.tipo === 'aporte').map(r => { const [, m, y] = r.fecha.split('/'); return y + '-' + m; })
    .filter(mes => mes <= actual));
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
function renderConstancia() {
  const cont = document.getElementById('const-meses'), nota = document.getElementById('const-nota');
  if (!records.some(r => r.tipo === 'aporte')) { cont.innerHTML = ''; nota.textContent = ''; return; }
  const c = constancia(), corto = mes => new Date(Number(mes.slice(0,4)), Number(mes.slice(5)) - 1, 1).toLocaleDateString('es-CL', {month:'short'}).replace('.', '');
  cont.innerHTML = c.ultimos.map(u => '<div class="const-mes' + (u.si ? ' si' : u.mes === c.actual ? ' pend' : '') + '" title="' + nombreMes(u.mes) +
    (u.si ? ': con depósito' : u.mes === c.actual ? ': depósito pendiente' : ': sin depósito') + '"><i></i>' + corto(u.mes) + '</div>').join('');
  cont.ariaLabel = 'Depósitos de los últimos 12 meses: ' + c.ultimos.filter(u => u.si).length + ' de 12';
  nota.textContent = 'Racha actual: ' + c.racha + (c.racha === 1 ? ' mes seguido' : ' meses seguidos') + ' aportando. ' +
    c.conDeposito + ' de ' + c.total + ' meses con depósito desde ' + nombreMes(c.primero) + '.';
}

// Proyección de largo plazo: valor actual + aporte mensual, capitalizando mes a mes a tasas anuales fijas.
const PROY_TASAS = [4, 6, 8], PROY_ANOS = [10, 25, 40], PROY_APORTE_CLP = 50000;
function proyectar(inicial, mensual, tasaAnual, anos) {
  const r = Math.pow(1 + tasaAnual / 100, 1 / 12) - 1, n = anos * 12, f = Math.pow(1 + r, n);
  return inicial * f + (r ? mensual * (f - 1) / r : mensual * n);
}
function renderProyeccion() {
  const tabla = document.getElementById('proy-tabla'), nota = document.getElementById('proy-nota');
  const clpInp = document.getElementById('proy-clp'), tcInp = document.getElementById('proy-tc');
  if (!records.length) { tabla.innerHTML = ''; nota.textContent = ''; return; }
  // Valores por defecto (ya con los movimientos cargados): CLP y tipo de cambio del último depósito,
  // sin pisar lo que se esté escribiendo.
  const ultimo = records.filter(r => r.tipo === 'aporte' && r.tc > 0).sort((a,b) => parseFechaHora(a) - parseFechaHora(b)).at(-1);
  if (clpInp.value === '' && document.activeElement !== clpInp) clpInp.value = ultimo && ultimo.clp > 0 ? ultimo.clp : PROY_APORTE_CLP;
  if (tcInp.value === '' && document.activeElement !== tcInp) tcInp.value = ultimo ? Math.round(ultimo.tc) : 950;
  const clp = Number(clpInp.value), tc = Number(tcInp.value), m = resumenMercado();
  const base = m ? m.total : Math.max(0, totales().valor);
  if (!(clp >= 0) || !(tc > 0)) {
    tabla.innerHTML = ''; nota.textContent = 'Ingresa un aporte en CLP y un tipo de cambio mayor que cero.'; return;
  }
  const mensual = clp / tc;
  tabla.innerHTML = '<div style="overflow-x:auto"><table class="proy-tabla"><thead><tr><th>Años</th><th title="Valor actual más los aportes, sin rentabilidad">Sin rentabilidad</th>' +
    PROY_TASAS.map(t => '<th>' + t + '% anual</th>').join('') + '</tr></thead><tbody>' +
    PROY_ANOS.map(a => '<tr><td>' + a + '</td><td>' + fmtU(base + mensual * 12 * a) + '</td>' +
      PROY_TASAS.map(t => '<td>' + fmtU(proyectar(base, mensual, t, a)) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>';
  nota.textContent = 'Parte de ' + fmtU(base) + (m ? ' (valor de mercado de ' + nombreMes(m.mes) + ')' : ' (valor estimado)') +
    ' y suma ' + fmtU(mensual) + ' al mes (' + clp.toLocaleString('es-CL') + ' CLP a ' + tc.toLocaleString('es-CL') + ' por dólar). ' +
    '"Sin rentabilidad" es ese valor más los aportes, sin ganancias. Supone rentabilidades anuales constantes, sin inflación ni cambios del tipo de cambio: es una referencia, no una predicción.';
}

// Barra de progreso hacia la meta; se actualiza sola al escribir la meta, sin redibujar los gráficos.
function renderMeta() {
  const m = resumenMercado(), actual = m ? m.total : totales().valor;
  const meta = parseFloat(document.getElementById('meta-inp').value)||0;
  const pw = document.getElementById('prog-wrap');
  if(meta>0){
    const p = Math.min(Math.round(actual/meta*100),100);
    pw.style.display='block';
    document.getElementById('prog-pct').textContent = p+'%';
    document.getElementById('prog-label').textContent = actual>=meta?'Meta alcanzada ✓':'Progreso hacia la meta';
    document.getElementById('prog-fill').style.width = Math.max(0,p)+'%';
    document.getElementById('prog-fill').style.background = actual>=meta?'var(--green)':'var(--gold)';
  } else { pw.style.display='none'; }
}

function renderRendimiento() {
  const {aportes, dividendos, rendNeto: rend, retiros, comis, valor, pct} = totales();

  const xirr = calcXIRR(), m = resumenMercado();
  const card = (x, cls) => `<div class="stat ${cls}"><div class="stat-label">${x.label}</div><div class="stat-val" style="color:${x.color}">${x.val}</div></div>`;
  const xirrCard = {label:'Rentab. anualizada', val: xirr ? (xirr.rate>=0?'+':'')+xirr.rate.toFixed(2)+'%' : '—', color: xirr ? (xirr.rate>=0?'var(--green)':'var(--red)') : 'var(--muted)'};
  // Con valor de mercado guardado, lo principal es el valor real y la ganancia real; lo contable pasa abajo.
  const hero = m ? [
    {label:'Valor de mercado · ' + nombreMes(m.mes), val:fmtU(m.total), color:'var(--blue)'},
    {label:'Ganancia real', val:(m.gan>=0?'+':'')+fmtSignedU(m.gan), color:m.gan>=0?'var(--green)':'var(--red)'},
    xirrCard,
  ] : [
    {label:'Valor estimado', val:fmtU(valor), color:'var(--blue)'},
    {label:'Rendimiento neto', val:(rend>=0?'+':'')+fmtSignedU(rend), color:rend>=0?'var(--green)':'var(--red)'},
    xirrCard,
  ];
  const minor = [
    {label:'Total aportado', val:fmtU(aportes), color:'var(--gold)'},
    ...(m ? [
      {label:'Valor estimado (contable)', val:fmtU(valor), color:'var(--muted)'},
      {label:'Rendimiento contable', val:(rend>=0?'+':'')+fmtSignedU(rend), color:rend>=0?'var(--green)':'var(--red)'},
    ] : [
      {label:'Rentab. simple', val:(pct>=0?'+':'')+pct.toFixed(2)+'%', color:pct>=0?'var(--green)':'var(--red)'},
    ]),
    {label:'Dividendos', val:'+'+fmtU(dividendos), color:'var(--green)'},
    {label:'Retiros', val:fmtU(retiros), color:'var(--red)'},
    {label:'Comisiones', val:fmtU(comis), color:'var(--muted)'},
  ];
  document.getElementById('stat-row').innerHTML = hero.map(x=>card(x,'hero')).join('');
  document.getElementById('stat-row2').innerHTML = minor.map(x=>card(x,'')).join('');

  const xn = document.getElementById('xirr-nota');
  if (xn) {
    if (xirr) {
      xn.style.display = 'block';
      xn.textContent = 'Rentabilidad anualizada (XIRR) sobre ' + xirr.dias + ' días, hasta ' + xirr.fin.toLocaleDateString('es-CL').replace(/-/g, '/') +
        (xirr.mercado ? ', con el valor de mercado de ' + nombreMes(xirr.mercado.mes) + ' (' + fmtU(xirr.mercado.total) + '; no incluye saldo sin invertir)' : ', con el valor estimado contable') +
        '. Pondera cuándo entró cada depósito.' + (xirr.dias < 365 ? ' Con menos de 1 año de historial es poco confiable: una ganancia chica en pocos meses se proyecta muy exagerada.' : '');
    } else { xn.style.display = 'none'; }
  }
  renderMeta();
  renderProyeccion();
  renderConstancia();

  if(lineChart){lineChart.destroy();lineChart=null;}
  const movs = [...records].filter(r=>['aporte','retiro','rendimiento','dividendo','comision'].includes(r.tipo))
    .sort((a,b)=>parseFechaHora(a)-parseFechaHora(b));
  if(movs.length>0){
    // Un punto por mes (saldo al cierre de cada mes), para que el eje avance en proporción al tiempo.
    // Los meses guardados en valuaciones agregan su valor de mercado en ese mismo mes.
    const claveMov = r => { const [, m, y] = r.fecha.split('/'); return y + '-' + m; };
    const mercadoMes = Object.fromEntries(valuaciones.map(v => [v.mes, Math.round(totalValuacion(v)*100)/100]));
    const ultimaClave = [claveMov(movs[movs.length-1]), ...valuaciones.map(v => v.mes)].sort().pop();
    const claves = [];
    for (let [y, m] = claveMov(movs[0]).split('-').map(Number); y + '-' + String(m).padStart(2,'0') <= ultimaClave; m === 12 ? (y++, m = 1) : m++)
      claves.push(y + '-' + String(m).padStart(2,'0'));
    let accA=0, accV=0, i=0;
    const labels=[], aportado=[], valorSerie=[], mercadoSerie=[];
    const etiqueta = c => new Date(Number(c.slice(0,4)), Number(c.slice(5)) - 1, 1).toLocaleDateString('es-CL', {month:'short'}).replace('.', '') + ' ' + c.slice(2,4);
    claves.forEach(c => {
      for (; i < movs.length && claveMov(movs[i]) <= c; i++) {
        const r = movs[i];
        if(r.tipo==='aporte'){ accA+=r.monto; accV+=r.monto; }
        if(r.tipo==='rendimiento'){ accV+=r.monto; }
        if(r.tipo==='dividendo'){ accV+=r.monto; }
        if(r.tipo==='retiro'){ accA-=r.monto; accV-=r.monto; }
        if(r.tipo==='comision'){ accV-=r.monto; }
      }
      labels.push(etiqueta(c)); aportado.push(Math.round(accA*100)/100); valorSerie.push(Math.round(Math.max(0,accV)*100)/100);
      mercadoSerie.push(Object.prototype.hasOwnProperty.call(mercadoMes, c) ? mercadoMes[c] : null);
    });
    document.getElementById('line-title').textContent = valuaciones.length
      ? 'Capital neto, valor estimado y valor de mercado en el tiempo'
      : 'Capital neto vs. valor estimado en el tiempo';
    lineChart = new Chart(document.getElementById('line-canvas'),{
      type:'line',
      data:{ labels, datasets:[
        {label:'Capital neto (depósitos − retiros)',data:aportado,borderColor:'#565b68',backgroundColor:'transparent',borderDash:[4,3],tension:.3,pointRadius:0,pointHoverRadius:4},
        {label:'Valor estimado',data:valorSerie,borderColor:'#c9a34e',backgroundColor:'rgba(201,163,78,.08)',fill:true,tension:.3,pointRadius:0,pointHoverRadius:4,pointBackgroundColor:'#c9a34e'},
        ...(mercadoSerie.some(v => v !== null) ? [{label:'Valor de mercado (Racional)',data:mercadoSerie,borderColor:'#7aa2f7',backgroundColor:'#7aa2f7',spanGaps:true,tension:.2,pointRadius:5,pointHoverRadius:7,borderWidth:2}] : []),
      ]},
      options:{
        responsive:true,maintainAspectRatio:false,
        plugins:{legend:{display:true,labels:{color:'#8b8f9c',font:{family:'Inter',size:11},boxWidth:10}},
          tooltip:{callbacks:{title:items => { const t = items.length ? nombreMes(claves[items[0].dataIndex]) : ''; return t.charAt(0).toUpperCase() + t.slice(1); }}}},
        scales:{
          x:{ticks:{color:'#8b8f9c',font:{family:'Inter',size:10},maxRotation:45,autoSkip:true},grid:{color:'rgba(255,255,255,.05)'}},
          y:{ticks:{color:'#8b8f9c',font:{family:'JetBrains Mono',size:11},callback:v=>'$'+v},grid:{color:'rgba(255,255,255,.05)'}}
        }
      }
    });
  }
}

// SheetJS (unos 315 KB comprimidos) se descarga solo al exportar Excel, desde el mismo origen
// permitido por la CSP y con la misma verificación de integridad (SRI) que tenía en el <head>.
const XLSX_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
const XLSX_SRI = 'sha512-r22gChDnGvBylk90+2e/ycr3RVrDi8DIOkIGNhJlKfuyQM4tIRAI062MaV8sfjQKYVGjOBaZBOA87z+IhZE9DA==';
let cargaXLSX = null;
function cargarXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!cargaXLSX) cargaXLSX = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = XLSX_SRC; s.integrity = XLSX_SRI; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
    s.onload = () => window.XLSX ? resolve(window.XLSX) : reject(Error('xlsx'));
    s.onerror = () => reject(Error('xlsx'));
    document.head.appendChild(s);
  }).catch(error => { cargaXLSX = null; throw error; });
  return cargaXLSX;
}
async function exportarExcel() {
  if (!store || !store.uid) return;
  if(!records.length){alert('Sin datos para exportar.');return;}
  let XLSX;
  try { XLSX = await cargarXLSX(); }
  catch(error) { setSt('No se pudo cargar el exportador de Excel. Revisa tu conexión e inténtalo de nuevo.', 'var(--red)'); return; }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([
    ['Fecha','Hora','Tipo','Nota','Activo','Monto (USD)','Acciones','CLP','TC'],
    ...records.map(r=>[r.fecha,r.hora||'',TYPE_LABELS[r.tipo]||r.tipo,r.desc,r.etf||'',r.monto,r.acciones||'',r.clp||'',r.tc||''])
  ]),'Movimientos');
  // Valores de mercado mensuales de Racional, con la ganancia real de cada mes (mismo corte que la tarjeta).
  if (valuaciones.length) {
    const etfs = Object.keys(ETF_TARGET), r2 = n => Math.round(n * 100) / 100;
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([
      ['Mes','Guardado',...etfs,'Total (USD)','Capital neto (USD)','Ganancia (USD)'],
      ...valuaciones.map(v => { const t = totalValuacion(v), c = capitalNetoAl(v);
        return [v.mes, v.fecha, ...etfs.map(e => v.valores[e] ?? ''), r2(t), r2(c), r2(t - c)]; })
    ]),'Valores mensuales');
  }
  XLSX.writeFile(wb,'libro_'+hoy().replace(/\//g,'-')+'.xlsx');
}

function teclaGlobal(e) {
  if(e.key==='Enter'){
    // Enter sobre un botón o enlace lo activa ese mismo control: con el foco en "Cancelar" no debe guardar.
    const foco = document.activeElement, tag = foco && foco.tagName;
    if (tag === 'BUTTON' || tag === 'A') return;
    if(document.getElementById('overlay').classList.contains('on')){saveEdit();return;}
    if(document.activeElement.id==='f-desc'){document.getElementById('f-monto').focus();return;}
    if(document.activeElement.id==='f-monto'){agregar();return;}
  }
  if(e.key==='Escape') closeModal();
}
document.addEventListener('keydown', teclaGlobal);

const fechaLocal = new Date();
document.getElementById('f-fecha').value = [fechaLocal.getFullYear(),String(fechaLocal.getMonth()+1).padStart(2,'0'),String(fechaLocal.getDate()).padStart(2,'0')].join('-');
toggleClpFields();
window.addEventListener('beforeunload', event => {
  if (store && store.dirty) { event.preventDefault(); event.returnValue = ''; }
});
// ── EVENTOS ───────────────────────────────────────────────────────────────
// La CSP no permite manejadores en línea (onclick=…): cada control declara data-accion (clic),
// data-cambio (change) o data-entrada (input) y un único despachador llama a la función de esta lista.
const ACCIONES = {
  abrirMenu: () => abrirMenu(),
  cerrarMenu: () => abrirMenu(false),
  cerrarSesion: () => cerrarSesion(),
  iniciarSesion: () => iniciarSesion(),
  ir: el => go(el.dataset.sec, el),
  irPortafolio: (el, e) => { e.preventDefault(); go('portafolio', document.querySelectorAll('#menu .tab[data-sec=portafolio]')[0]); },
  exportarJSON: () => exportarJSON(),
  elegirImportacion: () => document.getElementById('import-file').click(),
  exportarExcel: () => exportarExcel(),
  recuperarRespaldo: () => recuperarRespaldo(),
  respaldoAnterior: () => recuperarRespaldo(true),
  subirCopiaLocal: () => subirCopiaLocal(),
  recargarDesdeNube: () => recargarDesdeNube(),
  guardarValores: () => guardarValores(),
  editarValores: el => editarValores(el.dataset.mes),
  eliminarValores: el => eliminarValores(el.dataset.mes),
  toggleForm: () => toggleForm(),
  agregar: () => agregar(),
  filtrar: el => filtrar(el.dataset.t, el),
  ordenar: el => ordenar(el.dataset.orden),
  editar: el => openEdit(Number(el.dataset.idx)),
  borrar: el => eliminar(Number(el.dataset.idx)),
  saveEdit: () => saveEdit(),
  closeModal: () => closeModal(),
  fondoModal: (el, e) => { if (e.target === el) closeModal(); },
};
const CAMBIOS = {
  importarJSON: (el, e) => importarJSON(e),
  cambiarMesValores: el => cambiarMesValores(el.value),
  toggleClpFields: () => toggleClpFields(),
  autoNota: () => autoNota(),
  toggleModalFields: () => toggleModalFields(),
  mostrarOtroModal: el => { document.getElementById('m-etf-otro-wrap').style.display = el.value === 'OTRO' ? '' : 'none'; },
};
const ENTRADAS = {
  calcUSD: () => calcUSD(),
  autoNota: () => autoNota(),
  guardarMeta: () => guardarMeta(),
  renderProyeccion: () => renderProyeccion(),
};
const despachar = (mapa, atributo) => e => {
  const el = e.target && e.target.closest ? e.target.closest('[' + atributo + ']') : null;
  const fn = el && Object.prototype.hasOwnProperty.call(mapa, el.getAttribute(atributo)) ? mapa[el.getAttribute(atributo)] : null;
  if (fn) fn(el, e);
};
document.addEventListener('click', despachar(ACCIONES, 'data-accion'));
document.addEventListener('change', despachar(CAMBIOS, 'data-cambio'));
document.addEventListener('input', despachar(ENTRADAS, 'data-entrada'));

iniciarServicios();
