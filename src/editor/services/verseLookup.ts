import { DOMSerializer } from '@tiptap/pm/model';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { closeModal, editorState, updateSaveStatus } from '../state';
import { matchesClassId } from '../types';
import { fetchVerseText } from './verseApi';

export { fetchVerseText };
export { handleVerseLookupByThought } from './verseThoughtLookup';

export function buildVerseBlockquoteHtml(
  reference: string,
  bodyHtml: string,
  translationLabel?: string,
): string {
  const safeRef = reference.replace(/"/g, '&quot;');
  const trimmedBody = bodyHtml.trim().startsWith('<p>') ? bodyHtml : `<p>${bodyHtml}</p>`;
  const transSuffix = translationLabel ? ` (${translationLabel})` : '';
  return `<blockquote>${trimmedBody}<p style="text-align: right; font-size: 0.9em; color: #666;">— <a href="#" class="verse-reference" data-verse="${safeRef}">${reference}</a>${transSuffix}</p></blockquote>`;
}

export function buildSideBySideTableHtml(blockquotes: string[]): string {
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
