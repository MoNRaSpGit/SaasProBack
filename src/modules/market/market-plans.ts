// Funciones por plan (Logic Lab Market). Hoy existe SOLO "full" (la version completa); los
// planes mas chicos se arman despues sacando funciones de esta lista. El backend verifica el
// plan en cada endpoint (no alcanza con esconder pestanas en la app).
export const MARKET_FEATURES = [
  "sell", // escaner + cobrar
  "stock", // pestana Stock
  "account", // clientes y cuenta corriente
  "panel", // panel de control (ventas del dia, ganancia)
  "month", // pestana Mes (semanas y dias)
  "shifts", // turnos + caja inicial + cierre de caja
  "monitor", // monitoreo en vivo + historial de cambios (solo admin)
  "points" // pestana Puntos: clientes que suman puntos al comprar (19/12/2026)
] as const;

export type MarketFeature = (typeof MARKET_FEATURES)[number];

export const MARKET_PLANS: Record<string, readonly MarketFeature[]> = {
  full: MARKET_FEATURES
};

export function featuresForPlan(plan: string): MarketFeature[] {
  return [...(MARKET_PLANS[plan] ?? MARKET_PLANS.full)];
}
