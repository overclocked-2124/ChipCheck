import type { Metadata } from "next";
import { AlgorithmView } from "@/components/algorithm/algorithm-view";

export const metadata: Metadata = { title: "ChipCheck: how the search finds a fault" };

export default function Page() {
  return <AlgorithmView />;
}
