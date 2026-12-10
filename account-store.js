(function(root, factory) {
  // Depende de catalogo.js, que se carga antes en index.html.
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./catalogo.js'));
  else root.RacionalStorage = factory(root.RacionalCatalogo);
})(typeof globalThis !== 'undefined' ? globalThis : this, function(catalogo) {
  'use strict';
  const MAX_RECORDS = 10000, MAX_WRITES = 400, PAGE_SIZE = 500;
  const FIELDS = catalogo.CAMPOS;
  const ID = /^[A-Za-z0-9_-]{8,64}$/;
  const VALUATION_ETFS = catalogo.SIMBOLOS;
  const MONTH = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
  // Valores de mercado mensuales (USD por ETF) copiados de Racional; validación espejo de firestore.rules.
  function validValuation(mes, valores) {
    if (typeof mes !== 'string' || !MONTH.test(mes) || Number(mes.slice(0,4)) < 2000) return false;
    if (!valores || typeof valores !== 'object' || Array.isArray(valores)) return false;
    const keys = Object.keys(valores);
    return keys.length >= 1 && keys.every(key => VALUATION_ETFS.includes(key) &&
      typeof valores[key] === 'number' && Number.isFinite(valores[key]) && valores[key] >= 0 && valores[key] <= 1e12);
  }
  const clone = value => JSON.parse(JSON.stringify(value));
  const canonical = value => JSON.stringify(value, Object.keys(value).sort());
  class AccountStore {
    constructor({db, storage, uuid, timestamp, validate, projectId, onState = () => {}}) {
      Object.assign(this, {db, storage, uuid, timestamp, validate, projectId, onState});
      this.epoch = 0; this.seq = 0; this.queue = Promise.resolve();
      this.uid = null; this.records = []; this.base = []; this.ready = false;
      this.loaded = false; this.dirty = false; this.revision = 0; this.backupFailed = false;
      this.unsynced = false;
      // Valores de mercado mensuales: mismo dueño (uid/epoch) y mismo aviso (onState) que los movimientos.
      this.valuations = []; this.valuationsError = false; this.valuationsLoaded = false; this.valuationsSeq = 0;
      this.lastMessage = ''; this.lastError = false;
    }
    get key() { return 'libro:v2:' + this.projectId + ':' + this.uid + ':backup'; }
    emit(message, error = false) {
      if (this.uid && this.backupFailed && !message.includes('respaldo')) message += ' · Respaldo local no disponible; exporta JSON.';
      this.lastMessage = message; this.lastError = error;
      this.onState({records:this.records, uid:this.uid, ready:this.ready, dirty:this.dirty, message, error,
        unsynced:!!this.uid && this.unsynced, attention:!!this.uid && (error || this.unsynced),
        valuaciones:this.valuations, valuacionesError:this.valuationsError}); }
    // Repite el último estado (para cambios que no traen mensaje propio, como los valores mensuales).
    notify() { this.emit(this.lastMessage, this.lastError); }
    validUser(user) {
      return user && user.trackerAccess === true && user.emailVerified === true && typeof user.uid === 'string' &&
        /^[A-Za-z0-9_-]{1,128}$/.test(user.uid) &&
        user.providerData?.some(provider => provider.providerId === 'google.com');
    }
    setUser(user) {
      if (this.validUser(user) && this.uid === user.uid) return;
      if (this.uid && this.dirty) this.backup(this.records);
      this.epoch++; this.seq++;
      if (this.unsubscribe) this.unsubscribe();
      this.unsubscribe = null; this.uid = null; this.meta = null;
      this.records = []; this.base = []; this.ready = false;
      this.loaded = false; this.dirty = false; this.revision = 0; this.backupFailed = false;
      this.unsynced = false; this.queue = Promise.resolve(); this.ownRevision = 0;
      this.valuations = []; this.valuationsError = false; this.valuationsLoaded = false; this.valuationsSeq++;
      this.emit('Inicia sesión con Google para ver tu portafolio');
      if (!this.validUser(user)) return;
      this.uid = user.uid;
      this.meta = this.db.doc('users/' + this.uid + '/portfolios/main');
      this.movements = this.meta.collection('movements');
      const epoch = this.epoch;
      this.emit('Cargando tu portafolio…');
      this.unsubscribe = this.meta.onSnapshot({includeMetadataChanges:true},
        snapshot => { void this.load(snapshot, epoch); },
        () => {
          if (epoch !== this.epoch) return;
          this.ready = false;
          this.emit('No se pudo acceder a la nube. Tu copia local sigue disponible para exportar.', true);
        });
    }
    revisionOf(snapshot) {
      const data = snapshot.data();
      if (data === undefined) return 0;
      if (!data || Object.keys(data).sort().join(',') !== 'revision,schemaVersion' ||
          data.schemaVersion !== 2 || !Number.isSafeInteger(data.revision) || data.revision < 1) throw Error('invalid-revision');
      return data.revision;
    }
    normalize(list) {
      if (!Array.isArray(list) || list.length > MAX_RECORDS) throw Error('invalid-list');
      let nextOrder = list.reduce((m,r) => Math.max(m, Number.isSafeInteger(r?.orden) ? r.orden : -1), -1) + 1;
      const seen = new Set();
      return list.map(record => {
        if (!this.validate(record)) throw Error('invalid-movement');
        const id = record.id || this.uuid();
        if (!ID.test(id) || seen.has(id)) throw Error('invalid-id');
        seen.add(id);
        const normalized = {...record, id, hora:record.hora || '', clp:record.clp || 0,
          tc:record.tc || 0, etf:record.etf || '', acciones:record.acciones || 0,
          orden:record.orden === undefined ? nextOrder++ : record.orden};
        if (!this.validate(normalized)) throw Error('invalid-movement');
        return normalized;
      });
    }
    encode(record) {
      const data = Object.fromEntries(FIELDS.map(key => [key, record[key]]));
      const [day,month,year] = record.fecha.split('/').map(Number);
      data.fecha = this.timestamp(new Date(Date.UTC(year,month-1,day)));
      return data;
    }
    decode(doc) {
      const data = doc.data();
      if (!data || Object.keys(data).some(key => !FIELDS.includes(key)) ||
          !data.fecha || typeof data.fecha.toDate !== 'function') throw Error('invalid-data');
      const date = data.fecha.toDate();
      if (!Number.isFinite(date.getTime()) || date.getUTCHours() || date.getUTCMinutes() || date.getUTCSeconds() || date.getUTCMilliseconds()) throw Error('invalid-date');
      const fecha = [String(date.getUTCDate()).padStart(2,'0'),String(date.getUTCMonth()+1).padStart(2,'0'),date.getUTCFullYear()].join('/');
      const record = {...data,fecha,id:doc.id};
      if (!this.validate(record) || !ID.test(record.id)) throw Error('invalid-data');
      return record;
    }
    async load(snapshot, epoch = this.epoch, attempt = 0, force = false) {
      if (epoch !== this.epoch || snapshot.metadata?.hasPendingWrites || snapshot.metadata?.fromCache || this.dirty) return;
      // Tras un guardado propio ya se hizo una relectura forzada; el aviso del listener con esa misma
      // revisión no trae nada nuevo y se omite (antes se releía todo dos veces por guardado).
      if (!force && this.ready && this.loaded && this.ownRevision && snapshot.data()?.revision === this.ownRevision) return;
      const seq = ++this.seq;
      const meta = this.meta, movements = this.movements;
      let phase = 'metadatos';
      try {
        const revision = this.revisionOf(snapshot);
        phase = 'consulta';
        // Small queries avoid a single oversized listen target. A final sentinel
        // read detects overflow; never expose a silently truncated portfolio.
        const docs = [];
        let cursor = null;
        while (docs.length <= MAX_RECORDS) {
          const pageSize = Math.min(PAGE_SIZE, MAX_RECORDS + 1 - docs.length);
          let pageQuery = movements.limit(pageSize);
          if (cursor) pageQuery = pageQuery.startAfter(cursor);
          const page = await pageQuery.get({source:'server'});
          if (epoch !== this.epoch || seq !== this.seq || this.dirty) return;
          docs.push(...page.docs);
          if (docs.length > MAX_RECORDS) throw Error('invalid-list');
          if (page.docs.length < pageSize) break;
          cursor = page.docs[page.docs.length - 1];
        }
        if (epoch !== this.epoch || seq !== this.seq || this.dirty) return;
        phase = 'revisión';
        const check = await meta.get({source:'server'});
        if (epoch !== this.epoch || seq !== this.seq || this.dirty) return;
        if (this.revisionOf(check) !== revision) {
          if (attempt >= 2) throw Error('busy');
          return this.load(check, epoch, attempt + 1, true);
        }
        phase = 'validación';
        const list = docs.map(doc => this.decode(doc));
        if (list.length > MAX_RECORDS || (!revision && list.length)) throw Error('invalid-data');
        list.sort((a,b) => a.orden - b.orden || a.id.localeCompare(b.id));
        this.records = this.normalize(list); this.base = clone(this.records);
        this.revision = revision; this.ready = true; this.loaded = true; this.unsynced = false;
        phase = 'pantalla';
        this.emit('✔ Sincronizado');
        // Primera carga correcta de la sesión (o reintento tras un error): trae también los valores mensuales.
        if (!this.valuationsLoaded) void this.loadValuations();
      } catch(error) {
        if (epoch !== this.epoch || seq !== this.seq) return;
        this.ready = false;
        const known = ['permission-denied','unauthenticated','unavailable','deadline-exceeded','resource-exhausted','failed-precondition','invalid-argument','appCheck/initial-throttle','appCheck/throttled'];
        const internal = ['invalid-revision','invalid-data','invalid-date','invalid-list','invalid-movement','invalid-id','busy'];
        const code = known.includes(error?.code) ? error.code : internal.includes(error?.message) ? error.message : ['TypeError','ReferenceError'].includes(error?.name) ? error.name : 'sin-código';
        this.emit('No se pudo verificar la nube (' + phase + ': ' + code + '). Conserva y exporta tu copia local.', true);
      }
    }
    backup(list) {
      if (!this.uid) return false;
      try {
        const previous = this.storage.getItem(this.key);
        if (previous) this.storage.setItem(this.key + ':previous', previous);
        this.storage.setItem(this.key, JSON.stringify({version:2,uid:this.uid,records:list}));
        this.backupFailed = false;
        return true;
      } catch(error) { this.backupFailed = true; return false; }
    }
    restore(previous = false) {
      if (!this.uid) throw Error('signed-out');
      const data = JSON.parse(this.storage.getItem(this.key + (previous ? ':previous' : '')));
      if (!data || data.version !== 2 || data.uid !== this.uid) throw Error('invalid-backup');
      this.records = this.normalize(data.records); this.dirty = true; this.unsynced = true;
      this.emit('Respaldo recuperado localmente. Exporta JSON para conservarlo.');
    }
    hasBackup(list) {
      try {
        const data = JSON.parse(this.storage.getItem(this.key));
        return !!data && data.uid === this.uid && JSON.stringify(data.records) === JSON.stringify(list);
      } catch(error) { return false; }
    }
    // Descarta la vista local y vuelve a leer la nube. Los cambios locales quedan antes en el respaldo.
    async resync() {
      const epoch = this.epoch;
      if (!this.uid) return false;
      await this.queue;
      if (epoch !== this.epoch || !this.uid) return false;
      const local = this.records, wasDirty = this.dirty;
      if (wasDirty && !this.hasBackup(local) && !this.backup(local)) {
        this.emit('No se pudo guardar el respaldo local; exporta JSON antes de recargar desde la nube.', true);
        return false;
      }
      this.dirty = false; this.ready = false;
      try { await this.load(await this.meta.get({source:'server'}), epoch, 0, true); } catch(error) { this.ready = false; }
      if (epoch !== this.epoch) return false;
      if (!this.ready) {
        this.records = local; this.dirty = wasDirty;
        this.emit('No se pudo recargar desde la nube. Tu copia local sigue disponible para exportar.', true);
        return false;
      }
      return true;
    }
    // Reemplaza la nube por la copia local, calculando los cambios contra la versión vigente de la nube.
    async pushLocal() {
      const epoch = this.epoch;
      if (!this.uid) return false;
      await this.queue;
      if (epoch !== this.epoch || !this.uid) return false;
      const local = clone(this.records);
      if (!await this.resync() || epoch !== this.epoch) return false;
      return this.save(local);
    }
    signature(list) { return JSON.stringify(list.map(record => canonical(record))); }
    save(list) {
      const epoch = this.epoch, uid = this.uid;
      if (!uid) return Promise.resolve(false);
      let payload;
      try { payload = this.normalize(list); } catch(error) {
        this.emit('Movimiento inválido; no se guardó ningún cambio.', true);
        return Promise.resolve(false);
      }
      this.records = clone(payload); this.dirty = true;
      const backupOK = this.backup(payload);
      this.emit('Guardando…');
      const job = async () => {
        if (epoch !== this.epoch || uid !== this.uid) return false;
        if (!this.ready) {
          this.unsynced = true;
          this.emit('Nube no disponible. Exporta tus cambios locales antes de recargar.', true);
          return false;
        }
        const meta = this.meta, movements = this.movements, expectedRevision = this.revision;
        const old = new Map(this.base.map(record => [record.id, record]));
        const next = new Map(payload.map(record => [record.id, record]));
        const changed = payload.filter(record => !old.has(record.id) || canonical(old.get(record.id)) !== canonical(record));
        const removed = this.base.filter(record => !next.has(record.id));
        if (changed.length + removed.length > MAX_WRITES) {
          this.unsynced = true;
          this.emit('Esta operación supera 400 cambios. No se guardó parcialmente; exporta JSON; se necesita una migración por lotes.', true);
          return false;
        }
        if (!changed.length && !removed.length) {
          this.dirty = this.signature(this.records) !== this.signature(payload);
          if (!this.dirty) this.unsynced = false;
          this.emit(backupOK ? '✔ Sin cambios pendientes' : 'Respaldo local no disponible; exporta JSON.', !backupOK);
          return true;
        }
        try {
          await this.db.runTransaction(async tx => {
            const current = await tx.get(meta);
            if (epoch !== this.epoch || this.revisionOf(current) !== expectedRevision) throw Error('conflict');
            // Todas las lecturas preceden a las escrituras. Protege también cambios administrativos sin revisión.
            for (const record of [...changed,...removed]) {
              const doc = await tx.get(movements.doc(record.id));
              const expected = old.get(record.id);
              if (expected ? (!doc.exists || canonical(this.decode(doc)) !== canonical(expected)) : doc.exists) throw Error('conflict');
            }
            if (epoch !== this.epoch) throw Error('session-changed');
            tx.set(meta, {schemaVersion:2, revision:expectedRevision + 1});
            for (const record of changed) tx.set(movements.doc(record.id), this.encode(record));
            for (const record of removed) tx.delete(movements.doc(record.id));
          });
          if (epoch !== this.epoch) return false;
          this.revision = this.ownRevision = expectedRevision + 1; this.base = clone(payload);
          this.dirty = this.signature(this.records) !== this.signature(payload);
          if (!this.dirty) this.unsynced = false;
          this.emit(backupOK ? '✔ Guardado' : '✔ Nube guardada; respaldo local no disponible', !backupOK);
          if (!this.dirty) {
            // Única relectura de verificación; el aviso del listener con la misma revisión se omite.
            try { await this.load(await meta.get({source:'server'}), epoch, 0, true); } catch(error) { /* El guardado ya fue confirmado. */ }
          }
          return true;
        } catch(error) {
          if (epoch !== this.epoch) return false;
          this.ready = false; this.unsynced = true;
          this.emit('Conflicto o error de nube. Exporta tus cambios antes de recargar.', true);
          return false;
        }
      };
      this.queue = this.queue.then(job, job);
      return this.queue;
    }
    valuationsRef() {
      if (!this.uid || !this.meta) throw Error('sin-sesion');
      return this.meta.collection('valuaciones');
    }
    // Lee los valores mensuales y avisa por onState. Solo la lectura más reciente de la sesión vigente
    // se aplica: una anterior que termina después (o de otra cuenta) se descarta.
    async loadValuations() {
      if (!this.uid || !this.meta) return null;
      const epoch = this.epoch, seq = ++this.valuationsSeq;
      this.valuationsLoaded = true;
      let list = null;
      try {
        const snapshot = await this.valuationsRef().get();
        if (epoch !== this.epoch || seq !== this.valuationsSeq) return null;
        list = [];
        for (const doc of snapshot.docs) {
          const data = doc.data() || {}, date = data.fecha && typeof data.fecha.toDate === 'function' ? data.fecha.toDate() : null;
          if (!date || !Number.isFinite(date.getTime()) || !validValuation(doc.id, data.valores)) continue;
          list.push({mes:doc.id, fecha:date.toISOString().slice(0,10), valores:{...data.valores}});
        }
        list.sort((a,b) => a.mes.localeCompare(b.mes));
      } catch(error) {
        if (epoch !== this.epoch || seq !== this.valuationsSeq) return null;
      }
      // Ante un error se conservan los valores anteriores y se reintenta en la próxima carga de movimientos.
      if (list) { this.valuations = list; this.valuationsError = false; }
      else { this.valuationsError = true; this.valuationsLoaded = false; }
      this.notify();
      return list;
    }
    // Guardar o borrar un mes no toca los movimientos ni la revisión. Tras escribir, relee y avisa.
    // Devuelve false si la sesión cambió entremedio; lanza el error si la escritura falla.
    async saveValuation(mes, valores, fecha = new Date()) {
      if (!validValuation(mes, valores)) throw Error('invalid-valuation');
      const epoch = this.epoch;
      const day = new Date(Date.UTC(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()));
      await this.valuationsRef().doc(mes).set({fecha:this.timestamp(day), valores:{...valores}});
      if (epoch !== this.epoch) return false;
      await this.loadValuations();
      return true;
    }
    async deleteValuation(mes) {
      if (typeof mes !== 'string' || !MONTH.test(mes)) throw Error('invalid-valuation');
      const epoch = this.epoch;
      await this.valuationsRef().doc(mes).delete();
      if (epoch !== this.epoch) return false;
      await this.loadValuations();
      return true;
    }
  }
  return {AccountStore, MAX_RECORDS, MAX_WRITES, VALUATION_ETFS, validValuation};
});
