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

  it("leaves visible and look-alike styles alone", () => {
    expect(_htmlToText('<div style="display:block">shown</div>')).toBe("shown");
    expect(_htmlToText('<td style="mso-display:none">outlook</td>')).toBe("outlook");
  });
});
