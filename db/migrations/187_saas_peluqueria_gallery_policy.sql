-- Reservas (18/12/2026, pedido para Lalita): seccion "Mis trabajos" (fotos en
-- Cloudinary, solo el link va a la base) y cartel de condiciones al reservar.
-- Todo es opcional por local: gallery_enabled = 0 y policy_text NULL = igual que antes.
ALTER TABLE saas_peluqueria_salons ADD COLUMN gallery_enabled TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE saas_peluqueria_salons ADD COLUMN gallery_json MEDIUMTEXT NULL;
ALTER TABLE saas_peluqueria_salons ADD COLUMN policy_text VARCHAR(400) NULL;
