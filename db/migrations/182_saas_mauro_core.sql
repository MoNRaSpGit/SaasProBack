-- Mauro (17/12/2026): sistema estilo Piloto basico (escaner, ventas, cuenta
-- corriente). Tablas propias, sin imagenes. Aditiva: solo crea tablas nuevas.
CREATE TABLE IF NOT EXISTS saas_mauro_products (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(180) NOT NULL,
  barcode VARCHAR(80) NOT NULL,
  barcode_normalized VARCHAR(80) NOT NULL,
  price DECIMAL(12,2) NOT NULL DEFAULT 0,
  stock DECIMAL(12,2) NOT NULL DEFAULT 0,
  status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_saas_mauro_products_barcode (barcode_normalized),
  KEY idx_saas_mauro_products_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS saas_mauro_sales (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  items_count INT UNSIGNED NOT NULL DEFAULT 0,
  payment_method ENUM('efectivo', 'tarjeta', 'credito') NOT NULL DEFAULT 'efectivo',
  status ENUM('confirmed', 'cancelled') NOT NULL DEFAULT 'confirmed',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_saas_mauro_sales_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS saas_mauro_sale_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sale_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NULL,
  product_name VARCHAR(180) NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  quantity INT UNSIGNED NOT NULL,
  line_total DECIMAL(12,2) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_saas_mauro_sale_items_sale (sale_id),
  CONSTRAINT fk_saas_mauro_sale_items_sale FOREIGN KEY (sale_id) REFERENCES saas_mauro_sales (id) ON DELETE CASCADE,
  CONSTRAINT fk_saas_mauro_sale_items_product FOREIGN KEY (product_id) REFERENCES saas_mauro_products (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS saas_mauro_clients (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  phone VARCHAR(40) NULL,
  address VARCHAR(200) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Cuenta corriente con historial: nada se borra, al saldar los movimientos
-- quedan "cerrados" por el pago (closed_by_payment_id). request_id evita
-- registrar dos veces lo mismo.
CREATE TABLE IF NOT EXISTS saas_mauro_account_entries (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  client_id INT NOT NULL,
  sale_id BIGINT UNSIGNED NULL,
  total DECIMAL(10,2) NOT NULL,
  items JSON NOT NULL,
  request_id VARCHAR(64) NULL,
  closed_by_payment_id INT NULL,
  voided_at DATETIME NULL,
  void_reason VARCHAR(200) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mauro_entry_request (request_id),
  CONSTRAINT fk_mauro_account_entry_client FOREIGN KEY (client_id) REFERENCES saas_mauro_clients (id),
  CONSTRAINT fk_mauro_account_entry_sale FOREIGN KEY (sale_id) REFERENCES saas_mauro_sales (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_mauro_account_payments (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  client_id INT NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  request_id VARCHAR(64) NOT NULL,
  closed_by_payment_id INT NULL,
  voided_at DATETIME NULL,
  void_reason VARCHAR(200) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mauro_payment_request (request_id),
  KEY idx_mauro_payment_client (client_id, created_at),
  KEY idx_mauro_payment_created (created_at),
  CONSTRAINT fk_mauro_payment_client FOREIGN KEY (client_id) REFERENCES saas_mauro_clients (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
