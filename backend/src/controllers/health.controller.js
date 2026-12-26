const SERVICE_NAME = "hackwarts-backend";
const SERVICE_VERSION = "1.0.0";

/**
 * Returns application liveness status (does not probe external database or mail services).
 */
export function getHealth(_req, res) {
  res.status(200).json({
    success: true,
    status: "healthy",
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    timestamp: new Date().toISOString()
  });
}
