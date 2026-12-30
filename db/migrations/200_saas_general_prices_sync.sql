-- Base general (30/12/2026): precio de referencia y reparto de los productos nuevos a las 3:00. Aditiva.
ALTER TABLE saas_general_products ADD COLUMN price DECIMAL(12,2) NULL;
ALTER TABLE saas_general_product_log ADD COLUMN distributed_at DATETIME NULL;
CREATE TABLE IF NOT EXISTS saas_general_sync_log (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  shop VARCHAR(80) NOT NULL,
  table_name VARCHAR(80) NOT NULL,
  added INT NOT NULL,
  barcodes MEDIUMTEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_general_sync_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
