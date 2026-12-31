// Turning a parsed MIME message into something an agent can read: HTML to text,
// URL stripping, length caps, and List-Unsubscribe extraction.

function _stripUrls(text) {
  return String(text || "").replace(/https?:\/\/\S+/gi, "[link]");
}

const _VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

// Decode the character references a style value may use to spell a keyword.
// Out-of-range numbers become U+FFFD: fromCodePoint would throw on them.
function _decodeAttr(v) {
  const char = (n) => (n > 0x10ffff ? "\ufffd" : String.fromCodePoint(n || 32));
  return v
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => char(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, n) => char(Number(n)))
    .replace(/&colon;/gi, ":")
    .replace(/&semi;/gi, ";")
    .replace(/&amp;/gi, "&");
}

const _CSS_WIDE_KEYWORDS = new Set(["inherit", "initial", "unset", "revert", "revert-layer"]);
const _DISPLAY_KEYWORDS = new Set([
  "none", "contents", "block", "inline", "run-in", "flow", "flow-root", "table", "flex", "grid",
  "ruby", "list-item", "inline-block", "inline-table", "inline-flex", "inline-grid",
  "table-row-group", "table-header-group", "table-footer-group", "table-row", "table-cell",
  "table-column-group", "table-column", "table-caption", "ruby-base", "ruby-text",
  "ruby-base-container", "ruby-text-container", "-webkit-box", "-webkit-inline-box",
]);
const _VISIBILITY_KEYWORDS = new Set(["hidden", "visible", "collapse"]);

function _hiddenInlineStyle(style) {
  // A quoted value can contain literal semicolons and property names.
  const declarations = style.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\//g,
    (part) => part.startsWith("/*") ? " " : '""');
  const effective = new Map();
  for (const declaration of declarations.split(";")) {
    const match = /^\s*(display|visibility)\s*:\s*([\w-]+(?:\s+[\w-]+)*)\s*(!\s*important)?\s*$/i.exec(declaration);
    if (!match) continue;
    const property = match[1].toLowerCase();
    const value = match[2].toLowerCase();
    const keywords = property === "display" ? _DISPLAY_KEYWORDS : _VISIBILITY_KEYWORDS;
    const displayPair = property === "display" && /^(block|inline|run-in)\s+(flow|flow-root|flex|grid|table|ruby)$/.test(value);
    if (!(_CSS_WIDE_KEYWORDS.has(value) || keywords.has(value) || displayPair)) continue;
    const important = Boolean(match[3]);
    if (!important && effective.get(property)?.important) continue;
    effective.set(property, { value, important });
  }
  return effective.get("display")?.value === "none" || effective.get("visibility")?.value === "hidden";
}

// True when an opening tag hides its element inline: style display:none or
// visibility:hidden, or the bare `hidden` attribute. Attributes are read one at
// a time, so text inside another attribute's value is not mistaken for one.
function _isHiddenTag(tag) {
  const attrRe = /([^\s"'=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;
  const body = tag.replace(/^<\/?[^\s/>]+/, "");
  let a;
  while ((a = attrRe.exec(body))) {
    const name = a[1].toLowerCase();
    if (name === "hidden") return true;
    if (name === "style" && a[2]) {
      const value = _decodeAttr(a[2].replace(/^["']|["']$/g, ""));
      if (_hiddenInlineStyle(value)) return true;
    }
  }
  return false;
}

// Drop elements a mail client would not show (see _isHiddenTag), with their
// contents. Mail that hides text from the reader is aimed at whatever reads the
// source instead, so the derived body should match what the user would see.
// An unclosed hidden element hides the rest of the document. It fails closed,
// on purpose, since the derived body is what the agent acts on.
function _dropHiddenElements(html) {
  const tagRe = /<(\/?)([a-zA-Z][\w:-]*)\b[^>]*>/g;
  let out = "";
  let last = 0;
  let hidden = null; // { name, depth } of the open hidden element
  let m;
  while ((m = tagRe.exec(html))) {
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    if (hidden && !closing && (name === "textarea" || name === "title")) {
      // Search in place: a lowercased copy costs O(n) each time and can differ in length.
      const endRe = new RegExp(`</${name}`, "gi");
      endRe.lastIndex = tagRe.lastIndex;
      const end = endRe.exec(html);
      tagRe.lastIndex = end ? end.index : html.length;
      continue;
    }
    const opensBlock = !closing && !_VOID_TAGS.has(name);
    if (!hidden) {
      if (closing || !_isHiddenTag(m[0])) continue;
      out += html.slice(last, m.index) + " ";
      last = tagRe.lastIndex;
      if (opensBlock) hidden = { name, depth: 1 };
    } else if (name === hidden.name) {
      if (opensBlock) hidden.depth += 1;
      else if (closing && --hidden.depth === 0) {
        hidden = null;
        last = tagRe.lastIndex;
      }
    }
  }
  return hidden ? out : out + html.slice(last);
}

// Dependency-free HTML -> plain text. Good enough to give an agent a readable
// body for HTML-only mail (transactional senders, Moomoo, etc.) without shelling
// out to a parser. Not a sanitizer; output is plain text only.
function _htmlToText(html) {
  let s = String(html || "");
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ");
  s = _dropHiddenElements(s);
  s = s.replace(/<\/(p|div|li|tr|h[1-6]|blockquote|section|article|header|footer|table|ul|ol)>/gi, "\n");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<[^>]+>/g, " ");
  s = s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      try {
        return String.fromCodePoint(Number(n));
      } catch {
        return " ";
      }
    });
  s = s.replace(/[ \t\f\r]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return s;
}

// Single source of truth for body/html projection across showEmail (live + test)
// and showEmails. html_max_len semantics: <0 = unlimited, 0 = strip, >0 = cap.
// When the text body is empty but html exists, derive a text body from the html.
function _composeBody({ text, html, body_max_len = 0, html_max_len = 0, include_html = true, strip_urls = false }) {
  const includeHtml = include_html !== false;
  const htmlText = typeof html === "string" ? html : "";
  const rawText = String(text || "");
  // HTML-only mail often carries a near-empty text/plain part (just whitespace),
  // so treat whitespace-only text as absent and fall back to the html.
  const hasText = rawText.trim().length > 0;

  let body = hasText ? rawText : "";
  let bodySource = hasText ? "text" : "empty";
  if (!hasText && htmlText) {
    const derived = _htmlToText(htmlText);
    if (derived) {
      body = derived;
      bodySource = "html_derived";
    }
  }

  const bodyBase = strip_urls ? _stripUrls(body) : body;
  const bodyMax = Math.max(0, Number(body_max_len || 0));
  let bodyOut = bodyBase;
  let bodyTruncated = false;
  if (bodyMax > 0 && bodyOut.length > bodyMax) {
    bodyOut = bodyOut.slice(0, bodyMax);
    bodyTruncated = true;
  }

  let htmlOut = "";
  let htmlTruncated = false;
  if (includeHtml) {
    const hm = Number(html_max_len);
    if (hm < 0) {
      htmlOut = htmlText; // unlimited
    } else if (hm === 0) {
      htmlOut = ""; // strip
    } else if (htmlText.length > hm) {
      htmlOut = htmlText.slice(0, hm);
      htmlTruncated = true;
    } else {
      htmlOut = htmlText;
    }
  }

  return {
    body: bodyOut,
    html_body: htmlOut,
    body_source: bodySource,
    body_included: Boolean(bodyOut),
    html_included: includeHtml,
    body_url_stripped: Boolean(strip_urls),
    body_length: bodyBase.length,
    html_length: htmlText.length,
    body_truncated: bodyTruncated,
    html_truncated: htmlTruncated,
  };
}

function _parseListUnsubscribeHeader(value) {
  if (!value) return null;
  const str = Array.isArray(value) ? value.join(", ") : String(value);
  const mailto = (str.match(/<(mailto:[^>]+)>/i) || str.match(/\b(mailto:[^\s,>]+)/i) || [])[1] || null;
  const http = (str.match(/<(https?:[^>]+)>/i) || str.match(/\b(https?:[^\s,>]+)/i) || [])[1] || null;
  if (!mailto && !http) return null;
  return { mailto, http };
}

function _formatListUnsubscribeFromListHeader(unsubscribe) {
  if (!unsubscribe) return null;
  const mail = unsubscribe.mail || "";
  const url = unsubscribe.url || "";
  return {
    mailto: mail ? (String(mail).toLowerCase().startsWith("mailto:") ? mail : `mailto:${mail}`) : null,
    http: url || null,
  };
}

// Extract List-Unsubscribe header values from a mailparser-parsed email.
// mailparser may fold List-Unsubscribe into parsed.headers.get('list').unsubscribe
// or preserve a direct parsed.headers.get('list-unsubscribe') value.
function _extractListUnsubscribe(parsed) {
  if (!parsed || !parsed.headers) return null;
  const list = parsed.headers.get("list");
  const fromList = _formatListUnsubscribeFromListHeader(list && list.unsubscribe);
  if (fromList) return fromList;

  const direct = _parseListUnsubscribeHeader(parsed.headers.get("list-unsubscribe"));
  if (direct) return direct;

  // Fallback: scan raw headerLines.
  if (Array.isArray(parsed.headerLines)) {
    const line = parsed.headerLines.find((h) => h.key === "list-unsubscribe");
    if (line) {
      const fromRaw = _parseListUnsubscribeHeader(line.line || "");
      if (fromRaw) return fromRaw;
    }
  }
  return null;
}

// RFC 8058: the sender takes a plain POST to the https address as the wish to
// leave, with nothing to confirm on a page.
function _isOneClick(parsed, http) {
  if (!/^https:/i.test(http || "") || !Array.isArray(parsed.headerLines)) return false;
  const line = parsed.headerLines.find((h) => h.key === "list-unsubscribe-post");
  return Boolean(line) && /:\s*List-Unsubscribe=One-Click\s*$/i.test(String(line.line || ""));
}

const _UNSUBSCRIBE_RE = /unsubscribe|opt[-_ ]?out|退订|退訂|取消订阅|取消訂閱|配信停止|配信解除|購読解除|darse de baja|cancelar (?:la |tu )?suscripci/i;
const _MAX_LINKS = 3;

// Links in the body that look like the way to leave a list, for mail without
// the header. A guess from words the sender wrote: only ever shown.
function _unsubscribeLinks(parsed) {
  const found = new Set();
  const add = (raw) => {
    const url = String(raw || "").trim();
    if (/^https?:\/\/[^\s"'<>]+$/i.test(url) && url.length <= 2048 && found.size < _MAX_LINKS) found.add(url);
  };
  // Cut at each "<a": no pattern runs across the whole of a hostile body.
  for (const part of String(parsed.html || "").split(/<a(?=\s)/i).slice(1)) {
    const end = part.search(/<\/a/i);
    const link = part.slice(0, end < 0 ? 4000 : Math.min(end, 4000));
    const href = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(link);
    if (href && _UNSUBSCRIBE_RE.test(link)) add(_decodeAttr(href[1] || href[2] || href[3] || ""));
  }
  if (!found.size) {
    for (const row of String(parsed.text || "").split("\n")) {
      if (row.length <= 4000 && _UNSUBSCRIBE_RE.test(row)) for (const m of row.match(/https?:\/\/[^\s"'<>()[\]]+/gi) || []) add(m);
    }
  }
  return [...found];
}

// What show reports about leaving the list a message came from.
function _unsubscribeFields(parsed) {
  const header = _extractListUnsubscribe(parsed);
  if (header) return { list_unsubscribe: { ...header, one_click: _isOneClick(parsed, header.http) } };
  const links = _unsubscribeLinks(parsed);
  return { list_unsubscribe: null, ...(links.length ? { unsubscribe_links: links } : {}) };
}

module.exports = {
  _unsubscribeFields,
  _stripUrls,
  _htmlToText,
  _composeBody,
  _parseListUnsubscribeHeader,
  _formatListUnsubscribeFromListHeader,
  _extractListUnsubscribe,
};
