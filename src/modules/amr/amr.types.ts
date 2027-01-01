export type AmrBusiness = {
  name: string;
  phone?: string;
  address?: string;
  payments?: string;
  delivery?: string;
  // Dia de la semana (0 = domingo) -> [abre, cierra]. Sin la clave = cerrado.
  hours: Record<string, [string, string]>;
  holidays: string[];
};

export type AmrSpace = { id: number; business: AmrBusiness; catalog: string; version: number; dailyLimit: number };
export type AmrProduct = { id: number; name: string; price: number };
export type AmrOrderItem = { name: string; quantity: number; price: number; subtotal: number };
export type AmrCard = {
  chat: string;
  at: string;
  state: "client" | "query" | "new";
  orders: Array<{ id: number; name: string; phone: string; address: string; items: AmrOrderItem[]; total: number }>;
  visits: Array<{ name: string; date: string; time: string; reason: string }>;
  notes: Array<{ name: string; contact: string; message: string }>;
  queries: string[];
};
