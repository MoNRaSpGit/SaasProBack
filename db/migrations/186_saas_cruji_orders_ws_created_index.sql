-- Cruji (18/12/2026): la app pide los pedidos por espacio (workspace_id) y fecha (created_at) en cada
-- refresco y en cada cambio. Con este indice MySQL va directo a esos pedidos en vez de recorrer la tabla.
ALTER TABLE saas_cruji_orders ADD INDEX idx_cruji_order_ws_created (workspace_id, created_at);
