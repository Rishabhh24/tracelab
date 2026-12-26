import { Activity, Moon, Sun } from "lucide-react";
import { href } from "../router";

export const GITHUB_URL = "https://github.com/Rishabhh24/tracelab";

export type ThemeControl = { theme: "light" | "dark"; toggle: () => void };

export function Brand() {
  return (
    <a className="brand" href={href("/")}>
      <span className="brandMark" aria-hidden>
        <Activity size={18} />
      </span>
      TraceLab
    </a>
  );
}

export function ThemeButton({ theme, toggle }: ThemeControl) {
  return (
    <button className="iconBtn" onClick={toggle} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} title="Toggle theme">
      {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  );
}
