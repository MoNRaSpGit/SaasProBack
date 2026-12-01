-- Reservas (01/12/2026): toques del dueño que queremos contar en Movimientos
-- (copiar el link de sus clientes o mandarlo por WhatsApp). Aditivo.
CREATE TABLE IF NOT EXISTS saas_peluqueria_events (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  salon_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  event VARCHAR(40) NOT NULL,
  occurred_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_peluqueria_event_time (occurred_at),
  CONSTRAINT fk_peluqueria_event_salon FOREIGN KEY (salon_id) REFERENCES saas_peluqueria_salons (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
