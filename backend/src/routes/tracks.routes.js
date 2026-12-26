import { Router } from "express";
import { createEventController } from "../controllers/event.controller.js";

export function createTracksRouter(getPool) {
  const router = Router();
  const controller = createEventController(getPool);
  router.get("/", controller.getTracks);
  return router;
}
