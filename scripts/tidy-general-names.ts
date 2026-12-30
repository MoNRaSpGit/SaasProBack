// Ordena mayusculas/minusculas de los nombres de la base GENERAL (30/12/2026). No toca las bases de los clientes.
//   npx ts-node -T scripts/tidy-general-names.ts            (solo muestra)
//   npx ts-node -T scripts/tidy-general-names.ts --apply    (guarda respaldo en Desktop\Respaldos-General y corrige)
import * as fs from "fs";
import * as mysql from "mysql2/promise";
import { tidyNameCase } from "../src/modules/general-catalog/general-catalog.service";

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const idx = line.indexOf("=");
  if (idx < 1 || line.startsWith("#")) continue;
  const key = line.slice(0, idx).trim();
  if (!(key in process.env)) process.env[key] = line.slice(idx + 1).trim();
}

(async () => {
  const conn = await mysql.createConnection(process.env.DATABASE_URL as string);
  const [rows] = (await conn.query("SELECT barcode, name FROM saas_general_products")) as unknown as [{ barcode: string; name: string }[]];
  const changes = rows.map((row) => ({ ...row, next: tidyNameCase(row.name) })).filter((row) => row.next !== row.name);
  console.log("productos", rows.length, "a corregir", changes.length);
  if (!process.argv.includes("--apply")) {
    const caps = changes.filter((row) => /[a-z]?[A-Z]{2,}/.test(row.name));
    for (const row of [...caps.slice(0, 45), ...changes.filter((_, i) => i % 60 === 0)]) console.log(row.name, " -> ", row.next);
  } else {
    const dir = "C:/Users/MoNRa/Desktop/Respaldos-General";
    fs.mkdirSync(dir, { recursive: true });
    const file = `${dir}/nombres-antes-${Date.now()}.json`;
    fs.writeFileSync(file, JSON.stringify(changes, null, 1));
    await conn.beginTransaction();
    for (let i = 0; i < changes.length; i += 200) {
      const part = changes.slice(i, i + 200);
      await conn.query(`UPDATE saas_general_products SET name = CASE barcode ${part.map(() => "WHEN ? THEN ?").join(" ")} ELSE name END WHERE barcode IN (?)`, [...part.flatMap((row) => [row.barcode, row.next]), part.map((row) => row.barcode)]);
    }
    await conn.commit();
    console.log("listo, respaldo en", file);
  }
  await conn.end();
})();
