-- Joyas (22/12/2026): "Mis gastos", la contabilidad personal de la duena (pedido de la clienta, que lo
-- llevaba a lapiz): lo que entra (ferias, ventas propias) y lo que sale (pedidos a proveedores, sueldos,
-- puestos, packaging...). event = nombre libre de la feria (agrupa entradas y gastos de una misma feria);
-- supplier = la casa a la que se le compra. Aditiva: solo crea una tabla nueva. Borrar = soft (deleted_at).
CREATE TABLE IF NOT EXISTS saas_joyas_ledger (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind ENUM('in', 'out') NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  category VARCHAR(40) NOT NULL,
  detail VARCHAR(120) NULL,
  supplier VARCHAR(60) NULL,
  event VARCHAR(60) NULL,
  spent_on DATE NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  UNIQUE KEY uq_saas_joyas_ledger_request (request_id),
  KEY idx_saas_joyas_ledger_day (spent_on, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
