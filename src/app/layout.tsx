import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Doc Correlator",
  description: "Find and correlate documents about a topic across your systems.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
