import * as React from "react";
import { renderHook } from "@testing-library/react";
import { WmsStoreProvider, useWms } from "@/store/wms-store";

/** Render the store once; read the latest value through `result.current`. */
export function renderStore() {
  const wrapper = ({ children }: { children: React.ReactNode }) => <WmsStoreProvider>{children}</WmsStoreProvider>;
  return renderHook(() => useWms(), { wrapper });
}

export const total = (inv: { productId: string; warehouseId: string; total: number }[], wh: string, productId: string) =>
  inv.filter((r) => r.warehouseId === wh && r.productId === productId).reduce((s, r) => s + r.total, 0);
