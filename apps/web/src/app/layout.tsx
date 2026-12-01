import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geist = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "ChatGrain: Support answers from your knowledge",
    template: "%s · ChatGrain",
  },
  description:
    "Build fast, grounded AI support agents from your website and documents. Self-hosted, private, and yours.",
  applicationName: "ChatGrain",
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  ),
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f5f7f2",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // The widget frame has no signed-in user and runs where third-party cookies
  // are often blocked, so it renders without Clerk. Set by `proxy.ts`.
  const publicSurface =
    (await headers()).get("x-chatgrain-public") === "1";
  if (publicSurface) {
    return (
      <html lang="en" className={`${geist.variable} ${geistMono.variable}`}>
        <body>{children}</body>
      </html>
    );
  }
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable}`}>
      <body>
        <ClerkProvider
          signInUrl="/sign-in"
          signUpUrl="/sign-up"
          signInFallbackRedirectUrl="/dashboard"
          signUpFallbackRedirectUrl="/dashboard"
        >
          {children}
        </ClerkProvider>
      </body>
    </html>
  );
}
