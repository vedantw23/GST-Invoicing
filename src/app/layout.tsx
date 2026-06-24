import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AAKAR Solutions GST Invoice Generator",
  description: "Professional GST invoice generator with Supabase login.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
