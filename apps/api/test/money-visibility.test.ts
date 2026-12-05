import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";

const ctx = useApp();

describe("costs and prices stay with Supervisor and above", () => {
  it("an Operator or Viewer gets zero cost and price from the server, a Supervisor gets the real numbers", async () => {
    await ctx.db.query("UPDATE products SET unit_cost = 12.5, unit_price = 20");
    const get = async (role: "Viewer" | "Operator" | "Supervisor" | "Manager" | "Admin") => {
      const { cookie } = await login(ctx.app, ctx.world.users[role].email);
      return (await ctx.app.inject({ method: "GET", url: "/products", headers: { cookie } })).json().products[0];
    };
    for (const role of ["Viewer", "Operator"] as const) {
      const p = await get(role);
      expect(p.unitCost, role).toBe(0);
      expect(p.unitPrice, role).toBe(0);
    }
    for (const role of ["Supervisor", "Manager", "Admin"] as const) {
      const p = await get(role);
      expect(Number(p.unitCost), role).toBe(12.5);
      expect(Number(p.unitPrice), role).toBe(20);
    }
  });
});
