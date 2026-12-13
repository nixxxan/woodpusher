// Radio groups built from buttons: one tab stop per group (the checked
// option), and arrow keys move and select, as the ARIA radio pattern asks.

export function radioProps(checked: boolean) {
  return { role: "radio", "aria-checked": checked, tabIndex: checked ? 0 : -1 } as const;
}

if (typeof document !== "undefined") {
  document.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
    const el = e.target as HTMLElement | null;
    if (el?.getAttribute?.("role") !== "radio") return;
    const group = el.closest('[role="radiogroup"]');
    if (!group) return;
    const items = [...group.querySelectorAll<HTMLElement>('[role="radio"]:not([disabled])')];
    const i = items.indexOf(el);
    if (i < 0) return;
    e.preventDefault();
    const n = items.length;
    const j = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (i + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1) + n) % n;
    items[j].focus();
    items[j].click();
  });
}
