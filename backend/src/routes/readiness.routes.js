import { Router } from "express";
import { createReadinessController } from "../controllers/readiness.controller.js";

/**
 * Mounts database readiness probe routes.
 */
export function createReadinessRouter(checkReadinessFn) {
  const router = Router();
  router.get("/", createReadinessController(checkReadinessFn));
  return router;
}
