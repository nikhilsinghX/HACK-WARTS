import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError } from "../../utils/AppError.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PDF_FONTS_DIR = path.resolve(__dirname, "../../assets/pdf/fonts");

export const PDF_FONT_PATHS = {
  notoLatinRegular: path.join(PDF_FONTS_DIR, "NotoSans-Regular.ttf"),
  notoLatinBold: path.join(PDF_FONTS_DIR, "NotoSans-Bold.ttf"),
  notoDevaRegular: path.join(PDF_FONTS_DIR, "NotoSansDevanagari-Regular.ttf"),
  notoDevaBold: path.join(PDF_FONTS_DIR, "NotoSansDevanagari-Bold.ttf"),
  license: path.join(PDF_FONTS_DIR, "OFL.txt")
};

const FONT_BUFFERS = {
  NotoLatinReg: fs.existsSync(PDF_FONT_PATHS.notoLatinRegular)
    ? fs.readFileSync(PDF_FONT_PATHS.notoLatinRegular)
    : null,
  NotoLatinBold: fs.existsSync(PDF_FONT_PATHS.notoLatinBold)
    ? fs.readFileSync(PDF_FONT_PATHS.notoLatinBold)
    : null,
  NotoDevaReg: fs.existsSync(PDF_FONT_PATHS.notoDevaRegular)
    ? fs.readFileSync(PDF_FONT_PATHS.notoDevaRegular)
    : null,
  NotoDevaBold: fs.existsSync(PDF_FONT_PATHS.notoDevaBold)
    ? fs.readFileSync(PDF_FONT_PATHS.notoDevaBold)
    : null
};

export const FONT_PRESETS = {
  serifBold: { winansi: "Times-Bold", latinExt: "NotoLatinBold", devanagari: "NotoDevaBold" },
  serifItalic: { winansi: "Times-Italic", latinExt: "NotoLatinReg", devanagari: "NotoDevaReg" },
  sansBold: { winansi: "Helvetica-Bold", latinExt: "NotoLatinBold", devanagari: "NotoDevaBold" },
  sansRegular: { winansi: "Helvetica", latinExt: "NotoLatinReg", devanagari: "NotoDevaReg" },
  monoBold: { winansi: "Courier-Bold", latinExt: "NotoLatinBold", devanagari: "NotoDevaBold" }
};

// Code points beyond Latin-1 directly encodable by PDF Type-1 WinAnsiEncoding
const WINANSI_EXTRAS = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160,
  0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178
]);

function isWinAnsiCodePoint(cp) {
  return (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || WINANSI_EXTRAS.has(cp);
}

function isLatinExtendedCodePoint(cp) {
  return (
    (cp >= 0x0100 && cp <= 0x024f) ||
    (cp >= 0x1e00 && cp <= 0x1eff) ||
    (cp >= 0x2010 && cp <= 0x2027)
  );
}

function isDevanagariCodePoint(cp) {
  return (
    (cp >= 0x0900 && cp <= 0x097f) ||
    (cp >= 0xa8e0 && cp <= 0xa8ff) ||
    (cp >= 0x1cd0 && cp <= 0x1cff)
  );
}

function isIndicJoiner(cp) {
  return cp === 0x200c || cp === 0x200d;
}

function identifyUnsupportedScript(cp) {
  if (cp >= 0x0980 && cp <= 0x09ff) return "Bengali";
  if (cp >= 0x0a00 && cp <= 0x0a7f) return "Gurmukhi";
  if (cp >= 0x0a80 && cp <= 0x0aff) return "Gujarati";
  if (cp >= 0x0b00 && cp <= 0x0b7f) return "Odia";
  if (cp >= 0x0b80 && cp <= 0x0bff) return "Tamil";
  if (cp >= 0x0c00 && cp <= 0x0c7f) return "Telugu";
  if (cp >= 0x0c80 && cp <= 0x0cff) return "Kannada";
  if (cp >= 0x0d00 && cp <= 0x0d7f) return "Malayalam";
  if (cp >= 0x0d80 && cp <= 0x0dff) return "Sinhala";
  if (cp >= 0x0600 && cp <= 0x06ff) return "Arabic/Urdu";
  if (cp >= 0x0400 && cp <= 0x04ff) return "Cyrillic";
  if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0xac00 && cp <= 0xd7af)) {
    return "CJK/East Asian";
  }
  if (cp >= 0x1f000) return "Emoji/Pictograph";
  return `Unsupported Unicode (U+${cp.toString(16).toUpperCase().padStart(4, "0")})`;
}

/**
 * Validates and NFC-normalizes a PDF text field without silently stripping characters
 * or replacing real user input with generic placeholders.
 */
export function preparePdfFieldText(value, { fieldName = "field", fallback = null } = {}) {
  const collapsed = value == null ? "" : String(value).replace(/\s+/g, " ").trim();
  if (!collapsed) {
    if (fallback != null) return fallback;
    throw new AppError(`Missing required pass field '${fieldName}'`, 422, "MISSING_PDF_FIELD");
  }

  const text = collapsed.normalize("NFC");
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i].codePointAt(0);
    if (isWinAnsiCodePoint(cp)) continue;

    if (isLatinExtendedCodePoint(cp)) {
      if (!FONT_BUFFERS.NotoLatinReg || !FONT_BUFFERS.NotoLatinBold) {
        throw new AppError(
          `Cannot render Extended Latin character in ${fieldName}: bundled Noto Sans Latin font assets are unavailable.`,
          500,
          "PDF_FONT_UNAVAILABLE"
        );
      }
      continue;
    }

    if (isDevanagariCodePoint(cp)) {
      if (!FONT_BUFFERS.NotoDevaReg || !FONT_BUFFERS.NotoDevaBold) {
        throw new AppError(
          `Cannot render Devanagari text in ${fieldName}: bundled Noto Sans Devanagari font assets are unavailable.`,
          500,
          "PDF_FONT_UNAVAILABLE"
        );
      }
      continue;
    }

    if (isIndicJoiner(cp)) {
      const prevCp = i > 0 ? chars[i - 1].codePointAt(0) : 0;
      const nextCp = i + 1 < chars.length ? chars[i + 1].codePointAt(0) : 0;
      if (isDevanagariCodePoint(prevCp) || isDevanagariCodePoint(nextCp)) {
        continue;
      }
    }

    const scriptLabel = identifyUnsupportedScript(cp);
    const hex = cp.toString(16).toUpperCase().padStart(4, "0");
    throw new AppError(
      `Unsupported script (${scriptLabel}, U+${hex}) in ${fieldName}. Only Latin and Devanagari (Hindi) scripts are supported by the current pass font bundle.`,
      422,
      "UNSUPPORTED_PDF_SCRIPT"
    );
  }

  return text;
}

/**
 * Registers locally bundled SIL OFL 1.1 Noto fonts onto a PDFKit document instance.
 */
export function registerPdfFonts(doc) {
  for (const [alias, buf] of Object.entries(FONT_BUFFERS)) {
    if (buf) {
      doc.registerFont(alias, buf);
    }
  }
}

function classifyChar(cp) {
  if (isDevanagariCodePoint(cp) || isIndicJoiner(cp)) return "devanagari";
  if (isWinAnsiCodePoint(cp)) return "winansi";
  return "latinExt";
}

/**
 * Splits a string into contiguous font runs while binding spaces cleanly to adjacent runs
 * and never splitting Devanagari syllables across ligatures.
 */
export function splitScriptRuns(text) {
  const chars = [...String(text || "")];
  if (chars.length === 0) return [];

  const runs = [];
  let curScript = null;
  let curBuf = "";

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const cp = ch.codePointAt(0);
    let cls;
    if (ch === " ") {
      // Keep spaces attached to the current script run unless next token clearly switches
      cls = curScript || "winansi";
    } else {
      cls = classifyChar(cp);
    }

    if (cls !== curScript && curBuf.length > 0) {
      runs.push({ script: curScript, text: curBuf });
      curBuf = ch;
      curScript = cls;
    } else {
      curScript = curScript || cls;
      curBuf += ch;
    }
  }
  if (curBuf.length > 0) {
    runs.push({ script: curScript, text: curBuf });
  }
  return runs;
}

function measureRunWidth(doc, fontName, fontSize, text, characterSpacing) {
  const spacing = fontName.startsWith("NotoDeva") ? 0 : characterSpacing;
  doc.font(fontName).fontSize(fontSize);
  return doc.widthOfString(text, spacing ? { characterSpacing: spacing } : undefined);
}

/**
 * Measures and lays out wrapped lines cleanly across mixed Latin/Devanagari script runs.
 */
export function layoutMixedText(doc, text, preset, fontSize, maxWidth, { lineGap = 1.5, characterSpacing = 0 } = {}) {
  const words = String(text || "").split(" ");
  const hasDeva = [...String(text || "")].some((c) => isDevanagariCodePoint(c.codePointAt(0)));
  const hasExt = [...String(text || "")].some((c) => isLatinExtendedCodePoint(c.codePointAt(0)));
  const lines = [];
  let currentRuns = [];
  let currentWidth = 0;

  const pushWordRuns = (wordText, leadingSpace) => {
    const pieceText = leadingSpace ? ` ${wordText}` : wordText;
    const runs = splitScriptRuns(pieceText).map((r) => {
      const font = preset[r.script] || preset.sansRegular || "Helvetica";
      const w = measureRunWidth(doc, font, fontSize, r.text, characterSpacing);
      return { ...r, font, width: w };
    });
    const wordWidth = runs.reduce((acc, r) => acc + r.width, 0);
    return { runs, wordWidth };
  };

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const needSpace = currentRuns.length > 0;
    const { runs, wordWidth } = pushWordRuns(word, needSpace);

    if (currentRuns.length === 0 || currentWidth + wordWidth <= maxWidth) {
      currentRuns.push(...runs);
      currentWidth += wordWidth;
    } else {
      lines.push({ runs: currentRuns, width: currentWidth });
      const fresh = pushWordRuns(word, false);
      if (fresh.wordWidth <= maxWidth) {
        currentRuns = fresh.runs;
        currentWidth = fresh.wordWidth;
      } else {
        // Long single unbroken word: split safely keeping Devanagari combining signs attached
        let chunkRuns = [];
        let chunkW = 0;
        for (const seg of fresh.runs) {
          const units = seg.script === "devanagari"
            ? (seg.text.match(/[\u0915-\u0939\u0958-\u095F\u0904-\u0914](?:[\u093C\u094D\u200C\u200D][\u0915-\u0939\u0958-\u095F])*[\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963\u200C\u200D]*|./gu) || [seg.text])
            : [...seg.text];
          for (const unit of units) {
            const cw = measureRunWidth(doc, seg.font, fontSize, unit, characterSpacing);
            if (chunkRuns.length > 0 && chunkW + cw > maxWidth) {
              lines.push({ runs: chunkRuns, width: chunkW });
              chunkRuns = [{ script: seg.script, font: seg.font, text: unit, width: cw }];
              chunkW = cw;
            } else {
              const tail = chunkRuns[chunkRuns.length - 1];
              if (tail && tail.font === seg.font) {
                tail.text += unit;
                tail.width += cw;
              } else {
                chunkRuns.push({ script: seg.script, font: seg.font, text: unit, width: cw });
              }
              chunkW += cw;
            }
          }
        }
        currentRuns = chunkRuns;
        currentWidth = chunkW;
      }
    }
  }
  if (currentRuns.length > 0) {
    lines.push({ runs: currentRuns, width: currentWidth });
  }

  const lineMult = hasDeva ? 1.48 : hasExt ? 1.36 : 1.24;
  const lineHeight = fontSize * lineMult;
  const totalHeight = lines.length === 0 ? 0 : lines.length * lineHeight + Math.max(0, lines.length - 1) * lineGap;
  return { lines, lineHeight, lineGap, totalHeight, fontSize, maxWidth, characterSpacing, hasDeva, hasExt };
}

/**
 * Computes the largest font size between startSize and minSize that fits on a single line.
 */
export function fitMixedFontSizeToWidth(doc, text, preset, startSize, minSize, maxWidth, characterSpacing = 0) {
  for (let sz = startSize; sz >= minSize; sz -= 0.5) {
    const layout = layoutMixedText(doc, text, preset, sz, maxWidth + 0.01, { lineGap: 0, characterSpacing });
    const fullW = layout.lines.length === 1 ? layout.lines[0].width : Number.POSITIVE_INFINITY;
    if (fullW <= maxWidth) return sz;
  }
  return minSize;
}

/**
 * Draws pre-laid-out mixed-script lines aligned on a consistent typographic baseline per line.
 */
export function drawMixedText(doc, layout, x, y, { align = "left", color = "#FFF5DA" } = {}) {
  doc.save();
  doc.fillColor(color);
  const { lines, lineHeight, lineGap, fontSize, maxWidth, characterSpacing, hasDeva, hasExt } = layout;
  const baseFactor = hasDeva ? 1.04 : hasExt ? 0.94 : 0.76;

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    let runX = x;
    if (align === "center") runX = x + Math.max(0, (maxWidth - line.width) / 2);
    else if (align === "right") runX = x + Math.max(0, maxWidth - line.width);

    const lineTopY = y + li * (lineHeight + lineGap);
    const refBaselineY = lineTopY + fontSize * baseFactor;

    for (const run of line.runs) {
      doc.font(run.font).fontSize(fontSize);
      const ascPts = ((doc._font && doc._font.ascender) ? doc._font.ascender : 750) / 1000 * fontSize;
      const drawY = refBaselineY - ascPts;
      const opts = { lineBreak: false };
      if (!run.font.startsWith("NotoDeva") && characterSpacing) {
        opts.characterSpacing = characterSpacing;
      }
      doc.text(run.text, runX, drawY, opts);
      runX += run.width;
    }
  }

  doc.restore();
}
