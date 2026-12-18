-- Logic Lab Market (18/12/2026): equipos vinculados. Un equipo (la tablet del comercio) queda
-- vinculado cuando el administrador entra con su clave; guarda una llave que SOLO sirve para abrir
-- sesion de operario (sin clave) en ese comercio. Se guarda el hash (sha256), nunca la llave.
-- Aditiva: solo crea una tabla nueva.
CREATE TABLE IF NOT EXISTS saas_market_devices (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL,
  key_hash CHAR(64) NOT NULL,
  label VARCHAR(80) NULL,
  created_by_user_id INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME NULL,
  revoked TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_saas_market_devices_key (key_hash),
  KEY idx_saas_market_devices_tenant (tenant_id),
  CONSTRAINT fk_saas_market_devices_tenant FOREIGN KEY (tenant_id) REFERENCES saas_market_tenants (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
