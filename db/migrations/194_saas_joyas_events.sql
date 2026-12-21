-- Joyas (21/12/2026): registro interno de ingresos y cambios, SOLO para la tarjeta "Joyas" de Movimientos
-- (ver si la usan). Las ventas, entregas y vendedores nuevos se arman de sus propias tablas; aca solo
-- van los ingresos y las ediciones de vendedores. Aditiva.
CREATE TABLE IF NOT EXISTS saas_joyas_events (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kind VARCHAR(30) NOT NULL,
  summary VARCHAR(160) NOT NULL DEFAULT '',
  user_name VARCHAR(80) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_saas_joyas_events_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
