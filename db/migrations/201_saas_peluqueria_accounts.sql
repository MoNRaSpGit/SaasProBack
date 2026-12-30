-- Reservas (30/12/2026, pedido para Lalita): "Cuenta corriente" (lo que le deben los clientes, igual a Joyas)
-- y ganancia fija por turno para el Panel. Aditiva. Se activan por local; el resto sigue igual.
-- turn_price NULL = la plata sale del precio guardado en cada reserva, como siempre.
ALTER TABLE saas_peluqueria_salons
  ADD COLUMN turn_price INT UNSIGNED NULL,
  ADD COLUMN accounts_enabled TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN account_message VARCHAR(1000) NULL;

CREATE TABLE IF NOT EXISTS saas_peluqueria_accounts (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  salon_id INT UNSIGNED NOT NULL,
  name VARCHAR(80) NOT NULL,
  phone VARCHAR(20) NULL,
  amount INT UNSIGNED NOT NULL,
  detail VARCHAR(120) NULL,
  due_on DATE NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reminded_at DATETIME NULL,
  paid_at DATETIME NULL,
  deleted_at DATETIME NULL,
  UNIQUE KEY uq_peluqueria_accounts_request (salon_id, request_id),
  KEY idx_peluqueria_accounts_due (salon_id, paid_at, due_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_peluqueria_account_payments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  amount INT UNSIGNED NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uq_peluqueria_account_payments_request (account_id, request_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
