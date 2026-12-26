import { registerTeam } from "../services/registration.service.js";

export function createRegistrationController(getPool, options = {}) {
  return {
    async submitRegistration(req, res, next) {
      try {
        const result = await registerTeam(getPool(), req.body, {
          finalist: options.finalist, refGenerator: options.refGenerator,
          emailMode: options.emailMode
        });
        const statusCode = result.idempotent ? 200 : 201;
        res.status(statusCode).json({
          success: true,
          ...result
        });
      } catch (err) {
        next(err);
      }
    }
  };
}
