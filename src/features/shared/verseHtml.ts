const ALLOWED_VERSE_INLINE_TAGS = new Set([
  'strong',
  'b',
  'em',
  'i',
  'u',
  'sup',
  'span',
  'br',
]);

/**
 * Sanitize a DOM node to keep only safe inline verse formatting tags and text color.
 */
export function sanitizeVerseInlineNode(node: Node): Node | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return document.createTextNode(node.textContent || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE || !(node instanceof Element)) {
    return null;
  }

  const tag = node.tagName.toLowerCase();
  if (!ALLOWED_VERSE_INLINE_TAGS.has(tag)) {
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

/**
 * Sanitize a single verse HTML line for safe rendering on student slides.
 */
export function sanitizeVerseLineHtml(html: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${html}</body>`, 'text/html');
  const wrapper = document.createElement('div');
  doc.body.childNodes.forEach((child) => {
    const clean = sanitizeVerseInlineNode(child);
    if (clean) wrapper.appendChild(clean);
  });
  return wrapper.innerHTML.trim();
}
