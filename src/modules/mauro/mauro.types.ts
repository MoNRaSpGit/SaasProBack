export type MauroPaymentMethod = "efectivo" | "tarjeta" | "credito";

export type MauroProduct = {
  id: number;
  name: string;
  barcode: string;
  price: number;
  stock: number;
  status: "active" | "inactive";
  createdAt: string;
  updatedAt: string;
};

export type MauroSale = {
  id: number;
  totalAmount: number;
  itemsCount: number;
  paymentMethod: MauroPaymentMethod;
  createdAt: string;
};

// Ganancia estimada = 30% de las ventas (igual que Piloto). Cuando haya
// costos por producto se reemplaza por la ganancia real.
export const MAURO_PROFIT_MARGIN_RATIO = 0.3;

export type MauroSaleMovementItem = { name: string; quantity: number; unitPrice: number; lineTotal: number };

export type MauroSaleMovement = {
  id: number;
  displayNumber: number;
  createdAt: string;
  totalAmount: number;
  paymentMethod: MauroPaymentMethod;
  items: MauroSaleMovementItem[];
};

export type MauroSalesSummary = {
  date: string;
  salesCount: number;
  totalAmount: number;
  profitAmount: number;
  profitMarginRatio: number;
  sales: MauroSaleMovement[];
  accountPayments: { id: number; clientName: string; amount: number; createdAt: string }[];
  accountPaymentsAmount: number;
};

export type MauroClient = {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  createdAt: string;
  deletedAt: string | null;
};

export type MauroAccountEntryItem = { productName: string; quantity: number; unitPrice: number };

export type MauroAccountEntry = {
  id: number;
  clientId: number;
  saleId: number | null;
  total: number;
  items: MauroAccountEntryItem[];
  createdAt: string;
  closedByPaymentId: number | null;
  voided: boolean;
};

export type MauroAccountPayment = {
  id: number;
  clientId: number;
  amount: number;
  createdAt: string;
  closedByPaymentId: number | null;
  voided: boolean;
};
