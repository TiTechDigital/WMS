"use client";

import { notFound } from "next/navigation";
import { use } from "react";
import { ReceiveFlow } from "@/components/handheld/receive";
import { MoveFlow } from "@/components/handheld/putaway-move";
import { CountFlow, PickFlow } from "@/components/handheld/pick-count";
import { LookupFlow } from "@/components/handheld/lookup-home";
import { TransferInFlow } from "@/components/handheld/transfer-in";

export default function Page({ params }: { params: Promise<{ flow: string }> }) {
  const { flow } = use(params);
  switch (flow) {
    case "receive": return <ReceiveFlow />;
    case "putaway": return <MoveFlow mode="putaway" />;
    case "move": return <MoveFlow mode="move" />;
    case "pick": return <PickFlow />;
    case "count": return <CountFlow />;
    case "transfer-in": return <TransferInFlow />;
    case "lookup": return <LookupFlow />;
    default: notFound();
  }
}
