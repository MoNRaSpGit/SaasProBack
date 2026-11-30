-- 30/11/2026. Mensajes del formulario de la web de Logic Lab y clave de
-- Movimientos (desde que guarda telefonos). Aditiva: solo tablas nuevas.
CREATE TABLE IF NOT EXISTS saas_logiclab_messages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  occurred_at DATETIME NOT NULL,
  visitor_id VARCHAR(40) NOT NULL,
  visitor_hash VARCHAR(64) NOT NULL,
  rubro VARCHAR(30) NULL,
  message VARCHAR(1000) NOT NULL,
  phone VARCHAR(20) NULL,
  KEY idx_logiclab_messages_occurred (occurred_at),
  KEY idx_logiclab_messages_hash (visitor_hash, occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_movimientos_access (
  id INT PRIMARY KEY,
  password_hash VARCHAR(100) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_movimientos_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
