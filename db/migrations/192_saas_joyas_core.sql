-- Logic Lab Joyas (21/12/2026): ventas de una joyeria con varios vendedores. Un solo comercio (sin
-- varios clientes): duena (admin) + vendedores, ventas con costo (para la ganancia), comisiones,
-- gastos, metas y ranking. Aditiva: solo crea tablas nuevas.
CREATE TABLE IF NOT EXISTS saas_joyas_users (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(40) NOT NULL,
  password_hash VARCHAR(100) NOT NULL,
  name VARCHAR(80) NOT NULL,
  role ENUM('admin', 'vendedor') NOT NULL DEFAULT 'vendedor',
  commission_pct DECIMAL(5,2) NOT NULL DEFAULT 10,
  goal_amount DECIMAL(12,2) NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_saas_joyas_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_joyas_sessions (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  token CHAR(64) NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_saas_joyas_sessions_token (token),
  KEY idx_saas_joyas_sessions_user (user_id),
  CONSTRAINT fk_saas_joyas_sessions_user FOREIGN KEY (user_id) REFERENCES saas_joyas_users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_joyas_settings (
  id TINYINT NOT NULL PRIMARY KEY,
  shop_name VARCHAR(80) NOT NULL DEFAULT 'Joyas',
  month_goal DECIMAL(12,2) NULL,
  default_commission_pct DECIMAL(5,2) NOT NULL DEFAULT 10,
  default_margin_pct DECIMAL(5,2) NOT NULL DEFAULT 50
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO saas_joyas_settings (id) VALUES (1);

CREATE TABLE IF NOT EXISTS saas_joyas_products (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  category VARCHAR(40) NOT NULL DEFAULT 'Otros',
  price DECIMAL(12,2) NOT NULL DEFAULT 0,
  cost DECIMAL(12,2) NOT NULL DEFAULT 0,
  stock INT NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_saas_joyas_products_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_joyas_sales (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  seller_id INT NOT NULL,
  total DECIMAL(12,2) NOT NULL,
  cost_total DECIMAL(12,2) NOT NULL DEFAULT 0,
  commission_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
  commission_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  payment_method ENUM('efectivo', 'tarjeta', 'transferencia') NOT NULL DEFAULT 'efectivo',
  customer_name VARCHAR(80) NULL,
  note VARCHAR(160) NULL,
  status ENUM('confirmed', 'cancelled') NOT NULL DEFAULT 'confirmed',
  request_id VARCHAR(64) NOT NULL,
  created_by_user_id INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at DATETIME NULL,
  cancelled_by VARCHAR(80) NULL,
  UNIQUE KEY uq_saas_joyas_sales_request (request_id),
  KEY idx_saas_joyas_sales_created (created_at),
  KEY idx_saas_joyas_sales_seller (seller_id, created_at),
  CONSTRAINT fk_saas_joyas_sales_seller FOREIGN KEY (seller_id) REFERENCES saas_joyas_users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_joyas_sale_items (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sale_id INT NOT NULL,
  product_id INT NULL,
  name VARCHAR(120) NOT NULL,
  quantity INT NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  unit_cost DECIMAL(12,2) NOT NULL DEFAULT 0,
  line_total DECIMAL(12,2) NOT NULL,
  stock_taken INT NOT NULL DEFAULT 0,
  KEY idx_saas_joyas_sale_items_sale (sale_id),
  CONSTRAINT fk_saas_joyas_sale_items_sale FOREIGN KEY (sale_id) REFERENCES saas_joyas_sales (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_joyas_expenses (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  description VARCHAR(120) NOT NULL,
  category VARCHAR(40) NOT NULL DEFAULT 'Otros',
  amount DECIMAL(12,2) NOT NULL,
  spent_on DATE NOT NULL,
  created_by VARCHAR(80) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  KEY idx_saas_joyas_expenses_date (spent_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
