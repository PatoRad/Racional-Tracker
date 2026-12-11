/* Importación grande y ajustes con las reglas candidatas, solo en el emulador local. */
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {initializeTestEnvironment,assertFails}=require('@firebase/rules-unit-testing');
const Core=require('../finance-core');
const Clasificar=require('../clasificar');
const Cartola=require('../cartola-santander');
const Ajustes=require('../finance-ajustes');
const {createFirestoreRepository}=require('../finance-firestore');
if(!/^(localhost|127\.0\.0\.1):8089$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')||process.env.GCLOUD_PROJECT!=='demo-tracker2')throw Error('La prueba exige demo-tracker2 en localhost:8089');
const user={uid:'import-owner',emailVerified:true,trackerAccess:true,providerId:'google.com'};
const claims={email_verified:true,trackerAccess:true,firebase:{sign_in_provider:'google.com'}};
let env;
before(async()=>{env=await initializeTestEnvironment({projectId:'demo-tracker2',firestore:{host:'127.0.0.1',port:8089,rules:fs.readFileSync(path.join(__dirname,'../firestore.production-candidate.rules'),'utf8')}});await env.clearFirestore()});
after(async()=>env?.cleanup());
const db=(uid=user.uid)=>env.authenticatedContext(uid,claims).firestore();

test('importa 230 movimientos con traspasos en dos tandas y los vuelve a leer',async()=>{
 const repo=createFirestoreRepository({db:db(),core:Core,user});
 await repo.read();
 const movimientos=Array.from({length:230},(_,i)=>({date:'2026-12-02',description:i%10?'Compra Nacional MD TIENDA FICTICIA':'Traspaso a Cuenta de Otro Banco',direction:'out',amount:100,externalId:'sintetico|'+i}));
 let accounts=[{id:'santander',name:'Santander',type:'checking',currency:'CLP',openingBalance:100000}],n=0;
 const nuevos=Cartola.toTransactions({movimientos},'santander',[],()=>'imp-'+(++n)).map(t=>{
  const e=Clasificar.sugerir(t,accounts,[]);
  if(!e.destino)return Clasificar.aplicar(t,'santander',e);
  const c=Clasificar.asegurarCuenta(Core,accounts,[],e.destino);accounts=c.accounts;
  return Clasificar.aplicar(t,'santander',e,c.id);
 });
 let state={revision:0,transactions:[]};
 for(let i=0;i<nuevos.length;i+=200)state=await repo.commit({accounts,transactions:state.transactions.concat(nuevos.slice(i,i+200))},state.revision);
 const leido=await createFirestoreRepository({db:db(),core:Core,user}).read();
 assert.equal(leido.transactions.length,230);
 assert.equal(Cartola.toTransactions({movimientos},'santander',leido.transactions,()=>'x').length,0);
});

test('los ajustes se guardan en la cuenta propia y nadie más puede leerlos',async()=>{
 const a=Ajustes.firestore(db(),user.uid);await a.load();
 await a.set('presupuesto',{diaPago:1,tope:1000,meta:0,fondo:0});
 const b=Ajustes.firestore(db(),user.uid);await b.load();
 assert.equal(b.get('presupuesto').tope,1000);
 await assertFails(db('intruso').doc(`users/${user.uid}/financeV2/state/settings/main`).get());
 await assertFails(db().doc(`users/${user.uid}/financeV2/state/settings/main`).set({json:'x',extra:1}));
});

test('restaura un respaldo grande en tandas y ajusta un saldo con las reglas publicadas',async()=>{
 const repo=createFirestoreRepository({db:db(),core:Core,user});
 let state=await repo.read();
 const respaldo={accounts:state.accounts,transactions:Array.from({length:420},(_,i)=>({id:'rest-'+i,date:'2026-11-02',type:'expense',amount:1,accountId:'santander',category:'Compras',note:'sintetico',source:'manual'}))};
 for(const paso of Core.planRestore(state,respaldo))state=await repo.commit(paso,state.revision);
 state=await repo.commit({accounts:Core.adjustBalance(state.accounts,state.transactions,'santander',5000),transactions:state.transactions},state.revision);
 const leido=await createFirestoreRepository({db:db(),core:Core,user}).read();
 assert.equal(leido.transactions.length,420);
 assert.equal(Core.calculateBalances(leido.accounts,leido.transactions).santander,5000);
});
