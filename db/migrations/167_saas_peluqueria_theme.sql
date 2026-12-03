-- Reservas (03/12/2026): estilo de colores del local. Lo elige el dueño en su
-- panel y lo ven sus clientes en el link. NULL = "estandar" (el de siempre).
ALTER TABLE saas_peluqueria_salons
  ADD COLUMN theme VARCHAR(20) NULL;
