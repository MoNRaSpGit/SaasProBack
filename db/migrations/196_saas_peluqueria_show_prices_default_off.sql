-- Reservas (22/12/2026): los precios visibles para los clientes del local arrancan APAGADOS en los locales nuevos
-- (el dueño los prende desde Configuracion > Activaciones). Los locales que ya existen no cambian, salvo JC Barber
-- (slug juan), a pedido explicito del usuario.
ALTER TABLE saas_peluqueria_salons ALTER COLUMN show_prices SET DEFAULT 0;
UPDATE saas_peluqueria_salons SET show_prices = 0 WHERE slug = 'juan';
