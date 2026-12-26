import { submitContactInquiry } from "../services/contact.service.js";

export function createContactController(getPool) {
  return {
    async submitContact(req, res, next) {
      try {
        const result = await submitContactInquiry(getPool(), req.body);
        res.status(201).json({
          success: true,
          ...result
        });
      } catch (err) {
        next(err);
      }
    }
  };
}
