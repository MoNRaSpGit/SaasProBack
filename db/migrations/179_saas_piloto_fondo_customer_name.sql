-- Piloto (10/12/2026, pedido explicito): al "Enviar" desde la tablet se
-- puede poner un nombre opcional para el pedido (ej. el del cliente). NULL =
-- sin nombre, se ve como antes ("Pedido 1").
ALTER TABLE saas_piloto_fondo_cart ADD COLUMN customer_name VARCHAR(60) NULL AFTER items;
