import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme-toggle";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Donors to call · Montgomery County Food Bank",
  description: "Who to contact next, why, and what happened when you did. Runs on this laptop; nothing is uploaded.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="h-full">
        <ThemeProvider>
          <TooltipProvider delay={300}>{children}</TooltipProvider>
        {/* Messages sit inside the header strip, clear of the cards and the column totals. */}
        <Toaster
          position="top-center"
          offset={4}
          toastOptions={{ classNames: { toast: "cn-toast" }, style: { padding: "9px 14px" } }}
        />
        </ThemeProvider>
      </body>
    </html>
  );
}
