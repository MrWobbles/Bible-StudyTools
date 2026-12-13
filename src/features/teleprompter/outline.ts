import { debug, errorLog } from './debug';
import { escapeAttr, safeMediaUrl } from './display';
import { getErrorMessage, state } from './state';
import type { OutlineBlock, TeleprompterMedia } from './types';
import { extractBlockquoteVerseLines, extractSideBySideVerseRow, getVerseRef } from './verses';

export { getVerseRef };

// Wrap each word in a span for highlighting
export function wrapWordsInSpans(text: string): string {
  const words = text.split(/(\s+)/); // Split while keeping whitespace
  return words.map((word, idx) => {
    // Keep whitespace as-is
    if (/^\s+$/.test(word)) {
      return word;
    }
    // Wrap actual words in spans with data-word attribute
    const sanitizedWord = word.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<span class="teleprompter__word" data-word-idx="${idx}">${sanitizedWord}</span>`;
  }).join('');
}

// Editor media tiles carry the full media object in a bst-media: href
export function decodeTileMedia(a: HTMLAnchorElement): TeleprompterMedia | null {
  const href = (a.getAttribute('href') || '').trim();
  if (!href.startsWith('bst-media:')) return null;
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(href.slice('bst-media:'.length)));
    if (parsed && typeof parsed === 'object' && 'type' in parsed && typeof (parsed as Record<string, unknown>).type === 'string') {
      return parsed as TeleprompterMedia;
    }
    return null;
  } catch {
    return null;
  }
}

// Build a line's HTML, keeping links clickable and word-wrapping text
export function buildLineHtml(node: Node, preserveBlocks = false): string {
  return Array.from(node.childNodes).map((child) => {
    if (child.nodeType === Node.TEXT_NODE) return wrapWordsInSpans(child.textContent || '');
    if (!(child instanceof Element) || child.tagName === 'IMG') return '';
    // Nested list items outside blockquotes are emitted as their own lines
    if (!preserveBlocks && (child.tagName === 'UL' || child.tagName === 'OL')) return '';
    if (child.tagName === 'BR') return '<br>';
    const inner = buildLineHtml(child, preserveBlocks);
    if (child instanceof HTMLAnchorElement) {
      const tileMedia = decodeTileMedia(child);
      if (tileMedia) {
        const label = tileMedia.title || tileMedia.reference || tileMedia.type || 'Media';
        return `<a class="teleprompter__link teleprompter__link--tile" href="#" data-media="${escapeAttr(encodeURIComponent(JSON.stringify(tileMedia)))}">${wrapWordsInSpans(label)}</a>`;
      }
      const verse = getVerseRef(child);
      if (verse) {
        return `<a class="teleprompter__link teleprompter__link--verse" href="#" data-verse="${escapeAttr(verse)}">${inner}</a>`;
      }
      const url = safeMediaUrl(child.getAttribute('href'));
      if (!url) return inner;
      return `<a class="teleprompter__link" href="${escapeAttr(url)}" data-url="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
    }
    if (child.tagName === 'SUP') return inner ? `<sup>${inner}</sup>` : '';
    if (preserveBlocks) {
      if (child.tagName === 'P') return inner ? `<p>${inner}</p>` : '';
      if (child.tagName === 'UL') return inner ? `<ul>${inner}</ul>` : '';
      if (child.tagName === 'OL') return inner ? `<ol>${inner}</ol>` : '';
      if (child.tagName === 'LI') return inner ? `<li>${inner}</li>` : '';
      if (child.tagName === 'EM' || child.tagName === 'I') return inner ? `<em>${inner}</em>` : '';
      if (child.tagName === 'STRONG' || child.tagName === 'B') return inner ? `<strong>${inner}</strong>` : '';
    }
    return inner;
  }).join('');
}

// Build points from editor notes (HTML content)
export function buildEditorNotesIndex(): void {
  try {
    state.allOutlinePoints = [];

    const editorHtml = state.classConfig.content?.html;
    if (!editorHtml) {
      errorLog.addWarning('No editor content found in classConfig');
      debug('No editor content found - class may not have notes set');
      return;
    }

    debug(`📝 Parsing editor HTML (${editorHtml.length} chars)...`);

    const parser = new DOMParser();
    let doc: Document;
    try {
      doc = parser.parseFromString(editorHtml, 'text/html');
    } catch (parseErr: unknown) {
      const parseErrMsg = getErrorMessage(parseErr);
      errorLog.addError('Failed to parse HTML', { error: parseErrMsg });
      throw new Error(`Invalid HTML format: ${parseErrMsg}`);
    }

    const blocks: OutlineBlock[] = [];
    let currentSection = state.classConfig.title || 'Notes';

    const elements = doc.body.querySelectorAll('h1, h2, h3, h4, h5, h6, tr, blockquote, p, li, img');
    const seenImages = new Set<HTMLImageElement>();
    const handledRows = new Set<Element>();
    const pushImage = (img: Element): void => {
      if (!(img instanceof HTMLImageElement)) return;
      if (seenImages.has(img)) return;
      seenImages.add(img);
      const url = safeMediaUrl(img.getAttribute('src'));
      if (!url) return;
      blocks.push({
        text: '',
        type: 'image',
        url,
        title: img.getAttribute('alt') || 'Image',
        sectionTitle: currentSection
      });
    };

    elements.forEach((el) => {
      const tagName = el.tagName.toLowerCase();

      // Skip descendants of a side-by-side verse table row already grouped into one block
      const parentRow = el.parentElement?.closest('tr');
      if (parentRow && handledRows.has(parentRow)) {
        if (tagName === 'img') pushImage(el);
        return;
      }

      if (tagName === 'tr') {
        const sideBySide = extractSideBySideVerseRow(el);
        if (sideBySide) {
          handledRows.add(el);
          const columns = sideBySide.map((cell) => cell.column);
          const colHtml = sideBySide
            .map((cell) => `<blockquote class="teleprompter__compare-col">${buildLineHtml(cell.element, true)}</blockquote>`)
            .join('');
          const text = sideBySide
            .map((cell) => cell.element.textContent?.trim() || '')
            .filter(Boolean)
            .join(' ');
          blocks.push({
            text: text || columns.map((c) => c.reference).join(' | '),
            html: colHtml,
            verse: columns.map((c) => c.reference).join(' | '),
            verseColumns: columns,
            type: 'verse-compare',
            sectionTitle: currentSection
          });
          el.querySelectorAll('img').forEach(pushImage);
        }
        return;
      }

      // Keep blockquote contents grouped as a single block instead of separate lines
      if (el.parentElement?.closest('blockquote')) {
        if (tagName === 'img') pushImage(el);
        return;
      }

      // A paragraph inside a list item is already covered by the li
      if (tagName === 'p' && el.closest('li')) {
        el.querySelectorAll('img').forEach(pushImage);
        return;
      }

      if (tagName === 'img') {
        pushImage(el);
        return;
      }

      const clone = el.cloneNode(true);
      if (clone instanceof Element && tagName !== 'blockquote') {
        clone.querySelectorAll('ul, ol').forEach(n => n.remove());
      }
      const text = clone.textContent?.trim();
      if (text) {
        if (tagName.startsWith('h')) {
          currentSection = text;
          blocks.push({
            text,
            html: buildLineHtml(el),
            type: 'heading',
            sectionTitle: currentSection
          });
        } else if (tagName === 'blockquote') {
          const anchors = Array.from(el.querySelectorAll('a'));
          const verse = anchors.map(getVerseRef).find(Boolean) || '';
          const extracted = verse ? extractBlockquoteVerseLines(el) : null;
          blocks.push({
            text,
            html: buildLineHtml(el, true),
            verse,
            verseLines: extracted?.lines,
            verseSourceLabel: extracted?.sourceLabel,
            media: anchors.map(decodeTileMedia).find(Boolean) || null,
            type: 'blockquote',
            sectionTitle: currentSection
          });
        } else if (tagName === 'p' || tagName === 'li') {
          const anchors = Array.from(el.querySelectorAll('a'));
          blocks.push({
            text,
            html: buildLineHtml(el),
            verse: anchors.map(getVerseRef).find(Boolean) || '',
            media: anchors.map(decodeTileMedia).find(Boolean) || null,
            type: tagName === 'li' ? 'bullet' : 'paragraph',
            sectionTitle: currentSection
          });
        }
      }

      // Images nested in a text block follow it in reading order
      el.querySelectorAll('img').forEach(pushImage);
    });

    // If no blocks found, try splitting by sentences
    if (blocks.length === 0 && editorHtml) {
      const plainText = doc.body.textContent || '';
      const sentences = plainText
        .split(/(?<=[.!?])\s+/)
        .map(s => s.trim())
        .filter(s => s.length > 0);

      sentences.forEach((sentence) => {
        blocks.push({
          text: sentence,
          type: 'sentence',
          sectionTitle: currentSection
        });
      });
    }

    state.allOutlinePoints = blocks.map((block, idx) => ({
      index: idx,
      text: block.text,
      html: block.html,
      verse: block.verse,
      verseColumns: block.verseColumns,
      verseLines: block.verseLines,
      verseSourceLabel: block.verseSourceLabel,
      media: block.media,
      url: block.url,
      title: block.title,
      type: block.type,
      sectionTitle: block.sectionTitle,
      fullPoint: block
    }));

    debug(`✓ Parsed ${state.allOutlinePoints.length} points from editor notes`);

    if (state.allOutlinePoints.length === 0) {
      errorLog.addWarning('No text content found in editor HTML');
    }
  } catch (err: unknown) {
    errorLog.addError(`Failed to build notes index: ${getErrorMessage(err)}`);
    console.error('buildEditorNotesIndex error:', err);
    throw err;
  }
}

// Render every point once into one continuous scrollable script
export function renderScriptFlow(): void {
  const flow = document.getElementById('script-flow');
  if (!flow) return;
  if (flow.dataset.rendered === String(state.allOutlinePoints.length)) return;

  flow.innerHTML = state.allOutlinePoints.map((point, idx) => {
    if (point.type === 'image') {
      return `<figure class="teleprompter__line teleprompter__line--image" data-point-index="${idx}" style="background:red;height:1px;left:-100px;width:calc(100% + 100px);"><img src="${escapeAttr(point.url)}" alt="${escapeAttr(point.title)}"></figure>`;
    }
    if (point.type === 'verse-compare') {
      const colCount = Math.max(2, point.verseColumns?.length || 2);
      const verseAttr = point.verse ? ` data-verse-block="${escapeAttr(point.verse)}"` : '';
      return `<div class="teleprompter__line teleprompter__line--verse-compare" data-point-index="${idx}"${verseAttr} style="--compare-cols: ${colCount}">${point.html ?? wrapWordsInSpans(point.text)}</div>`;
    }
    const tag = point.type === 'heading'
      ? 'h2'
      : point.type === 'blockquote'
        ? 'blockquote'
        : 'div';
    const verseAttr = point.type === 'blockquote' && point.verse
      ? ` data-verse-block="${escapeAttr(point.verse)}"`
      : '';
    return `<${tag} class="teleprompter__line teleprompter__line--${point.type}" data-point-index="${idx}"${verseAttr}>${point.html ?? wrapWordsInSpans(point.text)}</${tag}>`;
  }).join('');
  flow.dataset.rendered = String(state.allOutlinePoints.length);
}

// Update the display based on current indices
export function updateCurrentPointDisplay(): void {
  const sectionTitleEl = document.getElementById('current-section-title');
  const scriptFlowEl = document.getElementById('script-flow');
  if (state.allOutlinePoints.length === 0) {
    if (sectionTitleEl) sectionTitleEl.textContent = 'No content found';
    if (scriptFlowEl) scriptFlowEl.innerHTML = '<div class="point-text">Load some editor notes to get started.</div>';
    return;
  }

  renderScriptFlow();

  if (state.currentPointIndex >= state.allOutlinePoints.length) {
    state.currentPointIndex = state.allOutlinePoints.length - 1;
  }
  if (state.currentPointIndex < 0) {
    state.currentPointIndex = 0;
  }

  const currentPoint = state.allOutlinePoints[state.currentPointIndex];

  if (sectionTitleEl) {
    sectionTitleEl.textContent = currentPoint.sectionTitle || 'Content';
  }

  document.querySelectorAll('#script-flow .teleprompter__line.current').forEach(el => el.classList.remove('current'));
  const currentPointEl = document.querySelector(`#script-flow [data-point-index="${state.currentPointIndex}"]`);
  if (currentPointEl) currentPointEl.classList.add('current');

  const progressEl = document.getElementById('progress-display');
  if (progressEl) {
    progressEl.textContent = `${state.currentPointIndex + 1} / ${state.allOutlinePoints.length}`;
  }
}

export function renderInitialContent(): void {
  updateCurrentPointDisplay();
}
