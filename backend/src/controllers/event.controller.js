import { getPublicEventDetails, getPublicTracks } from "../services/event.service.js";

export function createEventController(getPool) {
  return {
    async getEvent(_req, res, next) {
      try {
        const event = await getPublicEventDetails(getPool());
        res.status(200).json({
          success: true,
          event
        });
      } catch (err) {
        next(err);
      }
    },

    async getTracks(_req, res, next) {
      try {
        const tracks = await getPublicTracks(getPool());
        res.status(200).json({
          success: true,
          tracks
        });
      } catch (err) {
        next(err);
      }
    }
  };
}
