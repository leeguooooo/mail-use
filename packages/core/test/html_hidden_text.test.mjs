import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { _htmlToText } = require("../src/services/email/body.js");

describe("_htmlToText drops text hidden from the reader", () => {
  it("drops display:none and visibility:hidden elements", () => {
    expect(_htmlToText('<p>Hi</p><div style="display:none">secret</div><p>Thanks</p>')).toBe("Hi\nThanks");
    expect(_htmlToText('<p style="color:red; Visibility: hidden">secret</p><p>shown</p>')).toBe("shown");
    expect(_htmlToText('<span style="display: none !important">secret</span>shown')).toBe("shown");
  });

  it("drops elements with the hidden attribute, not hidden-looking values", () => {
    expect(_htmlToText('<span hidden>secret</span>ok <input type="hidden" value="x"> <p title="hidden gem">gem</p>')).toBe("ok gem");
  });

  it("drops nested content up to the matching close tag", () => {
    expect(_htmlToText('<div style="display:none"><div>a</div><div>secret</div></div><p>after</p>')).toBe("after");
  });

  it("an unclosed hidden element hides the rest of the document (fails closed)", () => {
    expect(_htmlToText('<p>keep</p><div style="display:none">secret <p>more</p>')).toBe("keep");
  });

  it("decodes character references in the style value", () => {
    expect(_htmlToText('<div style="display:&#110;one">secret</div><p>shown</p>')).toBe("shown");
    expect(_htmlToText('<div style="display&colon;&#x6e;one">secret</div><p>shown</p>')).toBe("shown");
  });

  it("ignores a trailing slash on a non-void element, as HTML does", () => {
    expect(_htmlToText("<div hidden />secret</div><p>shown</p>")).toBe("shown");
    expect(_htmlToText("<p>a<br/>b</p><img src=x />c")).toBe("a\nb\nc");
  });

  it("treats textarea content inside a hidden element as text", () => {
    expect(_htmlToText("<div hidden><textarea></div></textarea>secret</div><p>shown</p>")).toBe("shown");
  });

  it("does not read a style inside another attribute's value", () => {
    expect(_htmlToText(`<div title="example style='display:none'">Invoice 123</div>`)).toBe("Invoice 123");
  });

  it("does not throw on an out-of-range character reference", () => {
    expect(_htmlToText('<div style="color:&#x110000;">Invoice</div>')).toBe("Invoice");
    expect(_htmlToText('<div style="color:&#1114112;">Invoice</div>')).toBe("Invoice");
  });

  it("reads an attribute that follows a quoted value with no space", () => {
    expect(_htmlToText('<div id=""hidden>secret</div><p>shown</p>')).toBe("shown");
    expect(_htmlToText('<div a="x"style="display:none">secret</div><p>shown</p>')).toBe("shown");
  });

  it("finds the textarea close tag when lowercasing would shift offsets", () => {
    const pad = "\u0130".repeat(30);
    expect(_htmlToText(`${pad}<div hidden><textarea></div></TEXTAREA>secret</div><p>shown</p>`)).toBe(`${pad} shown`);
  });

  it("leaves visible and look-alike styles alone", () => {
    expect(_htmlToText('<div style="display:block">shown</div>')).toBe("shown");
    expect(_htmlToText('<td style="mso-display:none">outlook</td>')).toBe("outlook");
  });

  it("uses source order and importance for inline visibility declarations", () => {
    const text = (style) => _htmlToText(`<div style="${style}">Invoice</div><p>Footer</p>`);
    expect(text("display:none;display:block")).toBe("Invoice\nFooter");
    expect(text("display:none!important;display:block")).toBe("Footer");
    expect(text("display:none;display:unknown")).toBe("Footer");
    expect(text("visibility:hidden !important;visibility:visible !important")).toBe("Invoice\nFooter");
    expect(text("display:none;visibility:visible")).toBe("Footer");
    expect(text("font-family:'a;display:none;b'")).toBe("Invoice\nFooter");
  });
});
