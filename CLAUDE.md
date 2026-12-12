# Racional-Tracker ("Libro")

App personal para registrar y analizar un portafolio de ETFs. Sitio estático sin build,
publicado en GitHub Pages. Responde siempre en español (Chile).

Este repositorio es público: no escribas aquí (ni en issues, PRs o comentarios) datos
personales, montos reales, respaldos, tokens ni credenciales.

## Arquitectura
- `index.html`: interfaz y CSS. `app.js`: cálculos y lógica (KPIs, tabla, gráficos, XIRR, costo promedio).
  `totales()` es la única fuente de los totales; KPIs, gráficos y XIRR la usan
- `catalogo.js`: única fuente de los ETF (objetivo, nombre, color), los tipos de movimiento y
  `validarMovimiento`. `firestore.rules` repite ETF, tipos y campos: `tests/catalogo.test.cjs` vigila que coincidan
- `account-store.js`: persistencia en Firestore bajo `users/{uid}/portfolios/main` +
  subcolección `movements/{id}`. Escrituras en transacciones con `revision` y detección de
  conflictos; carga paginada de 500 en 500. Respaldo local en localStorage por proyecto y UID
- Valores de mercado mensuales: `valuaciones/{AAAA-MM}` = `{fecha, valores}` (USD por ETF, copiados
  de Racional), aparte de los movimientos y sin `revision`. Los lee y guarda `AccountStore`
  (misma protección por sesión) y llegan a la pantalla por `onState`, igual que los movimientos.
  Ganancia real, historial y XIRR cortan en `corteValuacion` (fin del día guardado, sin pasar del
  fin de su mes): un depósito posterior no se resta. La tarjeta de Portafolio muestra valor
  de mercado, ganancia real y el ETF con mayor brecha (`recomendarCompra`;
  con menos de 1 punto de diferencia gana el de menor peso, igual que la skill `rebalanceo-mensual`)
- `app-config.js`: config pública de App Check (nunca poner secretos aquí)
- `access-check.js`, `storage-probe.js`, `verificar-*.html`, `probar-guardado.html`:
  diagnóstico; `_config.yml` los excluye del sitio publicado
- `firestore.rules`: reglas privadas por UID. `docs/`: historial de auditoría y adopción
- Firebase compat 13.2.0: Auth con Google + correo verificado + custom claim
  `trackerAccess=true`; App Check con reCAPTCHA Enterprise exigido. El documento antiguo
  compartido `/libro` debe seguir bloqueado
- Librerías: Chart.js 4.4.1 y SheetJS 0.18.5 desde cdnjs.cloudflare.com; Firebase desde
  gstatic.com, todas con SRI (`integrity`). No agregar otros orígenes de scripts.
  `index.html` tiene una CSP en `<meta>` sin `'unsafe-inline'` en `script-src`: nada de `<script>` con
  código ni `onclick=`/`onchange=`/`oninput=`; los controles usan `data-accion`, `data-cambio` o
  `data-entrada` y su función va en `ACCIONES`, `CAMBIOS` o `ENTRADAS` de `app.js`. Un origen nuevo exige actualizarla y probar el
  login con Google en el sitio publicado
- Límites: 10.000 movimientos, JSON de 2 MB, 400 cambios atómicos por operación

## Modelo de datos
Movimiento: `{tipo, monto (USD), desc, fecha, hora, clp, tc, etf, acciones, orden}`
Tipos: aporte, compra, venta, rendimiento, dividendo, retiro, comision, rebalanceo.
- `monto` positivo salvo en `rendimiento`; `clp`/`tc` solo en aporte y retiro
- Valor estimado = aportes - retiros + rendimiento + dividendos - comisiones
  (no es valor de mercado)
- Los objetivos (`catalogo.js`, expuestos como `ETF_TARGET_INPUT`) suman 99% y se normaliza proporcionalmente a 100%. No cambiar los
  objetivos sin que el dueño lo pida. Estrategia buy-and-hold: nunca sugerir vender

## Comandos
Requiere Node.js >= 24.12 y Java 21 (emulador).
```bash
npm ci --ignore-scripts
npm test                 # suite de cliente (simula Firebase y navegador)
npm run test:security    # reglas contra el emulador (proyecto demo, loopback:8088)
```

## Reglas de trabajo
- Leer el código vigente de `main` y el README antes de cambiar algo. Si `docs/` y el
  código discrepan, decir cuál es cuál con evidencia
- Trabajar en una rama nueva y llevar los cambios por PR; la CI
  (`.github/workflows/audit-sync.yml`) corre ambas suites y verifica el sitio Jekyll
- Nunca hacer merge a `main`, push directo a `main`, force push ni despliegues: el merge
  lo autoriza y lo hace el dueño
- Cambios pequeños y de a uno, con pruebas. No reformatear archivos completos.
  Sin bundlers ni frameworks
- Interfaz y textos en español (Chile). Tema oscuro y acento morado igual que Finanzas personales (la variable CSS se sigue llamando `--gold`)
- Insertar texto de usuario con escape o `textContent`, nunca `innerHTML` crudo
- Pruebas solo con datos sintéticos y el emulador. Servir local NO aísla: el cliente apunta
  al proyecto real
- No proponer cambios de producción (reglas, Auth, App Check, claims, dominios autorizados,
  migraciones o datos reales) sin dejar claro que requieren autorización expresa del dueño
