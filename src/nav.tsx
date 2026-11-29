import { createContext, useContext } from "react";

export type Page = "chat" | "scheduled" | "apps" | "channels" | "usage" | "vault" | "settings";
export type SettingsSection = "general" | "notifications" | "models" | "voice" | "memory" | "rules" | "computer" | "privacy";

export interface Nav {
  page: Page;
  go: (p: Page, opts?: { section?: SettingsSection; prefill?: string }) => void;
  section: SettingsSection;
  prefill: string;
  clearPrefill: () => void;
  back: () => void;
}

export const NavCtx = createContext<Nav>({
  page: "chat",
  go: () => {},
  section: "general",
  prefill: "",
  clearPrefill: () => {},
  back: () => {},
});
export const useNav = () => useContext(NavCtx);
