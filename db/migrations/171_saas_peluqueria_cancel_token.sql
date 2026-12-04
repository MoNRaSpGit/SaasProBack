-- Reservas (04/12/2026): la clienta puede cancelar SU turno desde el celular
-- con el que reservo. Al reservar se le da una llave al azar y aca se guarda
-- solo su hash (sha256). Aditivo.
ALTER TABLE saas_peluqueria_reservations ADD COLUMN cancel_token_hash CHAR(64) NULL;
