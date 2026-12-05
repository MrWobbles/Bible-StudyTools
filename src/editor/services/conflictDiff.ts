import DiffMatchPatch from 'diff-match-patch';
import { getHtmlText } from '../types';

const dmp = new DiffMatchPatch();

let totalConflictChanges = 0;
let activeConflictChangeIndex = -1;
let cachedLatestText = '';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

interface DiffHunk {
  removed: string;
  added: string;
}

function computeDiffSegments(
  baseText: string,
  targetText: string,
): Array<{ type: 'equal'; text: string } | { type: 'hunk'; hunk: DiffHunk; index: number }> {
  const diffs = dmp.diff_main(baseText, targetText);
  dmp.diff_cleanupSemantic(diffs);

  const segments: Array<
    { type: 'equal'; text: string } | { type: 'hunk'; hunk: DiffHunk; index: number }
  > = [];
  let changeIndex = 0;
  let i = 0;

  while (i < diffs.length) {
    const [op, text] = diffs[i];
    if (op === 0) {
      segments.push({ type: 'equal', text });
      i += 1;
      continue;
    }

    let removed = '';
    let added = '';
    while (i < diffs.length && diffs[i][0] !== 0) {
      if (diffs[i][0] === -1) {
        removed += diffs[i][1];
      } else {
        added += diffs[i][1];
      }
      i += 1;
    }
    segments.push({ type: 'hunk', hunk: { removed, added }, index: changeIndex });
    changeIndex += 1;
  }

  return segments;
}

function updateConflictNavLabel(): void {
  const countEl = document.getElementById('conflict-diff-count');
  const prevBtn = document.getElementById('btn-conflict-prev-change');
  const nextBtn = document.getElementById('btn-conflict-next-change');

  if (countEl) {
    if (totalConflictChanges === 0) {
      countEl.textContent = 'No text differences';
    } else if (activeConflictChangeIndex >= 0) {
      countEl.textContent = `Change ${activeConflictChangeIndex + 1} of ${totalConflictChanges}`;
    } else {
      countEl.textContent = `${totalConflictChanges} change${totalConflictChanges === 1 ? '' : 's'}`;
    }
  }

  const disabled = totalConflictChanges === 0;
  if (prevBtn instanceof HTMLButtonElement) prevBtn.disabled = disabled;
  if (nextBtn instanceof HTMLButtonElement) nextBtn.disabled = disabled;
}

function highlightActiveConflictChange(): void {
  const modal = document.getElementById('editor-conflict-modal');
  if (!modal) return;

  modal.querySelectorAll('.diff-change-active').forEach((el) => {
    el.classList.remove('diff-change-active');
  });

  if (activeConflictChangeIndex < 0) return;

  const targets = modal.querySelectorAll(`[data-diff-index="${activeConflictChangeIndex}"]`);
  targets.forEach((el) => {
    el.classList.add('diff-change-active');
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  });
}

export function jumpToConflictChange(delta: number): void {
  if (totalConflictChanges === 0) return;
  if (activeConflictChangeIndex < 0) {
    activeConflictChangeIndex = delta >= 0 ? 0 : totalConflictChanges - 1;
  } else {
    activeConflictChangeIndex =
      (activeConflictChangeIndex + delta + totalConflictChanges) % totalConflictChanges;
  }
  updateConflictNavLabel();
  highlightActiveConflictChange();
}

export function renderCombinedMergePreview(combinedHtml: string): void {
  const previewEl = document.getElementById('editor-conflict-merge-preview');
  if (!previewEl) return;

  const combinedText = getHtmlText(combinedHtml);
  const segments = computeDiffSegments(cachedLatestText, combinedText);

  const html = segments
    .map((seg) => {
      if (seg.type === 'equal') {
        return escapeHtml(seg.text);
      }
      const parts: string[] = [];
      if (seg.hunk.removed) {
        parts.push(`<mark class="diff-change diff-removed">${escapeHtml(seg.hunk.removed)}</mark>`);
      }
      if (seg.hunk.added) {
        parts.push(`<mark class="diff-change diff-added">${escapeHtml(seg.hunk.added)}</mark>`);
      }
      return parts.join('');
    })
    .join('');

  previewEl.innerHTML = html || '<span class="diff-empty">(Empty)</span>';
}

export function renderConflictDiffViews(
  localHtml: string,
  latestHtml: string,
  pendingSettings: string,
  combinedHtml: string,
): void {
  const localText = getHtmlText(localHtml);
  const latestText = getHtmlText(latestHtml);
  cachedLatestText = latestText;

  const segments = computeDiffSegments(latestText, localText);
  let changeCount = 0;

  const localMarkupParts: string[] = [];
  const latestMarkupParts: string[] = [];

  for (const seg of segments) {
    if (seg.type === 'equal') {
      const safe = escapeHtml(seg.text);
      localMarkupParts.push(safe);
      latestMarkupParts.push(safe);
      continue;
    }
    changeCount += 1;
    if (seg.hunk.added) {
      localMarkupParts.push(
        `<mark class="diff-change diff-added" data-diff-index="${seg.index}">${escapeHtml(seg.hunk.added)}</mark>`,
      );
    }
    if (seg.hunk.removed) {
      latestMarkupParts.push(
        `<mark class="diff-change diff-removed" data-diff-index="${seg.index}">${escapeHtml(seg.hunk.removed)}</mark>`,
      );
    }
  }

  if (pendingSettings) {
    localMarkupParts.push(escapeHtml(pendingSettings));
  }

  const localEl = document.getElementById('editor-conflict-local');
  if (localEl) {
    localEl.innerHTML = localMarkupParts.join('');
  }

  const latestEl = document.getElementById('editor-conflict-latest');
  if (latestEl) {
    latestEl.innerHTML = latestMarkupParts.join('');
  }

  totalConflictChanges = changeCount;
  activeConflictChangeIndex = changeCount > 0 ? 0 : -1;
  updateConflictNavLabel();
  renderCombinedMergePreview(combinedHtml);

  if (activeConflictChangeIndex >= 0) {
    requestAnimationFrame(() => highlightActiveConflictChange());
  }
}

export function setupConflictDiffListeners(): void {
  document.getElementById('btn-conflict-prev-change')?.addEventListener('click', () => {
    jumpToConflictChange(-1);
  });
  document.getElementById('btn-conflict-next-change')?.addEventListener('click', () => {
    jumpToConflictChange(1);
  });
  document.getElementById('editor-conflict-merge')?.addEventListener('input', (e: Event) => {
    const target = e.target;
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
      renderCombinedMergePreview(target.value);
    }
  });
}
