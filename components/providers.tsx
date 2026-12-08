"use client";

import { SessionProvider } from "next-auth/react";
import { ReactNode } from "react";

import { QuickJumpPalette } from "@/components/quick-jump-palette";
import { ReadingPreferencesProvider } from "@/components/reading-preferences-provider";

type Props = {
  children: ReactNode;
};

export function Providers({ children }: Props) {
  return (
    <SessionProvider>
      <ReadingPreferencesProvider>
        <QuickJumpPalette>{children}</QuickJumpPalette>
      </ReadingPreferencesProvider>
    </SessionProvider>
  );
}
