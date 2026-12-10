'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loadApp,fixture,user,settle} = require('./helpers.cjs');

test('no inicia Firebase ni accede a nube si falta configurar App Check',async()=>{
  const app=await loadApp([], {config:{appCheckSiteKey:'',requireAppCheck:true}});
  assert.equal(app.calls.init,0);assert.equal(app.store,null);
  assert.equal(app.element('signin-btn').disabled,true);
});
test('sin sesión no carga datos ni permite guardados o recuperar respaldos heredados',async()=>{
  const app=await loadApp([], {user:null,storage:{libro_records_backup:JSON.stringify([fixture()])}});
  assert.equal(app.store.uid,null);assert.equal(app.run('records.length'),0);
  assert.equal(await app.run('save()'),false);
  app.run('recuperarRespaldo()');
  assert.equal(app.run('records.length'),0);assert.equal(app.mockWrites.length,0);
});
test('sesión Google activa App Check y separa rutas por UID sin ruta heredada',async()=>{
  const app=await loadApp([fixture()]);
  assert.equal(app.calls.appcheck,1);
  assert.equal(app.store.uid,'user-a');assert.equal(app.store.loaded,true);
  assert.ok(app.store.meta.path.startsWith('users/user-a/'));
  assert.ok([...app.db.listeners.keys()].every(path=>!path.startsWith('libro/')));
});
test('inicio con Google selecciona cuenta y utiliza persistencia de sesión',async()=>{
  const app=await loadApp([], {user:null});
  await app.run('iniciarSesion()');
  assert.ok(app.calls.persistence.every(value=>value==='session'));
  assert.equal(app.calls.popup,1);assert.equal(app.calls.provider.prompt,'select_account');
});
test('error de popup no muestra datos ni deshabilita permanentemente el acceso',async()=>{
  const app=await loadApp([], {user:null,popupFail:true});
  await app.run('iniciarSesion()');
  assert.equal(app.run('records.length'),0);assert.equal(app.element('signin-btn').disabled,false);
});
test('cambio de cuenta borra movimientos, formularios y filtros privados',async()=>{
  const app=await loadApp([fixture()]);
  app.element('f-desc').value='dato de A';app.element('meta-inp').value='999';
  app.db.seed('user-b',[fixture({monto:200})],1);
  await app.changeUser(user('user-b'));
  assert.equal(app.run('records[0].monto'),200);
  assert.equal(app.element('f-desc').value,'');assert.equal(app.element('meta-inp').value,'');
  assert.equal(app.db.listeners.size,1);
});
test('proveedores inválidos y correo no verificado no obtienen listener',async()=>{
  for(const invalid of [{...user('user-a'),emailVerified:false},{...user('user-a'),providerData:[{providerId:'password'}]}]) {
    const app=await loadApp([],{user:invalid});
    assert.equal(app.store.uid,null);assert.equal(app.db.listeners.size,0);
  }
});
test('respuesta de lectura pendiente de cuenta anterior no aparece en la nueva sesión',async()=>{
  let resolve;const pending=new Promise(r=>{resolve=r;});
  const options={queryDeferred:pending};
  const app=await loadApp([fixture()],options);
  assert.equal(app.store.loaded,false);
  await app.changeUser(null);
  resolve();await settle();
  assert.equal(app.run('records.length'),0);assert.equal(app.store.uid,null);
});
test('serializa guardados y mantiene identificadores estables',async()=>{
  const app=await loadApp([fixture()]);
  app.context.secondRecord=fixture({monto:20});
  app.context.thirdRecord=fixture({monto:30});
  app.run('records.push(secondRecord); first=save(); records.push(thirdRecord); second=save()');
  assert.equal(await app.context.first,true);assert.equal(await app.context.second,true);
  assert.deepEqual(app.db.savedStates,[2,3]);
  assert.equal(new Set(app.run('records.map(r=>r.id)')).size,3);
});
test('cambio remoto concurrente rechaza el guardado sin pérdida del borrador local',async()=>{
  const app=await loadApp([fixture()]);
  app.context.draft=fixture({monto:20});
  app.run('records.push(draft)');
  // Cambia el servidor sin entregar el listener: la transacción debe detectarlo.
  app.db.seed('user-a',[fixture({monto:999})]);
  assert.equal(await app.run('save()'),false);
  assert.equal(app.mockWrites.length,0);assert.equal(app.run('records.length'),2);
  app.db.emit('user-a');await settle();
  assert.equal(app.run('records.length'),2);
});
test('también detecta cambio administrativo de un movimiento sin avanzar revisión',async()=>{
  const app=await loadApp([fixture()]);
  const path=app.store.movements.doc(app.run('records[0].id')).path;
  app.db.data.get(path).monto=999;
  app.run('records[0].monto=200');
  assert.equal(await app.run('save()'),false);assert.equal(app.mockWrites.length,0);
});
test('eliminación es atómica con metadatos y no borra otros movimientos',async()=>{
  const app=await loadApp([fixture(),fixture({monto:200})]);
  app.run('eliminar(0)');
  assert.equal(await app.run('colaGuardado'),true);
  assert.equal(app.run('records.length'),1);assert.equal(app.run('records[0].monto'),200);
  assert.ok(app.mockWrites.some(op=>op.delete));
});
test('actualización de un movimiento mantiene ID y orden originales',async()=>{
  const app=await loadApp([fixture()]);
  const id=app.run('records[0].id'),order=app.run('records[0].orden');
  app.run('openEdit(0)');
  app.element('m-desc').value='editado';app.element('m-fecha').value='2026-01-01';
  app.element('m-monto').value='150';app.run('saveEdit()');
  assert.equal(await app.run('colaGuardado'),true);
  assert.equal(app.run('records[0].id'),id);assert.equal(app.run('records[0].orden'),order);
});
test('edición abierta no sobrescribe un movimiento que cambió desde otra sesión',async()=>{
  const app=await loadApp([fixture()]);
  app.run('openEdit(0)');
  await app.snapshot([fixture({monto:999})]);
  app.run('saveEdit()');
  assert.equal(app.mockWrites.length,0);
  assert.ok(app.alerts.some(msg=>msg.includes('cambió')));
});
test('fallo de almacenamiento local permite guardado remoto e informa ausencia de respaldo',async()=>{
  const app=await loadApp([fixture()],{storageFails:true});
  app.run('records[0].monto=120');
  assert.equal(await app.run('save()'),true);
  assert.equal(app.store.dirty,false);
  // El estado posterior puede mostrar sincronizado; el error de respaldo no debe ocultarse.
  assert.match(app.element('store-status').textContent,/respaldo local no disponible/i);
});
test('respaldo corrupto o de otra cuenta no sustituye la vista',async()=>{
  const app=await loadApp([fixture()]);
  app.storage.set(app.store.key,JSON.stringify({version:2,uid:'user-b',records:[fixture({monto:999})]}));
  app.run('recuperarRespaldo()');
  assert.equal(app.run('records[0].monto'),100);assert.equal(app.mockWrites.length,0);
  app.storage.set(app.store.key,'invalid json');app.run('recuperarRespaldo()');
  assert.equal(app.run('records[0].monto'),100);
});
test('recuperación local validada no escribe nube ni se pisa con snapshots',async()=>{
  const app=await loadApp([fixture()]);
  app.storage.set(app.store.key,JSON.stringify({version:2,uid:'user-a',records:[fixture({monto:44})]}));
  app.run('recuperarRespaldo()');await app.snapshot([fixture({monto:999})]);
  assert.equal(app.run('records[0].monto'),44);assert.equal(app.mockWrites.length,0);
});
test('cada cuenta conserva su respaldo y nunca recupera el de la otra',async()=>{
  const app=await loadApp([fixture()]);
  app.run('records[0].monto=120');await app.run('save()');
  const key=app.store.key;
  await app.changeUser(user('user-b'));
  assert.notEqual(app.store.key,key);app.run('recuperarRespaldo()');
  assert.equal(app.run('records.length'),0);
  assert.equal(JSON.parse(app.storage.get(key)).uid,'user-a');
});
test('respaldo anterior conserva la versión previa y se recupera sin escritura',async()=>{
  const app=await loadApp([fixture()]);
  app.run('records[0].monto=120');await app.run('save()');
  app.run('records[0].monto=140');await app.run('save()');
  const writes=app.mockWrites.length;
  app.run('recuperarRespaldo(true)');
  assert.equal(app.run('records[0].monto'),120);assert.equal(app.mockWrites.length,writes);
});
test('error de nube durante importación conserva vista importada y respaldo previo',async()=>{
  const app=await loadApp([fixture()],{failWrite:true});
  app.context.upload={contents:JSON.stringify({records:[fixture({monto:44})]})};
  app.run("importarJSON({target:{files:[upload],value:'fake.json'}})");
  await app.run('colaGuardado');
  assert.equal(app.run('records[0].monto'),44);
  assert.equal(JSON.parse(app.storage.get(app.store.key+':previous')).records[0].monto,100);
});
test('importación versionada de otra cuenta se rechaza antes de cambiar vista',async()=>{
  const app=await loadApp([fixture()]);
  app.context.upload={contents:JSON.stringify({version:2,ownerUid:'user-b',records:[fixture({monto:999})]})};
  app.run("importarJSON({target:{files:[upload],value:'fake.json'}})");
  assert.equal(app.run('records[0].monto'),100);assert.equal(app.mockWrites.length,0);
});
test('importación inválida informa campos y conteos sin exponer valores ni escribir',async()=>{
  const app=await loadApp([fixture()]);
  app.context.upload={contents:JSON.stringify({records:[fixture({monto:'private-amount',desc:'',fecha:'private-date'}),fixture({monto:'another-private-amount'})]})};
  app.run("importarJSON({target:{files:[upload],value:'fake.json'}})");await settle();
  const message=app.alerts.at(-1);
  assert.match(message,/monto: 2/);assert.match(message,/desc: 1/);assert.match(message,/fecha \(formato incompatible\): 1/);
  assert.doesNotMatch(message,/private-amount|private-date/);assert.equal(app.mockWrites.length,0);assert.equal(app.run('records.length'),1);
});
test('campos desconocidos no se reflejan como nombres privados en el diagnóstico',async()=>{
  const app=await loadApp([]);
  app.context.upload={contents:JSON.stringify({records:[{...fixture(),'private-field-name':'private-value'}]})};
  app.run("importarJSON({target:{files:[upload],value:'fake.json'}})");await settle();
  assert.match(app.alerts.at(-1),/campos adicionales: 1/);assert.doesNotMatch(app.alerts.at(-1),/private-field-name|private-value/);assert.equal(app.mockWrites.length,0);
});
test('respaldo legado del ajuste automático es compatible y cancelar no modifica datos',async()=>{
  const app=await loadApp([fixture()],{confirm:false});
  app.context.upload={contents:JSON.stringify({records:[{tipo:'rendimiento',monto:-5,desc:'Ajuste automático sintético',fecha:'01/01/2026',clp:0,tc:0,etf:''}]})};
  app.run("importarJSON({target:{files:[upload],value:'fake.json'}})");await settle();
  assert.equal(app.alerts.length,0);assert.equal(app.mockWrites.length,0);assert.equal(app.run('records[0].monto'),100);
});
test('JSON nulo o sin records se rechaza de forma específica y sin guardado',async()=>{
  for(const contents of ['null','[]','{}']){const app=await loadApp([]);app.context.upload={contents};app.run("importarJSON({target:{files:[upload],value:'fake.json'}})");await settle();assert.match(app.alerts.at(-1),/no contiene la lista/);assert.equal(app.mockWrites.length,0);}
});
test('fechas legadas conservan exactamente día mes y año al normalizar formato',async()=>{
  const app=await loadApp([]);
  for(const [input,expected] of [['1/2/2026','01/02/2026'],['01-02-2026','01/02/2026'],['2026-02-01','01/02/2026'],[' 29/2/2024 ','29/02/2024'],['31/12/2200','31/12/2200']]){
    app.context.dateInput=input;assert.equal(app.run('normalizarFechaLegada(dateInput)'),expected);
  }
});
test('normalización nunca inventa fechas vacías imposibles ambiguas ni con zona horaria',async()=>{
  const app=await loadApp([]);
  for(const input of ['',null,undefined,1234,'29/02/2025','31/04/2026','01/13/2026','01/01/1899','01/01/2201','01-02/2026','02.01.2026','2026-02-01T23:00:00-03:00']){
    app.context.dateInput=input;assert.equal(app.run('normalizarFechaLegada(dateInput)'),null);
  }
});
test('cancelar normalización de dos fechas no escribe ni cambia respaldo o vista',async()=>{
  const app=await loadApp([fixture()],{confirm:false});
  const contents=JSON.stringify({records:[fixture({fecha:'1/2/2026'}),fixture({fecha:'2026-02-03'})]});app.context.upload={contents};
  app.run("importarJSON({target:{files:[upload],value:'fake.json'}})");await settle();
  assert.equal(app.alerts.length,0);assert.match(app.calls.confirmations.at(-1),/formato de 2 fecha/);assert.match(app.calls.confirmations.at(-1),/conservando día, mes y año/);
  assert.equal(app.context.upload.contents,contents);assert.equal(app.mockWrites.length,0);assert.equal(app.run('records.length'),1);assert.equal(app.run('records[0].fecha'),'01/01/2026');
});
test('confirmación de respaldo legado válido guarda la fecha canónica sin cambiar el monto',async()=>{
  const app=await loadApp([]);app.context.upload={contents:JSON.stringify({records:[fixture({fecha:'2026-02-03',monto:123})]})};
  app.run("importarJSON({target:{files:[upload],value:'fake.json'}})");await settle();
  assert.equal(app.run('records[0].fecha'),'03/02/2026');assert.equal(app.run('records[0].monto'),123);assert.equal(app.store.dirty,false);assert.equal(app.store.revision,1);
  const saved=[...app.db.data.entries()].find(([key])=>key.includes('/movements/'))[1];assert.equal(saved.fecha.toDate().toISOString(),'2026-02-03T00:00:00.000Z');
});
test('respaldo versionado no convierte formatos fuera de su esquema y no oculta fechas imposibles',async()=>{
  for(const data of [{version:2,ownerUid:'user-a',records:[fixture({fecha:'2026-02-03'})]},{records:[fixture({fecha:'31/02/2026'})]},{records:[fixture({fecha:''})]}]){
    const app=await loadApp([]);app.context.upload={contents:JSON.stringify(data)};app.run("importarJSON({target:{files:[upload],value:'fake.json'}})");await settle();assert.equal(app.mockWrites.length,0);assert.equal(app.calls.confirmations.length,0);assert.match(app.alerts.at(-1),/fecha \(/);
  }
});
test('IDs duplicados, campos extra y montos fuera de límites se rechazan',async()=>{
  const app=await loadApp([fixture()]);
  app.context.invalid=fixture({role:'admin'});
  assert.equal(app.run('validarMovimiento(invalid)'),false);
  app.context.invalid=fixture({monto:1e12+1});
  assert.equal(app.run('validarMovimiento(invalid)'),false);
  app.context.invalid=[fixture({id:'duplicate-01'}),fixture({id:'duplicate-01'})];
  assert.throws(()=>app.run('store.normalize(invalid)'));
});
test('más de 400 cambios no se envían parcialmente',async()=>{
  const app=await loadApp([]);
  app.context.many=Array.from({length:401},(_,orden)=>fixture({orden}));
  app.run('records=many');
  assert.equal(await app.run('save()'),false);
  assert.equal(app.mockWrites.length,0);assert.equal(app.run('records.length'),401);
});
test('beforeunload protege borradores locales y cerrar sesión limpia vista',async()=>{
  const app=await loadApp([fixture()],{failWrite:true});
  app.run('records[0].monto=120');await app.run('save()');
  const event={preventDefault(){this.prevented=true;}};
  app.events.beforeunload(event);assert.equal(event.prevented,true);
  await app.run('cerrarSesion()');await settle();
  assert.equal(app.run('records.length'),0);assert.equal(app.store.uid,null);
});
test('error de nube no se presenta como sincronización exitosa',async()=>{
  const app=await loadApp([fixture()]);
  app.db.listeners.get(app.store.meta.path).error(Error('permission-denied'));
  assert.equal(app.store.ready,false);
  assert.match(app.element('store-status').textContent,/No se pudo/);
});
test('fallo de carga identifica etapa y código sin exponer errores privados',async()=>{
  const app=await loadApp([fixture()]);
  app.store.movements={limit:()=>({get:async()=>{throw Object.assign(Error('private-token-and-record'),{code:'permission-denied'});}})};
  await app.store.load(app.db.snapshot(app.store.meta.path));
  assert.equal(app.store.ready,false);
  assert.match(app.element('store-status').textContent,/consulta: permission-denied/);
  assert.doesNotMatch(app.element('store-status').textContent,/private-token-and-record/);
  assert.equal(app.run('records.length'),1);
});
test('metadatos inválidos se distinguen de fallo de consulta sin revelar contenido',async()=>{
  const app=await loadApp([]);
  app.db.data.set(app.store.meta.path,{schemaVersion:2,revision:'private-content'});
  await app.store.load(app.db.snapshot(app.store.meta.path));
  assert.match(app.element('store-status').textContent,/metadatos: invalid-revision/);
  assert.doesNotMatch(app.element('store-status').textContent,/private-content/);
  assert.equal(app.store.ready,false);
});
test('carga todas las páginas y ninguna consulta supera 500 documentos',async()=>{
  const list=Array.from({length:501},(_,i)=>fixture({id:'paged-'+String(i).padStart(5,'0'),orden:i}));
  const app=await loadApp([]);const original=app.store.movements,limits=[];
  app.db.seed('user-a',list);
  app.store.movements={limit:n=>{limits.push(n);if(n>500)throw Object.assign(Error('server-limit'),{code:'invalid-argument'});return original.limit(n);}};
  await app.store.load(app.db.snapshot(app.store.meta.path));
  assert.equal(app.store.ready,true);assert.equal(app.store.records.length,501);assert.deepEqual(limits,[500,500]);
});
test('portafolio que supera 10000 se rechaza sin mostrar una lista truncada',async()=>{
  const app=await loadApp([fixture()]);
  const list=Array.from({length:10001},(_,i)=>fixture({id:'overflow-'+String(i).padStart(5,'0'),orden:i}));
  app.db.seed('user-a',list);
  await app.store.load(app.db.snapshot(app.store.meta.path));
  assert.equal(app.store.ready,false);assert.equal(app.store.records.length,1);assert.match(app.element('store-status').textContent,/invalid-list/);
});
test('un portafolio de exactamente 10000 se carga completo',async()=>{
  const app=await loadApp([]);
  app.db.seed('user-a',Array.from({length:10000},(_,i)=>fixture({id:'boundary-'+String(i).padStart(5,'0'),orden:i})));
  await app.store.load(app.db.snapshot(app.store.meta.path));
  assert.equal(app.store.ready,true);assert.equal(app.store.records.length,10000);
});
test('datos remotos inválidos se rechazan sin reemplazar una copia válida',async()=>{
  const app=await loadApp([fixture()]);
  const path=app.store.movements.doc(app.run('records[0].id')).path;
  app.db.data.get(path).role='admin';app.db.emit('user-a');await settle();
  assert.equal(app.run('records[0].monto'),100);assert.equal(app.store.ready,false);
});
test('fallo al configurar persistencia no inicia listeners de datos',async()=>{
  const app=await loadApp([],{persistenceFail:true});
  assert.equal(app.store,null);assert.equal(app.db.listeners.size,0);
  assert.equal(app.element('signin-btn').disabled,true);
});
test('error de autenticación limpia también identidad visible y acciones privadas',async()=>{
  const app=await loadApp([fixture()]);
  await app.authError();
  assert.equal(app.element('account-label').textContent,'');
  assert.equal(app.element('private-actions').hidden,true);
  assert.equal(app.run('records.length'),0);
});
test('Google verificado sin permiso administrativo no obtiene listener ni puede guardar',async()=>{
  const denied={...user('user-a'),async getIdTokenResult(){return {claims:{}};}};
  const app=await loadApp([],{user:denied});
  assert.equal(app.store.uid,null);assert.equal(app.db.listeners.size,0);
  assert.equal(await app.run('save()'),false);
});
test('token tardío de una sesión cancelada no vuelve a abrir el portafolio',async()=>{
  let resolve;const pending=new Promise(r=>{resolve=r;});
  const account={...user('user-a'),getIdTokenResult(){return pending;}};
  const app=await loadApp([fixture()],{user:account});
  assert.equal(app.store.uid,null);
  await app.changeUser(null);
  resolve({claims:{trackerAccess:true}});await settle();
  assert.equal(app.store.uid,null);assert.equal(app.run('records.length'),0);
});
const movementsOf=(app,uid='user-a')=>[...app.db.data.entries()].filter(([key])=>key.startsWith('users/'+uid+'/portfolios/main/movements/')).map(([,data])=>data);
async function conflictApp(options){
  const app=await loadApp([fixture()],options);
  app.context.draft=fixture({monto:20,desc:'Borrador sintético'});
  app.run('records.push(draft)');
  app.db.seed('user-a',[fixture({monto:999})]);
  assert.equal(await app.run('save()'),false);
  return app;
}
test('tras un conflicto se muestran las acciones de sincronización',async()=>{
  const app=await conflictApp();
  assert.equal(app.element('sync-actions').hidden,false);assert.equal(app.element('sync-push').hidden,false);
  assert.match(app.element('sync-reload').textContent,/Descartar/);
});
test('sin problemas de nube la barra de sincronización queda oculta',async()=>{
  const app=await loadApp([fixture()]);
  app.run('records[0].monto=120');assert.equal(await app.run('save()'),true);
  assert.equal(app.element('sync-actions').hidden,true);
});
test('descartar y recargar trae la nube y deja el borrador en el respaldo',async()=>{
  const app=await conflictApp();
  assert.equal(await app.run('recargarDesdeNube()'),true);
  assert.equal(app.run('records.length'),1);assert.equal(app.run('records[0].monto'),999);
  assert.equal(app.store.dirty,false);assert.equal(app.store.ready,true);assert.equal(app.element('sync-actions').hidden,true);
  const backup=JSON.parse(app.storage.get(app.store.key));
  assert.equal(backup.records.length,2);assert.ok(backup.records.some(r=>r.desc==='Borrador sintético'));
  assert.equal(app.mockWrites.length,0);
});
test('subir la copia local reemplaza la nube contra su revisión vigente',async()=>{
  const app=await conflictApp();
  assert.equal(await app.run('subirCopiaLocal()'),true);
  const cloud=movementsOf(app);
  assert.equal(cloud.length,2);assert.deepEqual(cloud.map(r=>r.monto).sort((a,b)=>a-b),[20,100]);
  assert.equal(app.store.dirty,false);assert.equal(app.store.revision,3);assert.equal(app.element('sync-actions').hidden,true);
});
test('cancelar las confirmaciones no cambia vista, nube ni respaldo',async()=>{
  const app=await conflictApp({confirm:false});
  const backup=app.storage.get(app.store.key);
  assert.equal(await app.run('subirCopiaLocal()'),false);assert.equal(await app.run('recargarDesdeNube()'),false);
  assert.equal(app.run('records.length'),2);assert.equal(app.mockWrites.length,0);assert.equal(app.storage.get(app.store.key),backup);
  assert.equal(movementsOf(app)[0].monto,999);
});
test('respaldo recuperado se puede subir a la nube de forma explícita',async()=>{
  const app=await loadApp([fixture()]);
  app.storage.set(app.store.key,JSON.stringify({version:2,uid:'user-a',records:[fixture({monto:44})]}));
  app.run('recuperarRespaldo()');
  assert.equal(app.element('sync-push').hidden,false);assert.equal(app.mockWrites.length,0);
  assert.equal(await app.run('subirCopiaLocal()'),true);
  assert.deepEqual(movementsOf(app).map(r=>r.monto),[44]);assert.equal(app.element('sync-actions').hidden,true);
});
test('sin respaldo local posible no descarta los cambios pendientes',async()=>{
  const app=await conflictApp({storageFails:true});
  assert.equal(await app.run('recargarDesdeNube()'),false);
  assert.equal(app.run('records.length'),2);assert.equal(app.store.dirty,true);
  assert.match(app.element('store-status').textContent,/exporta JSON/);
});
test('error de lectura sin cambios locales ofrece solo reintentar',async()=>{
  const app=await loadApp([fixture()]);
  app.db.listeners.get(app.store.meta.path).error(Error('unavailable'));
  assert.equal(app.element('sync-actions').hidden,false);assert.equal(app.element('sync-push').hidden,true);
  assert.equal(app.element('sync-reload').textContent,'Reintentar');
  assert.equal(await app.run('recargarDesdeNube()'),true);
  assert.equal(app.store.ready,true);assert.equal(app.element('sync-actions').hidden,true);
});
test('si la nube sigue fallando al reintentar se conserva la copia local',async()=>{
  const app=await conflictApp();
  app.store.movements={limit:()=>({get:async()=>{throw Object.assign(Error('offline'),{code:'unavailable'});}})};
  assert.equal(await app.run('recargarDesdeNube()'),false);
  assert.equal(app.run('records.length'),2);assert.equal(app.store.dirty,true);assert.equal(app.element('sync-actions').hidden,false);
});
test('cambiar un depósito a compra al editar no conserva CLP ni TC ocultos',async()=>{
  const app=await loadApp([fixture({clp:25000,tc:950,monto:26.32})]);
  app.run('openEdit(0)');
  app.element('m-tipo').value='compra';app.element('m-etf').value='VOO';app.element('m-fecha').value='2026-01-01';
  app.run('saveEdit()');
  assert.equal(await app.run('colaGuardado'),true);
  assert.equal(app.run('records[0].tipo'),'compra');assert.equal(app.run('records[0].clp'),0);assert.equal(app.run('records[0].tc'),0);
  assert.equal(app.run('records[0].etf'),'VOO');
});
test('editar un depósito conserva su CLP y TC',async()=>{
  const app=await loadApp([fixture({clp:25000,tc:950,monto:26.32})]);
  app.run('openEdit(0)');app.element('m-fecha').value='2026-01-01';
  app.run('saveEdit()');
  assert.equal(await app.run('colaGuardado'),true);
  assert.equal(app.run('records[0].clp'),25000);assert.equal(app.run('records[0].tc'),950);
});
test('editar con monto negativo guarda el valor absoluto, salvo en rendimiento',async()=>{
  const app=await loadApp([fixture({monto:100}),fixture({tipo:'rendimiento',monto:5,desc:'Ajuste sintético',fecha:'02/01/2026'})]);
  app.run('openEdit(0)');app.element('m-monto').value='-120';app.run('saveEdit()');
  assert.equal(await app.run('colaGuardado'),true);
  assert.equal(app.run('records[0].monto'),120);
  app.run('openEdit(1)');app.element('m-monto').value='-7';app.run('saveEdit()');
  assert.equal(await app.run('colaGuardado'),true);
  assert.equal(app.run('records[1].monto'),-7);
  app.run('openEdit(0)');app.element('m-monto').value='';app.run('saveEdit()');
  assert.match(app.alerts.at(-1),/monto válido/);assert.equal(app.run('records[0].monto'),120);
});
test('la confirmación de borrado describe el movimiento y cancelar no borra',async()=>{
  const app=await loadApp([fixture({desc:'Depósito de prueba',monto:26.5})],{confirm:false});
  app.run('eliminar(0)');
  const msg=app.calls.confirmations.at(-1);
  assert.match(msg,/01\/01\/2026/);assert.match(msg,/Depósito/);assert.match(msg,/\$26\.50/);assert.match(msg,/Depósito de prueba/);
  assert.equal(app.run('records.length'),1);assert.equal(app.mockWrites.length,0);
});
test('Excel incluye hora, activo y acciones',async()=>{
  const app=await loadApp([fixture({tipo:'compra',etf:'VOO',acciones:0.05,monto:26,hora:'10:30',desc:'Compra VOO'})]);
  const sheets=[];
  app.context.window.XLSX={utils:{book_new:()=>({}),aoa_to_sheet:rows=>{sheets.push(rows);return rows;},book_append_sheet(){}},writeFile(){}};
  await app.run('exportarExcel()');
  const [header,row]=sheets[0];
  assert.deepEqual(JSON.parse(JSON.stringify(header)),['Fecha','Hora','Tipo','Nota','Activo','Monto (USD)','Acciones','CLP','TC']);
  assert.deepEqual(JSON.parse(JSON.stringify(row)),['01/01/2026','10:30','Compra','Compra VOO','VOO',26,0.05,'','']);
});
test('Excel agrega una hoja con los valores mensuales y su ganancia real',async()=>{
  const app=await loadApp([fixture({monto:1000}),fixture({monto:500,fecha:'27/11/2026'})]);
  app.run("valuaciones=[{mes:'2026-11',fecha:'2026-11-20',valores:{VOO:1000,VXUS:100.5,VWO:0,XLE:0,GLDM:0,VNQ:0}}]");
  const hojas=[];
  app.context.window.XLSX={utils:{book_new:()=>({}),aoa_to_sheet:rows=>rows,book_append_sheet(wb,rows,nombre){hojas.push([nombre,rows]);}},writeFile(){}};
  await app.run('exportarExcel()');
  assert.deepEqual(hojas.map(h=>h[0]),['Movimientos','Valores mensuales']);
  const [header,fila]=JSON.parse(JSON.stringify(hojas[1][1]));
  assert.deepEqual(header,['Mes','Guardado','VOO','VXUS','VWO','XLE','GLDM','VNQ','Total (USD)','Capital neto (USD)','Ganancia (USD)']);
  // El depósito del 27/11 es posterior a los valores (20/11): no se resta.
  assert.deepEqual(fila,['2026-11','2026-11-20',1000,100.5,0,0,0,0,1100.5,1000,100.5]);
  // Sin valores guardados no se agrega la hoja.
  hojas.length=0;app.run('valuaciones=[]');await app.run('exportarExcel()');
  assert.deepEqual(hojas.map(h=>h[0]),['Movimientos']);
});
test('SheetJS no se carga al abrir: se descarga con SRI recién al exportar Excel',async()=>{
  const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','index.html'),'utf8');
  assert.doesNotMatch(html,/<script src="[^"]*xlsx/);
  const app=await loadApp([fixture()]);
  const scripts=[];let writes=0;
  app.context.document.head={appendChild(s){scripts.push(s);app.context.window.XLSX={utils:{book_new:()=>({}),aoa_to_sheet:r=>r,book_append_sheet(){}},writeFile(){writes++;}};s.onload();}};
  await app.run('exportarExcel()');
  await app.run('exportarExcel()');
  assert.equal(scripts.length,1);
  assert.equal(scripts[0].src,'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
  assert.match(scripts[0].integrity,/^sha512-/);
  assert.equal(scripts[0].crossOrigin,'anonymous');
  assert.equal(writes,2);
});
test('si SheetJS no carga, avisa y permite reintentar',async()=>{
  const app=await loadApp([fixture()]);
  let intentos=0;
  app.context.document.head={appendChild(s){intentos++;s.onerror();}};
  await app.run('exportarExcel()');
  assert.match(app.element('store-status').textContent,/No se pudo cargar el exportador de Excel/);
  await app.run('exportarExcel()');
  assert.equal(intentos,2);
});
test('la meta se guarda por cuenta y vuelve al iniciar sesión otra vez',async()=>{
  const app=await loadApp([fixture()]);
  app.element('meta-inp').value='5000';app.run('guardarMeta()');
  await app.changeUser(user('user-b'));
  assert.equal(app.element('meta-inp').value,'');
  await app.changeUser(user('user-a'));
  assert.equal(app.element('meta-inp').value,'5000');
  app.element('meta-inp').value='';app.run('guardarMeta()');
  await app.changeUser(user('user-b'));await app.changeUser(user('user-a'));
  assert.equal(app.element('meta-inp').value,'');
  // Una meta inválida no se guarda.
  app.element('meta-inp').value='-10';app.run('guardarMeta()');
  assert.equal([...app.storage.keys()].some(k=>k.endsWith(':meta')),false);
});
test('escribir la meta actualiza la barra sin redibujar los gráficos',async()=>{
  const app=await loadApp([fixture({monto:1000})]);
  let charts=0;app.context.Chart=class{constructor(){charts++;}destroy(){}};
  app.element('meta-inp').value='4000';app.run('guardarMeta()');
  assert.equal(charts,0);
  assert.equal(app.element('prog-pct').textContent,'25%');
  assert.equal(app.element('prog-wrap').style.display,'block');
});
test('guardar relee los movimientos una sola vez y queda sincronizado con la nube',async()=>{
  const app=await loadApp([fixture()]);
  app.db.queries=0;
  app.run('records[0].monto=150');
  assert.equal(await app.run('save()'),true);
  await settle();
  assert.equal(app.db.queries,1);
  assert.equal(app.store.ready,true);assert.equal(app.store.dirty,false);
  assert.equal(app.store.revision,2);
  assert.equal(app.run('records[0].monto'),150);
  assert.match(app.element('store-status').textContent,/Sincronizado/);
  // Aviso tardío del listener con la misma revisión propia: no relee.
  app.db.emit('user-a');await settle();
  assert.equal(app.db.queries,1);
  // Cambio desde otro dispositivo (revisión nueva): sí relee y muestra el dato remoto.
  await app.snapshot([fixture({monto:175})]);
  assert.equal(app.db.queries,2);
  assert.equal(app.run('records[0].monto'),175);
});
test('Enter con el foco en Cancelar no guarda la edición; en un campo sí',async()=>{
  const app=await loadApp([fixture({desc:'Depósito original'})]);
  app.run('openEdit(0)');app.element('m-desc').value='Cambio no deseado';
  app.element('overlay').classList.contains=c=>c==='on';
  app.context.document.activeElement={id:'',tagName:'BUTTON'};
  app.run('teclaGlobal({key:"Enter"})');
  assert.equal(app.run('records[0].desc'),'Depósito original');
  assert.equal(app.run('editIdx'),0,'el modal sigue abierto para que el botón haga lo suyo');
  app.context.document.activeElement={id:'m-desc',tagName:'INPUT'};
  app.run('teclaGlobal({key:"Enter"})');
  assert.equal(await app.run('colaGuardado'),true);
  assert.equal(app.run('records[0].desc'),'Cambio no deseado');
});
test('tras agregar una compra la nota automática queda lista para la siguiente',async()=>{
  const app=await loadApp([fixture()]);
  app.element('f-tipo').value='compra';app.element('f-etf').value='VXUS';app.run('toggleClpFields()');
  assert.equal(app.element('f-desc').value,'Compra VXUS');
  app.element('f-monto').value='25';app.run('agregar()');
  assert.equal(app.run('records.at(-1).desc'),'Compra VXUS');
  assert.equal(app.element('f-desc').value,'Compra VXUS');
  assert.equal(app.element('f-monto').value,'');
  // En un depósito la nota sigue quedando vacía para escribir la siguiente.
  app.element('f-tipo').value='aporte';app.run('toggleClpFields()');
  app.element('f-desc').value='Depósito sintético';app.element('f-monto').value='10';app.run('agregar()');
  assert.equal(app.element('f-desc').value,'');
});
test('agregar o editar con fecha futura pide confirmación y cancelar no guarda',async()=>{
  const app=await loadApp([fixture()],{confirm:false});
  const futura=(()=>{const d=new Date();d.setFullYear(d.getFullYear()+1);return d.toISOString().slice(0,10);})();
  app.element('f-tipo').value='aporte';app.element('f-desc').value='Depósito sintético';app.element('f-monto').value='10';
  app.element('f-fecha').value=futura;app.run('agregar()');
  assert.match(app.calls.confirmations.at(-1),/posterior a hoy/);
  assert.equal(app.run('records.length'),1);
  // Hoy no pregunta.
  const antes=app.calls.confirmations.length;
  app.element('f-fecha').value='';app.element('f-desc').value='Depósito de hoy';app.element('f-monto').value='10';app.run('agregar()');
  assert.equal(app.calls.confirmations.length,antes);
  assert.equal(app.run('records.length'),2);
  // Editar cambiando a fecha futura también pregunta; editar sin tocar la fecha no.
  app.run('openEdit(0)');app.element('m-fecha').value=futura;app.run('saveEdit()');
  assert.match(app.calls.confirmations.at(-1),/posterior a hoy/);
  assert.equal(app.run('records[0].fecha'),'01/01/2026');
});
