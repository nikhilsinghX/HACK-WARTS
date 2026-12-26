import { attendance } from "../services/attendance.js";
import { Router } from "express";
import { PERMISSIONS } from "../config/permissions.js";
import { createAdminController } from "../controllers/admin.controller.js";
import { requirePermission } from "../middleware/auth.middleware.js";

/**
 * Protected Organizer Admin Dashboard API router (/api/admin).
 */
export function createAdminRouter({ getPool, config = null, requireAdminAuth, requireCsrf, adminOptions = {} }) {
  const router = Router();
  const c = createAdminController(getPool, { ...adminOptions, config });

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    next();
  });

  router.use(requireAdminAuth);
  router.use(requireCsrf);
  for(const path of ["","/verify","/check-in"]){
    router[path?"post":"get"]("/attendance"+path, requirePermission(PERMISSIONS.DECIDE_TEAMS),async(req,res,next)=>{
      try {
        const data=await attendance(getPool(),path?(req.body?.code || ""):null,path==="/check-in"?req.admin.id:null,req.requestId);
        res.json({success:true,data});
      }catch(e){next(e);}
    });
  }

  // Dashboard & registrations (super_admin)
  router.get("/stats", requirePermission(PERMISSIONS.VIEW_DASHBOARD), c.stats);
  router.get("/teams", requirePermission(PERMISSIONS.VIEW_REGISTRATIONS), c.listTeams);
  router.get("/teams/:id", requirePermission(PERMISSIONS.VIEW_REGISTRATIONS), c.teamDetail);
  router.patch("/teams/:id/remarks", requirePermission(PERMISSIONS.RECORD_REMARKS), c.updateRemarks);
  router.post("/teams/:id/status", c.updateStatus); // Enforces SHORTLIST_TEAMS vs DECIDE_TEAMS per target status

  // Passes & Email queue
  router.get("/passes/:id/pdf", requirePermission(PERMISSIONS.VIEW_REGISTRATIONS), c.downloadPassPdf);
  router.get("/email-jobs", requirePermission(PERMISSIONS.MANAGE_EMAILS), c.emailJobs);
  router.get("/email-jobs/:id", requirePermission(PERMISSIONS.MANAGE_EMAILS), c.emailJobDetail);
  router.post("/email-jobs/:id/retry", requirePermission(PERMISSIONS.MANAGE_EMAILS), c.retryEmail);

  // Participants & CSV Exports (super_admin)
  router.patch("/participants/:id", requirePermission(PERMISSIONS.MANAGE_PARTICIPANTS), c.updateParticipant);
  router.get("/exports/teams.csv", requirePermission(PERMISSIONS.EXPORT_DATA), c.exportCsv("teams"));
  router.get("/exports/participants.csv", requirePermission(PERMISSIONS.EXPORT_DATA), c.exportCsv("participants"));

  // Owl Post contact management (super_admin)
  router.get("/contact-messages", requirePermission(PERMISSIONS.MANAGE_CONTACT), c.listContacts);
  router.patch("/contact-messages/:id", requirePermission(PERMISSIONS.MANAGE_CONTACT), c.patchContact);
  router.post("/contact-messages/:id/reply", requirePermission(PERMISSIONS.MANAGE_CONTACT), c.replyContact);

  // Event settings (super_admin only to mutate)
  router.get("/event-settings", requirePermission(PERMISSIONS.VIEW_DASHBOARD), c.getSettings);
  router.patch("/event-settings", requirePermission(PERMISSIONS.MANAGE_SETTINGS), c.patchSettings);
  router.patch("/tracks/:id", requirePermission(PERMISSIONS.MANAGE_SETTINGS), c.patchTrack);

  // Organizer management & Audit logs (super_admin only)
  router.get("/organizers", requirePermission(PERMISSIONS.MANAGE_ORGANIZERS), c.listOrganizers);
  router.post("/organizers", requirePermission(PERMISSIONS.MANAGE_ORGANIZERS), c.upsertOrganizer);
  router.patch("/organizers/:id", requirePermission(PERMISSIONS.MANAGE_ORGANIZERS), c.patchOrganizer);
  router.get("/audit-logs", requirePermission(PERMISSIONS.VIEW_AUDIT_LOGS), c.auditLogs);

  return router;
}
