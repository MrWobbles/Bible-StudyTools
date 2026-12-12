import { DOMSerializer } from '@tiptap/pm/model';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { closeModal, editorState, updateSaveStatus } from '../state';
import { matchesClassId } from '../types';
import type { VerseLookupResult } from '../types';
import { fetchVerseText, searchVersesByKeywords } from './verseApi';

export { fetchVerseText };

function buildVerseBlockquoteHtml(
  reference: string,
  bodyHtml: string,
  translationLabel?: string,
): string {
  const safeRef = reference.replace(/"/g, '&quot;');
  const trimmedBody = bodyHtml.trim().startsWith('<p>') ? bodyHtml : `<p>${bodyHtml}</p>`;
  const transSuffix = translationLabel ? ` (${translationLabel})` : '';
  return `<blockquote>${trimmedBody}<p style="text-align: right; font-size: 0.9em; color: #666;">— <a href="#" class="verse-reference" data-verse="${safeRef}">${reference}</a>${transSuffix}</p></blockquote>`;
}

function buildSideBySideTableHtml(blockquotes: string[]): string {
  const cells = blockquotes.map((bq) => `<td>${bq}</td>`).join('');
  return `<table><tbody><tr>${cells}</tr></tbody></table>`;
}

export function linkSelectedVersesSideBySide(): void {
  const { editor } = editorState;
  if (!editor) return;

  const { from, to, empty } = editor.state.selection;
  if (empty) {
    alert('Highlight 2 or more existing verses (or verse references) to link them side by side.');
    return;
  }

  const serializer = DOMSerializer.fromSchema(editor.schema);
  const blockquotes: Array<{ node: ProseMirrorNode; pos: number }> = [];

  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'blockquote') {
      blockquotes.push({ node, pos });
      return false;
    }
    return undefined;
  });

  if (blockquotes.length >= 2) {
    const first = blockquotes[0];
    const last = blockquotes[blockquotes.length - 1];
    const replaceFrom = first.pos;
    const replaceTo = last.pos + last.node.nodeSize;

    const htmlList = blockquotes.map(({ node }) => {
      const wrap = document.createElement('div');
      wrap.appendChild(serializer.serializeNode(node));
      return wrap.innerHTML;
    });

    editor
      .chain()
      .focus()
      .insertContentAt({ from: replaceFrom, to: replaceTo }, buildSideBySideTableHtml(htmlList))
      .run();
    return;
  }

  const sliceWrap = document.createElement('div');
  sliceWrap.appendChild(serializer.serializeFragment(editor.state.doc.slice(from, to).content));
  const refEls = Array.from(sliceWrap.querySelectorAll('.verse-reference, a[data-verse]'));
  const refs = refEls
    .map((el) => (el.getAttribute('data-verse') || el.textContent || '').trim())
    .filter(Boolean);

  if (refs.length >= 2) {
    const joined = refs.join(' | ');
    const safeJoined = joined.replace(/"/g, '&quot;');
    editor
      .chain()
      .focus()
      .insertContentAt(
        { from, to },
        `<a href="#" class="verse-reference" data-verse="${safeJoined}">${joined}</a> `,
      )
      .run();
    return;
  }

  alert('Highlight 2 or more existing verses (or verse references) to link them side by side.');
}

export async function insertVerseReference(): Promise<void> {
  const { editor } = editorState;
  if (!editor) return;
  const verseInputEl = document.getElementById('verse-input');
  const verseInput = verseInputEl instanceof HTMLInputElement ? verseInputEl.value.trim() : '';
  const insertTextEl = document.getElementById('insert-verse-text');
  const insertText = insertTextEl instanceof HTMLInputElement ? insertTextEl.checked : false;
  const sideBySideEl = document.getElementById('verse-side-by-side');
  const sideBySide = sideBySideEl instanceof HTMLInputElement ? sideBySideEl.checked : false;
  const translationEl = document.getElementById('bible-translation-select');
  const translation = translationEl instanceof HTMLSelectElement ? translationEl.value : 'nkjv';

  if (!verseInput) {
    alert('Please enter a verse reference');
    return;
  }

  const refs = verseInput
    .split(/[;|]/)
    .map((r) => r.trim())
    .filter(Boolean);
  const isMultiSideBySide = sideBySide && refs.length >= 2;

  if (!insertText) {
    if (isMultiSideBySide) {
      const joined = refs.join(' | ');
      const safeJoined = joined.replace(/"/g, '&quot;');
      editor
        .chain()
        .focus()
        .insertContent(`<a href="#" class="verse-reference" data-verse="${safeJoined}">${joined}</a> `)
        .run();
    } else {
      const safeVerseInput = verseInput.replace(/"/g, '&quot;');
      editor
        .chain()
        .focus()
        .insertContent(`<a href="#" class="verse-reference" data-verse="${safeVerseInput}">${verseInput}</a> `)
        .run();
    }
  } else {
    const insertBtn = document.getElementById('btn-insert-verse');
    const originalText = insertBtn ? insertBtn.innerHTML : '';
    if (insertBtn instanceof HTMLButtonElement) {
      insertBtn.innerHTML =
        '<span class="material-symbols-outlined">hourglass_empty</span>Loading...';
      insertBtn.disabled = true;
    }

    try {
      const targetRefs = isMultiSideBySide ? refs : [verseInput];
      const fetchedList = await Promise.all(
        targetRefs.map(async (ref) => {
          const verseData = await fetchVerseText(ref, translation);
          if (verseData && verseData.text) {
            return buildVerseBlockquoteHtml(verseData.title, verseData.text, verseData.translation);
          }
          console.warn('Could not fetch verse text for:', ref);
          return buildVerseBlockquoteHtml(
            ref,
            '<p><em>[Verse text not available - please add manually]</em></p>',
          );
        }),
      );

      const contentHtml = isMultiSideBySide
        ? buildSideBySideTableHtml(fetchedList)
        : fetchedList.join('');

      editor.chain().focus().insertContent(contentHtml).run();
    } catch (err: unknown) {
      console.error('Error fetching verse:', err);
    } finally {
      if (insertBtn instanceof HTMLButtonElement) {
        insertBtn.innerHTML = originalText;
        insertBtn.disabled = false;
      }
    }
  }

  closeModal('verse-modal');
  if (verseInputEl instanceof HTMLInputElement) {
    verseInputEl.value = '';
  }
}

export function loadBibleTranslationSetting(): void {
  const select = document.getElementById('bible-translation-select');
  if (!(select instanceof HTMLSelectElement)) return;

  let translation = 'nkjv';

  if (editorState.currentClassId && editorState.allClasses.length > 0) {
    const currentClass = editorState.allClasses.find((c) =>
      matchesClassId(c, editorState.currentClassId),
    );
    if (currentClass?.bibleTranslation) {
      translation = currentClass.bibleTranslation;
    }
  } else {
    translation = localStorage.getItem('bible-translation-preference') || 'nkjv';
  }

  select.value = translation;
}

export async function saveBibleTranslationSetting(
  saveMetadata: (updates: Record<string, unknown>) => Promise<boolean>,
): Promise<void> {
  const select = document.getElementById('bible-translation-select');
  if (!(select instanceof HTMLSelectElement)) return;

  const translation = select.value;

  try {
    if (editorState.currentClassId) {
      if (await saveMetadata({ bibleTranslation: translation })) {
        updateSaveStatus('Translation saved');
        setTimeout(() => updateSaveStatus('Saved'), 2000);
      }
    } else {
      localStorage.setItem('bible-translation-preference', translation);
    }
  } catch (error: unknown) {
    console.error('Failed to save translation preference:', error);
  }
}

function parseLLMVerseResults(response: string): VerseLookupResult[] {
  const results: VerseLookupResult[] = [];
  const blocks = response.split(/\n(?=Reference: )|\n(?=\d+\. Reference: )|---/g);
  for (const block of blocks) {
    const refMatch = block.match(/Reference:\s*([^\n]+)/i);
    const textMatch = block.match(/Text:\s*([\s\S]+)/i);
    if (refMatch && textMatch) {
      results.push({
        reference: refMatch[1].trim(),
        text: textMatch[1].trim().replace(/\n/g, ' '),
      });
    }
  }
  return results;
}

export async function handleVerseLookupByThought(
  openModalFn: (modalId: string) => void,
): Promise<void> {
  const { editor } = editorState;
  if (!editor) return;
  const selection = editor.state.selection;
  if (!selection || selection.empty) {
    alert('Highlight a phrase or thought to look up related verses.');
    return;
  }
  const from = selection.from;
  const to = selection.to;
  const thought = editor.state.doc.textBetween(from, to, ' ').trim();
  if (!thought) {
    alert('Highlight a phrase or thought to look up related verses.');
    return;
  }

  const queryEl = document.getElementById('verse-lookup-thought-query');
  const loadingEl = document.getElementById('verse-lookup-thought-loading');
  const resultsEl = document.getElementById('verse-lookup-thought-results');
  if (queryEl) queryEl.textContent = `Searching for: "${thought}"`;
  if (loadingEl) loadingEl.style.display = '';
  if (resultsEl) resultsEl.innerHTML = '';
  openModalFn('verse-lookup-thought-modal');

  let verses: VerseLookupResult[] = [];
  const translationEl = document.getElementById('bible-translation-select');
  const translation = translationEl instanceof HTMLSelectElement ? translationEl.value : 'nkjv';

  try {
    const canUseOllama =
      typeof window.checkOllamaAvailability === 'function' &&
      (await window.checkOllamaAvailability());
    if (canUseOllama && window.generateCompletion) {
      const prompt = `Find 3-5 Bible verses that match or relate to the following thought or topic. For each, return the reference and the verse text.\n\nThought: "${thought}"\n\nFormat:\nReference: <book chapter:verse>\nText: <verse text>\n---`;
      const response = await window.generateCompletion(prompt, {
        model: undefined,
        temperature: 0.2,
      });
      verses = parseLLMVerseResults(response);
    }
  } catch {
    // Fall back to API.Bible keyword search below
  }

  if (!verses.length) {
    try {
      verses = await searchVersesByKeywords(thought, translation);
    } catch {
      if (resultsEl) {
        resultsEl.innerHTML = '<div style="color:red;">Error searching for verses.</div>';
      }
      if (loadingEl) loadingEl.style.display = 'none';
      return;
    }
  }
  if (loadingEl) loadingEl.style.display = 'none';
  if (!verses.length) {
    if (resultsEl) resultsEl.innerHTML = '<div>No verses found.</div>';
    return;
  }
  if (resultsEl) {
    resultsEl.innerHTML = verses
      .map(
        (v, i) =>
          `<div class="verse-result" style="margin-bottom:6px; padding:4px 0; display:flex; align-items:flex-start; gap:6px;">
        <input type="checkbox" class="verse-select-checkbox" id="verse-select-${i}" data-index="${i}" style="margin-top:2px;width:15px;">
        <label for="verse-select-${i}" style="flex:1; cursor:pointer; font-size: 0.98em;"><strong>${v.reference}</strong>: <span>${v.text}</span></label>
      </div>`,
      )
      .join('');
  }
  window._verseLookupThoughtResults = { from, to, verses };

  const formatThoughtVerseHtml = async (item: VerseLookupResult): Promise<string> => {
    try {
      const fetched = await fetchVerseText(item.reference, translation);
      if (fetched && fetched.text) {
        return buildVerseBlockquoteHtml(fetched.title, fetched.text, fetched.translation);
      }
    } catch {
      // Fall back to the search result text below
    }
    const verseNumMatch = item.reference.match(/:(\d+)/);
    const versePrefix = verseNumMatch ? `<sup>${verseNumMatch[1]}</sup> ` : '';
    return buildVerseBlockquoteHtml(
      item.reference,
      `<p>${versePrefix}${item.text}</p>`,
      translation.toUpperCase(),
    );
  };

  const handleInsertSelected = async (asSideBySide: boolean, triggerBtn: HTMLElement): Promise<void> => {
    const currentEditor = editorState.editor;
    if (!currentEditor) return;
    const data = window._verseLookupThoughtResults;
    if (!data || !data.verses) return;
    const checkboxes = document.querySelectorAll('.verse-select-checkbox:checked');
    if (!checkboxes.length) {
      alert('Select at least one verse to insert.');
      return;
    }
    const selected = Array.from(checkboxes)
      .filter((cb): cb is HTMLInputElement => cb instanceof HTMLInputElement)
      .map((cb) => data.verses[parseInt(cb.dataset.index || '', 10)])
      .filter((v): v is VerseLookupResult => Boolean(v));
    if (!selected.length) return;

    const originalBtnHtml = triggerBtn.innerHTML;
    if (triggerBtn instanceof HTMLButtonElement) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'Inserting...';
    }
    try {
      const blocks = await Promise.all(selected.map(formatThoughtVerseHtml));
      const contentHtml =
        asSideBySide && blocks.length >= 2 ? buildSideBySideTableHtml(blocks) : blocks.join('');
      currentEditor
        .chain()
        .focus()
        .insertContentAt({ from: data.from, to: data.to }, contentHtml)
        .run();
      closeModal('verse-lookup-thought-modal');
    } finally {
      if (triggerBtn instanceof HTMLButtonElement) {
        triggerBtn.innerHTML = originalBtnHtml;
        triggerBtn.disabled = false;
      }
    }
  };

  const insertSelectedBtn = document.getElementById('btn-insert-selected-verses');
  if (insertSelectedBtn) {
    insertSelectedBtn.onclick = () => void handleInsertSelected(false, insertSelectedBtn);
  }

  const insertSideBySideBtn = document.getElementById('btn-insert-selected-side-by-side');
  if (insertSideBySideBtn) {
    insertSideBySideBtn.onclick = () => void handleInsertSelected(true, insertSideBySideBtn);
  }

  document.querySelectorAll('.verse-result').forEach((el) => {
    if (!(el instanceof HTMLElement)) return;
    el.addEventListener('click', () => {
      const currentEditor = editorState.editor;
      if (!currentEditor) return;
      const idx = parseInt(el.dataset.index || '', 10);
      if (verses[idx]) {
        currentEditor
          .chain()
          .focus()
          .insertContentAt({ from, to }, `${verses[idx].reference}: ${verses[idx].text} `)
          .run();
        closeModal('verse-lookup-thought-modal');
      }
    });
  });
}
