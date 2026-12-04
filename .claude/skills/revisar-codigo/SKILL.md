---
name: revisar-codigo
description: Revisa index.html, account-store.js y firestore.rules del tracker antes de publicar o tras cambios grandes, buscando errores de lógica, seguridad (Firebase, innerHTML) y riesgo para los datos. Úsala siempre que el usuario pida revisar, auditar o "ver si está bien" el código, antes de un commit/push, o después de agregar una función nueva.
---

# Revisar código del tracker

Revisión de solo lectura primero: reportar hallazgos, no editar hasta que el usuario elija.

## Checklist
0. **Pruebas**: correr `npm test` (y `npm run test:security` si se tocaron reglas o
   `account-store.js`) y reportar el resultado.
1. **Datos**: ¿algún cambio puede borrar, duplicar o sobrescribir movimientos? ¿`importarJSON`
   pide confirmación? ¿se respetan `revision`, transacciones y límites (10.000 / 2 MB / 400)?
   ¿se mantiene el respaldo en localStorage?
2. **Fechas**: `hoy()` usa `toLocaleDateString('es-CL')`. Verificar que produzca `dd/mm/aaaa`
   con barras; si el navegador usa guiones, `parseDate` (que divide por "/") rompe el orden y
   los gráficos. Comparar siempre con el formato de `fromInput`.
3. **Signos**: `agregar()` guarda `Math.abs(monto)`, por lo que un rendimiento negativo no se
   puede ingresar a mano (solo vía `registrarRendimientoAuto`). Confirmar si es intencional.
4. **Seguridad**:
   - `desc` y `etf` se insertan con `innerHTML` sin escapar en `renderTabla`: usar una
     función de escape o `textContent`.
   - La `apiKey` de Firebase es pública por diseño; lo que protege los datos son
     `firestore.rules` (acceso solo al propio UID con `trackerAccess`, Google y correo
     verificado) y App Check. Verificar que ningún cambio afloje esas condiciones ni
     reabra el documento legado `/libro`. Nada de secretos en `app-config.js`.
5. **Cálculos**: que KPIs, tabla y gráficos usen la misma fórmula de valor estimado; que
   `calcEtfReal` y las constantes `ETF_TARGET_INPUT` coincidan con la estrategia de `CLAUDE.md`.
6. **Exportaciones**: `exportarExcel` omite `hora`, `etf` y `acciones`; ver si conviene incluirlos.
7. **Móvil**: tabla con scroll horizontal, botones táctiles y sin desbordes a 375 px.
8. **Dependencias**: cdnjs (Chart.js, SheetJS) y gstatic (Firebase), versiones fijas; XLSX 0.18.5 pendiente de revisión.

## Formato del reporte
Tabla: # | Severidad (alta/media/baja) | Dónde (función o línea) | Problema | Arreglo propuesto.
Cerrar con los 3 cambios más importantes y preguntar cuáles aplicar.

## Antes de editar
- Sugerir `Exportar JSON` como respaldo
- Cambios mínimos, uno por vez, sin reformatear el archivo
