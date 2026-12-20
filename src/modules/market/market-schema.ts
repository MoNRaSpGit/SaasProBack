// Logic Lab Market: tablas POR CLIENTE (decidido 18/12/2026).
//
// Cada cliente (tenant) tiene sus propias tablas: saas_market_t<id>_products, _sales, etc.
// Un error en una consulta no puede mezclar datos de dos clientes porque cada consulta apunta
// directo a las tablas de UN cliente. El id sale SIEMPRE de la sesion (nunca de lo que escribe
// el usuario) y ademas se valida como entero positivo en tenantTable().
//
// Esta es la UNICA fuente del esquema por cliente. Para cambiarlo: subir MARKET_SCHEMA_VERSION,
// agregar el paso en MARKET_UPGRADES y correr scripts/upgrade-market-tenants.js (recorre todos
// los clientes). Los CREATE son idempotentes (IF NOT EXISTS).

export const MARKET_SCHEMA_VERSION = 4;

export type MarketTable =
  | "products"
  | "sales"
  | "sale_items"
  | "clients"
  | "account_entries"
  | "account_payments"
  | "shifts"
  | "shift_sessions"
  | "events"
  | "cash_payments"
  | "points_clients"
  | "points_moves";

// Nombre real de una tabla de un cliente. Solo acepta ids enteros positivos.
export function tenantTable(tenantId: number, table: MarketTable): string {
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error("tenantId invalido");
  }
  return `saas_market_t${tenantId}_${table}`;
}

// {p} = prefijo del cliente (saas_market_t<id>_). Orden importa por las claves foraneas.
const TABLES_DDL: Array<[MarketTable, string]> = [
  [
    "products",
    `CREATE TABLE IF NOT EXISTS {p}products (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      name VARCHAR(180) NOT NULL,
      barcode VARCHAR(80) NOT NULL,
      barcode_normalized VARCHAR(80) NOT NULL,
      price DECIMAL(12,2) NOT NULL DEFAULT 0,
      stock DECIMAL(12,2) NOT NULL DEFAULT 0,
      status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_{p}products_barcode (barcode_normalized),
      KEY idx_{p}products_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  ],
  [
    "shifts",
    // Turnos configurables por cliente (Turno 1 / Turno 2, Manana / Noche...).
    `CREATE TABLE IF NOT EXISTS {p}shifts (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(60) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ],
  [
    "shift_sessions",
    // Un turno trabajado por un operario: caja inicial al abrir, conteo al cerrar.
    `CREATE TABLE IF NOT EXISTS {p}shift_sessions (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      shift_id INT NULL,
      shift_name VARCHAR(60) NOT NULL,
      user_id INT NOT NULL,
      user_name VARCHAR(80) NOT NULL,
      opening_cash DECIMAL(12,2) NOT NULL DEFAULT 0,
      opened_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      closed_at DATETIME NULL,
      counted_cash DECIMAL(12,2) NULL,
      expected_cash DECIMAL(12,2) NULL,
      note VARCHAR(200) NULL,
      KEY idx_{p}shift_sessions_opened (opened_at),
      KEY idx_{p}shift_sessions_user (user_id, closed_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ],
  [
    "sales",
    `CREATE TABLE IF NOT EXISTS {p}sales (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      items_count INT UNSIGNED NOT NULL DEFAULT 0,
      payment_method ENUM('efectivo', 'tarjeta', 'credito') NOT NULL DEFAULT 'efectivo',
      status ENUM('confirmed', 'cancelled') NOT NULL DEFAULT 'confirmed',
      shift_session_id INT NULL,
      user_name VARCHAR(80) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_{p}sales_created (created_at),
      KEY idx_{p}sales_shift (shift_session_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  ],
  [
    "sale_items",
    `CREATE TABLE IF NOT EXISTS {p}sale_items (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      sale_id BIGINT UNSIGNED NOT NULL,
      product_id BIGINT UNSIGNED NULL,
      product_name VARCHAR(180) NOT NULL,
      unit_price DECIMAL(12,2) NOT NULL,
      quantity INT UNSIGNED NOT NULL,
      line_total DECIMAL(12,2) NOT NULL,
      stock_taken DECIMAL(12,2) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_{p}sale_items_sale (sale_id),
      CONSTRAINT fk_{p}sale_items_sale FOREIGN KEY (sale_id) REFERENCES {p}sales (id) ON DELETE CASCADE,
      CONSTRAINT fk_{p}sale_items_product FOREIGN KEY (product_id) REFERENCES {p}products (id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  ],
  [
    "clients",
    `CREATE TABLE IF NOT EXISTS {p}clients (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      phone VARCHAR(40) NULL,
      address VARCHAR(200) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deleted_at DATETIME NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ],
  [
    "account_entries",
    // Cuenta corriente con historial: nada se borra; al saldar, lo abierto queda "cerrado" por el pago.
    `CREATE TABLE IF NOT EXISTS {p}account_entries (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      client_id INT NOT NULL,
      sale_id BIGINT UNSIGNED NULL,
      total DECIMAL(10,2) NOT NULL,
      items JSON NOT NULL,
      request_id VARCHAR(64) NULL,
      closed_by_payment_id INT NULL,
      voided_at DATETIME NULL,
      void_reason VARCHAR(200) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_{p}entry_request (request_id),
      CONSTRAINT fk_{p}entry_client FOREIGN KEY (client_id) REFERENCES {p}clients (id),
      CONSTRAINT fk_{p}entry_sale FOREIGN KEY (sale_id) REFERENCES {p}sales (id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ],
  [
    "account_payments",
    `CREATE TABLE IF NOT EXISTS {p}account_payments (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      client_id INT NOT NULL,
      amount DECIMAL(10,2) NOT NULL,
      request_id VARCHAR(64) NOT NULL,
      shift_session_id INT NULL,
      user_name VARCHAR(80) NULL,
      closed_by_payment_id INT NULL,
      voided_at DATETIME NULL,
      void_reason VARCHAR(200) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_{p}payment_request (request_id),
      KEY idx_{p}payment_client (client_id, created_at),
      KEY idx_{p}payment_created (created_at),
      KEY idx_{p}payment_shift (shift_session_id),
      CONSTRAINT fk_{p}payment_client FOREIGN KEY (client_id) REFERENCES {p}clients (id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ],
  [
    "events",
    // Pestana Monitoreo: solo lo IMPORTANTE (cambios de precio/nombre/stock, altas, cobros, turnos).
    // Las ventas comunes NO se anotan aca.
    `CREATE TABLE IF NOT EXISTS {p}events (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      kind VARCHAR(40) NOT NULL,
      summary VARCHAR(240) NOT NULL,
      user_name VARCHAR(80) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_{p}events_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ],
  [
    "points_clients",
    // Puntos (19/12/2026): clientes de puntos, SEPARADOS de los de cuenta corriente (nombre + telefono).
    `CREATE TABLE IF NOT EXISTS {p}points_clients (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(80) NOT NULL,
      phone VARCHAR(30) NULL,
      phone_norm VARCHAR(20) NULL,
      points INT NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_{p}points_phone (phone_norm),
      KEY idx_{p}points_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ],
  [
    "points_moves",
    // Cada suma o canje de puntos. Una venta suma una sola vez (sale_id unico).
    `CREATE TABLE IF NOT EXISTS {p}points_moves (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      client_id INT NOT NULL,
      sale_id INT NULL,
      delta INT NOT NULL,
      balance_after INT NOT NULL,
      reason VARCHAR(80) NOT NULL,
      user_name VARCHAR(80) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_{p}points_sale (sale_id),
      KEY idx_{p}points_client (client_id, created_at),
      CONSTRAINT fk_{p}points_client FOREIGN KEY (client_id) REFERENCES {p}points_clients (id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ],
  [
    "cash_payments",
    // Pagos que salen de la caja (18/12/2026): "Coca-Cola $1500". Restan de la caja del turno.
    `CREATE TABLE IF NOT EXISTS {p}cash_payments (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      description VARCHAR(120) NOT NULL,
      amount DECIMAL(10,2) NOT NULL,
      request_id VARCHAR(64) NOT NULL,
      shift_session_id INT NULL,
      user_name VARCHAR(80) NULL,
      voided_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_{p}cashpay_request (request_id),
      KEY idx_{p}cashpay_created (created_at),
      KEY idx_{p}cashpay_shift (shift_session_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ]
];

// Pasos para clientes que ya existen cuando se sube MARKET_SCHEMA_VERSION. La clave es la
// version a la que se llega; el valor, las sentencias ({p} = prefijo).
export const MARKET_UPGRADES: Record<number, string[]> = {
  // v4 (20/12/2026): cuanto stock desconto cada renglon, para devolverlo al eliminar una venta.
  4: [`ALTER TABLE {p}sale_items ADD COLUMN stock_taken DECIMAL(12,2) NULL`],
  // v3 (19/12/2026): puntos de clientes (pestana Puntos).
  3: [
    `CREATE TABLE IF NOT EXISTS {p}points_clients (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(80) NOT NULL,
      phone VARCHAR(30) NULL,
      phone_norm VARCHAR(20) NULL,
      points INT NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_{p}points_phone (phone_norm),
      KEY idx_{p}points_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS {p}points_moves (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      client_id INT NOT NULL,
      sale_id INT NULL,
      delta INT NOT NULL,
      balance_after INT NOT NULL,
      reason VARCHAR(80) NOT NULL,
      user_name VARCHAR(80) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_{p}points_sale (sale_id),
      KEY idx_{p}points_client (client_id, created_at),
      CONSTRAINT fk_{p}points_client FOREIGN KEY (client_id) REFERENCES {p}points_clients (id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ],
  // v2 (18/12/2026): pagos que salen de la caja (pestana Pagos).
  2: [
    `CREATE TABLE IF NOT EXISTS {p}cash_payments (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      description VARCHAR(120) NOT NULL,
      amount DECIMAL(10,2) NOT NULL,
      request_id VARCHAR(64) NOT NULL,
      shift_session_id INT NULL,
      user_name VARCHAR(80) NULL,
      voided_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_{p}cashpay_request (request_id),
      KEY idx_{p}cashpay_created (created_at),
      KEY idx_{p}cashpay_shift (shift_session_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  ]
};

function withPrefix(sql: string, tenantId: number): string {
  // tenantTable() valida el id; el prefijo se arma con el mismo formato.
  const prefix = tenantTable(tenantId, "products").replace(/products$/, "");
  return sql.replace(/\{p\}/g, prefix);
}

// Sentencias para crear todas las tablas de un cliente nuevo.
export function buildTenantDdl(tenantId: number): string[] {
  return TABLES_DDL.map(([, ddl]) => withPrefix(ddl, tenantId));
}

export function buildUpgradeSql(tenantId: number, fromVersion: number): string[] {
  const statements: string[] = [];
  for (let version = fromVersion + 1; version <= MARKET_SCHEMA_VERSION; version += 1) {
    for (const sql of MARKET_UPGRADES[version] ?? []) statements.push(withPrefix(sql, tenantId));
  }
  return statements;
}
