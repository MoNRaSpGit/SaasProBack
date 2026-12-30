-- Joyas (30/12/2026): "Cuentas", lo que le deben los clientes a la duena (pedido del usuario): nombre,
-- WhatsApp, cuanto debe y que dia paga. Los pagos van aparte (puede pagar en partes): saldo = amount - pagos.
-- paid_at se pone cuando el saldo llega a 0. Aditiva: solo crea dos tablas nuevas. Borrar = soft (deleted_at).
CREATE TABLE IF NOT EXISTS saas_joyas_accounts (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  phone VARCHAR(20) NULL,
  amount DECIMAL(12,2) NOT NULL,
  detail VARCHAR(120) NULL,
  due_on DATE NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reminded_at DATETIME NULL,
  paid_at DATETIME NULL,
  deleted_at DATETIME NULL,
  UNIQUE KEY uq_saas_joyas_accounts_request (request_id),
  KEY idx_saas_joyas_accounts_due (paid_at, due_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_joyas_account_payments (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id INT NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uq_saas_joyas_account_payments_request (request_id),
  KEY idx_saas_joyas_account_payments_account (account_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
