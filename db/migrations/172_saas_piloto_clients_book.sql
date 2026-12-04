-- Piloto (04/12/2026): cada cliente de cuenta corriente es del "cuaderno" o
-- de la "libreta" (dos listas en papel que ya usa el local). Al fiar se elige
-- primero cuaderno o libreta y despues el cliente. Los que ya estaban = libreta.
ALTER TABLE saas_piloto_clients
  ADD COLUMN book ENUM('cuaderno','libreta') NOT NULL DEFAULT 'libreta' AFTER address;
