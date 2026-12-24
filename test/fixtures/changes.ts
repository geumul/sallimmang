// How many changes CHANGES.md lists under each heading. make-release.ts writes down what a version came out with, in changes.json.
export function linesByVersion(changes: string): [string, number][] {
  return changes
    .split(/^## /m)
    .slice(1)
    .map((section) => [section.split('\n', 1)[0]!.trim(), section.match(/^- /gm)?.length ?? 0]);
}
