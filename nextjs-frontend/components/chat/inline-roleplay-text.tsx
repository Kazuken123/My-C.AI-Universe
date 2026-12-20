import React from 'react';

// Match complete, equally sized runs only. Leave partial streaming tokens as text.
const emphasis = /(?<!\*)(\*{1,3})([^*\r\n]+)\1(?!\*)/g;

export function InlineRoleplayText({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(emphasis)) {
    const [raw, marker, content] = match;
    if (!content.trim()) continue;
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));

    if (marker === '*') {
      parts.push(<em key={match.index} className="italic text-text-secondary">{content}</em>);
    } else {
      parts.push(
        <strong key={match.index} className="font-bold text-text-primary">
          {marker === '***' ? <em className="italic">{content}</em> : content}
        </strong>
      );
    }
    cursor = match.index + raw.length;
  }
  return <>{parts}{text.slice(cursor)}</>;
}
