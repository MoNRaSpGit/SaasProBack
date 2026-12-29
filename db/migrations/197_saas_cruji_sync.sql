-- Cruji (29/12/2026): copia en el servidor de TODO lo que la app guardaba solo en el equipo del local
-- (repartidores activos, caja inicial de cada delivery, historial de cierres, ultimo cierre de caja,
-- pedidos en pausa, preferencias). Una fila por dato y por espacio (workspace).
CREATE TABLE IF NOT EXISTS saas_cruji_sync (
  workspace_id INT NOT NULL,
  data_key VARCHAR(100) NOT NULL,
  data_value MEDIUMTEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  updated_by VARCHAR(40) NULL,
  PRIMARY KEY (workspace_id, data_key),
  KEY idx_cruji_sync_ws_updated (workspace_id, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
