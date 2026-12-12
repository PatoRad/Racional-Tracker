/* Pantalla de importación: leer, revisar y recién entonces guardar. */
(function () {
  'use strict';
  const app = window.Tracker2App;
  if (!app) return;
  const Core = window.FinanceCore, Cartola = window.CartolaSantander, Clasificar = window.Clasificar;
  const $ = id => document.getElementById(id);
  let pendiente = null;

  const newId = () => 'imp-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  const dialog = $('import-dialog');

  function limpiar() {
    pendiente = null;
    $('import-password').value = '';
    $('import-preview').replaceChildren();
    $('import-summary').textContent = '';
    $('import-error').hidden = true;
    $('import-confirm').disabled = true;
  }
  function error(message) {
    $('import-error').textContent = message;
    $('import-error').hidden = false;
  }

  const valor = e => e.destino ? 't:' + e.destino : 'c:' + e.category;
  const eleccion = v => v.startsWith('t:') ? { destino: v.slice(2) } : { category: v.slice(2) };

  function fila(item) {
    const tx = item.tx;
    const row = document.createElement('div');
    row.className = 'list-row';
    const main = document.createElement('div');
    main.className = 'tx-main';
    const title = document.createElement('strong');
    title.textContent = tx.note;
    const date = document.createElement('span');
    date.textContent = tx.date;
    main.append(title, date);
    const amount = document.createElement('span');
    amount.className = 'tx-amount ' + (tx.type === 'expense' ? 'negative' : 'positive');
    amount.textContent = (tx.type === 'expense' ? '−' : '+') + Core.formatMinor(tx.amount);
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Categoría de ' + tx.note);
    for (const c of Core.CATEGORY[tx.type]) select.add(new Option(c, 'c:' + c));
    for (const n of Object.keys(Clasificar.PROPIAS)) {
      select.add(new Option((tx.type === 'expense' ? 'Traspaso a ' : 'Traspaso desde ') + n, 't:' + n));
    }
    select.value = valor(item.eleccion);
    item.select = select;
    // Una corrección se aplica a todas las filas iguales, y queda recordada al importar.
    select.addEventListener('change', () => {
      for (const otra of pendiente.items) {
        if (otra.tx.type !== tx.type || !Clasificar.parecidos(tx, otra.tx)) continue;
        otra.eleccion = eleccion(select.value);
        otra.select.value = select.value;
      }
    });
    row.append(main, amount, select);
    return row;
  }

  async function leer() {
    const file = $('import-file').files[0];
    const password = $('import-password').value;
    $('import-error').hidden = true;
    $('import-confirm').disabled = true;
    $('import-preview').replaceChildren();
    pendiente = null;
    if (!file) return;
    try {
      const esExcel = /\.xlsx$/i.test(file.name);
      let cartola, omitidos = 0, corte = '';
      if (esExcel) {
        if (!window.CartolaXlsx) throw new Error('El lector de Excel aún no carga; intenta de nuevo');
        const completa = window.CartolaXlsx.parseFilas(await window.CartolaXlsx.leerArchivo(file));
        // Lo que ya vino en una cartola PDF no se repite: del Excel solo entran los días posteriores.
        const filtrada = window.CartolaXlsx.soloPosterior(completa, app.read().transactions);
        ({ omitidos, corte } = filtrada);
        if (!filtrada.cartola) throw new Error('Todos los movimientos del Excel ya están cubiertos por tus cartolas (hasta el ' + corte + ').');
        cartola = filtrada.cartola;
      } else {
        if (!window.CartolaPdf) throw new Error('El lector de PDF aún no carga; intenta de nuevo');
        cartola = Cartola.parse(await window.CartolaPdf.leer(file, password || undefined));
      }
      const { account, accounts } = Cartola.cuentaDestino(Core, cartola, app.read().accounts, app.read().transactions);
      const nuevos = Cartola.toTransactions(cartola, account.id, app.read().transactions, newId);
      const repetidos = cartola.movimientos.length - nuevos.length;
      $('import-summary').textContent =
        `${cartola.desde} a ${cartola.hasta}: entradas ${Core.formatMinor(cartola.entradas)}, salidas ${Core.formatMinor(cartola.salidas)}. ` +
        (esExcel
          ? `Los saldos del Excel encadenan. ${nuevos.length} movimientos nuevos, ${repetidos} ya importados` +
            (omitidos ? ` y ${omitidos} anteriores al ${corte} que ya vienen en tus cartolas.` : '.')
          : `Cuadra con el banco. ${nuevos.length} movimientos nuevos y ${repetidos} ya importados.`);
      // Si faltan cartolas intermedias o hay movimientos a mano, el saldo de la app diferirá.
      const todos = app.read().transactions.concat(nuevos).filter(t => t.date <= cartola.hasta);
      const saldo = Core.calculateBalances(accounts, todos)[account.id];
      if (saldo !== cartola.saldoFinal) {
        $('import-summary').textContent += ` Ojo: la app quedaría con ${saldo < 0 ? '−' : ''}${Core.formatMinor(Math.abs(saldo))} y el banco indica ${Core.formatMinor(cartola.saldoFinal)} al ${cartola.hasta}.`;
      }
      const items = nuevos.map(tx => ({ tx, eleccion: Clasificar.sugerir(tx, accounts, app.read().transactions) }));
      pendiente = { accounts, items, cuentaId: account.id, mes: cartola.hasta.slice(0, 7) };
      $('import-preview').append(...items.map(fila));
      $('import-confirm').disabled = nuevos.length === 0;
    } catch (e) {
      $('import-summary').textContent = '';
      if (e.name === 'PasswordException') error(password ? 'La clave no abrió el PDF.' : 'El PDF tiene clave: escríbela y presiona "Leer cartola".');
      else error(e.message || 'No se pudo leer el archivo');
    }
  }

  $('import-open').addEventListener('click', () => { $('import-file').value = ''; limpiar(); dialog.showModal(); });
  $('import-file').addEventListener('change', leer);
  $('import-read').addEventListener('click', leer);
  dialog.addEventListener('close', limpiar);
  $('import-confirm').addEventListener('click', async () => {
    if (!pendiente) return;
    $('import-confirm').disabled = true;
    try {
      const { items, cuentaId, mes } = pendiente;
      let { accounts } = pendiente;
      const previos = app.read().transactions;
      const nuevos = items.map(({ tx, eleccion }) => {
        if (!eleccion.destino) return Clasificar.aplicar(tx, cuentaId, eleccion, null);
        const destino = Clasificar.asegurarCuenta(Core, accounts, previos, eleccion.destino);
        accounts = destino.accounts;
        return Clasificar.aplicar(tx, cuentaId, eleccion, destino.id);
      });
      Core.validateLedger(accounts, previos.concat(nuevos));
      app.setMonth(mes);
      // En tandas por el límite de cambios por guardado. Si una falla, reimportar no duplica.
      for (let i = 0; i < nuevos.length; i += 200) {
        await app.save(accounts, app.read().transactions.concat(nuevos.slice(i, i + 200)));
      }
      dialog.close();
      app.toast(`${nuevos.length} movimientos importados`);
    } catch (e) {
      error(e.message || 'No se pudo importar');
    }
  });
})();
