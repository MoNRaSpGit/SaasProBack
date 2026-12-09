-- Cruji (10/12/2026): restaurante nuevo, copia de las tablas de EME con prefijo saas_cruji_*.
-- Cada usuario trabaja en su propio espacio (workspace_id = id del usuario), igual que EME.
-- Sin candado (triggers) todavia: agregarlo cuando haya datos reales de un cliente.

CREATE TABLE IF NOT EXISTS `saas_cruji_users` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `username` varchar(40) NOT NULL,
  `password_hash` varchar(100) NOT NULL,
  `role` enum('admin','cliente') NOT NULL DEFAULT 'cliente',
  `display_name` varchar(80) NOT NULL DEFAULT '',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_cruji_users_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_sessions` (
  `token_hash` char(64) NOT NULL,
  `user_id` int unsigned NOT NULL,
  `expires_at` datetime NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`token_hash`),
  KEY `idx_cruji_sessions_user` (`user_id`),
  CONSTRAINT `fk_cruji_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `saas_cruji_users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_categories` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(60) NOT NULL,
  `position` int unsigned NOT NULL DEFAULT '0',
  `workspace_id` int unsigned NOT NULL DEFAULT '2',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_cruji_category_name` (`workspace_id`,`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_products` (
  `id` varchar(40) NOT NULL,
  `category_id` int unsigned NOT NULL,
  `name` varchar(120) NOT NULL,
  `price` decimal(10,2) NOT NULL,
  `cost` decimal(10,2) NOT NULL DEFAULT '0.00',
  `emoji` varchar(16) NOT NULL DEFAULT '🍽',
  `position` int unsigned NOT NULL DEFAULT '0',
  `active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `workspace_id` int unsigned NOT NULL DEFAULT '2',
  PRIMARY KEY (`id`),
  KEY `idx_cruji_product_category` (`category_id`,`position`),
  CONSTRAINT `fk_cruji_product_category` FOREIGN KEY (`category_id`) REFERENCES `saas_cruji_categories` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_product_ingredients` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `product_id` varchar(40) NOT NULL,
  `position` int unsigned NOT NULL DEFAULT '0',
  `name` varchar(80) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cruji_ingredient_product` (`product_id`,`position`),
  CONSTRAINT `fk_cruji_ingredient_product` FOREIGN KEY (`product_id`) REFERENCES `saas_cruji_products` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_clients` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(120) NOT NULL,
  `phone` varchar(40) NOT NULL DEFAULT '',
  `address` varchar(200) NOT NULL DEFAULT '',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `workspace_id` int unsigned NOT NULL DEFAULT '2',
  PRIMARY KEY (`id`),
  KEY `idx_cruji_client_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_client_payments` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `client_id` int unsigned NOT NULL,
  `amount` decimal(10,2) NOT NULL,
  `paid_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cruji_payment_client` (`client_id`,`paid_at`),
  CONSTRAINT `fk_cruji_payment_client` FOREIGN KEY (`client_id`) REFERENCES `saas_cruji_clients` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_couriers` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(80) NOT NULL,
  `active` tinyint(1) NOT NULL DEFAULT '1',
  `workspace_id` int unsigned NOT NULL DEFAULT '2',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_orders` (
  `id` varchar(30) NOT NULL,
  `number` int unsigned NOT NULL,
  `channel` enum('mesa','mostrador','whatsapp') NOT NULL,
  `kind` enum('salon','delivery','retiro') NOT NULL,
  `status` enum('por_aceptar','aceptado','en_camino','entregado','rechazado') NOT NULL,
  `table_no` int unsigned DEFAULT NULL,
  `note` varchar(500) NOT NULL DEFAULT '',
  `client_name` varchar(120) NOT NULL DEFAULT '',
  `phone` varchar(40) NOT NULL DEFAULT '',
  `address` varchar(200) NOT NULL DEFAULT '',
  `payment` enum('efectivo','tarjeta','cuenta','transferencia') NOT NULL DEFAULT 'efectivo',
  `client_id` int unsigned DEFAULT NULL,
  `courier_id` int unsigned DEFAULT NULL,
  `total` decimal(10,2) NOT NULL,
  `cost` decimal(10,2) NOT NULL DEFAULT '0.00',
  `created_at` datetime NOT NULL,
  `delivered_at` datetime DEFAULT NULL,
  `workspace_id` int unsigned NOT NULL DEFAULT '2',
  PRIMARY KEY (`id`),
  KEY `idx_cruji_order_created` (`created_at`),
  KEY `idx_cruji_order_status` (`status`),
  KEY `idx_cruji_order_client` (`client_id`),
  KEY `fk_cruji_order_courier` (`courier_id`),
  KEY `idx_cruji_order_number` (`workspace_id`,`number`),
  CONSTRAINT `fk_cruji_order_client` FOREIGN KEY (`client_id`) REFERENCES `saas_cruji_clients` (`id`),
  CONSTRAINT `fk_cruji_order_courier` FOREIGN KEY (`courier_id`) REFERENCES `saas_cruji_couriers` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_order_items` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `order_id` varchar(30) NOT NULL,
  `position` int unsigned NOT NULL DEFAULT '0',
  `product_id` varchar(40) DEFAULT NULL,
  `name` varchar(255) NOT NULL,
  `base_name` varchar(120) DEFAULT NULL,
  `price` decimal(10,2) NOT NULL,
  `qty` int unsigned NOT NULL,
  `note` varchar(160) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cruji_item_order` (`order_id`,`position`),
  KEY `fk_cruji_item_product` (`product_id`),
  CONSTRAINT `fk_cruji_item_order` FOREIGN KEY (`order_id`) REFERENCES `saas_cruji_orders` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_cruji_item_product` FOREIGN KEY (`product_id`) REFERENCES `saas_cruji_products` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_order_item_mods` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `item_id` int unsigned NOT NULL,
  `kind` enum('extra','removed') NOT NULL,
  `label` varchar(80) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cruji_mod_item` (`item_id`),
  CONSTRAINT `fk_cruji_mod_item` FOREIGN KEY (`item_id`) REFERENCES `saas_cruji_order_items` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_register_sessions` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `opened_at` datetime NOT NULL,
  `opening_amount` decimal(10,2) NOT NULL DEFAULT '0.00',
  `closed_at` datetime DEFAULT NULL,
  `closed_by` enum('manual','auto') DEFAULT NULL,
  `opening_set` tinyint(1) NOT NULL DEFAULT '0',
  `workspace_id` int unsigned NOT NULL DEFAULT '2',
  PRIMARY KEY (`id`),
  KEY `idx_cruji_register_open` (`closed_at`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_register_expenses` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `session_id` int unsigned NOT NULL,
  `description` varchar(120) NOT NULL,
  `amount` decimal(10,2) NOT NULL,
  `created_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cruji_register_expense_session` (`session_id`),
  CONSTRAINT `fk_cruji_register_expense_session` FOREIGN KEY (`session_id`) REFERENCES `saas_cruji_register_sessions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_stock_moves` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `workspace_id` int unsigned NOT NULL,
  `product_id` varchar(40) NOT NULL,
  `delta` int NOT NULL,
  `reason` varchar(20) NOT NULL,
  `order_id` varchar(30) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_cruji_stock_product` (`workspace_id`,`product_id`),
  KEY `idx_cruji_stock_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_meta` (
  `id` tinyint unsigned NOT NULL,
  `version` int unsigned NOT NULL DEFAULT '0',
  `workspace_id` int unsigned NOT NULL DEFAULT '2',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_cruji_meta_workspace` (`workspace_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;

CREATE TABLE IF NOT EXISTS `saas_cruji_activity_log` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `visitor_id` varchar(40) NOT NULL,
  `event` varchar(20) NOT NULL,
  `detail` varchar(200) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  `occurred_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cruji_activity_occurred` (`occurred_at`),
  KEY `idx_cruji_activity_visitor` (`visitor_id`,`occurred_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;;
