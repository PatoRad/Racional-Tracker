---
name: rebalanceo-mensual
description: Calcula qué ETF comprar con el aporte mensual del portafolio Racional según la regla del proyecto (todo el aporte al ETF más rezagado vs. objetivo). Úsala siempre que el usuario hable de su aporte del mes, "qué compro", "a qué ETF va el depósito", brechas, rebalanceo o pase posiciones/capturas de Racional, aunque no diga "rebalanceo".
---

# Rebalanceo mensual

Regla de la estrategia (buy-and-hold, nunca vender): el aporte completo del mes va a UN solo
ETF, el que tenga la mayor brecha positiva (objetivo - real). No se reparte ni se vende nada.

## Objetivos
VOO 35% · VXUS 18% · VWO 19% · XLE 11% · GLDM 8% · VNQ 8%
(Fuente: `ETF_TARGET_INPUT` en `index.html`. Si difiere, manda el código y avisa la diferencia.)

## Pasos
1. Obtener posiciones actuales, en este orden de preferencia:
   a. Valor de mercado por ETF si el usuario pasa captura o números de Racional
   b. Si no, el costo acumulado por ETF desde los movimientos registrados (compras - ventas), que es lo que
      calcula `calcEtfReal()` en la app
   Dejar claro cuál base se usó; son distintas y pueden dar ETFs distintos.
2. Calcular para cada ETF: % real = posición / total, brecha = objetivo - % real.
3. Si el aporte del mes ya está en dólares, agregarlo al total ANTES de calcular el % real
   resultante, para mostrar cómo quedaría después de comprar.
4. Elegir el ETF con mayor brecha positiva. Si hay empate o diferencia menor a 1 punto,
   decirlo y elegir el de menor peso en la cartera actual.
5. Responder con:
   - Tabla: ETF | objetivo | real | brecha, ordenada por brecha
   - Recomendación en una línea: "Este mes: todo a X"
   - Cuánto quedaría cada ETF después de la compra
6. Si el usuario confirma la compra, recordarle registrar en el tracker: el depósito (CLP + TC)
   y la compra (ETF, monto USD, acciones).

## Excepción
En ocasiones especiales el usuario hace una compra doble (dos ETFs el mismo mes) para no
sobreponderar un activo. Solo si él lo plantea; por defecto, un único ETF.

## No hacer
- No sugerir vender ni "tomar ganancias", aunque un ETF esté muy sobre su objetivo
- No repartir el aporte entre varios ETF
- No justificar una compra con pronósticos de mercado; la regla es mecánica
- Con aportes de ~25.000 CLP, advertir si el monto es menor al precio de una acción y
  recordar que Racional permite fracciones
