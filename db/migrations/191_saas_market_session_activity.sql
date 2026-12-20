-- Logic Lab Market (20/12/2026): una sola sesion por usuario. last_seen_at = la app sigue abierta
-- (avisa cada 30 s); replaced_at = otro equipo entro con el mismo usuario y esta sesion quedo afuera.
-- Aditiva: solo agrega dos columnas.
ALTER TABLE saas_market_sessions
  ADD COLUMN last_seen_at DATETIME NULL,
  ADD COLUMN replaced_at DATETIME NULL;
