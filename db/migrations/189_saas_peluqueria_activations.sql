-- Reservas (19/12/2026): "Activaciones" en la configuracion del dueño. Cada local puede prender o
-- apagar el cartel de condiciones (y editar su texto) y mostrar u ocultar los precios a sus clientes.
-- policy_enabled arranca en 1 donde ya habia texto (Lalita), asi nada cambia para quien ya lo tenia.
ALTER TABLE saas_peluqueria_salons ADD COLUMN policy_enabled TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE saas_peluqueria_salons ADD COLUMN show_prices TINYINT(1) NOT NULL DEFAULT 1;
UPDATE saas_peluqueria_salons SET policy_enabled = 1 WHERE policy_text IS NOT NULL AND policy_text <> '';
