// Carga inicial de Cruji (10/12/2026): usuario, repartidores y un menu de EJEMPLO.
// Idempotente: si el usuario ya existe no lo toca (ni la clave). Los productos y repartidores
// solo se cargan si el espacio todavia no tiene ninguno.
//   node scripts/seed-cruji.js                 -> crea el usuario "cruji" con una clave al azar (se imprime UNA vez)
//   CRUJI_PASSWORD=xxxx node scripts/seed-cruji.js   -> usa esa clave
//   node scripts/seed-cruji.js --reset-password      -> pone una clave nueva al usuario existente
//   node scripts/seed-cruji.js --update-ingredients  -> actualiza solo las opciones/ingredientes de los productos de MENU (por nombre)
//   node scripts/seed-cruji.js --replace-menu        -> borra los productos del espacio y carga los de MENU (solo mientras no haya pedidos)
const fs = require("fs");
const { randomBytes } = require("node:crypto");
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");

function loadEnvFile() {
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    if (!line || line.trim().startsWith("#")) continue;
    const idx = line.indexOf("=");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    if (key && !(key in process.env)) process.env[key] = line.slice(idx + 1).trim();
  }
}

function newPassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from(randomBytes(10), (byte) => alphabet[byte % alphabet.length]).join("");
}

// [categoria, [[nombre, precio, costo, [ingredientes]], ...]]
// 10/12/2026: Cruji vende COMBOS (Combo 1 al 8), cada uno con su precio (entre 400 y 600, a afinar).
const MENU = [
  // Cada combo lleva piezas de pollo y UNA opcion a elegir al tomar el pedido ("A / B"): salen en la comanda.
  // Opciones de ejemplo (11/12/2026) hasta que el cliente pase los combos reales.
  ["Combos", [
    ["Combo 1", 400, 180, ["2 piezas de pollo", "Papas / Arroz con cebolla"]],
    ["Combo 2", 430, 195, ["2 piezas de pollo", "Papas / Ensalada"]],
    ["Combo 3", 460, 210, ["3 piezas de pollo", "Arroz con cebolla / Ensalada"]],
    ["Combo 4", 490, 225, ["3 piezas de pollo", "Papas / Arroz con cebolla"]],
    ["Combo 5", 520, 240, ["4 piezas de pollo", "Papas / Ensalada"]],
    ["Combo 6", 550, 255, ["4 piezas de pollo", "Arroz con cebolla / Ensalada"]],
    ["Combo 7", 580, 270, ["6 piezas de pollo", "Papas / Arroz con cebolla"]],
    ["Combo 8", 600, 285, ["8 piezas de pollo", "Papas / Ensalada"]]
  ]]
];
// Clientes de prueba para la cuenta corriente.
const DEMO_CLIENTS = ["Ramón", "María", "Juan"];
const COURIERS = ["Marco", "María"];

async function main() {
  loadEnvFile();
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  const reset = process.argv.includes("--reset-password");
  const [found] = await connection.query("SELECT id FROM saas_cruji_users WHERE username = 'cruji'");
  let user = found[0];
  let printed = null;
  if (!user || reset) {
    const password = process.env.CRUJI_PASSWORD || newPassword();
    // La clave se guarda normalizada (sin espacios ni mayusculas): ver normalizePassword en cruji-auth.service.ts.
    const hash = await bcrypt.hash(password.replace(/\s+/g, "").toLowerCase(), 10);
    if (!user) {
      await connection.query("INSERT INTO saas_cruji_users (username, password_hash, role, display_name) VALUES ('cruji', ?, 'cliente', 'Cruji')", [hash]);
    } else {
      await connection.query("UPDATE saas_cruji_users SET password_hash = ? WHERE username = 'cruji'", [hash]);
      await connection.query("DELETE FROM saas_cruji_sessions WHERE user_id = ?", [user.id]);
    }
    printed = password;
    const [again] = await connection.query("SELECT id FROM saas_cruji_users WHERE username = 'cruji'");
    user = again[0];
  }
  const ws = user.id;

  const [[{ n: couriers }]] = await connection.query("SELECT COUNT(*) n FROM saas_cruji_couriers WHERE workspace_id = ?", [ws]);
  if (couriers === 0) for (const name of COURIERS) await connection.query("INSERT INTO saas_cruji_couriers (name, workspace_id) VALUES (?, ?)", [name, ws]);

  if (process.argv.includes("--replace-menu")) {
    const [[{ n: orders }]] = await connection.query("SELECT COUNT(*) n FROM saas_cruji_orders WHERE workspace_id = ?", [ws]);
    if (orders > 0) throw new Error("Hay pedidos: no se reemplaza el menu.");
    await connection.query("DELETE FROM saas_cruji_product_ingredients WHERE product_id IN (SELECT id FROM saas_cruji_products WHERE workspace_id = ?)", [ws]);
    await connection.query("DELETE FROM saas_cruji_products WHERE workspace_id = ?", [ws]);
    await connection.query("DELETE FROM saas_cruji_categories WHERE workspace_id = ?", [ws]);
  }

  // Solo actualiza los ingredientes/opciones de los productos de MENU que ya existen (por nombre). No toca pedidos ni precios.
  if (process.argv.includes("--update-ingredients")) {
    for (const [, items] of MENU) {
      for (const [name, , , ingredients] of items) {
        const [found] = await connection.query("SELECT id FROM saas_cruji_products WHERE workspace_id = ? AND name = ?", [ws, name]);
        if (!found[0]) continue;
        await connection.query("DELETE FROM saas_cruji_product_ingredients WHERE product_id = ?", [found[0].id]);
        for (const [index, ingredient] of ingredients.entries()) {
          await connection.query("INSERT INTO saas_cruji_product_ingredients (product_id, position, name) VALUES (?, ?, ?)", [found[0].id, index, ingredient]);
        }
      }
    }
  }

  const [[{ n: clientsCount }]] = await connection.query("SELECT COUNT(*) n FROM saas_cruji_clients WHERE workspace_id = ?", [ws]);
  if (clientsCount === 0) for (const name of DEMO_CLIENTS) await connection.query("INSERT INTO saas_cruji_clients (name, workspace_id) VALUES (?, ?)", [name, ws]);

  const [[{ n: products }]] = await connection.query("SELECT COUNT(*) n FROM saas_cruji_products WHERE workspace_id = ?", [ws]);
  if (products === 0) {
    let position = 0;
    for (const [categoryIndex, [category, items]] of MENU.entries()) {
      await connection.query("INSERT IGNORE INTO saas_cruji_categories (name, position, workspace_id) VALUES (?, ?, ?)", [category, categoryIndex, ws]);
      const [[{ id: categoryId }]] = await connection.query("SELECT id FROM saas_cruji_categories WHERE name = ? AND workspace_id = ?", [category, ws]);
      for (const [name, price, cost, ingredients] of items) {
        const id = `p${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
        await connection.query("INSERT INTO saas_cruji_products (id, category_id, name, price, cost, emoji, position, workspace_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [id, categoryId, name, price, cost, "🍗", position++, ws]);
        for (const [index, ingredient] of ingredients.entries()) {
          await connection.query("INSERT INTO saas_cruji_product_ingredients (product_id, position, name) VALUES (?, ?, ?)", [id, index, ingredient]);
        }
      }
    }
  }

  const [[{ n: nProducts }]] = await connection.query("SELECT COUNT(*) n FROM saas_cruji_products WHERE workspace_id = ?", [ws]);
  const [[{ n: nCouriers }]] = await connection.query("SELECT COUNT(*) n FROM saas_cruji_couriers WHERE workspace_id = ?", [ws]);
  console.log(`cruji-seed-ok espacio=${ws} productos=${nProducts} repartidores=${nCouriers}`);
  if (printed) console.log(`USUARIO: cruji   CLAVE: ${printed}   (se muestra solo ahora; no queda guardada en ningun archivo)`);
  else console.log("El usuario cruji ya existia: clave sin cambios.");
  await connection.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
