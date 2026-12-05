"use client";

import * as React from "react";

export interface AiEntity { kind: "product" | "order" | "pallet" | "location" | "inbound" | "shipment"; ref: string }
interface Ctx { entity: AiEntity | null; set: (e: AiEntity | null) => void }
const AiCtx = React.createContext<Ctx>({ entity: null, set: () => {} });

/** Holds what the person has open (a product, order, location…) so the assistant can be told, without every screen knowing about the assistant. */
export function AiContextProvider({ children }: { children: React.ReactNode }) {
  const [entity, set] = React.useState<AiEntity | null>(null);
  const value = React.useMemo(() => ({ entity, set }), [entity]);
  return <AiCtx.Provider value={value}>{children}</AiCtx.Provider>;
}
export const useAiEntity = () => React.useContext(AiCtx).entity;

/** A screen calls this with what is open (or null). It is cleared when the screen closes it or goes away. Only the kind and the visible reference are shared; the server checks the person may see it. */
export function useAiPageContext(kind: AiEntity["kind"], ref: string | null | undefined) {
  const { set } = React.useContext(AiCtx);
  React.useEffect(() => {
    if (!ref) return;
    set({ kind, ref });
    return () => set(null);
  }, [kind, ref, set]);
}
