-- Piloto: lista de precios de Frutas y verduras (10/12/2026, pedido
-- explicito): en la tablet se ve la lista y cada precio se edita con
-- "Editar". Una fila por fruta/verdura (el nombre es la clave; la lista de
-- nombres la arma el frontend).
CREATE TABLE IF NOT EXISTS saas_piloto_fruit_prices (
  name VARCHAR(60) NOT NULL PRIMARY KEY,
  price DECIMAL(12,2) NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
