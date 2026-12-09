-- EME (09/12/2026): el numero de pedido vuelve a 1 cada vez que se cierra la caja
-- (pedido explicito de la clienta). Por eso (workspace_id, number) deja de ser unico:
-- el identificador del pedido (id) pasa a incluir la caja (o<n>s<caja>), asi no choca.
ALTER TABLE saas_eme_orders
  DROP INDEX uq_eme_order_number,
  ADD KEY idx_eme_order_number (workspace_id, number);
