-- 30/11/2026. Avisos de Movimientos: las llaves del servidor, los aparatos
-- que pidieron avisos y que mensajes de la web ya se vieron.
CREATE TABLE IF NOT EXISTS saas_movimientos_vapid (
  id INT PRIMARY KEY,
  public_key VARCHAR(120) NOT NULL,
  private_key VARCHAR(80) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS saas_movimientos_push (
  endpoint_hash CHAR(64) PRIMARY KEY,
  subscription TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE saas_logiclab_messages ADD COLUMN seen_at DATETIME NULL;
