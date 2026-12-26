import fs from "node:fs";
import zlib from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { parseEnv } from "../src/config/env.js";
import { createEmailSender } from "../src/services/email.service.js";
import { PDF_ASSET_PATHS, formatEventDates, generateParticipantPassPdf } from "../src/services/pdf.service.js";
import { resolveTrackTheme } from "../src/services/pdf/passThemes.js";
import { PDF_FONT_PATHS, preparePdfFieldText, splitScriptRuns } from "../src/services/pdf/passTypography.js";

function makeConfig(overrides = {}) {
  return parseEnv({
    NODE_ENV: "test",
    CORS_ORIGINS: "http://localhost:5000",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgresql://hackwarts_app:pass@pooler.example.com:5432/postgres",
    ADMIN_SESSION_SECRET: "test-session-secret-minimum-32-chars-long!",
    EMAIL_MODE: "mock",
    ...overrides
  });
}

function decodePdfLiteralStrings(rawChunk) {
  const tokens = [];
  let i = 0;
  while (i < rawChunk.length) {
    if (rawChunk[i] === "(") {
      i += 1;
      let val = "";
      let depth = 1;
      while (i < rawChunk.length && depth > 0) {
        const ch = rawChunk[i];
        if (ch === "\\" && i + 1 < rawChunk.length) {
          const next = rawChunk[i + 1];
          if (next === "n") val += "\n";
          else if (next === "r") val += "\r";
          else if (next === "t") val += "\t";
          else {
            const octMatch = rawChunk.slice(i + 1, i + 4).match(/^[0-7]{1,3}/);
            if (octMatch) {
              val += String.fromCharCode(parseInt(octMatch[0], 8));
              i += octMatch[0].length - 1;
            } else {
              val += next;
            }
          }
          i += 2;
          continue;
        }
        if (ch === "(") depth += 1;
        else if (ch === ")") {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        val += ch;
        i += 1;
      }
      tokens.push(val);
    } else if (rawChunk[i] === "<" && rawChunk[i + 1] !== "<") {
      const end = rawChunk.indexOf(">", i + 1);
      if (end > i + 1) {
        const hex = rawChunk.slice(i + 1, end).replace(/\s+/g, "");
        if (/^[0-9a-fA-F]+$/.test(hex) && hex.length % 2 === 0) {
          let decoded = "";
          for (let j = 0; j < hex.length; j += 2) {
            decoded += String.fromCharCode(parseInt(hex.slice(j, j + 2), 16));
          }
          tokens.push(decoded);
        }
        i = end + 1;
      } else {
        i += 1;
      }
    } else if (rawChunk.startsWith("TJ", i) || rawChunk.startsWith("Tj", i)) {
      tokens.push(" ");
      i += 2;
    } else {
      i += 1;
    }
  }
  return tokens.join("").replace(/\s+/g, " ").trim();
}

function inspectPdfBuffer(buf) {
  const latin = buf.toString("latin1");
  const pageMatches = latin.match(/\/Type\s*\/Page\b/g) || [];
  const streams = [];
  let cursor = 0;
  while (true) {
    const startIdx = latin.indexOf("stream", cursor);
    if (startIdx === -1) break;
    const afterKeyword = latin[startIdx + 6] === "\r" && latin[startIdx + 7] === "\n"
      ? startIdx + 8
      : latin[startIdx + 6] === "\n"
        ? startIdx + 7
        : startIdx + 6;
    const endIdx = latin.indexOf("endstream", afterKeyword);
    if (endIdx === -1) break;
    const streamBytes = buf.subarray(afterKeyword, endIdx);
    const headerSlice = latin.slice(Math.max(0, startIdx - 160), startIdx);
    if (headerSlice.includes("/FlateDecode") && !headerSlice.includes("/Subtype /Image")) {
      try {
        streams.push(zlib.inflateSync(streamBytes).toString("latin1"));
      } catch {
        // Ignore binary/non-zlib chunks safely
      }
    }
    cursor = endIdx + 9;
  }
  const text = streams.map(decodePdfLiteralStrings).join("\n");
  return { pageCount: pageMatches.length, text };
}

describe("Batch 2 — Midnight Castle PDF Entry Pass Generation", () => {
  it("bundles required local PDF artwork assets cleanly", () => {
    expect(fs.existsSync(PDF_ASSET_PATHS.backdrop)).toBe(true);
    expect(fs.existsSync(PDF_ASSET_PATHS.crest)).toBe(true);
    expect(fs.statSync(PDF_ASSET_PATHS.backdrop).size).toBeGreaterThan(5000);
    expect(fs.statSync(PDF_ASSET_PATHS.crest).size).toBeGreaterThan(1000);
  });

  it("maps all four official event tracks to distinct visual themes with safe fallback", () => {
    const innovate = resolveTrackTheme("Innovate");
    const create = resolveTrackTheme("Create");
    const automate = resolveTrackTheme("Automate");
    const beyond = resolveTrackTheme("Beyond");
    const unknown = resolveTrackTheme("Arcane Unknown");

    expect(new Set([innovate.icon, create.icon, automate.icon, beyond.icon]).size).toBe(4);
    expect(new Set([innovate.accent, create.accent, automate.accent, beyond.accent]).size).toBe(4);
    expect(unknown.key).toBe("fallback");
    expect(unknown.accent).toBeTruthy();
  });

  it("generates single-page Midnight Castle passes across all four tracks with exact participant details", async () => {
    const cases = [
      { trackName: "Innovate", participantName: "Aarav Sharma", teamName: "Lumina Guild", referenceCode: "HW27-K9M4P2X8", passCode: "HWP27-INN948271" },
      { trackName: "Create", participantName: "Meera Nair", teamName: "Parchment Weavers", referenceCode: "HW27-C7R3T5W2", passCode: "HWP27-CRE612839" },
      { trackName: "Automate", participantName: "Rohan Verma", teamName: "Clockwork Sentinels", referenceCode: "HW27-A4V8N6Q1", passCode: "HWP27-AUT305742" },
      { trackName: "Beyond", participantName: "Ananya Kapoor", teamName: "Astral Voyagers", referenceCode: "HW27-B2L9Z7D4", passCode: "HWP27-BEY884120" }
    ];

    for (const c of cases) {
      const pdfBuf = await generateParticipantPassPdf({
        ...c,
        eventStartAt: "2027-02-13T09:00:00+05:30",
        eventEndAt: "2027-02-14T09:00:00+05:30",
        venue: "IPEC, Ghaziabad",
        passStatus: "active"
      });
      expect(pdfBuf.subarray(0, 5).toString("utf8")).toBe("%PDF-");
      expect(pdfBuf.length).toBeLessThan(350000);

      const { pageCount, text } = inspectPdfBuffer(pdfBuf);
      expect(pageCount).toBe(1);
      expect(text).toContain("HACKWARTS");
      expect(text).toContain("OFFICIAL ENTRY PASS");
      expect(text).toContain("APPROVED");
      expect(text).toContain("Where Magic Meets Innovation");
      expect(text).toContain(c.participantName);
      expect(text).toContain(c.teamName);
      expect(text).toContain(c.trackName);
      expect(text).toContain(c.referenceCode);
      expect(text).toContain(c.passCode);
      expect(text).toContain("IPEC, Ghaziabad");
    }
  });

  it("handles extreme long names, accented characters, long venues, single-day dates, and missing optional fields on 1 page", async () => {
    // 1. Long stress payload + accented Latin
    const stressBuf = await generateParticipantPassPdf({
      participantName: "Maximilian-Alexandre de la Fontaine-Deschamps",
      teamName: "The Extraordinary Guild of Midnight Algorithm Architects & Quantum Enchantments",
      referenceCode: "HW27-STRESS998877",
      passCode: "HWP27-LONGPASS202799",
      trackName: "Innovate",
      eventStartAt: "2027-02-13T09:00:00+05:30",
      eventEndAt: "2027-02-14T09:00:00+05:30",
      venue: "Inderprastha Engineering College (IPEC), Plot No. 63, Site IV, Surya Nagar Flyover Road, Sahibabad, Ghaziabad, UP 201010",
      passStatus: "active"
    });
    const stressParsed = inspectPdfBuffer(stressBuf);
    expect(stressParsed.pageCount).toBe(1);
    expect(stressParsed.text).toContain("Maximilian-Alexandre");
    expect(stressParsed.text).toContain("HW27-STRESS998877");
    expect(stressParsed.text).toContain("HWP27-LONGPASS202799");
    expect(stressParsed.text).toContain("Ghaziabad");

    // 2. Single-day event formats cleanly once without duplicate end date
    expect(formatEventDates("2027-02-13T09:00:00+05:30", "2027-02-13T20:00:00+05:30", "Asia/Kolkata")).toBe("13 Feb 2027");

    // 3. Missing optional dates and venue
    const optionalBuf = await generateParticipantPassPdf({
      participantName: "Devika Kulkarni",
      teamName: "Silver Starlight",
      referenceCode: "HW27-OPT112233",
      passCode: "HWP27-OPT445566",
      trackName: "Custom Unlisted Track",
      eventStartAt: null,
      eventEndAt: null,
      venue: null,
      passStatus: "active"
    });
    const optParsed = inspectPdfBuffer(optionalBuf);
    expect(optParsed.pageCount).toBe(1);
    expect(optParsed.text).toContain("Schedule to be announced");
    expect(optParsed.text).toContain("Venue to be announced");
    expect(optParsed.text).toContain("Custom Unlisted Track");
  });

  it("rejects invalidated pass statuses and stays compatible with Resend email attachments", async () => {
    await expect(
      generateParticipantPassPdf({
        participantName: "Revoked Guest",
        teamName: "Cancelled Squad",
        referenceCode: "HW27-REV00001",
        passCode: "HWP27-REV000001",
        trackName: "Innovate",
        passStatus: "invalidated"
      })
    ).rejects.toThrow(/invalidated/i);

    const mockSend = vi.fn(async () => ({ data: { id: "re_pass_ok" }, error: null }));
    const sender = createEmailSender(
      makeConfig({ EMAIL_MODE: "resend", RESEND_API_KEY: "re_test_1234567890", RESEND_FROM: "owl@hackwarts.dev" }),
      { resendClient: { emails: { send: mockSend } } }
    );

    const mockPool = {
      query: vi.fn(async () => ({
        rows: [
          {
            pass_id: "pass-99",
            pass_code: "HWP27-MAIL9988",
            pass_status: "active",
            team_id: "team-99",
            team_name: "Email Phoenix",
            reference_code: "HW27-MAIL1234",
            team_status: "approved",
            track_name: "Create",
            participant_id: "p-99",
            participant_name: "Sia Banerjee",
            participant_email: "sia@college.edu",
            event_name: "Hackwarts",
            organizer: "HackSphere",
            event_start_at: "2027-02-13T09:00:00+05:30",
            event_end_at: "2027-02-14T09:00:00+05:30",
            timezone: "Asia/Kolkata",
            venue: "IPEC, Ghaziabad"
          }
        ]
      }))
    };

    await sender.deliverJob(mockPool, {
      id: "job-mail-99",
      idempotency_key: "pass:p-99:pass-99",
      team_id: "team-99",
      participant_id: "p-99",
      job_type: "participant_pass",
      recipient_email: "sia@college.edu",
      recipient_name: "Sia Banerjee",
      delivery_mode: "resend",
      payload: {}
    });

    expect(mockSend).toHaveBeenCalledTimes(1);
    const sendArg = mockSend.mock.calls[0][0];
    expect(sendArg.attachments).toHaveLength(1);
    expect(sendArg.attachments[0].filename).toBe("HWP27-MAIL9988.pdf");
    expect(Buffer.isBuffer(sendArg.attachments[0].content)).toBe(true);
    expect(sendArg.attachments[0].content.subarray(0, 5).toString("utf8")).toBe("%PDF-");
  });

  it("bundles SIL OFL 1.1 Unicode fonts and preserves Devanagari, Mixed English+Hindi, Accented & Extended Latin on 1 page", async () => {
    for (const fontFile of Object.values(PDF_FONT_PATHS)) {
      expect(fs.existsSync(fontFile)).toBe(true);
      expect(fs.statSync(fontFile).size).toBeGreaterThan(1000);
    }

    expect(preparePdfFieldText("नेहा शर्मा", { fieldName: "participantName" })).toBe("नेहा शर्मा");
    expect(splitScriptRuns("Team अग्नि")).toEqual([
      { script: "winansi", text: "Team " },
      { script: "devanagari", text: "अग्नि" }
    ]);

    const cases = [
      {
        participantName: "नेहा शर्मा",
        teamName: "प्रज्ञान दल",
        venue: "आईपीईसी परिसर, गाज़ियाबाद",
        referenceCode: "HW27-DEVA01",
        passCode: "HWP27-DEVA0001",
        trackName: "Create"
      },
      {
        participantName: "आर्यन सिंह",
        teamName: "नक्षत्र योद्धा",
        venue: "IPEC, Ghaziabad",
        referenceCode: "HW27-DEVA02",
        passCode: "HWP27-DEVA0002",
        trackName: "Automate"
      },
      {
        participantName: "Devansh Sharma — नेहा शर्मा (आर्यन सिंह, प्रज्ञान संस्थान)",
        teamName: "Team अग्नि — Midnight Innovation Guild",
        venue: "Inderprastha Engineering College (IPEC), साहिबाबाद, गाज़ियाबाद 201010",
        referenceCode: "HW27-MIXED03",
        passCode: "HWP27-MIXED003",
        trackName: "Innovate"
      },
      {
        participantName: "José Fernandes",
        teamName: "Estrela Atlântica",
        venue: "IPEC Grand Auditorium",
        referenceCode: "HW27-LAT04",
        passCode: "HWP27-LAT0004",
        trackName: "Beyond"
      },
      {
        participantName: "Łukasz Żółć & Śrī Kṛṣṇa",
        teamName: "Guild Ārya",
        venue: "IPEC Campus",
        referenceCode: "HW27-EXT05",
        passCode: "HWP27-EXT0005",
        trackName: "Innovate"
      }
    ];

    for (const c of cases) {
      const buf = await generateParticipantPassPdf({
        ...c,
        eventStartAt: "2027-02-13T09:00:00+05:30",
        eventEndAt: "2027-02-14T09:00:00+05:30",
        passStatus: "active"
      });
      expect(buf.subarray(0, 5).toString("utf8")).toBe("%PDF-");
      expect(buf.length).toBeLessThan(250000);

      const { pageCount, text } = inspectPdfBuffer(buf);
      expect(pageCount).toBe(1);
      // Must NEVER substitute valid names with a generic placeholder
      expect(text).not.toContain("Invited Participant");
      expect(text).toContain(c.referenceCode);
      expect(text).toContain(c.passCode);
    }

    // Verify Noto Devanagari subset font descriptor is embedded when Hindi text is rendered
    const hindiBuf = await generateParticipantPassPdf({
      participantName: "नेहा शर्मा",
      teamName: "Team अग्नि",
      referenceCode: "HW27-CHK01",
      passCode: "HWP27-CHK0001",
      trackName: "Innovate",
      passStatus: "active"
    });
    expect(hindiBuf.toString("latin1")).toMatch(/NotoSansDevanagari/i);
  });

  it("rejects unsupported scripts and blank required identities with actionable errors instead of stripping text", async () => {
    await expect(
      generateParticipantPassPdf({
        participantName: "অরুণাভ সেন",
        teamName: "Phoenix",
        referenceCode: "HW27-UNSUP1",
        passCode: "HWP27-UNSUP001",
        trackName: "Innovate"
      })
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "UNSUPPORTED_PDF_SCRIPT",
      message: expect.stringMatching(/Bengali.*participantName/i)
    });

    await expect(
      generateParticipantPassPdf({
        participantName: "Neha Sharma",
        teamName: "Team தமிழ்",
        referenceCode: "HW27-UNSUP2",
        passCode: "HWP27-UNSUP002",
        trackName: "Create"
      })
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "UNSUPPORTED_PDF_SCRIPT",
      message: expect.stringMatching(/Tamil.*teamName/i)
    });

    await expect(
      generateParticipantPassPdf({
        participantName: "   ",
        teamName: "Phoenix",
        referenceCode: "HW27-MISS1",
        passCode: "HWP27-MISS001",
        trackName: "Innovate"
      })
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "MISSING_PDF_FIELD"
    });
  });
});
