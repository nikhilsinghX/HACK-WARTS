import { PALETTE } from "./passThemes.js";

/**
 * Draws a symmetric four-point celestial diamond star centered at (cx, cy).
 */
export function drawFourPointStar(doc, cx, cy, outerR, innerR, color = PALETTE.brightGold, opacity = 1) {
  doc.save();
  if (opacity < 1) doc.fillOpacity(opacity);
  const path = doc.path(
    `M ${cx} ${cy - outerR} ` +
      `L ${cx + innerR} ${cy - innerR} ` +
      `L ${cx + outerR} ${cy} ` +
      `L ${cx + innerR} ${cy + innerR} ` +
      `L ${cx} ${cy + outerR} ` +
      `L ${cx - innerR} ${cy + innerR} ` +
      `L ${cx - outerR} ${cy} ` +
      `L ${cx - innerR} ${cy - innerR} Z`
  );
  path.fill(color);
  doc.restore();
}

/**
 * Renders subtle golden constellations and arcane astrolabe geometry in calm sky zones.
 */
export function drawCelestialOverlay(doc, w, h, splitX) {
  doc.save();

  // Subtle arcane astrolabe arc in upper-right header gap around moon area (clear of text)
  const arcCx = splitX - 38;
  const arcCy = 66;
  doc.strokeOpacity(0.18).lineWidth(0.6).strokeColor(PALETTE.antiqueGold);
  doc.circle(arcCx, arcCy, 32).stroke();
  doc.dash(2, { space: 3 }).circle(arcCx, arcCy, 37).stroke();
  doc.undash();

  // Delicate constellation around upper-right ticket corner & left sky margin
  const constellations = [
    [
      [318, 42],
      [338, 34],
      [362, 46],
      [379, 32]
    ],
    [
      [426, 336],
      [454, 348],
      [482, 334],
      [512, 346],
      [540, 332]
    ]
  ];
  for (const chain of constellations) {
    doc.strokeOpacity(0.24).lineWidth(0.55).strokeColor(PALETTE.celestialBlue);
    for (let i = 0; i < chain.length - 1; i++) {
      doc.moveTo(chain[i][0], chain[i][1]).lineTo(chain[i + 1][0], chain[i + 1][1]).stroke();
    }
    for (const [sx, sy] of chain) {
      drawFourPointStar(doc, sx, sy, 2.6, 0.85, PALETTE.brightGold, 0.72);
    }
  }

  // Scattered tiny golden sparkles along outer margins away from body copy
  const sparkles = [
    [42, 26], [190, 27], [306, 26], [380, 92], [32, 356], [372, 362],
    [418, 42], [552, 44], [554, 128], [418, 364], [550, 366]
  ];
  for (let i = 0; i < sparkles.length; i++) {
    const [x, y] = sparkles[i];
    drawFourPointStar(doc, x, y, i % 2 === 0 ? 3.2 : 2.1, i % 2 === 0 ? 0.9 : 0.65, PALETTE.brightGold, 0.65);
  }

  doc.restore();
}

/**
 * Draws an ornamental Victorian-gothic double frame, corner flourishes, and enchanted ticket perforation seam.
 */
export function drawOrnamentalFrame(doc, w, h, splitX) {
  const m1 = 13;
  const m2 = 18.5;

  doc.save();
  // Outer antique-gold double border
  doc.lineWidth(1.5).strokeColor(PALETTE.antiqueGold).strokeOpacity(0.92);
  doc.rect(m1, m1, w - m1 * 2, h - m1 * 2).stroke();

  doc.lineWidth(0.65).strokeColor(PALETTE.darkGold).strokeOpacity(0.85);
  doc.rect(m2, m2, w - m2 * 2, h - m2 * 2).stroke();

  // Four symmetric Victorian corner brackets + diamond jewels
  const corners = [
    [m2, m2, 1, 1],
    [w - m2, m2, -1, 1],
    [m2, h - m2, 1, -1],
    [w - m2, h - m2, -1, -1]
  ];
  for (const [cx, cy, sx, sy] of corners) {
    doc.lineWidth(1.15).strokeColor(PALETTE.brightGold).strokeOpacity(0.95);
    doc
      .moveTo(cx + sx * 22, cy)
      .lineTo(cx + sx * 6, cy)
      .lineTo(cx, cy + sy * 6)
      .lineTo(cx, cy + sy * 22)
      .stroke();

    // Inner filigree curve
    doc.lineWidth(0.75).strokeColor(PALETTE.antiqueGold).strokeOpacity(0.85);
    doc
      .moveTo(cx + sx * 14, cy + sy * 3)
      .quadraticCurveTo(cx + sx * 5, cy + sy * 5, cx + sx * 3, cy + sy * 14)
      .stroke();

    drawFourPointStar(doc, cx + sx * 8, cy + sy * 8, 4.2, 1.3, PALETTE.brightGold, 0.95);
  }

  // Semicircular railway-ticket notches punched into top & bottom edges at splitX
  const notchR = 7.5;
  for (const ny of [m1, h - m1]) {
    doc.save();
    doc.fillOpacity(1).fillColor(PALETTE.midnightNavy);
    doc.circle(splitX, ny, notchR).fill();
    doc.lineWidth(1.1).strokeColor(PALETTE.antiqueGold).strokeOpacity(0.95);
    doc.circle(splitX, ny, notchR).stroke();
    doc.restore();
  }

  // Enchanted vertical perforation line between Invitation and Ticket Verification Stub
  doc.save();
  doc.lineWidth(2.6).strokeColor("#050B16").strokeOpacity(0.65);
  doc.moveTo(splitX, m2 + 8).lineTo(splitX, h - m2 - 8).stroke();

  doc.lineWidth(0.85).strokeColor(PALETTE.antiqueGold).strokeOpacity(0.85);
  doc.dash(3.5, { space: 4.5 }).moveTo(splitX, m2 + 10).lineTo(splitX, h - m2 - 10).stroke();
  doc.undash();
  doc.restore();

  doc.restore();
}

/**
 * Draws an illustrated 3D embossed emerald wax approval seal with ornamental gold filigree and APPROVED banner.
 * Rendered strictly in its own reserved region so it never collides with page headings.
 */
export function drawEmeraldWaxSeal(doc, cx, cy, radius = 34) {
  doc.save();

  // Soft drop shadow beneath wax seal
  doc.fillOpacity(0.45).fillColor("#02070F");
  doc.circle(cx + 2, cy + 3, radius + 3.5).fill();

  // Scalloped organic wax rim (18 subtle lobes around perimeter)
  const lobes = 18;
  const pts = [];
  for (let i = 0; i < lobes * 2; i++) {
    const a = (i * Math.PI) / lobes;
    const r = radius + (i % 2 === 0 ? 2.4 : -0.6);
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  doc.fillOpacity(1).fillColor("#093124");
  doc.polygon(...pts).fill();
  doc.lineWidth(1.1).strokeColor("#1C6E52").strokeOpacity(0.9);
  doc.polygon(...pts).stroke();

  // Concentric recessed emerald wax body + upper-left specular bevel highlight
  doc.fillOpacity(1).fillColor(PALETTE.emeraldWax);
  doc.circle(cx, cy, radius - 4.5).fill();

  doc.save();
  doc.circle(cx, cy, radius - 5.5).clip();
  doc.fillOpacity(0.32).fillColor(PALETTE.emeraldLight);
  doc.circle(cx - radius * 0.28, cy - radius * 0.28, radius * 0.72).fill();
  doc.restore();

  // Embossed inner antique-gold double rings + dotted beaded border
  doc.lineWidth(1.25).strokeColor(PALETTE.antiqueGold).strokeOpacity(0.95);
  doc.circle(cx, cy, radius - 6).stroke();

  doc.lineWidth(0.75).strokeColor(PALETTE.brightGold).strokeOpacity(0.8);
  doc.dash(1.5, { space: 2.5 }).circle(cx, cy, radius - 9.5).stroke();
  doc.undash();

  // Upper & lower cardinal stars cleanly positioned outside the curved inner labels
  drawFourPointStar(doc, cx, cy - radius * 0.65, 2.8, 0.9, PALETTE.brightGold, 0.95);
  drawFourPointStar(doc, cx, cy + radius * 0.65, 2.6, 0.85, PALETTE.brightGold, 0.9);

  // Micro header inside upper dome
  doc
    .fillOpacity(0.95)
    .fillColor(PALETTE.brightGold)
    .font("Helvetica-Bold")
    .fontSize(4.8)
    .text("HACKWARTS", cx - 24, cy - 13.8, { width: 48, align: "center", characterSpacing: 0.7 });

  // Raised golden-bordered ribbon band across center holding APPROVED
  const bw = radius * 2.12;
  const bh = 14;
  doc.fillOpacity(1).fillColor("#0A3829");
  doc.roundedRect(cx - bw / 2, cy - bh / 2, bw, bh, 2.5).fill();
  doc.lineWidth(1).strokeColor(PALETTE.brightGold).strokeOpacity(0.95);
  doc.roundedRect(cx - bw / 2, cy - bh / 2, bw, bh, 2.5).stroke();

  doc
    .fillOpacity(1)
    .fillColor(PALETTE.warmIvory)
    .font("Helvetica-Bold")
    .fontSize(8.0)
    .text("APPROVED", cx - bw / 2, cy - 3.6, { width: bw, align: "center", characterSpacing: 1.1 });

  doc
    .fillOpacity(0.9)
    .fillColor(PALETTE.brightGold)
    .font("Helvetica-Bold")
    .fontSize(4.7)
    .text("OFFICIAL SEAL", cx - 26, cy + 9.8, { width: 52, align: "center", characterSpacing: 0.6 });

  doc.restore();
}

/**
 * Draws original vector track emblems (zero emoji) matching each event track's visual identity.
 */
export function drawTrackIllustration(doc, theme, cx, cy, r = 13) {
  doc.save();
  doc.fillOpacity(1).fillColor(theme.tintFill);
  doc.circle(cx, cy, r).fill();
  doc.lineWidth(1.1).strokeColor(theme.accent).strokeOpacity(0.95);
  doc.circle(cx, cy, r).stroke();

  if (theme.icon === "crystal") {
    // Faceted glowing emerald crystal diamond + light rays
    const s = r * 0.66;
    doc.fillColor(theme.accent).polygon([cx, cy - s], [cx + s * 0.68, cy], [cx, cy + s], [cx - s * 0.68, cy]).fill();
    doc.fillColor(theme.accentBright).polygon([cx, cy - s], [cx + s * 0.68, cy], [cx, cy - s * 0.12]).fill();
    doc.strokeColor(theme.accentBright).lineWidth(0.75).strokeOpacity(0.85);
    doc.moveTo(cx, cy - s * 1.15).lineTo(cx, cy - s * 1.38).stroke();
    doc.moveTo(cx + s * 0.85, cy - s * 0.5).lineTo(cx + s * 1.08, cy - s * 0.68).stroke();
    doc.moveTo(cx - s * 0.85, cy - s * 0.5).lineTo(cx - s * 1.08, cy - s * 0.68).stroke();
  } else if (theme.icon === "quill") {
    // Enchanted feather quill + gold nib + ink flourish
    doc.lineWidth(1.2).strokeColor(PALETTE.brightGold);
    doc.moveTo(cx - r * 0.45, cy + r * 0.45).lineTo(cx + r * 0.48, cy - r * 0.52).stroke();
    doc.fillColor(theme.accentBright).fillOpacity(0.92);
    doc
      .moveTo(cx - r * 0.1, cy + r * 0.1)
      .quadraticCurveTo(cx - r * 0.18, cy - r * 0.45, cx + r * 0.55, cy - r * 0.58)
      .quadraticCurveTo(cx + r * 0.35, cy + r * 0.12, cx - r * 0.1, cy + r * 0.1)
      .fill();
    // Gold calligraphy flourish below nib
    doc.strokeColor(theme.accent).lineWidth(0.9).strokeOpacity(0.95);
    doc.moveTo(cx - r * 0.45, cy + r * 0.48).quadraticCurveTo(cx + r * 0.15, cy + r * 0.65, cx + r * 0.45, cy + r * 0.32).stroke();
  } else if (theme.icon === "gears") {
    // Dual interlocking celestial brass/sapphire clockwork gears
    const drawGear = (gx, gy, gr, teeth, col) => {
      doc.lineWidth(1.2).strokeColor(col).circle(gx, gy, gr * 0.68).stroke();
      doc.circle(gx, gy, gr * 0.25).fill(col);
      for (let i = 0; i < teeth; i++) {
        const a = (i * Math.PI * 2) / teeth;
        doc
          .moveTo(gx + Math.cos(a) * gr * 0.68, gy + Math.sin(a) * gr * 0.68)
          .lineTo(gx + Math.cos(a) * gr, gy + Math.sin(a) * gr)
          .stroke();
      }
    };
    drawGear(cx - r * 0.22, cy - r * 0.12, r * 0.46, 8, theme.accentBright);
    drawGear(cx + r * 0.28, cy + r * 0.22, r * 0.34, 6, PALETTE.brightGold);
  } else if (theme.icon === "compass") {
    // Celestial astral compass + orbit ring
    doc.lineWidth(0.75).strokeColor(theme.accent).circle(cx, cy, r * 0.66).stroke();
    drawFourPointStar(doc, cx, cy, r * 0.62, r * 0.16, theme.accentBright, 0.98);
    doc.circle(cx + r * 0.48, cy - r * 0.48, 1.3).fill(PALETTE.celestialBlue);
  } else {
    // Neutral Hackwarts academy star crest
    drawFourPointStar(doc, cx, cy, r * 0.62, r * 0.2, theme.accentBright, 0.95);
  }

  doc.restore();
}

/**
 * Draws a crisp vector calendar icon at (x, y).
 */
export function drawCalendarIcon(doc, x, y, size = 10) {
  doc.save();
  doc.lineWidth(0.9).strokeColor(PALETTE.antiqueGold).fillColor("#0D1B30");
  doc.roundedRect(x, y + 1.5, size, size - 1.5, 1.5).fillAndStroke();
  doc.moveTo(x, y + 4.3).lineTo(x + size, y + 4.3).stroke();
  doc.moveTo(x + 2.8, y).lineTo(x + 2.8, y + 2.5).stroke();
  doc.moveTo(x + size - 2.8, y).lineTo(x + size - 2.8, y + 2.5).stroke();
  doc.restore();
}

/**
 * Draws a crisp vector location arch/pin icon at (x, y).
 */
export function drawLocationIcon(doc, x, y, size = 10) {
  doc.save();
  const cx = x + size / 2;
  doc.lineWidth(0.95).strokeColor(PALETTE.antiqueGold);
  doc
    .moveTo(cx, y + size)
    .quadraticCurveTo(x + 0.5, y + size * 0.55, cx, y + 0.5)
    .quadraticCurveTo(x + size - 0.5, y + size * 0.55, cx, y + size)
    .stroke();
  doc.circle(cx, y + size * 0.42, 1.6).fill(PALETTE.brightGold);
  doc.restore();
}
