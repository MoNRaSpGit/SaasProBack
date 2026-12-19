-- Reservas (19/12/2026): sumar trabajadores pasa a ser una ACTIVACION con costo (+$100 por mes).
-- Los trabajadores que cada local ya tiene se conservan; solo agregar uno nuevo pide la activacion.
ALTER TABLE saas_peluqueria_salons ADD COLUMN extra_workers_enabled TINYINT(1) NOT NULL DEFAULT 0;
