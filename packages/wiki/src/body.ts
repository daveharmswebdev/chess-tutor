// Reads a page's Markdown line by line. This is a small strict subset, not a Markdown parser: anything a
// renderer might read differently from this scanner (so a heading or a section could go unseen) is a problem.

export interface Heading {
  title: string;
  /** From the marker on the next line, if there is one. */
  id: string | null;
  /** Whether the section has anything to read besides its headings and marker. */
  hasText: boolean;
}

export interface Scan {
  /** The `## ` headings. An empty one is a problem instead. */
  headings: Heading[];
  problems: string[];
}

/** Indents, quotes and list bullets in front of a line's text. */
const NESTING = /^(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])+/;
/** A backtick fence's info string can't hold a backtick: "```x``` is the setting" is ordinary text. */
const FENCE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/;
const MARKER = /^<!--\s*section:\s*([a-z0-9-]+)\s*-->\s*$/;
const FOLD_TAGS = /<\/?(?:details|summary)>|<details open>/g;
const TAG = /<[a-z/?!]/i;
const AUTOLINK = /^<(?:[a-z][a-z0-9+.-]*:|[^\s<>]+@)/i;

export function scanBody(body: string): Scan {
  const headings: Heading[] = [];
  const problems: string[] = [];
  const lines = body.split(/\r\n|\n|\r/);
  let fence: string | null = null;
  let section: Heading | null = null;
  let headlines = 0;
  let folds = 0;
  let markerLine = -1;

  lines.forEach((line, i) => {
    if (fence !== null) {
      const closer = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (closer?.startsWith(fence)) fence = null;
      else if (section && hasLetters(line)) section.hasText = true;
      return;
    }
    if (i === markerLine) return;

    const rest = line.replace(NESTING, "");
    const nested = rest !== line;
    const next = lines[i + 1] ?? "";

    const open = FENCE.exec(rest);
    if (open && !nested) {
      fence = (open[1] ?? open[2])!;
      return;
    }
    if (open) problems.push(`code fence "${line.trim()}" must be at the start of the line`);

    if (line.includes("<!--")) {
      problems.push(`comment "${line.trim()}": the only comment allowed is a section marker right after a ## heading`);
      return;
    }
    if (TAG.test(rest.slice(0, 2)) && !AUTOLINK.test(rest)) {
      if (TAG.test(rest.replace(FOLD_TAGS, ""))) problems.push(`HTML "${line.trim()}": only <details> and <summary> are allowed`);
      else if (next.trim() !== "" && !next.trimStart().startsWith("<")) problems.push(`"${line.trim()}" needs a blank line after it`);
    }
    folds += (line.match(/<details\b/gi)?.length ?? 0) - (line.match(/<\/details\b/gi)?.length ?? 0);
    folds = Math.max(folds, 0);

    if (/^[*_]*(?:Current as of|Out of date:|Not agreed yet)/.test(rest)) {
      problems.push(`"${line.trim()}" is a freshness line: code works that out, so it can't be written in the page`);
    }
    if (/^[ \t>]*(?:=+|-+)[ \t]*$/.test(line) && (lines[i - 1] ?? "").replace(/[ \t>]/g, "") !== "") {
      problems.push(`"${lines[i - 1]!.trim()}" is underlined with "${line.trim()}", which can make it a heading: use ##, or put a blank line between them`);
      return;
    }

    const hashes = /^(#{1,6})(?:[ \t]|$)/.exec(rest)?.[1]!.length ?? 0;
    if (hashes === 1 || hashes === 2) {
      if (nested) {
        problems.push(`heading "${line.trim()}" must be at the start of its line`);
      } else if (hashes === 1) {
        section = null;
        if (++headlines === 2) problems.push("more than one headline: only one `# ` heading is allowed");
      } else {
        section = null;
        const title = rest.slice(2).replace(/(^|[ \t])[ \t]*#+[ \t]*$/, "").trim();
        if (title === "") {
          problems.push("an empty ## heading");
          return;
        }
        const id = MARKER.exec(next)?.[1] ?? null;
        if (id !== null) markerLine = i + 1;
        if (folds > 0) problems.push(`heading "${title}" is inside a folded <details> block`);
        section = { title, id, hasText: false };
        headings.push(section);
      }
      return;
    }
    const linkDefinition = /^\[[^\]]+\]:/.test(rest);
    if (section && hashes === 0 && !linkDefinition && hasLetters(line)) section.hasText = true;
  });

  if (fence !== null) problems.push(`a code fence (${fence}) is never closed`);
  return { headings, problems };
}

function hasLetters(line: string): boolean {
  return /[\p{L}\p{N}]/u.test(line.replace(/<[^>]*>|&#?\w+;/g, ""));
}
