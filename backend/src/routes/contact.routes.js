import { Router } from "express";
import { createContactController } from "../controllers/contact.controller.js";

export function createContactRouter(getPool) {
  const router = Router();
  const controller = createContactController(getPool);
  router.post("/", controller.submitContact);
  return router;
}
