export type DiffLine = {
  kind: "meta" | "hunk" | "add" | "remove" | "context";
  text: string;
  oldLine?: number;
  newLine?: number;
};

/** Parses a single-file unified diff and numbers its lines. */
export function parseDiff(diff: string): DiffLine[] {
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  return diff
    .replace(/\n$/, "")
    .split("\n")
    .map((text): DiffLine => {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
      if (hunk) {
        oldLine = Number(hunk[1]);
        newLine = Number(hunk[2]);
        inHunk = true;
        return { kind: "hunk", text };
      }
      if (!inHunk) {
        return { kind: "meta", text };
      }
      if (text.startsWith("+")) {
        return { kind: "add", text: text.slice(1), newLine: newLine++ };
      }
      if (text.startsWith("-")) {
        return { kind: "remove", text: text.slice(1), oldLine: oldLine++ };
      }
      return { kind: "context", text: text.slice(1), oldLine: oldLine++, newLine: newLine++ };
    });
}
