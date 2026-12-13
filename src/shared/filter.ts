// A small word filter for usernames and chat. It normalises common
// substitutions (l33t, repeated letters, separators) before matching, and
// masks matches in chat rather than rejecting the whole message.
//
// The list is deliberately short and focused on slurs and the most common
// abuse; it is a first line, with block and report behind it.

// Stored lightly obfuscated (reversed) so the source isn't a wall of slurs.
const unreverse = (w: string) => [...w].reverse().join("");
// Matched anywhere inside a word.
const SUBSTRING = [
  "kcuf", "tnuc", "tihs", "hctib", "dratsab", "elohssa", "tuls", "erohw", "reggin", "aggin", "toggaf", "ekik", "ynnart", "rekcufrehtom", "ehcuod", "flesruoyllik", "kcabtew",
].map(unreverse);
// Matched only as a whole word: each is also part of innocent words
// (Dickens, chinking, flame retardant, Spica...).
const WHOLE = ["gaf", "cips", "syk", "eoh", "kcid", "knihc", "drater", "dedrater"].map(unreverse);

// Phrases matched across spaces.
const PHRASES = ["kill yourself", "killyourself", "kys"];

const SUBS: Record<string, string> = { "0": "o", "1": "i", "!": "i", "3": "e", "4": "a", "@": "a", "5": "s", "$": "s", "7": "t", "8": "b", "9": "g", "+": "t", "|": "l" };

/** Lower-case, undo common substitutions, collapse runs of the same letter. */
export function normalise(s: string): string {
  let out = "";
  for (const ch of s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")) {
    const c = SUBS[ch] ?? ch;
    if (out.length && out[out.length - 1] === c && /[a-z]/.test(c)) continue;
    out += c;
  }
  return out;
}

const WORDS = SUBSTRING.map(normalise);
const WHOLE_WORD = new Set(WHOLE.map(normalise));

// Innocent words that contain a listed word (the "Scunthorpe problem").
const ALLOW = ["scunthorpe", "penistone", "cockburn", "dickens", "hancock", "shitake", "shiitake", "cumbria", "sussex", "essex", "middlesex", "therapist", "grape", "pissaro", "shitake", "dickson", "dickinson", "benedick"];

function stripAllowed(n: string): string {
  for (const a of ALLOW) n = n.split(normalise(a)).join("");
  return n;
}

function badIn(word: string): boolean {
  const n = stripAllowed(normalise(word).replace(/[^a-z]/g, ""));
  if (!n) return false;
  if (WHOLE_WORD.has(n)) return true;
  return WORDS.some((w) => n.includes(w));
}

/** True if a username contains anything on the list (anywhere, any separators). */
export function isOffensiveName(name: string): boolean {
  // Each part between separators is checked whole; the joined name for substrings.
  const parts = normalise(name).split(/[^a-z]+/).filter(Boolean);
  if (parts.some((p) => WHOLE_WORD.has(p))) return true;
  const joined = stripAllowed(parts.join(""));
  if (WHOLE_WORD.has(joined)) return true;
  return WORDS.some((w) => joined.includes(w));
}

/** Mask offensive words in a chat message. Returns the text and whether anything was masked. */
export function filterChat(text: string): { text: string; masked: boolean } {
  let masked = false;
  // Join letters spelled out one at a time ("k y s" -> "kys").
  const norm = normalise(text)
    .replace(/[^a-z]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b(?:[a-z] ){2,}[a-z]\b/g, (m) => m.replace(/ /g, ""));
  const tokens = norm.split(" ");
  if (PHRASES.some((p) => (p.includes(" ") || p.length > 4 ? norm.includes(normalise(p)) : tokens.includes(p)))) {
    return { text: "[removed]", masked: true };
  }
  const out = text.replace(/[^\s]+/g, (tok) => {
    if (badIn(tok)) {
      masked = true;
      return tok[0] + "*".repeat(Math.max(2, tok.length - 1));
    }
    return tok;
  });
  return { text: out, masked };
}

const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,19}$/;
const RESERVED = new Set(["admin", "administrator", "mod", "moderator", "woodpusher", "system", "coach", "anonymous", "api", "support", "staff", "root", "null", "undefined", "me", "you"]);

/** Returns an error message, or null if the username is acceptable. */
export function checkUsername(name: string): string | null {
  if (!USERNAME_RE.test(name)) return "Use 3–20 letters, digits, _ or -, starting with a letter or digit.";
  if (RESERVED.has(name.toLowerCase())) return "That name is reserved.";
  if (isOffensiveName(name)) return "Please pick a different name.";
  return null;
}

/** Returns an error message, or null if the password is acceptable. */
export function checkPassword(pw: string, username: string): string | null {
  if (pw.length < 8) return "Use at least 8 characters.";
  if (pw.length > 200) return "That password is too long.";
  if (pw.toLowerCase() === username.toLowerCase()) return "Your password can't be your username.";
  if (/^(.)\1+$/.test(pw) || ["password", "12345678", "123456789", "qwertyuiop", "11111111"].includes(pw.toLowerCase()))
    return "That password is too easy to guess.";
  return null;
}
