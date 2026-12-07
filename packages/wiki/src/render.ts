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
    link({ href, tokens }) {
      const url = safeHref(href);
      const text = this.parser.parseInline(tokens);
      return url === null ? text : `<a href="${escape(url)}" rel="noreferrer">${text}</a>`;
    },
    image: ({ text, href }) => `[image: ${escape(text || href)}]`,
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
  mark: () => void;
}

interface Part {
  /** The section's id, or its heading when it has none; null for what comes before the first section. */
  key: string | null;
  id: string | null;
  tokens: Token[];
  pieces: Piece[];
}

/** The page, cut at its ## headings. */
function split(body: string): Part[] {
  const parts: Part[] = [{ key: null, id: null, tokens: [], pieces: [] }];
  const tokens = marked.lexer(body);
  tokens.forEach((token, i) => {
    const heading = token.type === "heading" && token.depth === 2;
    if (heading) {
      const id = MARKER.exec(tokens[i + 1]?.raw.trim() ?? "")?.[1] ?? null;
      const key = id ?? `heading ${(token as Tokens.Heading).text}`;
      const copies = parts.filter((p) => p.key === key || p.key?.startsWith(`${key} copy`)).length;
      parts.push({ key: copies ? `${key} copy${copies}` : key, id, tokens: [], pieces: [] });
    }
    if (!MARKER.test(token.raw.trim())) parts.at(-1)!.tokens.push(token);
  });
  for (const part of parts) part.pieces = pieces(part.tokens);
  return parts;
}

/** Cuts text into pieces, changing the tokens so that each piece can be marked. */
function pieces(tokens: Token[]): Piece[] {
  return (tokens as Tokens.Generic[]).flatMap((t): Piece[] => {
    switch (t.type) {
      case "list":
        return (t as Tokens.List).items.flatMap((item) => {
          const found = pieces(item.tokens);
          // A ticked box is a change even when its text isn't.
          if (item.task && found[0]) found[0].html = `[${item.checked ? "x" : " "}] ${found[0].html}`;
          return found;
        });
      case "table": {
        const { header, rows } = t as Tokens.Table;
        return [header, ...rows].map((row) => {
          const cells = row.map((cell): Unit => ({ type: "unit", raw: "", tokens: cell.tokens, changed: false }));
          const html = cells.map((c) => tidy(inline(c.tokens!))).join(" | ");
          row.forEach((cell, i) => (cell.tokens = [cells[i]!]));
          return { html, mark: () => cells.forEach((c) => (c.changed = true)) };
        });
      }
      case "code":
        return [{ html: `<code>${escape(t.text as string)}</code>`, mark: () => (t.changed = true) }];
      case "html": {
        const parts = t.raw.split(FOLD_TAG).map((raw): Unit => ({ type: "text", raw, changed: false }));
        Object.assign(t, { type: "htmlUnits", parts });
        return parts.flatMap((p) => (isFoldTag(p.raw) || !p.raw.trim() ? [] : [{ html: tidy(escape(p.raw)), mark: () => (p.changed = true) }]));
      }
      case "paragraph":
      case "heading":
      case "text": {
        const units = sentences(t.tokens ?? []);
        t.tokens = units;
        return units.flatMap((u) => (u.type === "unit" ? [{ html: tidy(inline(u.tokens!)), mark: () => (u.changed = true) }] : []));
      }
      default:
        return t.tokens ? pieces(t.tokens) : [];
    }
  });
}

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

/** Marks what isn't in `before`, and returns what was in `before` and is gone, as HTML. */
function compare(before: Piece[], now: Piece[]): string[] {
  // The longest run of pieces in common, in order.
  const common = Array.from({ length: before.length + 1 }, () => new Array<number>(now.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = now.length - 1; j >= 0; j--) {
      common[i]![j] = before[i]!.html === now[j]!.html ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const gone: string[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < now.length) {
    if (i < before.length && j < now.length && before[i]!.html === now[j]!.html) {
      i++;
      j++;
    } else if (j >= now.length || (i < before.length && common[i + 1]![j]! >= common[i]![j + 1]!)) gone.push(before[i++]!.html);
    else now[j++]!.mark();
  }
  return gone;
}

export interface RenderedPart {
  /** The section's id; null for what comes before the first section, or for a heading with no id. */
  id: string | null;
  html: string;
  /** Sentences that are gone, as safe HTML. */
  removed: string[];
}

export interface RenderedBody {
  parts: RenderedPart[];
  /** Sentences from sections that are gone. */
  removed: string[];
}

/** The body as HTML. Changes are marked against `before`, the earlier version's body, if there is one. */
export function renderBody(body: string, before: string | null): RenderedBody {
  const old = before === null ? null : split(before);
  const parts = split(body);
  return {
    parts: parts.map(({ key, id, tokens, pieces }) => {
      let marks = 0;
      const counted = pieces.map((p) => ({ html: p.html, mark: () => (marks++, p.mark()) }));
      const removed = old ? compare(old.find((p) => p.key === key)?.pieces ?? [], counted) : [];
      const html = marked.parser(tokens);
      // A change inside a fold would go unseen.
      return { id, html: marks ? html.replaceAll("<details>", "<details open>") : html, removed };
    }),
    removed: (old ?? []).filter((o) => !parts.some((p) => p.key === o.key)).flatMap((o) => o.pieces.map((p) => p.html)),
  };
}
