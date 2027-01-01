-- AMR (01/01/2027): asistente que atiende clientes por chat y anota pedidos y consultas.
CREATE TABLE IF NOT EXISTS saas_amr_spaces (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL,
  label VARCHAR(80) NOT NULL,
  catalog VARCHAR(30) NOT NULL,
  business_json TEXT NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  daily_limit INT UNSIGNED NOT NULL DEFAULT 150,
  day_label CHAR(10) NULL,
  day_count INT UNSIGNED NOT NULL DEFAULT 0,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_amr_space_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_amr_products (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  catalog VARCHAR(30) NOT NULL,
  code VARCHAR(60) NULL,
  name VARCHAR(200) NOT NULL,
  price DECIMAL(12,2) NOT NULL DEFAULT 0,
  KEY idx_amr_products_catalog (catalog)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_amr_chats (
  id CHAR(36) NOT NULL PRIMARY KEY,
  space_id INT UNSIGNED NOT NULL,
  history_json MEDIUMTEXT NULL,
  user_messages INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_amr_chats_space (space_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_amr_messages (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  chat_id CHAR(36) NOT NULL,
  space_id INT UNSIGNED NOT NULL,
  author ENUM('client','bot') NOT NULL,
  body TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_amr_messages_chat (chat_id, id),
  KEY idx_amr_messages_space (space_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Lo que el bot anota de cada charla: pedido, visita, aviso o consulta de precio.
CREATE TABLE IF NOT EXISTS saas_amr_records (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  space_id INT UNSIGNED NOT NULL,
  chat_id CHAR(36) NOT NULL,
  kind ENUM('order','visit','note','query') NOT NULL,
  name VARCHAR(80) NULL,
  phone VARCHAR(40) NULL,
  address VARCHAR(160) NULL,
  detail_json TEXT NOT NULL,
  total DECIMAL(12,2) NULL,
  canceled_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_amr_records_space (space_id, chat_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
