import Link from "next/link";
import { Dashboard } from "@/components/dashboard/dashboard";

export default function Page() {
  return (
    <>
      <Dashboard />
      <Link href="/gallery" className="fixed right-4 bottom-4 z-20 rounded-full bg-accent-500 px-4 py-2 text-body-medium text-text-white shadow-lg">Chart gallery</Link>
    </>
  );
}
