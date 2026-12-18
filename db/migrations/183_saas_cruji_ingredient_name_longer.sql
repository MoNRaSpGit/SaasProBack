-- Cruji (17/12/2026): una opcion de combo "A / B / C / D" (ej: Combo 9, 4 toppings) no entraba en 80 caracteres.
ALTER TABLE saas_cruji_product_ingredients MODIFY COLUMN name VARCHAR(160) NOT NULL;
