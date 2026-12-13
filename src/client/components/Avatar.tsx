// Flat, print-style portraits drawn from a small spec. Hand-built shapes,
// no image assets, so every character stays consistent.
import type { AvatarSpec } from "../../shared/bots";

function shade(hex: string, amt: number): string {
  let h = hex.slice(1);
  if (h.length === 3) h = h.replace(/./g, "$&$&"); // #abc -> #aabbcc
  const n = parseInt(h, 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

export function Avatar({ spec, size = 64, title }: { spec: AvatarSpec; size?: number; title?: string }) {
  const x = new Set(spec.extra ?? []);
  const skinD = shade(spec.skin, -28);
  const hairD = shade(spec.hairColor, -25);
  const ink = "#2a1c12";
  const mouth = spec.mouth ?? "smile";
  const brows = spec.brows ?? "flat";
  const hood = x.has("hood");
  const veil = x.has("veil");

  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      class="avatar"
      // Decorative next to a visible name; a named image only when titled.
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": "true" })}
    >
      <rect width="64" height="64" fill={spec.bg} />
      {/* soft light behind the head */}
      <circle cx="32" cy="26" r="24" fill={shade(spec.bg, 14)} />
      {/* long hair / veil / hood behind the head */}
      {spec.hair === "long" && <path d="M18 26c0-10 6-17 14-17s14 7 14 17v22H18z" fill={spec.hairColor} />}
      {spec.hair === "braid" && <path d="M41 30c4 4 5 10 3 16l-3 6-3-6c2-5 1-10-1-14z" fill={spec.hairColor} />}
      {spec.hair === "wavy" && <path d="M18 30c-2-12 5-21 14-21s16 9 14 21c2 4 1 8-2 10l-2-12H22l-2 12c-3-2-4-6-2-10z" fill={spec.hairColor} />}
      {veil && <path d="M15 30c0-13 7-21 17-21s17 8 17 21v34H15z" fill="#1a1a1f" />}
      {hood && <path d="M14 34c0-15 8-25 18-25s18 10 18 25v30H14z" fill={shade(spec.shirt, -12)} />}
      {/* shoulders */}
      <path d="M6 64c2-11 11-17 26-17s24 6 26 17z" fill={spec.shirt} />
      {x.has("collar") && <path d="M24 48l8 7 8-7-3-2-5 4-5-4z" fill="#f4efe6" />}
      {x.has("tie") && <path d="M30.5 49h3l1 3-2.5 10-2.5-10z" fill="#7a2a1e" />}
      {x.has("scarf") && <path d="M21 47c6 4 16 4 22 0l2 4c-7 5-19 5-26 0z" fill={shade(spec.bg, -30)} />}
      {/* neck */}
      <path d="M27 38h10v9c-3 2-7 2-10 0z" fill={skinD} />
      {/* ears */}
      {!veil && !hood && (
        <>
          <ellipse cx="20" cy="29" rx="2.6" ry="3.4" fill={skinD} />
          <ellipse cx="44" cy="29" rx="2.6" ry="3.4" fill={skinD} />
        </>
      )}
      {x.has("earring") && <circle cx="20" cy="33.5" r="1.2" fill="#d4a04a" />}
      {/* face */}
      <ellipse cx="32" cy="28" rx="12" ry="13.5" fill={spec.skin} />
      {veil && <path d="M19 22c3-7 8-10 13-10s10 3 13 10c-4-3-8-4-13-4s-9 1-13 4z" fill="#f4efe6" />}
      {hood && <path d="M18 30c0-11 6-18 14-18s14 7 14 18c-2-7-7-12-14-12s-12 5-14 12z" fill={shade(spec.shirt, -12)} />}
      {/* hair on top */}
      {spec.hair === "short" && <path d="M20 25c0-9 5-14 12-14s12 5 12 14c-2-4-5-6-12-6s-10 2-12 6z" fill={spec.hairColor} />}
      {spec.hair === "buzz" && <path d="M20.5 24c1-8 5-12 11.5-12s10.5 4 11.5 12c-3-4-6-5-11.5-5s-8.5 1-11.5 5z" fill={spec.hairColor} opacity="0.85" />}
      {spec.hair === "curly" && (
        <g fill={spec.hairColor}>
          {[[22, 20], [26, 15.5], [32, 14], [38, 15.5], [42, 20], [24, 17], [40, 17], [29, 14.5], [35, 14.5]].map(([cx, cy]) => <circle cx={cx} cy={cy} r="4.3" />)}
        </g>
      )}
      {spec.hair === "spiky" && <path d="M20 24l1-8 4 3 2-7 4 5 3-6 3 6 3-4 2 6 2 1v4c-3-3-7-4-12-4s-9 1-12 4z" fill={spec.hairColor} />}
      {spec.hair === "side" && <path d="M19 27c-1-11 6-16 13-16 8 0 13 5 13 12-5-1-12-4-16-8-2 5-6 9-10 12z" fill={spec.hairColor} />}
      {spec.hair === "bob" && <path d="M18.5 33c-2-14 4-22 13.5-22s15.5 8 13.5 22h-3c0-6-1-10-3-12-4 1-10 1-14-2-2 3-4 8-4 14z" fill={spec.hairColor} />}
      {spec.hair === "bun" && (
        <>
          <circle cx="32" cy="10.5" r="5.5" fill={spec.hairColor} />
          <path d="M20 26c0-9 5-14 12-14s12 5 12 14c-3-4-7-6-12-6s-9 2-12 6z" fill={spec.hairColor} />
        </>
      )}
      {spec.hair === "long" && <path d="M20 27c0-10 5-16 12-16s12 6 12 16c-2-5-6-9-12-9s-10 4-12 9z" fill={spec.hairColor} />}
      {spec.hair === "braid" && <path d="M20 26c0-9 5-15 12-15s12 6 12 15c-3-4-7-7-12-7s-9 3-12 7z" fill={spec.hairColor} />}
      {spec.hair === "wavy" && <path d="M20 26c0-9 5-15 12-15s12 6 12 15c-2-3-4-4-6-4-2 2-4 2-6 0-2 2-4 2-6 0-2 0-4 1-6 4z" fill={spec.hairColor} />}
      {spec.hair === "receding" && (
        <g fill={spec.hairColor}>
          <path d="M20 28c-1-6 0-10 3-12l1 9z" />
          <path d="M44 28c1-6 0-10-3-12l-1 9z" />
        </g>
      )}
      {/* freckles */}
      {x.has("freckles") && (
        <g fill={shade(spec.skin, -45)} opacity="0.7">
          <circle cx="25" cy="33" r="0.6" /><circle cx="27" cy="34" r="0.6" /><circle cx="26" cy="32" r="0.5" />
          <circle cx="39" cy="33" r="0.6" /><circle cx="37" cy="34" r="0.6" /><circle cx="38" cy="32" r="0.5" />
        </g>
      )}
      {x.has("stubble") && <path d="M21 33c2 7 6 9 11 9s9-2 11-9c-2 4-6 5-11 5s-9-1-11-5z" fill={hairD} opacity="0.35" />}
      {x.has("beard") && <path d="M20.5 31c1 9 6 12.5 11.5 12.5s10.5-3.5 11.5-12.5c-2 3-4 4-6 4-2 2-9 2-11 0-2 0-4-1-6-4z" fill={spec.hairColor} />}
      {/* brows */}
      <g stroke={spec.hair === "none" ? ink : hairD} stroke-width="1.4" stroke-linecap="round" fill="none">
        {brows === "flat" && <><path d="M24.5 24.5h5" /><path d="M34.5 24.5h5" /></>}
        {brows === "raised" && <><path d="M24.5 24.5q2.5-2 5 0" /><path d="M34.5 24.5q2.5-2 5 0" /></>}
        {brows === "stern" && <><path d="M24.5 23.5l5 1.5" /><path d="M39.5 23.5l-5 1.5" /></>}
      </g>
      {/* eyes */}
      <circle cx="27" cy="28.5" r="1.4" fill={ink} />
      <circle cx="37" cy="28.5" r="1.4" fill={ink} />
      {/* nose */}
      <path d="M32 29.5c-.6 2-1.4 3.6-1.4 4.4.8.4 2 .4 2.8 0" stroke={skinD} stroke-width="1.1" fill="none" stroke-linecap="round" />
      {x.has("mustache") && <path d="M26.5 36.5c2-2 3.8-2 5.5-.8 1.7-1.2 3.5-1.2 5.5.8-2 .5-4 .3-5.5-.4-1.5.7-3.5.9-5.5.4z" fill={spec.hairColor} />}
      {/* mouth */}
      <g stroke={ink} stroke-width="1.3" fill="none" stroke-linecap="round">
        {mouth === "smile" && <path d="M28.5 37.5q3.5 2.5 7 0" />}
        {mouth === "grin" && <path d="M27.5 37q4.5 4 9 0z" fill="#fff" stroke-linejoin="round" />}
        {mouth === "flat" && <path d="M29 38h6" />}
        {mouth === "smirk" && <path d="M29 38.2q3.5.8 6.5-1.2" />}
        {mouth === "open" && <ellipse cx="32" cy="38" rx="2" ry="1.5" fill={ink} />}
      </g>
      {/* glasses */}
      {x.has("glasses") && (
        <g stroke={ink} stroke-width="1.1" fill="rgba(255,255,255,0.12)">
          <rect x="23" y="25.5" width="8" height="6" rx="1.5" />
          <rect x="33" y="25.5" width="8" height="6" rx="1.5" />
          <path d="M31 28h2" />
        </g>
      )}
      {x.has("roundGlasses") && (
        <g stroke={ink} stroke-width="1.1" fill="rgba(255,255,255,0.12)">
          <circle cx="27" cy="28.5" r="3.8" />
          <circle cx="37" cy="28.5" r="3.8" />
          <path d="M30.8 28.2h2.4" />
        </g>
      )}
      {/* headwear */}
      {x.has("cap") && <path d="M19 22c1-7 6-11 13-11s12 4 13 11zM43 21c3 0 7 1 9 3h-9z" fill="#2b2f36" />}
      {x.has("beret") && <path d="M17 19c2-6 9-9 16-9 8 0 14 3 15 8-3 2-10 3-16 3s-12 0-15-2z" fill="#6b1f1f" />}
      {x.has("bow") && <path d="M38 13l5-3v6zM38 13l-1 0M38 13l-5-3v6z" fill="#b8322a" />}
      {x.has("headphones") && (
        <g fill="#1b1b1b">
          <path d="M18 28c0-11 6-18 14-18s14 7 14 18h-2c0-9-5-16-12-16s-12 7-12 16z" />
          <rect x="16" y="25" width="5" height="9" rx="2" />
          <rect x="43" y="25" width="5" height="9" rx="2" />
        </g>
      )}
    </svg>
  );
}
