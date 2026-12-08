import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "@/styles/globals.css";
import "@/styles/brand.css";
import { AppRouterCacheProvider } from "@mui/material-nextjs/v16-appRouter";

const geist = Geist({ variable: "--font-geist", subsets: ["latin"] });
const mono = Geist_Mono({ variable: "--font-mono-source", subsets: ["latin"] });

export const metadata: Metadata = { title: "ChipCheck", description: "Adaptive hardware testing console" };

// Applies the saved or system theme before first paint.
const THEME = `try{var t=localStorage.getItem("boardui:theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.classList.toggle("dark",t==="dark");document.documentElement.style.colorScheme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${mono.variable} h-full antialiased`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME }} /></head>
      <body className="min-h-full bg-background-full text-text-primary"><AppRouterCacheProvider>{children}</AppRouterCacheProvider></body>
    </html>
  );
}
