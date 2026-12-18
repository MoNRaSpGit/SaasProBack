-- Logic Lab Market (18/12/2026): sistema de comercio para varios clientes en UNA sola app.
-- Esta migracion crea solo las tablas GLOBALES (clientes, usuarios, sesiones). Las tablas de
-- datos (productos, ventas, cuenta corriente...) son POR CLIENTE: saas_market_t<id>_* y las crea
-- el alta de cada cliente (ver src/modules/market/market-schema.ts y scripts/create-market-tenant.js).
-- Aditiva: solo crea tablas nuevas.
CREATE TABLE IF NOT EXISTS saas_market_tenants (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(60) NOT NULL,
  name VARCHAR(120) NOT NULL,
  plan VARCHAR(20) NOT NULL DEFAULT 'full',
  schema_version INT NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_saas_market_tenants_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_market_users (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL,
  username VARCHAR(60) NOT NULL,
  password_hash VARCHAR(120) NOT NULL,
  full_name VARCHAR(120) NULL,
  role ENUM('admin', 'operario') NOT NULL DEFAULT 'operario',
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_saas_market_users_username (username),
  KEY idx_saas_market_users_tenant (tenant_id),
  CONSTRAINT fk_saas_market_users_tenant FOREIGN KEY (tenant_id) REFERENCES saas_market_tenants (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_market_sessions (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  token VARCHAR(80) NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_saas_market_sessions_token (token),
  KEY idx_saas_market_sessions_user (user_id),
  CONSTRAINT fk_saas_market_sessions_user FOREIGN KEY (user_id) REFERENCES saas_market_users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
