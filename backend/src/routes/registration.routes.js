import { Router } from "express";
import { createRegistrationController } from "../controllers/registration.controller.js";

export function createRegistrationRouter(getPool, options = {}) {
  const router = Router();
  const controller = createRegistrationController(getPool, options);
  router.post("/", controller.submitRegistration);
  return router;
}
