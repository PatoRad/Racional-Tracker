/* Ajustes de la persona (pagos fijos y presupuesto): en el navegador (demo) o en su cuenta. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FinanceAjustes = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MAX = 20000;
  const copia = v => v === undefined ? null : JSON.parse(JSON.stringify(v));

  function local(storage) {
    return Object.freeze({
      get(key) {
        try { return JSON.parse(storage.getItem('tracker2-demo-' + key)); } catch { return null; }
      },
      async set(key, value) { storage.setItem('tracker2-demo-' + key, JSON.stringify(value)); }
    });
  }

  // Un solo documento: users/{uid}/financeV2/state/settings/main = {json}.
  function firestore(db, uid) {
    const ref = db.doc(`users/${uid}/financeV2/state/settings/main`);
    let cache = {};
    return Object.freeze({
      async load() {
        const snap = await ref.get({ source: 'server' });
        cache = snap.exists ? JSON.parse(snap.data().json) : {};
      },
      get(key) { return copia(cache[key]); },
      async set(key, value) {
        const next = { ...cache, [key]: copia(value) };
        const json = JSON.stringify(next);
        if (json.length > MAX) throw new Error('Hay demasiados ajustes para guardar');
        await ref.set({ json });
        cache = next;
      }
    });
  }

  return Object.freeze({ MAX, local, firestore });
});
