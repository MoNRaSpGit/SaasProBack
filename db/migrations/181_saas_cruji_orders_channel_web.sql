-- Cruji (11/12/2026, pedido explicito): los pedidos que hace el cliente desde
-- la web de pedidos (frontend-cruji-menu) llegan al sistema como "por aceptar",
-- con canal "web".
ALTER TABLE saas_cruji_orders MODIFY COLUMN channel ENUM('mesa','mostrador','whatsapp','web') NOT NULL;
