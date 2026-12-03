-- Reservas (03/12/2026): Movimientos muestra TODO lo que pasa en la app
-- (visitas al link, reservas a mano, cancelaciones, cambios de configuracion).
-- user_id pasa a opcional (las visitas no tienen usuario) y se suma un detalle
-- de texto y una referencia (ej. id de la reserva). Aditivo.
ALTER TABLE saas_peluqueria_events MODIFY user_id INT UNSIGNED NULL;
ALTER TABLE saas_peluqueria_events ADD COLUMN detail VARCHAR(200) NULL;
ALTER TABLE saas_peluqueria_events ADD COLUMN ref_id INT UNSIGNED NULL;
