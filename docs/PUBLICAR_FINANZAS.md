# Publicar "Finanzas personales" y volver atrás

Nada de esto se ha ejecutado. Cada paso que toca GitHub o Firebase necesita la autorización del dueño.

## Qué cambia
- Menú de la app: enlace "Finanzas personales" a `tracker2/finanzas.html`.
- `_config.yml`: se publica `tracker2/`, salvo pruebas, demo y reglas.
- Reglas de Firestore: las de inversiones quedan iguales y se agrega `users/{uid}/financeV2`
  (cuentas, movimientos y ajustes). Archivo a publicar: `firestore.rules` (la copia en `tracker2/` es igual).

## Antes
1. En la app actual: menú, "Exportar JSON". Guardar ese archivo fuera del repositorio.
2. En Firebase, Firestore, Reglas: copiar las reglas publicadas a un archivo y compararlas con
   `firestore.rules` de `main`. Si difieren, detenerse y revisar.
3. Revisar que ningún PR unido después haya cambiado `firestore.rules` (la prueba
   `finance-rules-drift` falla si ocurre).

## Publicar, en este orden
1. Publicar `firestore.rules` en Firebase. La app actual debe seguir cargando y guardando.
2. Subir la rama y abrir un PR; esperar las pruebas.
3. El dueño une el PR. GitHub Pages publica.

## Comprobar
- Inversiones: se ven los mismos totales que antes.
- Finanzas: entrar con Google, importar una cartola, recargar y ver que sigue ahí.
- La lectura de PDF y el ingreso con Google no se han probado en el sitio publicado.

## Volver atrás
- Sitio: revertir el commit de unión del PR en GitHub.
- Reglas: en Firebase, historial de reglas, publicar la versión anterior.
- Los datos de inversiones no se migran ni se modifican. Lo guardado en `financeV2` queda sin
  acceso mientras estén las reglas anteriores, pero no se borra.

## Límites conocidos
- Las cuentas no se pueden eliminar; su saldo se corrige con "Ajustar saldo".
- El saldo del fondo de emergencia se escribe a mano.
- Mach y Mercado Pago no tienen importador.
- Restaurar un respaldo se hace en tandas; si se corta, se repite con el mismo archivo.
