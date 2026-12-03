-- Reservas (03/12/2026, Lalita): turnos "activables". La dueña cierra un turno
-- de un dia puntual (ej. el de 11 a 13) y para las clientas queda ocupado.
-- Que horarios se pueden cerrar va en schedule_json.optionalTimes. Aditivo.
CREATE TABLE IF NOT EXISTS saas_peluqueria_closed_slots (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  salon_id INT UNSIGNED NOT NULL,
  slot_date DATE NOT NULL,
  slot_time VARCHAR(5) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_peluqueria_closed_slot (salon_id, slot_date, slot_time),
  CONSTRAINT fk_peluqueria_closed_salon FOREIGN KEY (salon_id) REFERENCES saas_peluqueria_salons (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
