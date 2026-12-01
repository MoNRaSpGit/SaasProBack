-- EME (01/12/2026): stock de bebidas. Cada cambio de stock es un movimiento
-- (venta, anulacion, edicion, ajuste); el stock de un producto es la SUMA de
-- sus movimientos. Solo agrega una tabla: no toca nada de lo que ya existe.
-- Se controlan los productos de la categoria "Bebidas" de cada espacio.

CREATE TABLE IF NOT EXISTS saas_eme_stock_moves (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  workspace_id INT UNSIGNED NOT NULL,
  product_id VARCHAR(40) NOT NULL,
  delta INT NOT NULL,
  reason VARCHAR(20) NOT NULL,
  order_id VARCHAR(30) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_eme_stock_product (workspace_id, product_id),
  KEY idx_eme_stock_order (order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
