import type { Metadata } from "next";
import { Gallery } from "@/components/gallery/gallery";

export const metadata: Metadata = { title: "ChipCheck chart gallery" };

export default function Page() {
  return <Gallery />;
}
