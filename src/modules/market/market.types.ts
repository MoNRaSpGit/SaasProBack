import type { MarketFeature } from "./market-plans";

export type MarketRole = "admin" | "operario";

// Usuario ya autenticado: tenantId SIEMPRE sale de la sesion.
export type MarketUser = {
  userId: number;
  username: string;
  fullName: string | null;
  role: MarketRole;
  tenantId: number;
  tenantSlug: string;
  tenantName: string;
  plan: string;
  features: MarketFeature[];
};

export type MarketPaymentMethod = "efectivo" | "tarjeta" | "credito";

export type MarketProduct = {
  id: number;
  name: string;
  barcode: string;
  price: number;
  stock: number;
  status: "active" | "inactive";
  createdAt: string;
  updatedAt: string;
};

export type MarketSale = {
  id: number;
  totalAmount: number;
  itemsCount: number;
  paymentMethod: MarketPaymentMethod;
  createdAt: string;
};

// Ganancia estimada = 30% de las ventas (igual que Piloto/Mauro). Cuando haya costos por
// producto se reemplaza por la ganancia real.
export const MARKET_PROFIT_MARGIN_RATIO = 0.3;

export type MarketSaleMovementItem = { name: string; quantity: number; unitPrice: number; lineTotal: number };

export type MarketSaleMovement = {
  id: number;
  displayNumber: number;
  createdAt: string;
  totalAmount: number;
  paymentMethod: MarketPaymentMethod;
  userName: string | null;
  items: MarketSaleMovementItem[];
};

// Caja de un turno para el Panel de control: lo que deberia haber = caja inicial + efectivo + cobros de cuenta.
export type MarketCashBox = {
  sessionId: number;
  shiftName: string;
  userName: string;
  isOpen: boolean;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  cashSales: number;
  cardSales: number;
  creditSales: number;
  accountPayments: number;
  cashPayments: number; // pagos que salieron de la caja (pestana Pagos)
  expectedCash: number;
};

export type MarketCashPayment = { id: number; description: string; amount: number; userName: string | null; createdAt: string };

export type MarketPaymentTotals = { efectivo: { amount: number; count: number }; tarjeta: { amount: number; count: number }; credito: { amount: number; count: number } };

export type MarketSalesSummary = {
  date: string;
  salesCount: number;
  totalAmount: number;
  // null = el usuario no puede ver la ganancia (operario): el servidor ni la manda.
  profitAmount: number | null;
  profitMarginRatio: number | null;
  sales: MarketSaleMovement[];
  accountPayments: { id: number; clientName: string; amount: number; createdAt: string }[];
  accountPaymentsAmount: number;
  // Ventas del dia por medio de pago (efectivo / POS / cuenta corriente).
  byMethod: MarketPaymentTotals;
  // Cajas de los turnos (ver MarketCashBox). Las completa el controlador segun quien mira.
  cashBoxes: MarketCashBox[];
  // Pagos que salieron de la caja hoy (pestana Pagos). Los completa el controlador.
  cashPayments?: MarketCashPayment[];
  shiftClosures?: MarketShiftClosure[];
};

export type MarketClient = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  createdAt: string;
  deletedAt: string | null;
};

export type MarketAccountEntryItem = { productName: string; quantity: number; unitPrice: number };

export type MarketAccountEntry = {
  id: number;
  clientId: number;
  saleId: number | null;
  total: number;
  items: MarketAccountEntryItem[];
  createdAt: string;
  closedByPaymentId: number | null;
  voided: boolean;
};

export type MarketAccountPayment = {
  id: number;
  clientId: number;
  amount: number;
  createdAt: string;
  closedByPaymentId: number | null;
  voided: boolean;
};

export type MarketShift = { id: number; name: string; sortOrder: number; active: boolean };

export type MarketShiftSession = {
  id: number;
  shiftId: number | null;
  shiftName: string;
  userId: number;
  userName: string;
  openingCash: number;
  openedAt: string;
  closedAt: string | null;
  countedCash: number | null;
  expectedCash: number | null;
  difference: number | null;
};

export type MarketEvent = { id: number; kind: string; summary: string; userName: string | null; createdAt: string };

// Puntos (19/12/2026): clientes de puntos, separados de los de cuenta corriente.
export type MarketPointsClient = { id: number; name: string; phone: string | null; points: number; createdAt: string };
// Lo que paso con los puntos en una venta (va al ticket): "Tenia 20, sumo +5, ahora 25".
export type MarketPointsAward = { clientId: number; clientName: string; before: number; added: number; after: number };

// Ticket de cierre de caja de un turno (19/12/2026).
export type MarketShiftReport = {
  session: MarketShiftSession;
  note: string | null;
  expectedCash: number;
  cash: { total: number; count: number };
  card: { total: number; count: number };
  credit: { total: number; count: number };
  cashPayments: MarketCashPayment[];
  cashPaymentsTotal: number;
  credits: { clientName: string; amount: number }[];
  accountPayments: { clientName: string; amount: number }[];
  accountPaymentsTotal: number;
  totalOwed: number;
};

// Cierre de caja como movimiento del Panel (30/12/2026). El detalle completo sale de sessionReport.
export type MarketShiftClosure = {
  sessionId: number;
  shiftName: string;
  userName: string;
  closedAt: string;
  expectedCash: number;
  countedCash: number | null;
  difference: number | null;
};
