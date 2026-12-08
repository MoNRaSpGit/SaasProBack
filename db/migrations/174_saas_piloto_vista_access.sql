-- (09/12/2026) "Mis ventas": pantalla de solo lectura de Piloto para la duena.
-- No tiene usuario ni clave: se entra con un link que lleva una llave larga y
-- al azar. Aca se guarda SOLO el hash de esa llave (nunca la llave).
CREATE TABLE IF NOT EXISTS saas_piloto_vista_access (
  id TINYINT NOT NULL PRIMARY KEY,
  token_hash CHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
