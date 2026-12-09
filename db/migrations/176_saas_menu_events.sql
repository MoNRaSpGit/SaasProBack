-- Registro de uso del link de pedidos de la pizzeria (frontend-eme-menu, 09/12/2026):
-- quien entro, que miro y si mando el pedido por WhatsApp. Para Movimientos.
-- No hay login: "quien" es un id que el navegador genera solo (visitor_id); los que
-- empiezan con "yo-" son dispositivos NUESTROS. Nunca se guarda nombre, direccion ni IP.
-- occurred_at en UTC.
CREATE TABLE IF NOT EXISTS saas_menu_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  occurred_at DATETIME NOT NULL,
  event VARCHAR(20) NOT NULL,
  detail VARCHAR(200) NULL,
  visitor_id VARCHAR(40) NOT NULL,
  KEY idx_menu_events_occurred (occurred_at),
  KEY idx_menu_events_visitor (visitor_id, occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
