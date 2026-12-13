// Minimal history-API router.
import { useEffect, useState } from "preact/hooks";

type Listener = () => void;
const listeners = new Set<Listener>();

export function navigate(to: string, replace = false) {
  if (to === location.pathname + location.search + location.hash) return;
  if (replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
  listeners.forEach((l) => l());
  const hash = location.hash.slice(1);
  if (hash) {
    // Wait a frame for the new page to render, then scroll to the anchor.
    requestAnimationFrame(() => document.getElementById(decodeURIComponentSafe(hash) ?? "")?.scrollIntoView());
  } else window.scrollTo(0, 0);
}

function decodeURIComponentSafe(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => listeners.forEach((l) => l()));
  // Intercept same-origin <a> clicks.
  document.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest?.("a");
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target === "_blank") return;
    const href = a.getAttribute("href");
    if (!href || !href.startsWith("/") || href.startsWith("//") || a.hasAttribute("data-native")) return;
    e.preventDefault();
    navigate(href);
  });
}

/** The raw path, except that an escaped "@" segment (%40) counts as "@". */
function currentPath(): string {
  return location.pathname.replace(/^\/%40(?=\/|$)/i, "/@");
}

export function useLocation(): { path: string; query: URLSearchParams } {
  const [, set] = useState(0);
  useEffect(() => {
    const l = () => set((n) => n + 1);
    listeners.add(l);
    return () => listeners.delete(l);
  }, []);
  return { path: currentPath(), query: new URLSearchParams(location.search) };
}

/** Match "/game/:id" style patterns. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const pp = pattern.split("/").filter(Boolean);
  const ap = path.split("/").filter(Boolean);
  if (pp.length !== ap.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < pp.length; i++) {
    if (pp[i].startsWith(":")) {
      const v = decodeURIComponentSafe(ap[i]);
      if (v === null) return null;
      out[pp[i].slice(1)] = v;
    }
    else if (pp[i] !== ap[i]) return null;
  }
  return out;
}
