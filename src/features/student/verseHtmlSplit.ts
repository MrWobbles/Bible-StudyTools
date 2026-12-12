interface OpenTagEntry {
  tagName: string;
  openTag: string;
}

function tokenizeHtmlLine(html: string): string[] {
  return html.match(/<[^>]+>|[^\s<]+|\s+/g) || [];
}

function closeTags(stack: OpenTagEntry[]): string {
  return [...stack]
    .reverse()
    .map((entry) => `</${entry.tagName}>`)
    .join('');
}

function reopenTags(stack: OpenTagEntry[]): string {
  return stack.map((entry) => entry.openTag).join('');
}

/**
 * Split an HTML-formatted verse line into chunks that fit within `maxHeight`,
 * keeping inline formatting tags balanced across slide boundaries.
 */
export function splitHtmlLine(
  text: string,
  measurer: HTMLElement,
  maxHeight: number,
): string[] {
  const tokens = tokenizeHtmlLine(text);
  const chunks: string[] = [];
  const openTags: OpenTagEntry[] = [];
  let current = '';
  let currentHasText = false;

  for (const token of tokens) {
    if (token.startsWith('<')) {
      const closeMatch = token.match(/^<\/([a-zA-Z0-9]+)/);
      if (closeMatch) {
        const tagName = closeMatch[1].toLowerCase();
        for (let i = openTags.length - 1; i >= 0; i--) {
          if (openTags[i].tagName === tagName) {
            openTags.splice(i, 1);
            break;
          }
        }
        current += token;
        continue;
      }

      const selfClosing = token.endsWith('/>') || /^<br\b/i.test(token);
      if (!selfClosing) {
        const openMatch = token.match(/^<([a-zA-Z0-9]+)/);
        if (openMatch) {
          openTags.push({ tagName: openMatch[1].toLowerCase(), openTag: token });
        }
      }
      current += token;
      continue;
    }

    if (/^\s+$/.test(token)) {
      if (currentHasText) {
        current += ' ';
      }
      continue;
    }

    const candidate = `${current}${token}${closeTags(openTags)}`;
    measurer.innerHTML = `<p style="margin:0; padding:0; word-wrap: break-word; overflow-wrap: break-word;">${candidate}</p>`;
    const para = measurer.firstElementChild;
    const height = para ? para.getBoundingClientRect().height : 0;

    if (height <= maxHeight || !currentHasText) {
      current += token;
      currentHasText = true;
    } else {
      chunks.push(`${current.trimEnd()}${closeTags(openTags)}`);
      current = `${reopenTags(openTags)}${token}`;
      currentHasText = true;
    }
  }

  if (currentHasText) {
    chunks.push(`${current.trimEnd()}${closeTags(openTags)}`);
  }
  return chunks.length > 0 ? chunks : [text];
}
