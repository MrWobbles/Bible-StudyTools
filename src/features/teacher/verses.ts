import { teacherState } from './state';
import { sendCommand, updateControlVisibility } from './sync';
import type { BibleListResponse } from './types';

const BIBLE_BOOKS = [
  'Genesis', 'Gen', 'Exodus', 'Ex', 'Exo', 'Leviticus', 'Lev', 'Numbers', 'Num', 'Deuteronomy', 'Deut', 'Deu',
  'Joshua', 'Josh', 'Judges', 'Judg', 'Ruth', '1 Samuel', '2 Samuel', 'Samuel', 'Sam', '1 Kings', '2 Kings', 'Kings',
  '1 Chronicles', '2 Chronicles', 'Chronicles', 'Chron', 'Chr', 'Ezra', 'Nehemiah', 'Neh', 'Esther', 'Est',
  'Job', 'Psalm', 'Psalms', 'Ps', 'Proverbs', 'Prov', 'Pro', 'Ecclesiastes', 'Eccles', 'Ecc',
  'Song of Solomon', 'Song', 'Isaiah', 'Isa', 'Jeremiah', 'Jer', 'Lamentations', 'Lam',
  'Ezekiel', 'Ezek', 'Eze', 'Daniel', 'Dan', 'Hosea', 'Hos', 'Joel', 'Amos', 'Obadiah', 'Obad',
  'Jonah', 'Jon', 'Micah', 'Mic', 'Nahum', 'Nah', 'Habakkuk', 'Hab', 'Zephaniah', 'Zeph',
  'Haggai', 'Hag', 'Zechariah', 'Zech', 'Zec', 'Malachi', 'Mal',
  'Matthew', 'Matt', 'Mat', 'Mark', 'Luke', 'John', 'Acts',
  'Romans', 'Rom', '1 Corinthians', '2 Corinthians', 'Corinthians', 'Cor',
  'Galatians', 'Gal', 'Ephesians', 'Eph', 'Philippians', 'Phil',
  'Colossians', 'Col', '1 Thessalonians', '2 Thessalonians', 'Thessalonians', 'Thess', 'Thes',
  '1 Timothy', '2 Timothy', 'Timothy', 'Tim', 'Titus', 'Tit', 'Philemon', 'Philem',
  'Hebrews', 'Heb', 'James', 'Jam', 'Jas', '1 Peter', '2 Peter', 'Peter', 'Pet',
  '1 John', '2 John', '3 John', 'Jude', 'Revelation', 'Rev'
];

const VERSE_REFERENCE_PATTERN = new RegExp(
  `\\b(\\d\\s+)?(${BIBLE_BOOKS.join('|')})\\s+\\d+(?::\\d+)?(?:[–-]\\d+(?::\\d+)?)?\\b`,
  'gi'
);

export interface FormattedVerseColumn {
  reference: string;
  title?: string;
  lines?: string[];
  sourceLabel?: string;
}

export interface FormattedVersePayload {
  lines?: string[];
  sourceLabel?: string;
  columns?: FormattedVerseColumn[];
}

const VERSE_INLINE_TAGS = new Set(['strong', 'b', 'em', 'i', 'u', 'sup', 'span', 'br']);

function sanitizeVerseInlineNode(node: Node): Node | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return document.createTextNode(node.textContent || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE || !(node instanceof Element)) {
    return null;
  }

  const tag = node.tagName.toLowerCase();
  if (!VERSE_INLINE_TAGS.has(tag)) {
    const frag = document.createDocumentFragment();
    node.childNodes.forEach((child) => {
      const clean = sanitizeVerseInlineNode(child);
      if (clean) frag.appendChild(clean);
    });
    return frag;
  }

  const el = document.createElement(tag);
  if (tag === 'span') {
    const style = node.getAttribute('style') || '';
    const colorMatch = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
    if (colorMatch && /^[#a-zA-Z0-9(),.\s%-]+$/.test(colorMatch[1].trim())) {
      el.setAttribute('style', `color: ${colorMatch[1].trim()}`);
    }
  }

  node.childNodes.forEach((child) => {
    const clean = sanitizeVerseInlineNode(child);
    if (clean) el.appendChild(clean);
  });
  return el;
}

function extractSingleBlockquotePayload(
  refEl: HTMLElement,
): { lines: string[]; sourceLabel?: string } | null {
  const blockquote = refEl.closest('blockquote');
  if (!blockquote) return null;

  const lines: string[] = [];
  const paragraphs = Array.from(blockquote.querySelectorAll('p'));
  const blocks = paragraphs.length > 0 ? paragraphs : [blockquote];

  for (const block of blocks) {
    if (block !== blockquote && block.contains(refEl)) {
      continue;
    }
    const wrapper = document.createElement('div');
    block.childNodes.forEach((child) => {
      if (child instanceof Element && child.contains(refEl)) return;
      const clean = sanitizeVerseInlineNode(child);
      if (clean) wrapper.appendChild(clean);
    });
    const plain = (wrapper.textContent || '').trim();
    if (!plain || plain.includes('[Verse text not available')) continue;
    lines.push(wrapper.innerHTML.trim());
  }

  if (lines.length === 0) return null;

  const attrParagraph = refEl.closest('p');
  const attrText = attrParagraph ? (attrParagraph.textContent || '').trim() : '';
  const transMatch = attrText.match(/\(([A-Za-z0-9-]+)\)\s*$/);
  return {
    lines,
    sourceLabel: transMatch ? transMatch[1].toUpperCase() : undefined,
  };
}

function extractFormattedVerseFromBlockquote(
  refEl: HTMLElement,
): FormattedVersePayload | null {
  const row = refEl.closest('tr');
  if (row) {
    const cells = Array.from(row.querySelectorAll('td, th'));
    const columns: FormattedVerseColumn[] = [];
    for (const cell of cells) {
      const cellRef = cell.querySelector('.verse-reference');
      if (!(cellRef instanceof HTMLElement)) continue;
      const refText = (cellRef.dataset.verse || cellRef.textContent || '').trim();
      if (!refText) continue;
      const single = extractSingleBlockquotePayload(cellRef);
      if (single) {
        columns.push({
          reference: refText,
          title: refText,
          lines: single.lines,
          sourceLabel: single.sourceLabel,
        });
      } else {
        columns.push({ reference: refText, title: refText });
      }
    }
    if (columns.length >= 2) {
      return { columns };
    }
  }

  const single = extractSingleBlockquotePayload(refEl);
  if (single) {
    return single;
  }

  const rawRef = (refEl.dataset.verse || refEl.textContent || '').trim();
  if (rawRef.includes('|')) {
    const refs = rawRef
      .split('|')
      .map((r) => r.trim())
      .filter(Boolean);
    if (refs.length >= 2) {
      return {
        columns: refs.map((r) => ({ reference: r, title: r })),
      };
    }
  }

  return null;
}

export function sendVerseToStudent(
  reference: string,
  translation = 'nkjv',
  formatted?: FormattedVersePayload | null,
): void {
  if (!reference || !reference.trim()) return;
  teacherState.currentMediaType = 'verse';
  updateControlVisibility();
  sendCommand('displayMedia', {
    media: {
      type: 'verse',
      reference: reference.trim(),
      translation: (translation || 'nkjv').trim(),
      title: reference.trim(),
      ...(formatted?.lines?.length ? { lines: formatted.lines } : {}),
      ...(formatted?.sourceLabel ? { sourceLabel: formatted.sourceLabel } : {}),
      ...(formatted?.columns?.length ? { columns: formatted.columns } : {}),
    }
  });
}

export function linkifyBibleVerses(html: string): string {
  return html.replace(VERSE_REFERENCE_PATTERN, (match) => {
    return `<span class="verse-reference" data-verse="${match.trim()}">${match}</span>`;
  });
}

export function attachVerseReferenceHandlers(container: Element): void {
  const verseRefs = container.querySelectorAll('.verse-reference');
  verseRefs.forEach((ref) => {
    if (!(ref instanceof HTMLElement)) return;
    ref.addEventListener('click', (event: MouseEvent) => {
      event.preventDefault();
      const targetRef =
        (ref.closest('a.verse-reference') as HTMLElement | null) || ref;
      const verse = (targetRef.dataset.verse || targetRef.textContent || '').trim();
      if (verse) {
        const translation =
          teacherState.classConfig?.bibleTranslation ||
          window.BIBLE_STUDY_CONFIG?.bibleTranslation ||
          'nkjv';
        const formatted = extractFormattedVerseFromBlockquote(targetRef);
        sendVerseToStudent(verse, translation, formatted);
        ref.style.background = 'rgba(240, 180, 41, 0.3)';
        setTimeout(() => {
          ref.style.background = '';
        }, 500);
      }
    });
  });
}

export function renderVerseDrawer(): void {
  let verseDrawer = document.getElementById('verse-drawer');
  if (!verseDrawer) {
    verseDrawer = document.createElement('aside');
    verseDrawer.id = 'verse-drawer';
    verseDrawer.className = 'verse-drawer';
    verseDrawer.innerHTML = `
      <div class="media-drawer-header">
        <div>
          <div class="tag">Bible verse</div>
          <h3 style="margin: 6px 0 0;">Quick verse</h3>
        </div>
        <button id="verse-close-btn" aria-label="Close quick verse panel" title="Close">
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>
      <div class="media-drawer-body" id="verse-panel"></div>
    `;
    document.body.appendChild(verseDrawer);
  }

  const versePanel = document.getElementById('verse-panel');
  if (!versePanel) return;

  versePanel.innerHTML = `
    <div class="quick-verse-form-row quick-verse-main-row">
      <input id="verse-ref-input" class="quick-verse-input" type="text" placeholder="e.g., John 3:16–18" />
      <input id="verse-translation-input" class="quick-verse-input" list="bible-versions" placeholder="e.g. NKJV" aria-label="Bible version" style="width: 120px;" value="NKJV" />
      <datalist id="bible-versions">
        <option value="NKJV">New King James Version</option>
        <option value="KJV">King James Version</option>
        <option value="CSB">Christian Standard Bible</option>
      </datalist>
      <button id="verse-send-btn" class="quick-verse-btn">Show</button>
    </div>
    <div class="quick-verse-form-row quick-verse-nav-row">
      <button id="verse-prev" class="quick-verse-btn quick-verse-btn-nav"><span class="material-symbols-outlined">navigate_before</span>Previous</button>
      <button id="verse-next" class="quick-verse-btn quick-verse-btn-nav"><span class="material-symbols-outlined">navigate_next</span>Next</button>
    </div>
    <div class="quick-verse-help">
      Defaults to NKJV. Uses API.Bible for exact premium matches. Falls back to WEB, KJV, or NET (labs.bible.org) if the exact translation is unavailable.
    </div>
  `;

  const verseRefInput = document.getElementById('verse-ref-input');
  const verseTranslationInput = document.getElementById('verse-translation-input');
  const verseSendBtn = document.getElementById('verse-send-btn');
  const datalist = document.getElementById('bible-versions');

  const bibleListUrl = '/api/bible/bibles';
  console.debug('[Teacher] fetching Bible list from proxy:', bibleListUrl);
  fetch(bibleListUrl)
    .then((res) => res.json())
    .then((raw: unknown) => {
      const data = raw as BibleListResponse | null;
      if (data && Array.isArray(data.data) && datalist instanceof HTMLDataListElement) {
        datalist.innerHTML = '';
        data.data.forEach((b) => {
          const option = document.createElement('option');
          option.value = b.abbreviation || b.name || '';
          option.textContent = `${b.name || ''} (${b.language?.name || ''})`;
          datalist.appendChild(option);
        });
        const fallbacks = ['WEB', 'ESV', 'NIV', 'NASB', 'NLT', 'AMP'];
        fallbacks.forEach((f) => {
          const option = document.createElement('option');
          option.value = f;
          datalist.appendChild(option);
        });
      }
    })
    .catch((err: unknown) => console.error('Failed to fetch API.Bible list for typeahead:', err));

  if (verseSendBtn instanceof HTMLButtonElement && verseRefInput instanceof HTMLInputElement) {
    const translationEl =
      verseTranslationInput instanceof HTMLInputElement ? verseTranslationInput : null;
    verseSendBtn.onclick = () =>
      sendVerseToStudent(verseRefInput.value, translationEl?.value || 'NKJV');
  }

  const page = document.querySelector('.page');
  const verseToggleBtn = document.getElementById('toggle-verse-btn');
  const verseCloseBtn = document.getElementById('verse-close-btn');
  if (verseToggleBtn instanceof HTMLElement) {
    verseToggleBtn.onclick = () => {
      verseDrawer?.classList.toggle('open');
      page?.classList.toggle('verse-drawer-open');
    };
  }
  if (verseCloseBtn instanceof HTMLElement) {
    verseCloseBtn.onclick = () => {
      verseDrawer?.classList.remove('open');
      page?.classList.remove('verse-drawer-open');
    };
  }
}

export function bindVerseControls(): void {
  const versePrevBtn = document.getElementById('verse-prev');
  const verseNextBtn = document.getElementById('verse-next');
  if (versePrevBtn) versePrevBtn.onclick = () => sendCommand('versePrevious');
  if (verseNextBtn) verseNextBtn.onclick = () => sendCommand('verseNext');

  const globalVersePrev = document.getElementById('global-verse-prev');
  const globalVerseNext = document.getElementById('global-verse-next');
  if (globalVersePrev) globalVersePrev.onclick = () => sendCommand('versePrevious');
  if (globalVerseNext) globalVerseNext.onclick = () => sendCommand('verseNext');

  const verseFontDecrease = document.getElementById('verse-font-decrease');
  const verseFontIncrease = document.getElementById('verse-font-increase');
  if (verseFontDecrease) verseFontDecrease.onclick = () => sendCommand('verseFontDecrease');
  if (verseFontIncrease) verseFontIncrease.onclick = () => sendCommand('verseFontIncrease');
}
