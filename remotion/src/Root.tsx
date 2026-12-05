import React from "react";
import { Composition } from "remotion";
import { Main } from "./Main";
import { buildTimeline } from "./config";

const { total } = buildTimeline();
export const Root: React.FC = () => (
  <Composition id="Stokka10" component={Main} durationInFrames={total} fps={30} width={1920} height={1080} />
);
