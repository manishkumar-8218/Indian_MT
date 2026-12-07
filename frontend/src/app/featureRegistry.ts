import type { ComponentType } from "react";

export interface FeatureProps {
  onBacktestComplete: (runId: string) => void;
  activeRunId: string | null;
}

export interface FeatureManifest {
  id: string;
  label: string;
  group: "data" | "research" | "execute";
  Component: ComponentType<FeatureProps>;
}
