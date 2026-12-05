import { describe, expect, it } from "vitest";
import { PASSWORD, useApp } from "./helpers.js";

const ctx = useApp();

describe("urls with doubled slashes", () => {
  it("treats //auth/login as /auth/login (a trailing slash in the proxy address)", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "//auth/login", payload: { tenant: "acme", email: ctx.world.users.Operator.email, password: PASSWORD } });
    expect(res.statusCode).toBe(200);
  });
});
