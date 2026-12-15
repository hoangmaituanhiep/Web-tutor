import React from 'react';
import type { PassageHighlight } from '../types/exam';

function renderHighlightedPlain(
  segment: string,
  highlights: PassageHighlight[],
  keyPrefix: string
): React.ReactNode {
  if (!highlights || highlights.length === 0) return segment;
  const activeQuotes = highlights
    .map((h) => h.quote)
    .filter((q) => q.length >= 2 && segment.includes(q));
  if (activeQuotes.length === 0) return segment;

  const quote = activeQuotes[0];
  const idx = segment.indexOf(quote);
  if (idx < 0) return segment;
  const before = segment.slice(0, idx);
  const after = segment.slice(idx + quote.length);
  return (
    <React.Fragment key={keyPrefix}>
      {before
        ? renderHighlightedPlain(before, highlights, `${keyPrefix}-b`)
        : null}
      <mark className="passage-highlight">{quote}</mark>
      {after
        ? renderHighlightedPlain(after, highlights, `${keyPrefix}-a`)
        : null}
    </React.Fragment>
  );
}

export function renderFormattedInline(
  text: string,
  highlights: PassageHighlight[] = [],
  keyPrefix = 'fmt'
): React.ReactNode {
  if (!text) return text;
  const parts = text.split(/(\*\*[^*\n]+\*\*)/g);
  if (parts.length === 1) {
    return renderHighlightedPlain(text, highlights, keyPrefix);
  }
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const inner = part.slice(2, -2);
      return (
        <strong
          key={`${keyPrefix}-b-${idx}`}
          className="font-bold underline decoration-2 underline-offset-2"
        >
          {renderHighlightedPlain(inner, highlights, `${keyPrefix}-bi-${idx}`)}
        </strong>
      );
    }
    return (
      <React.Fragment key={`${keyPrefix}-p-${idx}`}>
        {renderHighlightedPlain(part, highlights, `${keyPrefix}-pi-${idx}`)}
      </React.Fragment>
    );
  });
}
