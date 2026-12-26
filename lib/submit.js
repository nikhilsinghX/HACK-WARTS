// Browser submissions stay same-origin. Never forward cookies or admin headers.
export function submit(endpoint) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).end();
    }
    if (req.headers.origin && req.headers.origin !== "https://" + req.headers.host)
      return res.status(403).end();
    if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || ""))
      return res.status(415).end();
    const body = JSON.stringify(req.body ?? {});
    if (Buffer.byteLength(body) > 102400) return res.status(413).end();
    try {
      // A submission may already have been saved. Never retry POST automatically.
      const response = await fetch("https://hackwarts-backend-asia.onrender.com/api/" + endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body, redirect: "error", signal: AbortSignal.timeout(25000)
      });
      if (!response.headers.get("content-type")?.includes("application/json"))
        throw new Error("Unexpected upstream response");
      const data = await response.json();
      return res.status(response.status).json(data);
    } catch {
      return res.status(503).json({success:false,error:{message:"We could not confirm receipt. Check with the organizers before submitting again."}});
    }
  };
}
