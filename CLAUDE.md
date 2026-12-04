# Racional-Tracker ("Libro")

App personal para registrar y analizar mi portafolio de ETFs en Racional (Chile).
Sitio estático sin build, publicado en GitHub Pages: https://patorad.github.io/Racional-Tracker/
Responde siempre en español (Chile).

## Arquitectura (estado de `main`)
- `index.html`: interfaz, CSS y cálculos (KPIs, tabla, gráficos, XIRR, costo promedio, próximo aporte)
- `account-store.js`: persistencia en Firestore bajo `users/{uid}/portfolios/main` + subcolección
  `movements/{id}`. Escrituras en transacciones con `revision` y detección de conflictos; carga
  paginada de 500 en 500
- `app-config.js`: config pública de App Check (nunca poner secretos aquí)
- `access-check.js`, `storage-probe.js`, `verificar-*.html`, `probar-guardado.html`: diagnóstico;
  `_config.yml` los excluye del sitio publicado
- `firestore.rules`: reglas privadas por UID. `docs/`: historial de auditoría y adopción
- Firebase (proyecto `contabilidad-4f074`, plan Spark): Auth con Google + correo verificado +
  custom claim `trackerAccess=true`; App Check con reCAPTCHA Enterprise exigido.
  El documento antiguo compartido `/libro` debe seguir bloqueado
- Librerías: Chart.js 4.4.1 y SheetJS 0.18.5 desde cdnjs.cloudflare.com; Firebase compat 13.2.0
  desde gstatic.com. No agregar otros orígenes de scripts
- Límites: 10.000 movimientos, JSON de 2 MB, 400 cambios atómicos por operación.
  Respaldo local en localStorage (sin cifrar, versionado por proyecto y UID)

## Modelo de datos
Movimiento: `{tipo, monto (USD), desc, fecha, hora, clp, tc, etf, acciones, orden}`
Tipos: aporte, compra, venta, rendimiento, dividendo, retiro, comision, rebalanceo.
- `monto` positivo salvo en `rendimiento`
- Depósitos (aporte) son transferencias en CLP; compras en USD (Racional usa su propio TC)
- Solo se registran como depósito los "punto morado" de Racional (ingresos desde el banco)
- Traspaso Stocks -> Depósito a Plazo = tipo `retiro`, nota "Traspaso a Depósito a Plazo"
- Valor estimado = aportes - retiros + rendimiento + dividendos - comisiones (no es valor de mercado)

## Estrategia (no cambiar sin que yo lo pida)
- Buy-and-hold estricto, horizonte 25-40 años. NUNCA sugerir vender
- Objetivos (`ETF_TARGET_INPUT` en index.html): VOO 35%, VXUS 18%, VWO 19%, XLE 11%, GLDM 8%, VNQ 8%
- Aporte mensual aprox. 25.000 CLP; va ENTERO al ETF con mayor brecha positiva vs. objetivo.
  Excepción ocasional: compra doble para no sobreponderar un activo (ej. nov-2026: GLDM y VOO)
- El portafolio NO se toca para el pie del departamento

## Comandos
Requiere Node.js >= 24.12 y Java 21 (emulador).
```bash
npm ci --ignore-scripts
npm test                 # suite de cliente (simula Firebase y navegador)
npm run test:security    # reglas contra el emulador (proyecto demo, loopback:8088)
python3 -m http.server 8000   # servir localmente
```

## Reglas de trabajo
- Antes de cambiar algo, leer el código vigente de `main` y el README. Si la documentación
  histórica (`docs/`) y el código discrepan, decir cuál es cuál con fecha y evidencia
- Trabajar en una rama nueva y llevar los cambios por PR; la CI (`.github/workflows/audit-sync.yml`)
  corre ambas suites y verifica el sitio Jekyll
- Cambios pequeños y de a uno. No reformatear archivos completos. Sin bundlers ni frameworks
- Interfaz y textos en español (Chile). Tema oscuro, acento dorado `--gold`
- Insertar texto de usuario con escape o `textContent`, nunca `innerHTML` crudo
- Desarrollo y pruebas solo con datos sintéticos y el emulador o un proyecto Firebase de prueba.
  Servir local NO aísla: el cliente apunta al proyecto real
- Nunca borrar ni reescribir movimientos reales sin confirmar. Recordarme "Exportar JSON" antes
  de cambios grandes
- Pedir autorización expresa antes de cualquier cambio de producción: reglas, Auth, App Check,
  claims, dominios autorizados, despliegues, migraciones, merges a main o datos reales
- Credenciales, tokens, respaldos y movimientos reales fuera del chat y del repo

## Pendientes
Operación: confirmar qué commit publicó Pages; retirar dominio temporal de pruebas en Auth/reCAPTCHA
si sigue autorizado (con mi visto bueno); revisar XLSX 0.18.5; validar XIRR con casos reales;
evaluar respaldo administrado/PITR y protección contra eliminación (tiene costo, preguntar).
Producto: constancia y proyección, reporte de patrimonio en PDF, módulo de gastos diarios
(colección aparte, 7 categorías de Apple Wallet, ingreso manual + Atajos de iPhone).
