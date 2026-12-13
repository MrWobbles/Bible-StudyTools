import { sanitizeVerseInlineNode } from '../shared/verseHtml';
import type { TeleprompterVerseColumn } from './types';

// Older saved notes lost data-verse, so a bare "#" link falls back to its text
export function getVerseRef(a: HTMLAnchorElement): string {
  const explicit = a.dataset?.verse?.trim();
  if (explicit) return explicit;
  const href = (a.getAttribute('href') || '').trim();
  const text = (a.textContent || '').trim();
  if ((href === '' || href === '#') && /^[1-3]?\s?[A-Za-z]+\.?\s+\d+/.test(text)) return text;
  return '';
}

export function extractBlockquoteVerseLines(
  blockquote: Element,
): { lines: string[]; sourceLabel?: string } | null {
  const anchors = Array.from(blockquote.querySelectorAll('a'));
  const refAnchor = anchors.find((a) => Boolean(getVerseRef(a)));
  const citationPara = refAnchor ? refAnchor.closest('p') : null;
  const paragraphs = Array.from(blockquote.querySelectorAll('p')).filter(
    (p) => p !== citationPara,
  );
  if (paragraphs.length === 0) return null;

  const lines: string[] = [];
  for (const p of paragraphs) {
    const wrapper = document.createElement('div');
    p.childNodes.forEach((child) => {
      const clean = sanitizeVerseInlineNode(child);
      if (clean) wrapper.appendChild(clean);
    });
    const html = wrapper.innerHTML.trim();
    if (html) lines.push(html);
  }
  if (lines.length === 0) return null;

  let sourceLabel: string | undefined;
  const citationText = citationPara?.textContent || '';
  const transMatch = citationText.match(/\(([^)]+)\)\s*$/);
  if (transMatch) sourceLabel = transMatch[1].trim();

  return { lines, sourceLabel };
}

export interface SideBySideCell {
  element: Element;
  column: TeleprompterVerseColumn;
}

export function extractSideBySideVerseRow(row: Element): SideBySideCell[] | null {
  const cells = Array.from(row.children).filter(
    (child) => child.tagName === 'TD' || child.tagName === 'TH',
  );
  if (cells.length < 2) return null;

  const parsed: SideBySideCell[] = [];
  for (const cell of cells) {
    const blockquote = cell.querySelector('blockquote');
    const target = blockquote || cell;
    const anchors = Array.from(target.querySelectorAll('a'));
    const ref = anchors.map(getVerseRef).find(Boolean) || '';
    if (!ref) continue;

    const extracted = blockquote ? extractBlockquoteVerseLines(blockquote) : null;
    parsed.push({
      element: target,
      column: {
        reference: ref,
        title: ref,
        ...(extracted?.lines.length ? { lines: extracted.lines } : {}),
        ...(extracted?.sourceLabel ? { sourceLabel: extracted.sourceLabel } : {}),
      },
    });
  }

  return parsed.length >= 2 ? parsed : null;
}
