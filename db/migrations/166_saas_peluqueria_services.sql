-- Reservas (03/12/2026): servicios por local (ej. manicura: manos / pies) que
-- la clienta elige al reservar. Aditiva: los locales sin servicios siguen igual.
ALTER TABLE saas_peluqueria_salons
  ADD COLUMN services_json TEXT NULL;

ALTER TABLE saas_peluqueria_reservations
  ADD COLUMN service_name VARCHAR(120) NULL;
