// Check liveness only during an explicit visit. Never replay an organizer action.
const statusLine = document.getElementById("status");
const retryButton = document.getElementById("retry");
async function openCouncil() {
  retryButton.hidden = true;
  statusLine.textContent = "Connecting to the organizer portal…";
  const deadline = Date.now() + 90000;
  for (const wait of [0, 2000, 4000, 6000, 8000, 10000, 10000, 10000, 10000, 10000, 10000]) {
    if (wait) {
      statusLine.textContent = "Waiting for the server. This can take about a minute. The portal will open automatically.";
      await new Promise(resolve => setTimeout(resolve, Math.min(wait, Math.max(0, deadline - Date.now()))));
    }
    if (Date.now() >= deadline) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(8000, deadline - Date.now()));
    try {
      const response = await fetch("/api/health", {
        cache: "no-store", signal: controller.signal
      });
      if (response.ok) {
        const data = await response.json();
        if (data.service === "hackwarts-backend" && data.status === "healthy" && data.success === true) {
          location.replace("https://hackwarts-backend-asia.onrender.com/admin");
          return;
        }
      } else if (response.status >= 400 && response.status < 500 && response.status !== 408) break;
    } catch {
      // Startup may return a gateway HTML page, disconnect or time out.
    } finally {
      clearTimeout(timer);
    }
  }
  statusLine.textContent = "The organizer portal is unavailable. Check your connection or try again in a minute.";
  retryButton.hidden = false;
}
retryButton.onclick = openCouncil;
openCouncil();
