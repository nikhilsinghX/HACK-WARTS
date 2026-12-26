import crypto from "node:crypto";
import nodemailer from "nodemailer";
import { Resend } from "resend";
import {
  findActivePassForEmailJob,
  findTeamStatusForEmailJob
} from "../repositories/emailJobs.repository.js";
import { generateParticipantPassPdf } from "./pdf.service.js";

export function escapeHtmlText(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Builds the official Hackwarts inquiry reply email (HTML + plain-text alternative).
 * Safely escapes all visitor and administrator content and enforces single-line subject safety.
 */
export function renderInquiryReplyEmail({ recipientName = "Participant", topic = "General Inquiry", subject, replyBody }) {
  const cleanSubject = String(subject || `Re: Hackwarts — ${topic}`).replace(/[\r\n\0]+/g, " ").trim();
  const cleanName = String(recipientName || "Participant").replace(/[\r\n\0]+/g, " ").trim();
  const cleanTopic = String(topic || "General Inquiry").replace(/[\r\n\0]+/g, " ").trim();
  const cleanBody = String(replyBody || "").replace(/\0/g, "").trim();

  const text =
    `Dear ${cleanName},\n\n` +
    `${cleanBody}\n\n` +
    `---\n` +
    `Inquiry Category: ${cleanTopic}\n\n` +
    `Warm regards,\n` +
    `Hackwarts Organizing Team\n` +
    `HackSphere\n`;

  const bodyHtml = cleanBody
    .split(/\n{2,}/)
    .map((para) => {
      const inner = escapeHtmlText(para).replace(/\n/g, "<br>");
      return `<p style="margin:0 0 14px 0;color:#1e120a;font-size:15px;line-height:1.6;">${inner}</p>`;
    })
    .join("");

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="color-scheme" content="light dark"><title>${escapeHtmlText(cleanSubject)}</title></head>
<body style="margin:0;padding:0;background-color:#07101c;font-family:Georgia,'Times New Roman',serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#07101c;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#fffdf7;border:2px solid #c9a45c;border-radius:10px;overflow:hidden;">
          <tr>
            <td style="background-color:#081322;padding:22px 26px;border-bottom:2px solid #c9a45c;">
              <p style="margin:0 0 4px 0;font-family:Arial,sans-serif;font-size:11px;letter-spacing:2px;color:#c9a45c;text-transform:uppercase;">HackSphere Presents</p>
              <h1 style="margin:0;font-size:24px;letter-spacing:1.5px;color:#f3d58a;font-weight:bold;">HACKWARTS</h1>
              <p style="margin:4px 0 0 0;font-family:Arial,sans-serif;font-size:12px;color:#b8c2d0;">Official Organizer Inquiry Response</p>
            </td>
          </tr>
          <tr>
            <td style="padding:26px;background-color:#fffdf7;font-family:Arial,Helvetica,sans-serif;">
              <p style="margin:0 0 14px 0;color:#1e120a;font-size:15px;font-weight:bold;">Dear ${escapeHtmlText(cleanName)},</p>
              ${bodyHtml}
              <div style="margin:20px 0 16px 0;padding:10px 14px;background-color:#f4efe4;border-left:3px solid #c9a45c;font-size:12px;color:#4a301b;">
                <strong>Inquiry Category:</strong> ${escapeHtmlText(cleanTopic)}
              </div>
              <p style="margin:18px 0 0 0;color:#1e120a;font-size:14px;line-height:1.5;">
                Warm regards,<br>
                <strong>Hackwarts Organizing Team</strong><br>
                <span style="color:#5a4122;">HackSphere</span>
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#0b172a;padding:12px 26px;border-top:1px solid #8a6a2c;text-align:center;">
              <p style="margin:0;font-family:Georgia,serif;font-style:italic;font-size:12px;color:#f3d58a;">Where Magic Meets Code</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject: cleanSubject, text, html };
}

export function renderEmailTemplate(job) {
  const p = job.payload || {};
  const ref = p.referenceCode || "Pending";
  const team = p.teamName || "Your Team";
  const track = p.trackName || "Selected Track";
  const recipient = job.recipient_name || "Participant";

  switch (job.job_type) {
    case "finalist_pack": {
      const subject="Hackwarts | Offline finalist passes - "+ref;
      const text=["Dear "+recipient+",","Your offline registration is confirmed for "+team+" ("+ref+"), track "+track+".",
        "Attached are "+p.teamSize+" individual passes. Share each PDF privately with its named participant. Bring your pass and college ID for check-in.",
        p.reporting || "See each pass for event dates and venue.","HackSphere | Hackwarts Organizing Team"].join("\n\n");
      return {subject,text,html:'<div style="background:#091424;color:#fff;padding:28px"><h1 style="color:#efcf85">HACKWARTS</h1><div style="white-space:pre-wrap">'+escapeHtmlText(text).replace(/\n/g,"<br>")+'</div></div>'};
    }
    case "inquiry_reply":
      return renderInquiryReplyEmail({
        recipientName: recipient,
        topic: p.topic || "General Inquiry",
        subject: p.subject,
        replyBody: p.replyBody || ""
      });
    case "registration_confirmation":
      return {
        subject: `[Hackwarts] Registration Received — ${team} (${ref})`,
        text:
          `Hello ${recipient},\n\n` +
          `Your team "${team}" (${track}) has been entered into the Goblet of Fire for Hackwarts.\n` +
          `Registration Reference: ${ref}\n\n` +
          `Note: This confirms receipt only, not final selection. Watch official channels for Round 1 shortlisting.\n`
      };
    case "shortlisting_notification":
      return {
        subject: `[Hackwarts] Team Shortlisted — ${team} (${ref})`,
        text:
          `Hello ${recipient},\n\n` +
          `Congratulations! Team "${team}" (${ref}) has been shortlisted for Hackwarts.\n` +
          `Our organizers will follow up with final approval and entry pass details.\n`
      };
    case "approval_notification":
      return {
        subject: `[Hackwarts] Final Approval Confirmed — ${team} (${ref})`,
        text:
          `Hello ${recipient},\n\n` +
          `Team "${team}" (${ref}) has received final approval for Hackwarts.\n` +
          `Personalized official PDF entry passes are being sent individually to each approved member.\n`
      };
    case "participant_pass":
      return {
        subject: `[Hackwarts] Official Entry Pass — ${recipient} (${p.passCode || ref})`,
        text:
          `Hello ${recipient},\n\n` +
          `Attached is your official personalized Hackwarts entry pass for team "${team}" (${ref}, Track: ${track}).\n` +
          `Pass Code: ${p.passCode || ""}\n` +
          `Please present this PDF alongside valid college ID during check-in.\n`
      };
    case "rejection_notification":
      return {
        subject: `[Hackwarts] Registration Update — ${team} (${ref})`,
        text:
          `Hello ${recipient},\n\n` +
          `Thank you for applying to Hackwarts with team "${team}" (${ref}).\n` +
          `Unfortunately, your team was not selected to move forward in this round. We appreciate your interest in HackSphere.\n`
      };
    case "cancellation_notification":
      return {
        subject: `[Hackwarts] Registration Cancelled — ${team} (${ref})`,
        text:
          `Hello ${recipient},\n\n` +
          `The registration for team "${team}" (${ref}) has been cancelled, and any previously issued entry passes are now invalidated.\n`
      };
    case "withdrawal_confirmation":
      return {
        subject: `[Hackwarts] Registration Withdrawn — ${team} (${ref})`,
        text:
          `Hello ${recipient},\n\n` +
          `Your withdrawal for team "${team}" (${ref}) has been processed, and any associated passes are now invalidated.\n`
      };
    default:
      return {
        subject: `[Hackwarts] Notification (${ref})`,
        text: `Hello ${recipient},\n\nThere is an update regarding registration ${ref}.\n`
      };
  }
}

/**
 * Verifies Resend / Svix HMAC-SHA256 webhook signatures cleanly with replay window enforcement.
 */
export function verifyResendWebhookSignature({
  rawBody,
  headers,
  secret,
  maxSkewSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000)
}) {
  if (!secret || !rawBody || !headers) return false;
  const svixId = headers["svix-id"];
  const svixTimestamp = headers["svix-timestamp"];
  const svixSignature = headers["svix-signature"];
  if (!svixId || !svixTimestamp || !svixSignature) return false;

  const parsedTs = Number(svixTimestamp);
  if (!Number.isFinite(parsedTs) || Math.abs(nowSeconds - parsedTs) > maxSkewSeconds) {
    return false;
  }

  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const cleanSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const secretBytes = Buffer.from(cleanSecret, "base64");
  const expectedSig = crypto.createHmac("sha256", secretBytes).update(signedContent).digest("base64");

  const candidates = String(svixSignature)
    .split(" ")
    .map((part) => part.split(",")[1])
    .filter(Boolean);

  return candidates.some((cand) => {
    const a = Buffer.from(cand, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}

function nonRetriableError(message, code = "NON_RETRIABLE_EMAIL_ERROR") {
  const err = new Error(message);
  err.nonRetriable = true;
  err.code = code;
  return err;
}

function deferModeMismatchError(message) {
  const err = new Error(message);
  err.nonRetriable = true;
  err.deferModeMismatch = true;
  err.code = "DELIVERY_MODE_MISMATCH";
  return err;
}

/**
 * Resolves the authoritative delivery mode captured when the email job was created.
 * Never infers 'resend' without an explicit server-side delivery_mode='resend' record,
 * preventing legacy/unknown jobs from dispatching automatically via a live provider.
 */
export function resolveJobDeliveryMode(job) {
  const colMode = typeof job?.delivery_mode === "string" ? job.delivery_mode.trim().toLowerCase() : "";
  if (colMode === "gmail" || colMode === "mock" || colMode === "resend" || colMode === "unknown") {
    return colMode;
  }
  const payloadMode = typeof job?.payload?.emailMode === "string" ? job.payload.emailMode.trim().toLowerCase() : "";
  if (payloadMode === "mock") {
    return "mock";
  }
  return "unknown";
}

/**
 * Sends a queued email job via mock transport (dev/test) or Resend (production),
 * strictly enforcing each job's persisted creation-time delivery mode.
 */
export function createEmailSender(config, { gmailClient = null, resendClient = null, logger = null } = {}) {
  const workerMode = ["resend","gmail"].includes(config.emailMode) ? config.emailMode : "mock";
  const resend =
    resendClient || (workerMode === "resend" && config.resendApiKey ? new Resend(config.resendApiKey) : null);

  return {
    async deliverJob(pool, job) {
      if (config.gmailQueueOnly) {
        throw nonRetriableError("Delivery disabled on queue-only host", "QUEUE_ONLY");
      }
      const jobDeliveryMode = resolveJobDeliveryMode(job);

      if (jobDeliveryMode === "unknown") {
        throw nonRetriableError(
          "Email job has unknown delivery mode; refusing automatic provider dispatch until reviewed",
          "UNKNOWN_DELIVERY_MODE"
        );
      }

      if (jobDeliveryMode !== "mock" && workerMode !== jobDeliveryMode) {
        throw deferModeMismatchError(
          "Live-originated email job cannot be simulated under EMAIL_MODE=mock; preserved pending for live worker"
        );
      }

      if(config.finalist && jobDeliveryMode!=="mock" && !["finalist_pack","inquiry_reply"].includes(job.job_type))
        throw nonRetriableError("Legacy participant delivery blocked in finalist mode");
      const { subject, text, html } = renderEmailTemplate(job);
      const attachments = [];

      if (job.job_type === "participant_pass" || job.job_type === "finalist_pack") {
        let members=[{id:job.participant_id}];
        if(job.job_type==="finalist_pack"){
          members=(await pool.query("SELECT id,email,is_leader FROM hackwarts.participants WHERE team_id=$1 AND is_active ORDER BY member_position",[job.team_id])).rows;
          if(members.length!==job.payload.teamSize || !members[0]?.is_leader ||
             members[0].id!==job.participant_id || members[0].email!==job.recipient_email)
            throw nonRetriableError("Finalist roster changed. Review before dispatch.");
        }
        for(const member of members){
        const passRow = await findActivePassForEmailJob(pool, {
          participantId: member.id,
          teamId: job.team_id
        });
        if (!passRow || passRow.pass_status !== "active" || passRow.team_status !== "approved") {
          throw nonRetriableError("Participant pass is missing or invalidated; cancelling delivery permanently");
        }
        const pdfBuffer = await generateParticipantPassPdf({
          participantName: passRow.participant_name,
          teamName: passRow.team_name,
          referenceCode: passRow.reference_code,
          passCode: passRow.pass_code,
          trackName: passRow.track_name,
          eventName: passRow.event_name,
          organizer: passRow.organizer,
          eventStartAt: passRow.event_start_at,
          eventEndAt: passRow.event_end_at,
          timezone: passRow.timezone,
          venue: passRow.venue,
          passStatus: passRow.pass_status
        });
        attachments.push({
          filename: `${passRow.pass_code}.pdf`,
          content: pdfBuffer
        });
      }
      } else if (job.job_type === "approval_notification" || job.job_type === "shortlisting_notification") {
        const liveTeamStatus = await findTeamStatusForEmailJob(pool, job.team_id);
        if (
          liveTeamStatus &&
          ((job.job_type === "approval_notification" && liveTeamStatus !== "approved" && liveTeamStatus !== "checked_in") ||
            (job.job_type === "shortlisting_notification" && liveTeamStatus !== "shortlisted" && liveTeamStatus !== "approved"))
        ) {
          throw nonRetriableError(`Superseded notification (${job.job_type}) skipped because team status is '${liveTeamStatus}'`);
        }
      }

      // Mock-originated jobs are always safely simulated regardless of current worker EMAIL_MODE
      if (jobDeliveryMode === "mock") {
        const mockId = `mock_${crypto.randomUUID()}`;
        if (logger && typeof logger.info === "function") {
          logger.info(
            {
              jobId: job.id,
              jobType: job.job_type,
              jobDeliveryMode,
              workerMode,
              provider: "mock",
              providerMessageId: mockId,
              attachmentsCount: attachments.length
            },
            workerMode === "resend"
              ? "Mock-originated email job isolated and simulated under EMAIL_MODE=resend (zero live provider calls)"
              : "Mock email job simulated cleanly (EMAIL_MODE=mock; no external email dispatched)"
          );
        }
        return { provider: "mock", providerMessageId: mockId, simulated: true };
      }

      if(workerMode==="gmail"){
        if(!["inquiry_reply","finalist_pack"].includes(job.job_type) || !/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(job.recipient_email))
          throw nonRetriableError("Invalid Gmail recipient or job type");
        const smtp=gmailClient || nodemailer.createTransport({service:"gmail",auth:{user:config.gmailUser,pass:config.gmailPassword},disableFileAccess:true,disableUrlAccess:true});
        // Reserve before SMTP. An ambiguous disconnect must never send the pack twice.
        const db=await pool.connect();
        try{
          await db.query("BEGIN");
          await db.query("SELECT pg_advisory_xact_lock(271309)");
          if((await db.query("SELECT 1 FROM hackwarts.gmail_reservations WHERE job_id=$1",[job.id])).rowCount)
            throw nonRetriableError("Prior Gmail attempt. Check Sent mail before intervening.");
          const quota=await db.query("SELECT count(*)::int AS used FROM hackwarts.gmail_reservations WHERE reserved_at>now()-interval '24 hours'");
          if(quota.rows[0].used>=config.gmailLimit) throw deferModeMismatchError("Gmail daily budget reached");
          await db.query("INSERT INTO hackwarts.gmail_reservations(job_id) VALUES($1)",[job.id]);
          await db.query("COMMIT");
        }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
        try{
          const info=await smtp.sendMail({from:config.gmailUser,to:{address:job.recipient_email},subject,text,html,attachments});
          if(!info.accepted?.length) throw Error();
          return {provider:"gmail",providerMessageId:info.messageId,simulated:false};
        }catch{throw nonRetriableError("Gmail acceptance unconfirmed. Check Sent mail and account settings.");}
      }
      if (!resend) {
        throw new Error("Resend email client is not configured for live email delivery");
      }

      const sendPayload = {
        from: config.resendFrom,
        to: [job.recipient_email],
        subject,
        text,
        attachments: attachments.map((a) => ({
          filename: a.filename,
          content: a.content
        }))
      };
      if (html) {
        sendPayload.html = html;
      }

      const sendResult = await resend.emails.send(
        sendPayload,
        {
          idempotencyKey: job.idempotency_key
        }
      );

      if (sendResult?.error) {
        const errMsg = sendResult.error.message || "Resend provider error";
        const err = new Error(errMsg);
        err.statusCode = sendResult.error.statusCode;
        throw err;
      }

      return {
        provider: "resend",
        providerMessageId: sendResult?.data?.id || `resend_${crypto.randomUUID()}`,
        simulated: false
      };
    }
  };
}
