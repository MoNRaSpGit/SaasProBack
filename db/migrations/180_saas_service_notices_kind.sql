-- Avisos de cuota desde Scrum (11/12/2026, pedido explicito): dos tipos de
-- cartel -- "reminder" (faltan 2 dias) y "overdue" (vencido) -- con un solo
-- boton "Aceptar" en la app del cliente, que lo apaga (accepted_at).
-- kind NULL = aviso viejo (se muestra como vencido).
ALTER TABLE saas_service_notices
  ADD COLUMN kind VARCHAR(20) NULL AFTER active,
  ADD COLUMN accepted_at DATETIME NULL AFTER last_seen_at;
