import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { PALETTE, resolveTrackTheme } from "./pdf/passThemes.js";
import {
  FONT_PRESETS,
  drawMixedText,
  fitMixedFontSizeToWidth,
  layoutMixedText,
  preparePdfFieldText,
  registerPdfFonts
} from "./pdf/passTypography.js";
import {
  drawCalendarIcon,
  drawCelestialOverlay,
  drawEmeraldWaxSeal,
  drawFourPointStar,
  drawLocationIcon,
  drawOrnamentalFrame,
  drawTrackIllustration
} from "./pdf/passVectorArt.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PDF_ASSETS_DIR = path.resolve(__dirname, "../assets/pdf");
export const PDF_ASSET_PATHS = {
  backdrop: path.join(PDF_ASSETS_DIR, "midnight-castle-bg.jpg"),
  crest: path.join(PDF_ASSETS_DIR, "hackwarts-crest.png")
};

const ASSET_CACHE = {
  backdrop: fs.existsSync(PDF_ASSET_PATHS.backdrop) ? fs.readFileSync(PDF_ASSET_PATHS.backdrop) : null,
  crest: fs.existsSync(PDF_ASSET_PATHS.crest) ? fs.readFileSync(PDF_ASSET_PATHS.crest) : null
};

export function formatEventDates(startIso, endIso, timezone = "Asia/Kolkata") {
  if (!startIso) return "Schedule to be announced";
  try {
    const start = new Date(startIso);
    if (Number.isNaN(start.getTime())) return "Schedule to be announced";

    const fmt = new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeZone: timezone
    });
    const startLabel = fmt.format(start);
    if (!endIso) return startLabel;

    const end = new Date(endIso);
    if (Number.isNaN(end.getTime())) return startLabel;

    const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: timezone
    });
    if (dayKeyFmt.format(start) === dayKeyFmt.format(end)) {
      return startLabel;
    }
    return `${startLabel} – ${fmt.format(end)}`;
  } catch {
    return "Schedule to be announced";
  }
}

function fitLeftPanelLayout(doc, params) {
  const {
    participantText,
    teamText,
    trackText,
    dateText,
    venueText,
    instrText,
    panelW,
    infoLeftW,
    infoRightW,
    availableH
  } = params;

  const tiers = [
    { nameSz: 18, teamSz: 12, trackSz: 11.5, metaSz: 9.2, instrSz: 7.7, pad: 10, gap: 6 },
    { nameSz: 15.5, teamSz: 11, trackSz: 11, metaSz: 8.6, instrSz: 7.4, pad: 8.5, gap: 5 },
    { nameSz: 13.5, teamSz: 10, trackSz: 10, metaSz: 8.1, instrSz: 7.1, pad: 7, gap: 4 },
    { nameSz: 11.8, teamSz: 9.2, trackSz: 9.5, metaSz: 7.7, instrSz: 6.8, pad: 6, gap: 3.5 }
  ];

  const innerW = panelW - 24;
  for (const tier of tiers) {
    const nameLayout = layoutMixedText(doc, participantText, FONT_PRESETS.serifBold, tier.nameSz, innerW, {
      lineGap: 1.5
    });
    const teamLayout = layoutMixedText(doc, teamText, FONT_PRESETS.sansBold, tier.teamSz, innerW, {
      lineGap: 1.2
    });
    const trackLayout = layoutMixedText(doc, trackText, FONT_PRESETS.sansBold, tier.trackSz, innerW - 44, {
      lineGap: 1.0
    });
    const trackStripH = Math.max(30, trackLayout.totalHeight + 14);

    const pCardH =
      tier.pad +
      11 +
      nameLayout.totalHeight +
      tier.gap +
      11 +
      teamLayout.totalHeight +
      tier.gap +
      4 +
      trackStripH +
      tier.pad;

    const dateLayout = layoutMixedText(doc, dateText, FONT_PRESETS.sansRegular, tier.metaSz, infoLeftW, {
      lineGap: 1.0
    });
    const venueLayout = layoutMixedText(doc, venueText, FONT_PRESETS.sansRegular, tier.metaSz, infoRightW, {
      lineGap: 1.2
    });
    const metaBodyH = Math.max(dateLayout.totalHeight, venueLayout.totalHeight);
    const instrH = doc.font("Helvetica").fontSize(tier.instrSz).heightOfString(instrText, { width: innerW });
    const infoCardH = tier.pad * 0.85 + 14 + metaBodyH + 6 + instrH + tier.pad * 0.75;

    const totalH = pCardH + tier.gap + infoCardH;
    if (totalH <= availableH || tier === tiers[tiers.length - 1]) {
      return {
        ...tier,
        nameLayout,
        teamLayout,
        trackLayout,
        dateLayout,
        venueLayout,
        trackStripH,
        pCardH,
        metaBodyH,
        instrH,
        infoCardH
      };
    }
  }
  return null;
}

/**
 * Generates an official Hackwarts Midnight Castle Invitation PDF entry pass (single-page A5 landscape, individual QR code).
 * Preserves Latin & Devanagari participant identities faithfully using locally bundled SIL OFL 1.1 Noto fallback fonts,
 * rejects unsupported scripts explicitly, and blocks invalidated records.
 */
import QRCode from "qrcode";
export function generateParticipantPassPdf({
  participantName,
  teamName,
  referenceCode,
  passCode,
  trackName,
  eventName = "Hackwarts",
  organizer = "HackSphere",
  eventStartAt = null,
  eventEndAt = null,
  timezone = "Asia/Kolkata",
  venue = null,
  passStatus = "active"
}) {
  if (passStatus !== "active") {
    return Promise.reject(new Error("Cannot generate an official pass for an invalidated record"));
  }

  // Validate and NFC-normalize all dynamic fields up front; reject unsupported scripts explicitly.
  let fields;
  try {
    const safeEventName = preparePdfFieldText(eventName, { fieldName: "eventName", fallback: "Hackwarts" });
    const safeOrganizer = preparePdfFieldText(organizer, { fieldName: "organizer", fallback: "HackSphere" });
    const safeParticipant = preparePdfFieldText(participantName, { fieldName: "participantName" });
    const safeTeam = preparePdfFieldText(teamName, { fieldName: "teamName" });
    const safeTrack = preparePdfFieldText(trackName, { fieldName: "trackName", fallback: "Open Innovation" });
    const safeRef = preparePdfFieldText(referenceCode, { fieldName: "referenceCode" });
    const safePass = preparePdfFieldText(passCode, { fieldName: "passCode" });
    const safeDateLine = preparePdfFieldText(formatEventDates(eventStartAt, eventEndAt || null, timezone), {
      fieldName: "eventDates",
      fallback: "Schedule to be announced"
    });
    const hasVenue = Boolean(venue && String(venue).trim());
    const safeVenue = hasVenue
      ? preparePdfFieldText(venue, { fieldName: "venue" })
      : "Venue to be announced";
    fields = {
      safeEventName,
      safeOrganizer,
      safeParticipant,
      safeTeam,
      safeTrack,
      safeRef,
      safePass,
      safeDateLine,
      hasVenue,
      safeVenue
    };
  } catch (err) {
    return Promise.reject(err);
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A5",
      layout: "landscape",
      margin: 0,
      info: {
        Title: `${fields.safeEventName} Official Entry Pass — ${fields.safePass}`,
        Author: fields.safeOrganizer
      }
    });

    registerPdfFonts(doc);

    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const {
      safeEventName,
      safeOrganizer,
      safeParticipant,
      safeTeam,
      safeTrack,
      safeRef,
      safePass,
      safeDateLine,
      hasVenue,
      safeVenue
    } = fields;

    const w = doc.page.width; // 595.28 pt
    const h = doc.page.height; // 419.53 pt
    const splitX = 398;
    const instrText =
      "Present this personalized pass alongside valid student identification at campus check-in.";
    const trackTheme = resolveTrackTheme(safeTrack);

    // 1. Midnight Castle Backdrop
    doc.rect(0, 0, w, h).fill(PALETTE.midnightNavy);
    if (ASSET_CACHE.backdrop) {
      doc.image(ASSET_CACHE.backdrop, 0, 0, { width: w, height: h });
    }

    // Translucent left reading wash for text contrast
    doc.save();
    doc.fillOpacity(0.36).fillColor("#050C17");
    doc.rect(24, 24, splitX - 34, h - 78).fill();
    doc.restore();

    // 2. Vector Stars, Constellations, Ornamental Frame & Ticket Perforation
    drawCelestialOverlay(doc, w, h, splitX);
    drawOrnamentalFrame(doc, w, h, splitX);

    // =========================================================================
    // 3. LEFT INVITATION COLUMN (x: 34..388 — Isolated from Right Stub)
    // =========================================================================
    const leftX = 34;
    const leftW = splitX - leftX - 12; // 352 pt

    const crestSize = 42;
    if (ASSET_CACHE.crest) {
      doc.save();
      doc.fillOpacity(0.55).fillColor("#06101F").circle(leftX + 21, 56, 24).fill();
      doc.lineWidth(0.75).strokeOpacity(0.55).strokeColor(PALETTE.antiqueGold).circle(leftX + 21, 56, 24).stroke();
      doc.restore();
      doc.image(ASSET_CACHE.crest, leftX, 39, { width: crestSize });
    }

    const titleX = ASSET_CACHE.crest ? leftX + 52 : leftX;
    const titleMaxW = leftX + leftW - titleX;

    const presenterUpper = `PRESENTED BY ${safeOrganizer.toUpperCase()}`;
    const presenterLayout = layoutMixedText(doc, presenterUpper, FONT_PRESETS.sansBold, 7, titleMaxW, {
      characterSpacing: 1.5
    });
    drawMixedText(doc, presenterLayout, titleX, 32, { color: PALETTE.antiqueGold });

    const headingUpper = safeEventName.toUpperCase();
    const titleSize = fitMixedFontSizeToWidth(doc, headingUpper, FONT_PRESETS.serifBold, 22, 13.5, titleMaxW, 2.0);
    const titleLayout = layoutMixedText(doc, headingUpper, FONT_PRESETS.serifBold, titleSize, titleMaxW, {
      lineGap: 1.0,
      characterSpacing: 2.0
    });
    const titleY = 44;
    drawMixedText(doc, titleLayout, titleX, titleY, { color: PALETTE.brightGold });

    const subY = titleY + titleLayout.totalHeight + 2;
    doc
      .fillColor(PALETTE.warmIvory)
      .font("Times-Bold")
      .fontSize(10.5)
      .text("OFFICIAL ENTRY PASS", titleX, subY, { width: titleMaxW, characterSpacing: 2.2 });

    const headerDividerY = Math.max(96, subY + 17);
    doc.save();
    doc.lineWidth(0.9).strokeColor(PALETTE.antiqueGold).strokeOpacity(0.8);
    doc.moveTo(leftX, headerDividerY).lineTo(leftX + leftW, headerDividerY).stroke();
    drawFourPointStar(doc, leftX + leftW / 2, headerDividerY, 4.2, 1.35, PALETTE.brightGold, 0.95);
    doc.restore();

    // 4. Dynamic Vertical Fitting for Participant, Team, Track & Metadata
    const contentTopY = headerDividerY + 8;
    const footerSafeTopY = h - 50;
    const infoLeftW = 136;
    const infoRightW = leftW - 24 - infoLeftW - 14;

    const layout = fitLeftPanelLayout(doc, {
      participantText: safeParticipant,
      teamText: safeTeam,
      trackText: safeTrack,
      dateText: safeDateLine,
      venueText: safeVenue,
      instrText,
      panelW: leftW,
      infoLeftW,
      infoRightW,
      availableH: footerSafeTopY - contentTopY
    });

    // Participant Velvet Card
    doc.save();
    doc.fillOpacity(0.84).fillColor(PALETTE.panelVelvet);
    doc.roundedRect(leftX, contentTopY, leftW, layout.pCardH, 6).fill();
    doc.lineWidth(0.9).strokeOpacity(0.45).strokeColor(PALETTE.antiqueGold);
    doc.roundedRect(leftX, contentTopY, leftW, layout.pCardH, 6).stroke();
    doc.restore();

    const innerX = leftX + 12;
    const innerW = leftW - 24;
    let cy = contentTopY + layout.pad;

    doc
      .fillColor(PALETTE.antiqueGold)
      .font("Helvetica-Bold")
      .fontSize(7)
      .text("INVITED PARTICIPANT", innerX, cy, { width: 150, characterSpacing: 1.3 });
    doc
      .fillColor(PALETTE.brightGold)
      .font("Times-Italic")
      .fontSize(8.2)
      .text("Official Admission Granted", innerX, cy - 0.5, { width: innerW, align: "right" });
    cy += 11;

    drawMixedText(doc, layout.nameLayout, innerX, cy, { color: PALETTE.warmIvory });
    cy += layout.nameLayout.totalHeight + layout.gap;

    doc
      .fillColor(PALETTE.antiqueGold)
      .font("Helvetica-Bold")
      .fontSize(6.8)
      .text("TEAM / GUILD NAME", innerX, cy, { width: innerW, characterSpacing: 1.3 });
    cy += 11;

    drawMixedText(doc, layout.teamLayout, innerX, cy, { color: PALETTE.brightGold });
    cy += layout.teamLayout.totalHeight + layout.gap + 4;

    // Personalized Track Identity Banner
    doc.save();
    doc.fillOpacity(0.92).fillColor(trackTheme.tintFill);
    doc.roundedRect(innerX, cy, innerW, layout.trackStripH, 5).fill();
    doc.lineWidth(0.95).strokeOpacity(0.85).strokeColor(trackTheme.borderColor);
    doc.roundedRect(innerX, cy, innerW, layout.trackStripH, 5).stroke();
    doc.restore();

    drawTrackIllustration(doc, trackTheme, innerX + 19, cy + layout.trackStripH / 2, 11.5);

    doc
      .fillColor(trackTheme.accentBright)
      .font("Helvetica-Bold")
      .fontSize(6.5)
      .text("SELECTED TRACK", innerX + 38, cy + 5.5, { width: 130, characterSpacing: 1.1 });

    drawMixedText(doc, layout.trackLayout, innerX + 38, cy + 14, { color: PALETTE.warmIvory });

    doc
      .fillColor(trackTheme.accentBright)
      .font("Helvetica-Bold")
      .fontSize(6.2)
      .text(trackTheme.tagLabel, innerX, cy + 6, { width: innerW - 8, align: "right", characterSpacing: 0.9 });

    // Event Schedule & Venue Card
    const infoY = contentTopY + layout.pCardH + layout.gap;
    doc.save();
    doc.fillOpacity(0.82).fillColor("#081324");
    doc.roundedRect(leftX, infoY, leftW, layout.infoCardH, 5).fill();
    doc.lineWidth(0.7).strokeOpacity(0.35).strokeColor(PALETTE.antiqueGold);
    doc.roundedRect(leftX, infoY, leftW, layout.infoCardH, 5).stroke();
    doc.restore();

    const iy = infoY + layout.pad * 0.85;
    drawCalendarIcon(doc, innerX, iy + 0.5, 9);
    doc
      .fillColor(PALETTE.antiqueGold)
      .font("Helvetica-Bold")
      .fontSize(6.8)
      .text("EVENT DATES", innerX + 13, iy + 1.5, { width: infoLeftW - 14, characterSpacing: 1.1 });
    drawMixedText(doc, layout.dateLayout, innerX, iy + 14, {
      color: startHasDate(eventStartAt) ? PALETTE.warmIvory : PALETTE.mutedSilver
    });

    const venueX = innerX + infoLeftW + 14;
    drawLocationIcon(doc, venueX, iy + 0.5, 9);
    doc
      .fillColor(PALETTE.antiqueGold)
      .font("Helvetica-Bold")
      .fontSize(6.8)
      .text("VENUE", venueX + 13, iy + 1.5, { width: infoRightW - 14, characterSpacing: 1.1 });
    drawMixedText(doc, layout.venueLayout, venueX, iy + 14, {
      color: hasVenue ? PALETTE.warmIvory : PALETTE.mutedSilver
    });

    const instrY = iy + 14 + layout.metaBodyH + 5;
    doc
      .fillColor(PALETTE.mutedSilver)
      .font("Helvetica")
      .fontSize(layout.instrSz)
      .text(instrText, innerX, instrY, { width: innerW });

    // Lower Tagline Ribbon
    const taglineY = h - 38;
    doc.save();
    doc.fillOpacity(0.72).fillColor("#06101F");
    doc.roundedRect(leftX + 34, taglineY - 4, leftW - 68, 17, 8).fill();
    doc.lineWidth(0.55).strokeOpacity(0.45).strokeColor(PALETTE.antiqueGold);
    doc.roundedRect(leftX + 34, taglineY - 4, leftW - 68, 17, 8).stroke();
    doc.restore();

    drawFourPointStar(doc, leftX + 47, taglineY + 4.5, 2.8, 0.9, PALETTE.brightGold, 0.9);
    drawFourPointStar(doc, leftX + leftW - 47, taglineY + 4.5, 2.8, 0.9, PALETTE.brightGold, 0.9);
    doc
      .fillColor(PALETTE.brightGold)
      .font("Times-Italic")
      .fontSize(9.5)
      .text("Where Magic Meets Innovation", leftX, taglineY, { width: leftW, align: "center" });

    // =========================================================================
    // 5. RIGHT ENCHANTED RAILWAY-TICKET VERIFICATION STUB (x: 410..564)
    // =========================================================================
    const stubX = splitX + 12;
    const stubW = w - stubX - 31;
    const stubY = 27;
    const stubH = h - 54;
    const stubInnerX = stubX + 10;
    const stubInnerW = stubW - 20;

    doc.save();
    doc.fillOpacity(0.84).fillColor("#0A1629");
    doc.roundedRect(stubX, stubY, stubW, stubH, 6).fill();
    doc.lineWidth(0.95).strokeOpacity(0.55).strokeColor(PALETTE.antiqueGold);
    doc.roundedRect(stubX, stubY, stubW, stubH, 6).stroke();
    doc.restore();

    doc
      .fillColor(PALETTE.antiqueGold)
      .font("Helvetica-Bold")
      .fontSize(6.5)
      .text("ADMIT ONE • OFFICIAL STUB", stubX, stubY + 9, {
        width: stubW,
        align: "center",
        characterSpacing: 0.9
      });

    drawEmeraldWaxSeal(doc, stubX + stubW / 2, stubY + 58, 31.5);

    const stubSepY = stubY + 104;
    doc.save();
    doc.lineWidth(0.7).strokeColor(PALETTE.antiqueGold).strokeOpacity(0.6).dash(2, { space: 2.5 });
    doc.moveTo(stubInnerX, stubSepY).lineTo(stubInnerX + stubInnerW, stubSepY).stroke();
    doc.undash();
    doc.restore();

    // TEAM REFERENCE ID
    const refBoxY = stubSepY + 11;
    doc
      .fillColor(PALETTE.antiqueGold)
      .font("Helvetica-Bold")
      .fontSize(6.8)
      .text("TEAM REFERENCE ID", stubInnerX, refBoxY, {
        width: stubInnerW,
        align: "center",
        characterSpacing: 0.9
      });

    doc.save();
    doc.fillOpacity(0.95).fillColor(PALETTE.ticketWell);
    doc.roundedRect(stubInnerX, refBoxY + 11, stubInnerW, 28, 4).fill();
    doc.lineWidth(0.75).strokeOpacity(0.65).strokeColor(PALETTE.darkGold);
    doc.roundedRect(stubInnerX, refBoxY + 11, stubInnerW, 28, 4).stroke();
    doc.restore();

    const refFontSize = fitMixedFontSizeToWidth(doc, safeRef, FONT_PRESETS.monoBold, 11.5, 7.5, stubInnerW - 10);
    const refLayout = layoutMixedText(doc, safeRef, FONT_PRESETS.monoBold, refFontSize, stubInnerW - 8);
    drawMixedText(doc, refLayout, stubInnerX + 4, refBoxY + 25 - refLayout.lineHeight * 0.5, {
      align: "center",
      color: PALETTE.warmIvory
    });

    // UNIQUE PASS IDENTIFIER
    const passBoxY = refBoxY + 49;
    doc
      .fillColor(PALETTE.antiqueGold)
      .font("Helvetica-Bold")
      .fontSize(6.8)
      .text("UNIQUE PASS IDENTIFIER", stubInnerX, passBoxY, {
        width: stubInnerW,
        align: "center",
        characterSpacing: 0.75
      });

    doc.save();
    doc.fillOpacity(0.95).fillColor(PALETTE.ticketWell);
    doc.roundedRect(stubInnerX, passBoxY + 11, stubInnerW, 30, 4).fill();
    doc.lineWidth(0.75).strokeOpacity(0.65).strokeColor(PALETTE.celestialBlue);
    doc.roundedRect(stubInnerX, passBoxY + 11, stubInnerW, 30, 4).stroke();
    doc.restore();

    const passFontSize = fitMixedFontSizeToWidth(doc, safePass, FONT_PRESETS.monoBold, 10.8, 7.0, stubInnerW - 10);
    const passLayout = layoutMixedText(doc, safePass, FONT_PRESETS.monoBold, passFontSize, stubInnerW - 8);
    drawMixedText(doc, passLayout, stubInnerX + 4, passBoxY + 26 - passLayout.lineHeight * 0.5, {
      align: "center",
      color: PALETTE.celestialBlue
    });

    // Quiet zone stays white when printed. No participant information in QR.
    const qr=QRCode.create(safePass,{errorCorrectionLevel:"M"});
    const size=qr.modules.size, side=111, unit=side/(size+8);
    const x=stubX+(stubW-side)/2,y=passBoxY+48;
    doc.save().fillOpacity(1).fillColor("#FFFFFF").rect(x,y,side,side).fill();
    doc.fillColor("#071120");
    for(let row=0;row<size;row++) for(let col=0;col<size;col++)
      if(qr.modules.get(row,col)) doc.rect(x+(col+4)*unit,y+(row+4)*unit,unit+0.06,unit+0.06).fill();
    doc.restore();
    doc.font("Helvetica-Bold").fontSize(8).fillColor("#F3D58A")
      .text("SCAN AT ENTRY",stubX,y+117,{align:"center",width:stubW});
    doc.end();
  });
}

function startHasDate(startIso) {
  if (!startIso) return false;
  const d = new Date(startIso);
  return !Number.isNaN(d.getTime());
}
