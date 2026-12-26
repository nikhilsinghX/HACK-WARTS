import { PERMISSIONS, hasPermission } from "../config/permissions.js";
import {
  buildOfficialPassPdfByPassId,
  changeTeamStatus,
  createOrUpdateOrganizer,
  editParticipant,
  fetchDashboardOverview,
  generateCsvExport,
  getAdminSettingsAndTracks,
  getEmailJobDetail,
  getRegistrationDetail,
  listAuditLogs,
  listContactMessages,
  listEmailJobs,
  listOrganizers,
  listRegistrations,
  retryEmailJob,
  saveTeamRemarks,
  sendDirectInquiryReply,
  updateAdminEventSettings,
  updateAdminTrack,
  updateContactMessageStatus,
  updateOrganizerProfile
} from "../services/admin.service.js";
import { AppError } from "../utils/AppError.js";

export function createAdminController(getPool, options = {}) {
  return {
    async stats(_req, res, next) {
      try {
        const stats = await fetchDashboardOverview(getPool());
        res.status(200).json({ success: true, ...stats });
      } catch (err) {
        next(err);
      }
    },

    async listTeams(req, res, next) {
      try {
        const data = await listRegistrations(getPool(), req.query);
        res.status(200).json({ success: true, ...data });
      } catch (err) {
        next(err);
      }
    },

    async teamDetail(req, res, next) {
      try {
        const team = await getRegistrationDetail(getPool(), req.params.id);
        res.status(200).json({ success: true, team });
      } catch (err) {
        next(err);
      }
    },

    async updateRemarks(req, res, next) {
      try {
        const updated = await saveTeamRemarks(getPool(), {
          teamId: req.params.id,
          body: req.body,
          admin: req.admin,
          requestId: req.id
        });
        res.status(200).json({ success: true, team: updated });
      } catch (err) {
        next(err);
      }
    },

    async updateStatus(req, res, next) {
      try {
        const targetStatus = req.body?.status;
        const requiredPerm =
          targetStatus === "shortlisted" ? PERMISSIONS.SHORTLIST_TEAMS : PERMISSIONS.DECIDE_TEAMS;
        if (!hasPermission(req.admin.role, requiredPerm)) {
          return next(
            new AppError(
              `Role '${req.admin.role}' cannot transition registrations to '${targetStatus || "unknown"}'`,
              403,
              "FORBIDDEN"
            )
          );
        }

        const result = await changeTeamStatus(getPool(), {
          teamId: req.params.id,
          body: req.body,
          admin: req.admin,
          requestId: req.id,
          passCodeGen: options.passCodeGen,
          config: options.config || null
        });
        res.status(200).json({ success: true, transition: result });
      } catch (err) {
        next(err);
      }
    },

    async updateParticipant(req, res, next) {
      try {
        const participant = await editParticipant(getPool(), {
          participantId: req.params.id,
          body: req.body,
          admin: req.admin,
          requestId: req.id
        });
        res.status(200).json({ success: true, participant });
      } catch (err) {
        next(err);
      }
    },

    exportCsv(kind) {
      return async function handleExport(req, res, next) {
        try {
          const csv = await generateCsvExport(getPool(), {
            kind,
            status: req.query.status,
            track: req.query.track,
            admin: req.admin,
            requestId: req.id
          });
          res.setHeader("Content-Type", "text/csv; charset=utf-8");
          res.setHeader("Content-Disposition", `attachment; filename="hackwarts-${kind}.csv"`);
          res.status(200).send(csv);
        } catch (err) {
          next(err);
        }
      };
    },

    async getSettings(_req, res, next) {
      try {
        const data = await getAdminSettingsAndTracks(getPool());
        res.status(200).json({ success: true, ...data });
      } catch (err) {
        next(err);
      }
    },

    async patchSettings(req, res, next) {
      try {
        const settings = await updateAdminEventSettings(getPool(), {
          body: req.body,
          admin: req.admin,
          requestId: req.id
        });
        res.status(200).json({ success: true, settings });
      } catch (err) {
        next(err);
      }
    },

    async patchTrack(req, res, next) {
      try {
        const track = await updateAdminTrack(getPool(), {
          trackId: req.params.id,
          body: req.body,
          admin: req.admin,
          requestId: req.id
        });
        res.status(200).json({ success: true, track });
      } catch (err) {
        next(err);
      }
    },

    async listContacts(req, res, next) {
      try {
        const result = await listContactMessages(getPool(), {
          status: req.query.status,
          q: req.query.q
        });
        res.status(200).json({
          success: true,
          messages: result.messages,
          counts: result.counts,
          filteredTotal: result.filteredTotal
        });
      } catch (err) {
        next(err);
      }
    },

    async patchContact(req, res, next) {
      try {
        const message = await updateContactMessageStatus(getPool(), {
          messageId: req.params.id,
          body: req.body,
          admin: req.admin,
          requestId: req.id
        });
        res.status(200).json({ success: true, message });
      } catch (err) {
        next(err);
      }
    },

    async replyContact(req, res, next) {
      try {
        const result = await sendDirectInquiryReply(getPool(), {
          messageId: req.params.id,
          body: req.body,
          admin: req.admin,
          requestId: req.id,
          config: options.config || null
        });
        res.status(result.idempotentReplay ? 200 : 202).json({
          success: true,
          ...result
        });
      } catch (err) {
        next(err);
      }
    },

    async listOrganizers(_req, res, next) {
      try {
        const organizers = await listOrganizers(getPool());
        res.status(200).json({ success: true, organizers });
      } catch (err) {
        next(err);
      }
    },

    async upsertOrganizer(req, res, next) {
      try {
        const organizer = await createOrUpdateOrganizer(getPool(), {
          body: req.body,
          admin: req.admin,
          requestId: req.id
        });
        res.status(201).json({ success: true, organizer });
      } catch (err) {
        next(err);
      }
    },

    async patchOrganizer(req, res, next) {
      try {
        const organizer = await updateOrganizerProfile(getPool(), {
          organizerId: req.params.id,
          body: req.body,
          admin: req.admin,
          requestId: req.id
        });
        res.status(200).json({ success: true, organizer });
      } catch (err) {
        next(err);
      }
    },

    async auditLogs(req, res, next) {
      try {
        const logs = await listAuditLogs(getPool(), { limit: req.query.limit });
        res.status(200).json({ success: true, logs });
      } catch (err) {
        next(err);
      }
    },

    async emailJobs(req, res, next) {
      try {
        const result = await listEmailJobs(getPool(), {
          query: req.query || {},
          config: options.config || null
        });
        res.status(200).json({
          success: true,
          jobs: result.jobs,
          environment: result.environment,
          counts: result.counts,
          pagination: result.pagination
        });
      } catch (err) {
        next(err);
      }
    },

    async emailJobDetail(req, res, next) {
      try {
        const detail = await getEmailJobDetail(getPool(), {
          jobId: req.params.id,
          config: options.config || null
        });
        res.status(200).json({
          success: true,
          ...detail
        });
      } catch (err) {
        next(err);
      }
    },

    async retryEmail(req, res, next) {
      try {
        const job = await retryEmailJob(getPool(), {
          jobId: req.params.id,
          admin: req.admin,
          requestId: req.id
        });
        res.status(200).json({ success: true, job });
      } catch (err) {
        next(err);
      }
    },

    async downloadPassPdf(req, res, next) {
      try {
        const { passCode, buffer } = await buildOfficialPassPdfByPassId(getPool(), req.params.id);
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `inline; filename="${passCode}.pdf"`);
        res.status(200).send(buffer);
      } catch (err) {
        next(err);
      }
    }
  };
}
