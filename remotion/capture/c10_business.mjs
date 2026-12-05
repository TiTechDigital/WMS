import { session, t } from "./lib.mjs";
const h = await session("c10_business");
await h.nav(/Billing/, 2200); h.mark("billing"); await h.sleep(2500);
await h.nav(/Customers/, 2000); h.mark("customers"); await h.sleep(1800);
await h.nav(/Suppliers/, 2000); h.mark("suppliers"); await h.sleep(1800);
await h.nav(/Employees/, 2000); h.mark("employees"); await h.sleep(2000);
await h.finish();
