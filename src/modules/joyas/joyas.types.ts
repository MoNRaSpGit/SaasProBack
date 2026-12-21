export type JoyasRole = "admin" | "vendedor";
export type JoyasPaymentMethod = "efectivo" | "tarjeta" | "transferencia";

export type JoyasUser = { userId: number; username: string; name: string; role: JoyasRole };

export type JoyasSettings = { shopName: string; monthGoal: number | null; defaultCommissionPct: number; defaultMarginPct: number };

export type JoyasProduct = { id: number; name: string; category: string; price: number; cost: number | null; stock: number; active: boolean };

export type JoyasSaleItem = { name: string; quantity: number; unitPrice: number; lineTotal: number };

export type JoyasSale = {
  id: number;
  sellerId: number;
  sellerName: string;
  total: number;
  // Solo para la duena: el vendedor no ve costos ni ganancia.
  profit: number | null;
  commission: number;
  paymentMethod: JoyasPaymentMethod;
  customerName: string | null;
  note: string | null;
  createdAt: string;
  items: JoyasSaleItem[];
};

export type JoyasSellerStats = {
  id: number;
  name: string;
  username: string;
  active: boolean;
  commissionPct: number;
  goalAmount: number | null;
  total: number;
  count: number;
  commission: number;
  // De todo el tiempo (no del periodo): lo que se le entrego, lo que vendio y lo que tiene en mano.
  delivered: number;
  soldAll: number;
  commissionAll: number;
};

export type JoyasDelivery = { id: number; sellerId: number; amount: number; note: string | null; createdAt: string };

export type JoyasRankingRow = { sellerId: number; name: string; active: boolean; total: number; count: number; commission: number; share: number };
