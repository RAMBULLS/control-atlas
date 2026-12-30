import type { ReactNode } from "react";

// Only matched inline-code delimiters are presentation syntax; source text stays intact.
export function resourcePurpose(text: string) {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    parts.push(text.slice(offset, match.index));
    parts.push(<code key={match.index}>{match[1]}</code>);
    offset = match.index! + match[0].length;
  }
  parts.push(text.slice(offset));
  return parts;
}
