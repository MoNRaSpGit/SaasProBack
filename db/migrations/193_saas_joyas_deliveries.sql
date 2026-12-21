-- Joyas (21/12/2026): "joyas entregadas" a cada vendedor (valor de las joyas que la duena le da para vender).
-- Lo que tiene en mano = entregado - vendido. Aditiva: solo crea una tabla nueva. Anular = soft (cancelled_at).
CREATE TABLE IF NOT EXISTS saas_joyas_deliveries (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  seller_id INT NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  note VARCHAR(120) NULL,
  created_by VARCHAR(80) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at DATETIME NULL,
  KEY idx_saas_joyas_deliveries_seller (seller_id, created_at),
  CONSTRAINT fk_saas_joyas_deliveries_seller FOREIGN KEY (seller_id) REFERENCES saas_joyas_users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
