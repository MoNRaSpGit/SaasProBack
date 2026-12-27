// Horario semanal de una peluqueria (editable por el dueño mas adelante).
// days: clave = dia de la semana (0 = domingo ... 6 = sabado); un dia sin clave
// es dia cerrado; cada dia puede tener varios tramos (turno cortado).
export type PeluqueriaSchedule = {
  slotMinutes: number;
  days: Record<string, Array<[string, string]>>;
  // Turnos "activables" (03/12/2026, Lalita): la dueña los puede cerrar un dia
  // puntual. Los cargamos nosotros; la pantalla de Configuracion no los toca.
  optionalTimes?: string[];
  // Un solo boton (03/12/2026): true = los turnos activables estan abiertos
  // todos los dias. Por defecto (false/ausente) quedan ocupados.
  optionalOpen?: boolean;
  // Hasta cuantos dias (corridos, contando hoy) se puede reservar. Sin valor: 14 dias habiles.
  maxDays?: number;
  // Dias puntuales que el local no trabaja (19/12/2026, "YYYY-MM-DD"). Solo viaja en el horario PUBLICO
  // (lo arma el servidor desde saas_peluqueria_closed_days); nunca se guarda en schedule_json.
  closedDates?: string[];
};

export type PeluqueriaBarber = { id: number; name: string };

// Servicio que la clienta elige al reservar (03/12/2026). group agrupa en
// pantalla (ej. "Manos", "Pies"). Un local sin servicios no pide elegir.
export type PeluqueriaServiceItem = { id: string; group: string; name: string; price: number | null };

// Estilos de colores (03/12/2026). "estandar" = el oscuro de siempre.
export const PELUQUERIA_THEMES = ["estandar", "rosa", "nude", "lavanda", "verdeagua", "celeste", "durazno", "dorado"];

export type PeluqueriaSalonPublic = {
  slug: string;
  name: string;
  logoUrl: string | null;
  barbers: PeluqueriaBarber[];
  schedule: PeluqueriaSchedule;
  services: PeluqueriaServiceItem[];
  theme: string;
  // "Mis trabajos" (18/12/2026): links de fotos (Cloudinary). Vacio = sin pestaña.
  galleryEnabled: boolean;
  gallery: string[];
  // Cartel de condiciones que la clienta acepta antes de reservar (null = no hay).
  policy: string | null;
};

export type PeluqueriaGalleryPhoto = { id: string; url: string };

export type PeluqueriaReservation = {
  id: number;
  barberId: number | null;
  peluquero: string;
  date: string;
  time: string;
  clientName: string;
  clientPhone: string;
  clientVisits: number;
  service: string | null;
  createdAt: string;
};

export type PeluqueriaAdminSettings = {
  schedule: PeluqueriaSchedule;
  // Activaciones (19/12/2026): cartel de condiciones, precios visibles y la lista de precios completa.
  policyEnabled: boolean;
  // Sumar trabajadores: activacion con costo (19/12/2026).
  extraWorkersEnabled: boolean;
  policyText: string;
  showPrices: boolean;
  services: PeluqueriaServiceItem[];
  // Dias que el local no trabaja, de hoy en adelante (19/12/2026).
  closedDates: string[];
  barbers: Array<{ id: number; name: string; active: boolean }>;
  theme: string;
  galleryEnabled: boolean;
  gallery: PeluqueriaGalleryPhoto[];
};

export type PeluqueriaBusySlot = {
  date: string;
  time: string;
};

export type PeluqueriaOwner = {
  id: number;
  username: string;
  salonId: number;
  salonSlug: string;
  salonName: string;
};

// Seccion "Vistas" del dueño (27/12/2026).
export type PeluqueriaViewStats = {
  days: number;
  visits: number;
  perDay: { date: string; visits: number }[];
  actions: { prices: number; gallery: number; calendar: number; bookTap: number; booked: number; cancelled: number };
  // Lista de lo que paso, lo mas nuevo primero (como Movimientos). Tope: 200.
  feed: PeluqueriaViewFeedItem[];
};

export type PeluqueriaViewFeedKind = "visit" | "prices" | "gallery" | "calendar" | "bookTap" | "booked" | "cancelled";
export type PeluqueriaViewFeedItem = { at: string; kind: PeluqueriaViewFeedKind; detail?: string };
