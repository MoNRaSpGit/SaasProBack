import { describe, expect, it } from "vitest";
import { AmrRuleError, freeSlots, requireDate, requirePhone, searchByName } from "./amr.rules";

const business = { name: "x", hours: { "1": ["08:00", "10:00"] as [string, string] }, holidays: ["2027-01-11"] };
const now = { date: "2027-01-04", time: "08:10", day: "lunes" };
const items = ["Detergente Aromas 1250cc Manzana", "Yerba mate LIBRE clasica tradicional x1kg", "Aceitunas s/c x200g", "Té limón x250g"].map((name) => ({ name }));
const names = (text: string) => searchByName(items, text).exact.map((item) => item.name);

describe("amr rules", () => {
  it("encuentra productos sin tildes, en plural y por tamaño exacto", () => {
    expect(names("yerbas clásicas")).toEqual([items[1].name]);
    expect(names("detergente de manzana")).toEqual([items[0].name]);
    expect(names("250")).toEqual([items[3].name]);
    expect(names("de la")).toEqual([]);
  });
  it("ofrece solo horarios abiertos, futuros y sin ocupar", () => {
    expect(freeSlots(business, "2027-01-04", ["09:00"], now).free).toEqual(["08:30", "09:30"]);
    expect(freeSlots(business, "2027-01-05", [], now).open).toBe(false);
    expect(freeSlots(business, "2027-01-11", [], now).open).toBe(false);
    expect(() => freeSlots(business, "2027-01-03", [], now)).toThrow(AmrRuleError);
  });
  it("rechaza teléfonos incompletos y fechas que no existen", () => {
    expect(() => requirePhone("1234")).toThrow();
    expect(requirePhone("099 123 456")).toBe("099 123 456");
    expect(() => requireDate("2027-02-30")).toThrow();
  });
});
