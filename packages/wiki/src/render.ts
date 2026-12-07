// Turns a page's Markdown into safe HTML, with what changed since another version marked. All text is escaped;
// the only raw HTML let through is <details> and <summary>; links go to http, https or relative addresses.
import { Marked, type Token, type Tokens } from "marked";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

/** For Markdown text, where `&lt;` already stands for a character. */
function escapeText(s: string): string {
  return s.replace(/&(?!#?\w+;)|[<>"']/g, (c) => ESCAPES[c]!);
}

const FOLD_TAG = /(<details>|<details open>|<summary>|<\/details>|<\/summary>)/;
const isFoldTag = (s: string) => new RegExp(`^${FOLD_TAG.source}$`).test(s);
const MARKER = /^<!--\s*section:\s*([a-z0-9-]+)\s*-->$/;

/** The address if it is safe to link to, else null. */
export function safeHref(href: string): string | null {
  const url = href.replaceAll("&amp;", "&").trim();
  // Browsers drop control characters, read "\" as "/", and decode entities.
  if (/[\p{Cc}\\]|&#?\w+;/u.test(url)) return null;
  if (/^https?:\/\//i.test(url)) return url;
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url) || url === "" ? null : url;
}

/** A piece of text that is marked or not as a whole: usually a sentence. */
interface Unit extends Tokens.Generic {
  changed: boolean;
}

const markIf = (changed: unknown, html: string): string => {
  if (!changed) return html;
  const [, before, text, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(html)!;
  return text ? `${before}<mark>${text}</mark>${after}` : html;
};

const marked = new Marked({
  renderer: {
    html: ({ raw }) =>
      raw
        .split(FOLD_TAG)
        .map((s) => (isFoldTag(s) ? s : escape(s)))
        .join(""),
    text(token) {
      return "tokens" in token && token.tokens ? this.parser.parseInline(token.tokens) : escapeText(token.text);
    },
    // An address that isn't followed is shown, so that changing it can be seen.
    link({ href, tokens }) {
      const url = safeHref(href);
      const text = this.parser.parseInline(tokens) || escape(href);
      if (url !== null) return `<a href="${escape(url)}" rel="noreferrer">${text}</a>`;
      return text === escape(href) ? text : `${text} (${escape(href)})`;
    },
    image: ({ text, href }) => `[image: ${escape(text)} (${escape(href)})]`,
    code: (token) => `<pre><code>${markIf((token as Tokens.Generic).changed, escape(token.text))}</code></pre>\n`,
    codespan: ({ text }) => `<code>${escape(text)}</code>`,
  },
  extensions: [
    {
      name: "unit",
      renderer(token) {
        return markIf(token.changed, this.parser.parseInline(token.tokens ?? []));
      },
    },
    {
      name: "htmlUnits",
      renderer: (token) => (token.parts as Unit[]).map((p) => (isFoldTag(p.raw) ? p.raw : markIf(p.changed, escape(p.raw)))).join(""),
    },
  ],
});

const inline = (tokens: Token[]): string => new marked.Parser(marked.defaults).parseInline(tokens);

interface Piece {
  /** What the reader sees, for comparing and for listing when it is gone. */
  html: string;
  /** Its Markdown, white space aside. */
  raw: string;
  mark: () => void;
}

/** A part's text and layout, in order: pieces of text, and the blocks around them as strings. */
type Flow = (Piece | string)[];

interface Part {
  /** The section's id, or its heading when it has none; null for what comes before the first section. */
  key: string | null;
  id: string | null;
  tokens: Token[];
  /** Its Markdown, white space aside. */
  raw: string;
  flow: Flow;
}

/** The page, cut at its ## headings. */
function split(body: string): Part[] {
  const parts: Part[] = [{ key: null, id: null, tokens: [], raw: "", flow: [] }];
  const tokens = marked.lexer(body);
  tokens.forEach((token, i) => {
    const heading = token.type === "heading" && token.depth === 2;
    if (heading) {
      const id = MARKER.exec(tokens[i + 1]?.raw.trim() ?? "")?.[1] ?? null;
      const key = id ?? `heading ${(token as Tokens.Heading).text}`;
      const copies = parts.filter((p) => p.key === key || p.key?.startsWith(`${key} copy`)).length;
      parts.push({ key: copies ? `${key} copy${copies}` : key, id, tokens: [], raw: "", flow: [] });
    }
    if (!MARKER.test(token.raw.trim())) parts.at(-1)!.tokens.push(token);
  });
  for (const part of parts) {
    part.raw = tidy(rawOf(part.tokens));
    part.flow = flow(part.tokens);
  }
  return parts;
}

/** Reads a part's text and layout, changing the tokens so that each piece of text can be marked. */
function flow(tokens: Token[]): Flow {
  return (tokens as Tokens.Generic[]).flatMap((t): Flow => {
    switch (t.type) {
      case "space":
        return [];
      case "def":
        return [tidy(t.raw)];
      case "list": {
        const { ordered, start, items } = t as Tokens.List;
        const lines = items.flatMap((item): Flow => {
          const found = flow(item.tokens);
          // A ticked box is a change even when its text isn't.
          const first = found.find((x) => typeof x !== "string");
          if (item.task && first) first.html = `[${item.checked ? "x" : " "}] ${first.html}`;
          return ["item", ...found, "end"];
        });
        return [`list ${ordered ? start : "-"}`, ...lines, "end"];
      }
      case "table": {
        const { header, rows, align } = t as Tokens.Table;
        const lines = [header, ...rows].flatMap((row): Flow => {
          const raw = tidy(row.map((cell) => cell.text).join(" | "));
          const cells = row.map((cell): Unit => ({ type: "unit", raw: "", tokens: cell.tokens, changed: false }));
          const html = cells.map((c) => tidy(inline(c.tokens!))).join(" | ");
          row.forEach((cell, i) => (cell.tokens = [cells[i]!]));
          return ["row", { html, raw, mark: () => cells.forEach((c) => (c.changed = true)) }];
        });
        return [`table ${align.join()}`, ...lines, "end"];
      }
      case "code":
        return ["code", { html: `<code>${escape(t.text as string)}</code>`, raw: String(t.lang ?? ""), mark: () => (t.changed = true) }];
      case "html": {
        const parts = t.raw.split(FOLD_TAG).map((raw): Unit => ({ type: "text", raw, changed: false }));
        Object.assign(t, { type: "htmlUnits", parts });
        return parts.flatMap((p): Flow => {
          if (isFoldTag(p.raw)) return [p.raw];
          const raw = tidy(p.raw);
          return raw ? [{ html: escape(raw), raw, mark: () => (p.changed = true) }] : [];
        });
      }
      case "paragraph":
      case "heading":
      case "text": {
        const units = sentences(t.tokens ?? []);
        t.tokens = units;
        const found = units.flatMap((u): Flow => {
          if (u.type !== "unit") return [u.raw];
          const html = tidy(inline(u.tokens!));
          return html ? [{ html, raw: tidy(rawOf(u.tokens!)), mark: () => (u.changed = true) }] : [];
        });
        // A list's items hold "text" or "paragraph" depending only on the blank lines between them.
        return [t.type === "heading" ? `heading ${t.depth}` : "paragraph", ...found, "end"];
      }
      default:
        return [t.type, ...(t.tokens ? flow(t.tokens) : []), "end"];
    }
  });
}

const rawOf = (tokens: Token[]) => tokens.map((t) => t.raw).join("");
const tidy = (html: string) => html.replace(/\s+/g, " ").trim();

/** Groups a block's inline tokens into sentences. One ends only in plain text, so formatting is never cut in two. */
function sentences(tokens: Token[]): Unit[] {
  const units: Unit[] = [];
  let current: Token[] = [];
  const close = () => {
    if (current.length) units.push({ type: "unit", raw: "", tokens: current, changed: false });
    current = [];
  };
  for (const token of tokens) {
    if (token.type === "html" && isFoldTag(token.raw)) {
      close();
      units.push({ ...token, changed: false }); // a tag that opens or closes can't go inside a mark
    } else if (token.type === "text" && !("tokens" in token && token.tokens)) {
      const text = token.text as string;
      if (/^\s/.test(text) && /[.!?]["'”’)\]]*$/.test(current.map((t) => t.raw).join("").replace(/[*_`~]+$/, ""))) close();
      for (const part of text.split(/(?<=[.!?]["'”’)\]]*\s+)(?=\S)/)) {
        current.push({ ...token, raw: part, text: part } as Token);
        if (/[.!?]["'”’)\]]*\s+$/.test(part)) close();
      }
    } else current.push(token);
  }
  close();
  return units;
}

/** Marks what isn't in `before`. Returns what was there and is gone, as HTML, and whether anything else changed. */
function compare(before: Part, now: Part): { removed: string[]; layout: boolean } {
  const text = (p: Part) => p.flow.filter((x) => typeof x !== "string");
  const a = text(before);
  const b = text(now);
  // The longest run of pieces in common, in order.
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] = a[i]!.html === b[j]!.html ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const removed: string[] = [];
  const kept = new Set<Piece>();
  let marks = 0;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i]!.html === b[j]!.html) {
      kept.add(a[i++]!).add(b[j++]!);
    } else if (j >= b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) removed.push(a[i++]!.html);
    else {
      b[j++]!.mark();
      marks++;
    }
  }
  // What's left once the marked and removed text is taken out must be the same: the blocks, where the kept
  // text sits in them, and how it's written.
  const rest = (p: Part) => JSON.stringify(p.flow.filter((x) => typeof x === "string" || kept.has(x)).map((x) => (typeof x === "string" ? x : [x.raw])));
  const layout = rest(before) !== rest(now) || (before.raw !== now.raw && !marks && !removed.length);
  return { removed, layout };
}

export interface RenderedPart {
  /** The section's id; null for what comes before the first section, or for a heading with no id. */
  id: string | null;
  html: string;
  /** Sentences that are gone, as safe HTML. */
  removed: string[];
  /** Something changed that the marks and removed sentences don't show. It may say so needlessly, but never misses one. */
  layout: boolean;
}

export interface RenderedBody {
  parts: RenderedPart[];
  /** Sentences from sections that are gone. */
  removed: string[];
  /** The sections that were there before are in another order. */
  reordered: boolean;
}

const NOTHING: Part = { key: null, id: null, tokens: [], raw: "", flow: [] };

/** The body as HTML. Changes are marked against `before`, the earlier version's body, if there is one. */
export function renderBody(body: string, before: string | null): RenderedBody {
  const old = before === null ? null : split(before);
  const parts = split(body);
  const gone = (old ?? []).filter((o) => !parts.some((p) => p.key === o.key));
  const order = (some: Part[], others: Part[]) => some.filter((p) => others.some((o) => o.key === p.key)).map((p) => p.key);
  return {
    parts: parts.map((part) => {
      const was = old?.find((o) => o.key === part.key);
      const { removed, layout } = old ? compare(was ?? NOTHING, part) : { removed: [], layout: false };
      // Every fold is open, so that the owner sees what they agree to.
      const html = marked.parser(part.tokens).replaceAll("<details>", "<details open>");
      // All of a new section is marked: its layout needs no note.
      return { id: part.id, html, removed, layout: layout && was !== undefined };
    }),
    removed: gone.flatMap((o) => o.flow.flatMap((x) => (typeof x === "string" ? [] : [x.html]))),
    reordered: old !== null && JSON.stringify(order(old, parts)) !== JSON.stringify(order(parts, old)),
  };
}
