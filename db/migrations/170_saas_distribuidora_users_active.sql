-- Distribuidora (04/12/2026): usuarios desactivables SIN borrarlos (la
-- vendedora Valeria dejo de trabajar). Inactivo = no puede entrar y no
-- aparece en Comision ni en la grafica; sus ventas viejas quedan.
-- Reactivar: node scripts/set-distribuidora-user-active.js <usuario> 1
ALTER TABLE saas_distribuidora_users
  ADD COLUMN active TINYINT(1) NOT NULL DEFAULT 1;
