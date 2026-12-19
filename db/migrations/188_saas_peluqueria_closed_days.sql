-- Reservas (19/12/2026): dias puntuales que el local NO trabaja (ej. 25/12). Ese dia los clientes no
-- pueden reservar y el calendario lo muestra Cerrado. Lo marca el dueño en Configuracion.
CREATE TABLE IF NOT EXISTS saas_peluqueria_closed_days (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  salon_id INT NOT NULL,
  closed_date DATE NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_peluqueria_closed_day (salon_id, closed_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
