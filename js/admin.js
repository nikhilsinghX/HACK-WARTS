(function () {
  "use strict";

  var state = {
    admin: null,
    csrfToken: null,
    authEpoch: 0,
    page: 1,
    totalPages: 1,
    selectedTeamId: null
  };

  function $(sel) { return document.querySelector(sel); }
  function $$(sel) { return [].slice.call(document.querySelectorAll(sel)); }

  function showBanner(msg, isErr) {
    if (!state.admin && isErr) return;
    var el = $("#adm-banner");
    if (!el) return;
    el.hidden = false;
    el.className = "adm-alert" + (isErr ? " adm-alert-err" : "");
    el.textContent = msg;
  }

  function handleApiError(err) {
    if (err && err.isStale) return;
    showBanner(err && err.message ? err.message : "Request failed", true);
  }

  function clearBanner() {
    var el = $("#adm-banner");
    if (el) {
      el.hidden = true;
      el.textContent = "";
    }
  }

  function clearSensitiveDom() {
    clearBanner();
    var badge = $("#adm-role-badge");
    if (badge) badge.textContent = "";
    var userName = $("#adm-user-name");
    if (userName) userName.textContent = "";

    [
      "#adm-kpi-grid",
      "#adm-track-stats",
      "#adm-email-stats",
      "#adm-recent-tbody",
      "#adm-teams-tbody",
      "#dt-participants",
      "#dt-history",
      "#adm-contact-list",
      "#adm-email-tbody",
      "#adm-tracks-admin",
      "#adm-organizers-list",
      "#adm-audit-tbody"
    ].forEach(function (sel) {
      var node = $(sel);
      if (node && node.replaceChildren) node.replaceChildren();
    });

    var detail = $("#adm-team-detail");
    if (detail) detail.hidden = true;
    ["#dt-team-name", "#dt-team-meta", "#dt-team-status"].forEach(function (sel) {
      var node = $(sel);
      if (node) node.textContent = "";
    });
    ["#dt-remarks", "#f-team-q", "#f-contact-q", "#st-venue", "#org-id", "#org-email", "#org-name", "#adm-login-password"].forEach(function (sel) {
      var node = $(sel);
      if (node) node.value = "";
    });
    var contactSt = $("#f-contact-status");
    if (contactSt) contactSt.value = "";
    ["#cnt-contact-total", "#cnt-contact-new", "#cnt-contact-replied", "#cnt-contact-archived"].forEach(function (sel) {
      var node = $(sel);
      if (node) node.textContent = "0";
    });
    var contactMeta = $("#adm-contact-meta");
    if (contactMeta) contactMeta.textContent = "";
    var clearSearchBtn = $("#btn-contact-clear");
    if (clearSearchBtn) clearSearchBtn.hidden = true;
    closeReplyModal(true);
    forceCloseComposerModal(true);
    var pageInfo = $("#adm-page-info");
    if (pageInfo) pageInfo.textContent = "Page 1";
    var regOpenBox = $("#st-reg-open");
    if (regOpenBox) regOpenBox.checked = false;

    $$(".adm-tab").forEach(function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-tab") === "overview");
    });
    $$(".adm-panel-group").forEach(function (g) {
      g.hidden = g.id !== "tab-overview";
    });
  }

  function clearSessionAndShowLogin(messageText) {
    state.authEpoch += 1;
    closeGate();
    state.admin = null;
    state.csrfToken = null;
    state.page = 1;
    state.totalPages = 1;
    state.selectedTeamId = null;
    try {
      sessionStorage.removeItem("hw_admin_owl_filters");
      sessionStorage.removeItem("hw_admin_active_tab");
    } catch (e) {}
    clearSensitiveDom();
    renderAuthState();
    var errEl = $("#adm-login-error");
    if (errEl) {
      if (messageText) {
        errEl.hidden = false;
        errEl.textContent = messageText;
      } else {
        errEl.hidden = true;
        errEl.textContent = "";
      }
    }
  }

  var apiBase = window.HACKWARTS_API_BASE || "";

  async function api(url, opts) {
    var requestEpoch = state.authEpoch;
    var targetUrl = url.charAt(0) === "/" ? (apiBase + url) : url;
    var options = Object.assign({ credentials: "include", cache: "no-store", headers: {} }, opts || {});
    if (options.body && typeof options.body !== "string") {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(options.body);
    }
    if (options.method && options.method !== "GET" && state.csrfToken) {
      options.headers["X-CSRF-Token"] = state.csrfToken;
    }

    var res = await fetch(targetUrl, options);
    var text = await res.text();
    var json = {};
    try { json = text ? JSON.parse(text) : {}; } catch (e) {}

    if (!res.ok) {
      var errCode = (json && json.error && json.error.code) || null;
      var errMsg = (json && json.error && json.error.message) || ("Request failed (" + res.status + ")");
      var err = new Error(errMsg);
      err.status = res.status;
      err.code = errCode;
      var isAuthEndpoint = url.indexOf("/api/admin/auth/login") === 0 || url.indexOf("/api/admin/auth/logout") === 0;
      if (!isAuthEndpoint && (res.status === 401 || (res.status === 403 && errCode === "ACCOUNT_DISABLED"))) {
        if (state.admin) {
          clearSessionAndShowLogin("Session ended or unauthorized. Please sign in again.");
        }
      }
      throw err;
    }

    if (requestEpoch !== state.authEpoch) {
      var staleErr = new Error("Session changed before response completed");
      staleErr.isStale = true;
      throw staleErr;
    }
    return json;
  }

  function hasPerm(perm) {
    return Boolean(state.admin && Array.isArray(state.admin.permissions) && state.admin.permissions.indexOf(perm) > -1);
  }

  function applyPermissionVisibility() {
    $$("[data-perm]").forEach(function (el) {
      var perm = el.getAttribute("data-perm");
      el.hidden = !hasPerm(perm);
    });
  }

  function renderAuthState() {
    var loggedIn = Boolean(state.admin);
    $("#adm-login-view").hidden = loggedIn;
    $("#adm-app-view").hidden = !loggedIn;
    $("#adm-user-bar").hidden = !loggedIn;

    if (loggedIn) {
      $("#adm-role-badge").textContent = state.admin.role;
      $("#adm-user-name").textContent = state.admin.displayName + " (" + state.admin.email + ")";
      applyPermissionVisibility();
      restoreOwlFilters();
      var savedTab = null;
      try { savedTab = sessionStorage.getItem("hw_admin_active_tab"); } catch (e) {}
      var tabBtn = savedTab ? document.querySelector('.adm-tab[data-tab="' + savedTab + '"]') : null;
      if (savedTab && savedTab !== "overview" && tabBtn && !tabBtn.hidden) {
        activateTab(savedTab);
      } else {
        loadOverview();
      }
    } else {
      clearSensitiveDom();
    }
  }

  function appendCell(tr, text) {
    var td = document.createElement("td");
    td.textContent = text == null ? "" : String(text);
    tr.appendChild(td);
    return td;
  }

  async function loadOverview() {
    try {
      var data = await api("/api/admin/stats");
      var c = data.counts || {};
      var kpis = [
        ["Total Teams", c.total_teams],
        ["Participants", c.total_participants],
        ["Submitted", c.submitted],
        ["Shortlisted", c.shortlisted],
        ["Approved", c.approved],
        ["Legacy team check-ins", c.checked_in],
        ["Rejected", c.rejected],
        ["Cancelled", c.cancelled],
        ["Withdrawn", c.withdrawn]
      ];
      var kpiBox = $("#adm-kpi-grid");
      kpiBox.replaceChildren();
      kpis.forEach(function (pair) {
        var card = document.createElement("div");
        card.className = "adm-kpi";
        var num = document.createElement("strong");
        num.textContent = String(pair[1] || 0);
        var lbl = document.createElement("span");
        lbl.textContent = pair[0];
        card.append(num, lbl);
        kpiBox.appendChild(card);
      });

      var trBox = $("#adm-track-stats");
      trBox.replaceChildren();
      (data.trackWise || []).forEach(function (t) {
        var row = document.createElement("div");
        row.className = "adm-list-item";
        row.textContent = t.name + ": " + t.team_count + " teams (" + t.participant_count + " participants)";
        trBox.appendChild(row);
      });

      var eBox = $("#adm-email-stats");
      eBox.replaceChildren();
      var es = data.emailJobStats || {};
      ["pending", "sent", "delivered", "failed", "dead_letter"].forEach(function (k) {
        var item = document.createElement("div");
        item.className = "adm-list-item";
        item.textContent = k.replace("_", " ").toUpperCase() + ": " + (es[k] || 0);
        eBox.appendChild(item);
      });

      var tbody = $("#adm-recent-tbody");
      tbody.replaceChildren();
      (data.recentRegistrations || []).forEach(function (r) {
        var tr = document.createElement("tr");
        appendCell(tr, r.reference_code);
        appendCell(tr, r.team_name);
        appendCell(tr, r.track_name);
        appendCell(tr, r.team_size);
        appendCell(tr, r.status);
        appendCell(tr, r.submitted_at ? new Date(r.submitted_at).toLocaleString() : "");
        tbody.appendChild(tr);
      });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function loadTeams() {
    try {
      var sortParts = ($("#f-team-sort").value || "submitted_at:desc").split(":");
      var params = new URLSearchParams({
        page: String(state.page),
        limit: "20",
        sort: sortParts[0],
        dir: sortParts[1] || "desc"
      });
      if ($("#f-team-q").value.trim()) params.set("q", $("#f-team-q").value.trim());
      if ($("#f-team-status").value) params.set("status", $("#f-team-status").value);
      if ($("#f-team-track").value) params.set("track", $("#f-team-track").value);

      var exportParams = new URLSearchParams();
      if ($("#f-team-status").value) exportParams.set("status", $("#f-team-status").value);
      if ($("#f-team-track").value) exportParams.set("track", $("#f-team-track").value);
      var qsExp = exportParams.toString() ? "?" + exportParams.toString() : "";
      $("#btn-export-teams").href = "/api/admin/exports/teams.csv" + qsExp;
      $("#btn-export-parts").href = "/api/admin/exports/participants.csv" + qsExp;

      var data = await api("/api/admin/teams?" + params.toString());
      state.totalPages = Math.max(1, Math.ceil((data.total || 0) / (data.limit || 20)));
      $("#adm-page-info").textContent = "Page " + data.page + " of " + state.totalPages + " (" + data.total + " total)";

      var tbody = $("#adm-teams-tbody");
      tbody.replaceChildren();
      (data.items || []).forEach(function (item) {
        var tr = document.createElement("tr");
        appendCell(tr, item.reference_code);
        appendCell(tr, item.team_name);
        appendCell(tr, item.track_name);
        appendCell(tr, (item.leader_name || "") + " (" + (item.leader_email || "") + ")");
        appendCell(tr, item.status);
        var actTd = document.createElement("td");
        var viewBtn = document.createElement("button");
        viewBtn.type = "button";
        viewBtn.className = "adm-btn adm-btn-ghost";
        viewBtn.textContent = "Inspect";
        viewBtn.addEventListener("click", function () { loadTeamDetail(item.id); });
        actTd.appendChild(viewBtn);
        tr.appendChild(actTd);
        tbody.appendChild(tr);
      });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function loadTeamDetail(teamId) {
    try {
      state.selectedTeamId = teamId;
      var data = await api("/api/admin/teams/" + encodeURIComponent(teamId));
      var t = data.team;
      $("#adm-team-detail").hidden = false;
      $("#dt-team-name").textContent = t.team_name + " (" + t.reference_code + ")";
      $("#dt-team-meta").textContent = t.track_name + " • " + t.team_size + " Members";
      $("#dt-team-status").textContent = t.status;
      $("#dt-remarks").value = t.review_remarks || "";

      var passByPid = {};
      (t.passes || []).forEach(function (pp) { passByPid[pp.participant_id] = pp; });

      var pBox = $("#dt-participants");
      pBox.replaceChildren();
      (t.participants || []).forEach(function (p) {
        var card = document.createElement("div");
        card.className = "adm-participant-item";
        var title = document.createElement("strong");
        title.textContent = "#" + p.member_position + (p.is_leader ? " (Leader)" : "") + " — " + p.full_name;
        var sub = document.createElement("div");
        sub.className = "adm-muted";
        sub.textContent = p.email + (p.college ? " • " + p.college + " • " + p.course + " (" + p.year_of_study + ")" : "");
        card.append(title, sub);

        var pass = passByPid[p.id];
        if (pass) {
          var pRow = document.createElement("div");
          pRow.style.marginTop = "6px";
          var tag = document.createElement("span");
          tag.className = "adm-status-badge";
          tag.textContent = pass.pass_code + " (" + pass.status + ")";
          pRow.appendChild(tag);
          if (pass.status === "active" && t.status === "approved") {
            var dl = document.createElement("a");
            dl.className = "adm-btn adm-btn-ghost";
            dl.style.marginLeft = "8px";
            dl.href = "/api/admin/passes/" + encodeURIComponent(pass.id) + "/pdf";
            dl.target = "_blank";
            dl.textContent = "PDF Pass";
            pRow.appendChild(dl);
          }
          card.appendChild(pRow);
        }
        pBox.appendChild(card);
      });

      var hList = $("#dt-history");
      hList.replaceChildren();
      (t.statusHistory || []).forEach(function (h) {
        var li = document.createElement("li");
        li.textContent = (h.from_status || "new") + " → " + h.to_status +
          (h.actor_name ? " by " + h.actor_name : "") +
          (h.reason ? " (" + h.reason + ")" : "") +
          " — " + new Date(h.created_at).toLocaleString();
        hList.appendChild(li);
      });
    } catch (err) {
      handleApiError(err);
    }
  }

  function formatIstTimestamp(isoValue) {
    if (!isoValue) return "Not recorded (historical)";
    try {
      var dt = new Date(isoValue);
      if (isNaN(dt.getTime())) return "Not recorded (historical)";
      var formatted = new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Kolkata"
      }).format(dt);
      return formatted.replace(/\b(am|pm)\b/i, function (m) { return m.toUpperCase(); }) + " IST";
    } catch (e) {
      return "Not recorded (historical)";
    }
  }

  function saveOwlFilters() {
    var qEl = $("#f-contact-q");
    var stEl = $("#f-contact-status");
    try {
      sessionStorage.setItem("hw_admin_owl_filters", JSON.stringify({
        q: qEl ? qEl.value : "",
        status: stEl ? stEl.value : ""
      }));
    } catch (e) {}
  }

  function restoreOwlFilters() {
    var qEl = $("#f-contact-q");
    var stEl = $("#f-contact-status");
    try {
      var raw = sessionStorage.getItem("hw_admin_owl_filters");
      if (raw) {
        var parsed = JSON.parse(raw);
        if (qEl && typeof parsed.q === "string") qEl.value = parsed.q;
        if (stEl && typeof parsed.status === "string") stEl.value = parsed.status;
      }
    } catch (e) {}
    var clr = $("#btn-contact-clear");
    if (clr && qEl) clr.hidden = !qEl.value.trim();
  }

  var replyModalState = { message: null, triggerEl: null, inFlight: false };

  function setReplyModalError(msg) {
    var errEl = $("#rm-error");
    if (!errEl) return;
    if (msg) {
      errEl.hidden = false;
      errEl.textContent = msg;
    } else {
      errEl.hidden = true;
      errEl.textContent = "";
    }
  }

  function closeReplyModal(skipFocusRestore) {
    var modal = $("#adm-reply-modal");
    if (!modal || modal.hidden) return;
    if (replyModalState.inFlight && !skipFocusRestore) return;
    var trigger = replyModalState.triggerEl;
    modal.hidden = true;
    replyModalState.message = null;
    replyModalState.triggerEl = null;
    replyModalState.inFlight = false;
    setReplyModalError(null);
    var noteEl = $("#rm-reply-note");
    if (noteEl) noteEl.value = "";
    var confirmBtn = $("#rm-confirm-btn");
    var cancelBtn = $("#rm-cancel-btn");
    var closeBtn = $("#rm-close-btn");
    if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = "Confirm Reply"; }
    if (cancelBtn) cancelBtn.disabled = false;
    if (closeBtn) closeBtn.disabled = false;
    if (!skipFocusRestore && trigger && typeof trigger.focus === "function" && document.body.contains(trigger)) {
      trigger.focus();
    }
  }

  function openReplyModal(messageObj, triggerBtn) {
    var modal = $("#adm-reply-modal");
    if (!modal) return;
    replyModalState.message = messageObj;
    replyModalState.triggerEl = triggerBtn || document.activeElement;
    replyModalState.inFlight = false;
    $("#rm-sender-name").textContent = messageObj.sender_name || "";
    $("#rm-sender-email").textContent = messageObj.sender_email ? "<" + messageObj.sender_email + ">" : "";
    $("#rm-topic").textContent = messageObj.topic || "";
    $("#rm-received-at").textContent = formatIstTimestamp(messageObj.created_at);
    $("#rm-message-body").textContent = messageObj.message_body || "";
    var noteEl = $("#rm-reply-note");
    if (noteEl) noteEl.value = "";
    setReplyModalError(null);
    var confirmBtn = $("#rm-confirm-btn");
    var cancelBtn = $("#rm-cancel-btn");
    var closeBtn = $("#rm-close-btn");
    if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = "Confirm Reply"; }
    if (cancelBtn) cancelBtn.disabled = false;
    if (closeBtn) closeBtn.disabled = false;
    modal.hidden = false;
    if (noteEl) noteEl.focus();
  }

  var composerState = {
    message: null,
    triggerEl: null,
    inFlight: false,
    initialSubject: "",
    clientRequestId: null
  };

  function generateClientRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return "reply-" + window.crypto.randomUUID();
    }
    return "reply-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
  }

  function setComposerError(msg) {
    var errEl = $("#cm-error");
    if (!errEl) return;
    if (msg) {
      errEl.hidden = false;
      errEl.textContent = msg;
    } else {
      errEl.hidden = true;
      errEl.textContent = "";
    }
  }

  function updateComposerPreviewAndCount() {
    var bodyEl = $("#cm-body");
    var subjEl = $("#cm-subject");
    var countEl = $("#cm-char-count");
    var bodyVal = bodyEl ? bodyEl.value : "";
    if (countEl) {
      countEl.textContent = bodyVal.length + " / 4000 characters";
    }
    var prevBox = $("#cm-preview-box");
    if (prevBox && !prevBox.hidden && composerState.message) {
      $("#cm-prev-subject").textContent = subjEl ? subjEl.value.trim() : "";
      $("#cm-prev-greeting").textContent = "Dear " + (composerState.message.sender_name || "Participant") + ",";
      $("#cm-prev-text").textContent = bodyVal.trim() || "(Your reply message will appear here)";
      $("#cm-prev-cat").textContent = "Inquiry Category: " + (composerState.message.topic || "General Inquiry");
    }
  }

  function hasUnsavedComposerChanges() {
    if (!composerState.message) return false;
    var bodyVal = $("#cm-body") ? $("#cm-body").value.trim() : "";
    var subjVal = $("#cm-subject") ? $("#cm-subject").value.trim() : "";
    return bodyVal.length > 0 || (subjVal !== composerState.initialSubject);
  }

  function forceCloseComposerModal(skipFocusRestore) {
    var modal = $("#adm-composer-modal");
    if (!modal || modal.hidden) return;
    if (composerState.inFlight && !skipFocusRestore) return;
    var trigger = composerState.triggerEl;
    modal.hidden = true;
    composerState.message = null;
    composerState.triggerEl = null;
    composerState.inFlight = false;
    composerState.initialSubject = "";
    composerState.clientRequestId = null;
    setComposerError(null);
    var subjEl = $("#cm-subject");
    var bodyEl = $("#cm-body");
    var prevBox = $("#cm-preview-box");
    var prevBtn = $("#cm-preview-toggle");
    var discBar = $("#cm-discard-bar");
    var origDet = $("#cm-orig-details");
    if (subjEl) subjEl.value = "";
    if (bodyEl) bodyEl.value = "";
    if (prevBox) prevBox.hidden = true;
    if (prevBtn) { prevBtn.textContent = "Show Email Preview"; prevBtn.setAttribute("aria-expanded", "false"); }
    if (discBar) discBar.hidden = true;
    if (origDet) origDet.open = false;
    var sendBtn = $("#cm-send-btn");
    var cancelBtn = $("#cm-cancel-btn");
    var closeBtn = $("#cm-close-btn");
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = "Send Reply"; }
    if (cancelBtn) cancelBtn.disabled = false;
    if (closeBtn) closeBtn.disabled = false;
    if (!skipFocusRestore && trigger && typeof trigger.focus === "function" && document.body.contains(trigger)) {
      trigger.focus();
    }
  }

  function requestCloseComposerModal() {
    if (composerState.inFlight) return;
    if (hasUnsavedComposerChanges()) {
      var discBar = $("#cm-discard-bar");
      if (discBar) {
        discBar.hidden = false;
        var keepBtn = $("#cm-keep-btn");
        if (keepBtn) keepBtn.focus();
      }
      return;
    }
    forceCloseComposerModal(false);
  }

  function openComposerModal(messageObj, triggerBtn) {
    var modal = $("#adm-composer-modal");
    if (!modal) return;
    composerState.message = messageObj;
    composerState.triggerEl = triggerBtn || document.activeElement;
    composerState.inFlight = false;
    composerState.clientRequestId = generateClientRequestId();
    var defaultSubj = "Re: Hackwarts \u2014 " + (messageObj.topic || "General Inquiry");
    composerState.initialSubject = defaultSubj;

    $("#cm-sender-name").textContent = messageObj.sender_name || "Participant";
    $("#cm-recipient-email").textContent = messageObj.sender_email || "";
    $("#cm-topic").textContent = messageObj.topic || "General Inquiry";
    $("#cm-received-at").textContent = formatIstTimestamp(messageObj.created_at);
    $("#cm-orig-message").textContent = messageObj.message_body || "";
    $("#cm-orig-details").open = false;
    $("#cm-subject").value = defaultSubj;
    $("#cm-body").value = "";
    $("#cm-preview-box").hidden = true;
    $("#cm-preview-toggle").textContent = "Show Email Preview";
    $("#cm-preview-toggle").setAttribute("aria-expanded", "false");
    $("#cm-discard-bar").hidden = true;
    setComposerError(null);
    updateComposerPreviewAndCount();

    var sendBtn = $("#cm-send-btn");
    var cancelBtn = $("#cm-cancel-btn");
    var closeBtn = $("#cm-close-btn");
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = "Send Reply"; }
    if (cancelBtn) cancelBtn.disabled = false;
    if (closeBtn) closeBtn.disabled = false;

    modal.hidden = false;
    $("#cm-body").focus();
  }

  function makeReplyDeliveryBadge(entry) {
    var badge = document.createElement("span");
    if (entry.reply_method === "external_confirmation") {
      badge.className = "adm-deliv-badge adm-deliv-ext";
      badge.textContent = "\u2713 EXTERNAL REPLY CONFIRMED";
      return badge;
    }
    var st = entry.job_status || "pending";
    if (st === "delivered") {
      badge.className = "adm-deliv-badge adm-deliv-delivered";
      badge.textContent = "\u2713 DELIVERED";
    } else if (st === "sent") {
      if (entry.provider === "mock" || entry.simulated) {
        badge.className = "adm-deliv-badge adm-deliv-sim";
        badge.textContent = "\u25c8 SIMULATED (Mock Mode \u2014 No Real Email)";
      } else {
        badge.className = "adm-deliv-badge adm-deliv-sent";
        badge.textContent = "\u2709 SENT (Awaiting Delivery)";
      }
    } else if (st === "processing") {
      badge.className = "adm-deliv-badge adm-deliv-queued";
      badge.textContent = "\u2699 PROCESSING";
    } else if (st === "failed" || st === "dead_letter") {
      badge.className = "adm-deliv-badge adm-deliv-failed";
      badge.textContent = (st === "dead_letter" ? "\u2715 DEAD LETTER" : "\u26a0 FAILED") +
        (entry.attempts ? " (" + entry.attempts + "/" + (entry.max_attempts || 5) + ")" : "");
    } else {
      badge.className = "adm-deliv-badge adm-deliv-queued";
      badge.textContent = "\u23f3 QUEUED (Pending Worker)";
    }
    return badge;
  }

  function buildReplyHistorySection(m) {
    var items = Array.isArray(m.replies) ? m.replies.slice() : [];
    if (items.length === 0 && m.reply_note) {
      items.push({
        reply_method: "external_confirmation",
        subject: null,
        body: m.reply_note,
        created_at: m.replied_at || m.created_at,
        admin_name: m.replied_by_name || null,
        admin_email: m.replied_by_email || null,
        _legacyTimestampFallback: !m.replied_at
      });
    }
    if (items.length === 0) return null;

    var details = document.createElement("details");
    details.className = "adm-owl-history";
    var summary = document.createElement("summary");
    summary.textContent = "Reply History (" + items.length + ")";
    details.appendChild(summary);

    var list = document.createElement("div");
    list.className = "adm-owl-history-list";

    items.forEach(function (entry) {
      var box = document.createElement("div");
      box.className = "adm-owl-reply-item";

      var top = document.createElement("div");
      top.className = "adm-owl-reply-top";
      var methodEl = document.createElement("span");
      methodEl.className = "adm-owl-method";
      methodEl.textContent =
        entry.reply_method === "external_confirmation"
          ? "External Reply Confirmation"
          : (entry.simulated || entry.provider === "mock"
            ? "Direct Dashboard Reply (Simulated)"
            : "Direct Dashboard Reply");
      top.append(methodEl, makeReplyDeliveryBadge(entry));
      box.appendChild(top);

      if (entry.subject) {
        var subjEl = document.createElement("div");
        subjEl.className = "adm-owl-reply-subj";
        subjEl.textContent = "Subject: " + entry.subject;
        box.appendChild(subjEl);
      }

      var bodyEl = document.createElement("p");
      bodyEl.className = "adm-owl-body";
      bodyEl.textContent = entry.body || "";
      box.appendChild(bodyEl);

      var meta = document.createElement("div");
      meta.className = "adm-muted";
      var adminLabel = entry.admin_name
        ? (entry.admin_email ? entry.admin_name + " (" + entry.admin_email + ")" : entry.admin_name)
        : (entry.admin_email || "Recorded organizer");
      var whenLabel = entry._legacyTimestampFallback
        ? "Recorded prior to timestamp tracking"
        : formatIstTimestamp(entry.created_at);
      var metaParts = ["By: " + adminLabel, "Recorded: " + whenLabel];
      if (entry.sent_at) metaParts.push("Processed: " + formatIstTimestamp(entry.sent_at));
      if (entry.delivered_at) metaParts.push("Delivered: " + formatIstTimestamp(entry.delivered_at));
      meta.textContent = metaParts.join(" \u2022 ");
      box.appendChild(meta);

      if (entry.last_error) {
        var errBox = document.createElement("div");
        errBox.className = "adm-owl-reply-err";
        errBox.textContent = "Delivery Error: " + entry.last_error;
        box.appendChild(errBox);
      }

      if (entry.email_job_id && (entry.job_status === "failed" || entry.job_status === "dead_letter")) {
        var retryRow = document.createElement("div");
        retryRow.className = "adm-btn-row";
        retryRow.style.marginTop = "2px";
        var retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "adm-btn adm-btn-ghost adm-btn-xs";
        retryBtn.textContent = "Retry Email Job";
        retryBtn.addEventListener("click", async function () {
          if (retryBtn.disabled) return;
          retryBtn.disabled = true;
          try {
            await api("/api/admin/email-jobs/" + encodeURIComponent(entry.email_job_id) + "/retry", { method: "POST" });
            showBanner("Reply email job queued for retry.");
            await loadContacts();
          } catch (err) {
            handleApiError(err);
            retryBtn.disabled = false;
          }
        });
        retryRow.appendChild(retryBtn);
        box.appendChild(retryRow);
      }

      list.appendChild(box);
    });

    details.appendChild(list);
    return details;
  }

  function makeStatusBadge(status) {
    var span = document.createElement("span");
    if (status === "replied") {
      span.className = "adm-owl-badge adm-owl-badge-replied";
      span.textContent = "✓ REPLIED";
    } else if (status === "archived") {
      span.className = "adm-owl-badge adm-owl-badge-archived";
      span.textContent = "▣ ARCHIVED";
    } else {
      span.className = "adm-owl-badge adm-owl-badge-new";
      span.textContent = "★ NEW";
    }
    return span;
  }

  function appendMetaItem(container, labelText, valueText) {
    var div = document.createElement("div");
    var lbl = document.createElement("span");
    lbl.className = "adm-meta-label";
    lbl.textContent = labelText + ": ";
    var val = document.createElement("span");
    val.textContent = valueText;
    div.append(lbl, val);
    container.appendChild(div);
  }

  async function loadContacts() {
    try {
      var stEl = $("#f-contact-status");
      var qEl = $("#f-contact-q");
      var clearBtn = $("#btn-contact-clear");
      var st = stEl ? stEl.value : "";
      var q = qEl ? qEl.value.trim() : "";
      if (clearBtn) clearBtn.hidden = !q;
      saveOwlFilters();

      var params = new URLSearchParams();
      if (st) params.set("status", st);
      if (q) params.set("q", q);
      var qs = params.toString() ? "?" + params.toString() : "";
      var data = await api("/api/admin/contact-messages" + qs);

      var counts = data.counts || {};
      var msgs = data.messages || [];
      if (!data.counts) {
        counts = {
          total: msgs.length,
          newMessages: msgs.filter(function (x) { return x.status === "received"; }).length,
          replied: msgs.filter(function (x) { return x.status === "replied"; }).length,
          archived: msgs.filter(function (x) { return x.status === "archived"; }).length
        };
      }
      $("#cnt-contact-total").textContent = String(counts.total || 0);
      $("#cnt-contact-new").textContent = String(counts.newMessages || 0);
      $("#cnt-contact-replied").textContent = String(counts.replied || 0);
      $("#cnt-contact-archived").textContent = String(counts.archived || 0);

      var metaEl = $("#adm-contact-meta");
      if (metaEl) {
        metaEl.textContent = (st || q)
          ? ("Showing " + msgs.length + " matching " + (msgs.length === 1 ? "inquiry" : "inquiries"))
          : ("Showing all " + msgs.length + (msgs.length === 1 ? " inquiry" : " inquiries"));
      }

      var box = $("#adm-contact-list");
      box.replaceChildren();
      if (msgs.length === 0) {
        var empty = document.createElement("div");
        empty.className = "adm-owl-empty";
        var empTitle = document.createElement("strong");
        var empDesc = document.createElement("p");
        empDesc.style.margin = "0";
        if (st || q) {
          empTitle.textContent = "No matching inquiries found";
          empDesc.textContent = "Try clearing your search term or switching the status filter.";
        } else {
          empTitle.textContent = "No Owl Post inquiries yet";
          empDesc.textContent = "Incoming questions from the public About & Contact form will appear here.";
        }
        empty.append(empTitle, empDesc);
        box.appendChild(empty);
        return;
      }

      msgs.forEach(function (m) {
        var card = document.createElement("article");
        card.className = "adm-owl-card";

        var top = document.createElement("div");
        top.className = "adm-owl-card-top";
        var senderWrap = document.createElement("div");
        senderWrap.className = "adm-owl-sender-wrap";
        var senderEl = document.createElement("div");
        senderEl.className = "adm-owl-sender";
        senderEl.textContent = m.sender_name || "Unknown Sender";
        var emailEl = document.createElement("div");
        emailEl.className = "adm-owl-email";
        emailEl.textContent = m.sender_email || "";
        senderWrap.append(senderEl, emailEl);

        var badges = document.createElement("div");
        badges.className = "adm-owl-badges";
        var topicEl = document.createElement("span");
        topicEl.className = "adm-owl-topic";
        topicEl.textContent = m.topic || "General Inquiry";
        badges.append(topicEl, makeStatusBadge(m.status));
        top.append(senderWrap, badges);

        var body = document.createElement("p");
        body.className = "adm-owl-body";
        body.textContent = m.message_body || "";

        var metaGrid = document.createElement("div");
        metaGrid.className = "adm-owl-meta-grid";
        appendMetaItem(metaGrid, "Received", formatIstTimestamp(m.created_at));
        if (m.status === "replied" || m.replied_at || m.replied_by_name || m.replied_by_email) {
          appendMetaItem(metaGrid, "Replied", m.replied_at ? formatIstTimestamp(m.replied_at) : "Recorded prior to timestamp tracking");
          var repAdminLabel = m.replied_by_name
            ? (m.replied_by_email ? m.replied_by_name + " (" + m.replied_by_email + ")" : m.replied_by_name)
            : (m.replied_by_email || "Recorded prior to organizer attribution");
          appendMetaItem(metaGrid, "Replied By", repAdminLabel);
        }
        if (m.status === "archived" || m.archived_at) {
          appendMetaItem(metaGrid, "Archived", m.archived_at ? formatIstTimestamp(m.archived_at) : "Recorded prior to timestamp tracking");
          if (m.archived_by_name || m.archived_by_email) {
            var arcAdminLabel = m.archived_by_name
              ? (m.archived_by_email ? m.archived_by_name + " (" + m.archived_by_email + ")" : m.archived_by_name)
              : m.archived_by_email;
            appendMetaItem(metaGrid, "Archived By", arcAdminLabel);
          }
        }

        card.append(top, body, metaGrid);

        if (m.reply_note) {
          var noteBox = document.createElement("div");
          noteBox.className = "adm-owl-note-box";
          noteBox.textContent = "Reply Confirmation Note: " + m.reply_note;
          card.appendChild(noteBox);
        }

        var historySection = buildReplyHistorySection(m);
        if (historySection) {
          card.appendChild(historySection);
        }

        var row = document.createElement("div");
        row.className = "adm-btn-row";
        if (m.status !== "archived") {
          var directBtn = document.createElement("button");
          directBtn.type = "button";
          directBtn.className = "adm-btn adm-btn-gold adm-owl-direct-reply";
          directBtn.textContent = "Reply";
          directBtn.addEventListener("click", function () {
            openComposerModal(m, directBtn);
          });
          row.appendChild(directBtn);
        }
        if (m.status !== "replied") {
          var repBtn = document.createElement("button");
          repBtn.type = "button";
          repBtn.className = "adm-btn adm-btn-ghost adm-owl-ext-confirm";
          repBtn.textContent = "Confirm External Reply";
          repBtn.addEventListener("click", function () {
            openReplyModal(m, repBtn);
          });
          row.appendChild(repBtn);
        }
        if (m.status !== "archived") {
          var arcBtn = document.createElement("button");
          arcBtn.type = "button";
          arcBtn.className = "adm-btn adm-btn-ghost";
          arcBtn.textContent = "Archive";
          arcBtn.addEventListener("click", async function () {
            if (arcBtn.disabled) return;
            arcBtn.disabled = true;
            try {
              await api("/api/admin/contact-messages/" + encodeURIComponent(m.id), {
                method: "PATCH",
                body: { status: "archived" }
              });
              showBanner("Message archived.");
              await loadContacts();
            } catch (err) {
              handleApiError(err);
              arcBtn.disabled = false;
            }
          });
          row.appendChild(arcBtn);
        }
        if (row.childNodes.length > 0) {
          card.appendChild(row);
        }
        box.appendChild(card);
      });
    } catch (err) {
      handleApiError(err);
    }
  }

  var emailQueueState = {
    page: 1,
    pageSize: 25,
    reqSeq: 0,
    debounceTimer: null
  };

  var EMAIL_JOB_TYPE_LABELS = {
    registration_confirmation: "Registration Confirmation",
    shortlisting_notification: "Shortlisting Notification",
    approval_notification: "Approval Notification",
    participant_pass: "Participant Entry Pass",
    finalist_pack: "Finalist Team Passes",
    rejection_notification: "Rejection Notification",
    cancellation_notification: "Cancellation Notification",
    withdrawal_confirmation: "Withdrawal Confirmation",
    inquiry_reply: "Owl Post Reply"
  };

  function formatEmailJobType(rawType) {
    if (!rawType) return "Email Notification";
    if (EMAIL_JOB_TYPE_LABELS[rawType]) return EMAIL_JOB_TYPE_LABELS[rawType];
    return String(rawType)
      .split(/[_\s-]+/)
      .filter(Boolean)
      .map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); })
      .join(" ");
  }

  function getEmailProcessingLabel(status, deliveryMode, provider) {
    if (deliveryMode === "mock") {
      if (status === "pending") return "Pending Simulation";
      if (status === "processing") return "Simulating";
      if (status === "sent" || status === "delivered") return "Simulated Successfully";
      if (status === "failed") return "Failed";
      if (status === "dead_letter") return "Dead Letter";
    } else if (["gmail","resend"].includes(deliveryMode)) {
      if (status === "sent") return "Sent — Provider Accepted";
      if (status === "delivered") return "Delivered";
    } else if (deliveryMode === "unknown") {
      if ((status === "sent" || status === "delivered") && provider === "mock") {
        return "Historical Mock Processing Completed";
      }
      if (status === "sent") return "Sent (Historical)";
      if (status === "delivered") return "Delivered (Historical)";
    }
    var baseLabels = {
      pending: "Pending",
      processing: "Processing",
      sent: "Sent",
      delivered: "Delivered",
      failed: "Failed",
      dead_letter: "Dead Letter"
    };
    return baseLabels[status] || String(status || "Pending");
  }

  function makeEmailStatusBadge(status, deliveryMode, provider) {
    var allowed = {
      pending: true,
      processing: true,
      sent: true,
      delivered: true,
      failed: true,
      dead_letter: true
    };
    var clean = allowed[status] ? status : "pending";
    var span = document.createElement("span");
    span.className = "adm-eq-badge adm-eq-st-" + clean;
    span.textContent = getEmailProcessingLabel(status, deliveryMode, provider);
    return span;
  }

  function makeDeliveryModeBadge(deliveryMode) {
    var span = document.createElement("span");
    if (deliveryMode === "mock") {
      span.className = "adm-eq-badge adm-eq-dm-mock";
      span.textContent = "Mock";
    } else if (["gmail","resend"].includes(deliveryMode)) {
      span.className = "adm-eq-badge adm-eq-dm-resend";
      span.textContent = deliveryMode==="gmail"?"Live / Gmail":"Live / Resend";
    } else {
      span.className = "adm-eq-badge adm-eq-dm-unknown";
      span.textContent = "Unknown / Historical";
    }
    return span;
  }

  function formatEmailProviderLabel(provider) {
    if (provider === "mock") return "Mock Simulator";
    if(provider==="gmail")return "Gmail";
    if (provider === "resend") return "Resend";
    return provider ? String(provider) : "Not recorded";
  }

  function renderEmailEnvironment(envInfo) {
    var modePill = $("#adm-eq-mode-pill");
    var modeTitle = $("#adm-eq-mode-title");
    var modeDesc = $("#adm-eq-mode-desc");
    var workerPill = $("#adm-eq-worker-pill");
    var workerNote = $("#adm-eq-worker-note");
    if (!modePill || !workerPill) return;

    var emailMode = envInfo && envInfo.emailMode;
    if (["gmail","resend"].includes(emailMode)) {
      modePill.className = "adm-eq-env-pill adm-eq-env-live";
      modePill.textContent = "LIVE MODE";
      modeTitle.textContent = "Real email delivery is enabled.";
      modeDesc.textContent = "New email jobs are tagged for authorized live delivery; historical mock jobs remain isolated.";
    } else if (emailMode === "mock") {
      modePill.className = "adm-eq-env-pill adm-eq-env-mock";
      modePill.textContent = "MOCK MODE";
      modeTitle.textContent = "Email delivery is simulated.";
      modeDesc.textContent = "No external emails are being dispatched.";
    } else {
      modePill.className = "adm-eq-env-pill adm-eq-env-unknown";
      modePill.textContent = "MODE UNAVAILABLE";
      modeTitle.textContent = "Delivery environment could not be verified.";
      modeDesc.textContent = "Server configuration did not report an active delivery mode.";
    }

    var workerEnabled = envInfo ? envInfo.workerEnabled : null;
    if (workerEnabled === true) {
      workerPill.className = "adm-eq-worker-pill adm-eq-worker-on";
      workerPill.textContent = "Worker Enabled";
      workerNote.textContent = "Background queue polling is configured as enabled.";
    } else if (workerEnabled === false) {
      workerPill.className = "adm-eq-worker-pill adm-eq-worker-off";
      workerPill.textContent = "Worker Disabled";
      workerNote.textContent = "Automatic email processing is currently disabled.";
    } else {
      workerPill.className = "adm-eq-worker-pill adm-eq-worker-unknown";
      workerPill.textContent = "Status Unavailable";
      workerNote.textContent = "Worker configuration status could not be confirmed.";
    }
  }

  function appendEmailTimeRow(container, label, valueText) {
    var row = document.createElement("div");
    row.className = "adm-eq-time-row";
    var lbl = document.createElement("span");
    lbl.className = "adm-eq-time-lbl";
    lbl.textContent = label + ":";
    var val = document.createElement("span");
    val.textContent = valueText;
    row.append(lbl, val);
    container.appendChild(row);
  }

  function syncEmailSummaryActiveCard(activeStatus) {
    var cards = document.querySelectorAll("#adm-eq-summary [data-eq-status]");
    cards.forEach(function (btn) {
      var isMatch = (btn.getAttribute("data-eq-status") || "") === (activeStatus || "");
      btn.classList.toggle("is-active", isMatch);
      btn.setAttribute("aria-pressed", isMatch ? "true" : "false");
    });
  }

  function setEmailQueueState(message, opts) {
    var box = $("#adm-eq-state");
    if (!box) return;
    box.replaceChildren();
    if (!message) {
      box.hidden = true;
      box.classList.remove("is-error");
      return;
    }
    box.hidden = false;
    box.classList.toggle("is-error", Boolean(opts && opts.isError));
    var msgSpan = document.createElement("span");
    msgSpan.textContent = message;
    box.appendChild(msgSpan);
    if (opts && opts.showRetry) {
      var retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "adm-btn adm-btn-ghost";
      retryBtn.textContent = "Retry Refresh";
      retryBtn.addEventListener("click", function () { loadEmailJobs(); });
      box.appendChild(retryBtn);
    }
  }

  function getEmailFiltersState() {
    var qEl = $("#f-email-q");
    var stEl = $("#f-email-status");
    var typeEl = $("#f-email-type");
    var modeEl = $("#f-email-mode");
    var dateEl = $("#f-email-date");
    var fromEl = $("#f-email-date-from");
    var toEl = $("#f-email-date-to");
    var sizeEl = $("#f-email-page-size");

    var datePreset = dateEl ? dateEl.value : "all";
    var customWrap = $("#adm-eq-custom-dates");
    if (customWrap) customWrap.hidden = datePreset !== "custom";

    var pageSizeVal = sizeEl ? Number(sizeEl.value) : emailQueueState.pageSize;
    if (pageSizeVal === 25 || pageSizeVal === 50 || pageSizeVal === 100) {
      emailQueueState.pageSize = pageSizeVal;
    }

    return {
      q: qEl ? qEl.value.trim() : "",
      status: stEl ? stEl.value : "",
      jobType: typeEl ? typeEl.value : "",
      deliveryMode: modeEl ? modeEl.value : "",
      datePreset: datePreset || "all",
      dateFrom: datePreset === "custom" && fromEl ? fromEl.value : "",
      dateTo: datePreset === "custom" && toEl ? toEl.value : ""
    };
  }

  function hasActiveEmailFilters(f) {
    return Boolean(
      f.q || f.status || f.jobType || f.deliveryMode || (f.datePreset && f.datePreset !== "all") || f.dateFrom || f.dateTo
    );
  }

  async function loadEmailJobs() {
    var myReqSeq = ++emailQueueState.reqSeq;
    var f = getEmailFiltersState();
    var clearBtn = $("#btn-email-clear");
    if (clearBtn) clearBtn.hidden = !hasActiveEmailFilters(f);
    syncEmailSummaryActiveCard(f.status);

    if (f.datePreset === "custom" && f.dateFrom && f.dateTo && f.dateFrom > f.dateTo) {
      setEmailQueueState("Start date cannot be later than end date.", { isError: true });
      return;
    }

    setEmailQueueState("Loading email jobs...", { isError: false });

    try {
      var params = new URLSearchParams();
      if (f.status) params.set("status", f.status);
      if (f.jobType) params.set("jobType", f.jobType);
      if (f.deliveryMode) params.set("deliveryMode", f.deliveryMode);
      if (f.datePreset && f.datePreset !== "all") params.set("datePreset", f.datePreset);
      if (f.dateFrom) params.set("dateFrom", f.dateFrom);
      if (f.dateTo) params.set("dateTo", f.dateTo);
      if (f.q) params.set("q", f.q);
      params.set("page", String(emailQueueState.page));
      params.set("pageSize", String(emailQueueState.pageSize));

      var data = await api("/api/admin/email-jobs?" + params.toString());
      if (myReqSeq !== emailQueueState.reqSeq) return;

      emailQueueState.lastEnvironment = data.environment || null;
      renderEmailEnvironment(data.environment || null);

      var counts = data.counts || {};
      $("#cnt-eq-total").textContent = String(counts.total || 0);
      $("#cnt-eq-pending").textContent = String(counts.pending || 0);
      $("#cnt-eq-processing").textContent = String(counts.processing || 0);
      $("#cnt-eq-sent").textContent = String(counts.sent || 0);
      $("#cnt-eq-delivered").textContent = String(counts.delivered || 0);
      $("#cnt-eq-failed").textContent = String(counts.failed || 0);
      $("#cnt-eq-dead").textContent = String(counts.deadLetter || 0);
      $("#cnt-eq-simulated").textContent = String(counts.simulatedJobs || 0);
      if ($("#cnt-eq-mock-total")) $("#cnt-eq-mock-total").textContent = String(counts.mockModeJobs || 0);
      $("#cnt-eq-live").textContent = String(counts.liveProviderAccepted || 0);
      $("#cnt-eq-unknown").textContent = String(counts.unknownModeJobs || 0);

      var pag = data.pagination || { page: 1, pageSize: emailQueueState.pageSize, totalMatching: 0, totalPages: 1 };
      emailQueueState.page = pag.page || 1;

      var metaEl = $("#adm-email-meta");
      if (metaEl) {
        if (hasActiveEmailFilters(f)) {
          metaEl.textContent = "Showing " + pag.totalMatching + " matching of " + (counts.total || 0) + " total jobs";
        } else {
          metaEl.textContent = "Showing " + pag.totalMatching + " total email " + (pag.totalMatching === 1 ? "job" : "jobs");
        }
      }

      var prevBtn = $("#btn-email-prev");
      var nextBtn = $("#btn-email-next");
      var pageInfo = $("#adm-eq-page-info");
      if (prevBtn) prevBtn.disabled = pag.page <= 1;
      if (nextBtn) nextBtn.disabled = pag.page >= pag.totalPages || pag.totalMatching === 0;
      if (pageInfo) {
        pageInfo.textContent = "Page " + pag.page + " of " + pag.totalPages + " (" + pag.totalMatching + " matching)";
      }

      var jobs = data.jobs || [];
      var tbody = $("#adm-email-tbody");
      tbody.replaceChildren();

      if (jobs.length === 0) {
        var emptyMsg = "No email jobs found.";
        if (hasActiveEmailFilters(f)) {
          if (f.status === "pending" && !f.q && !f.jobType && !f.deliveryMode && f.datePreset === "all") {
            emptyMsg = "No pending emails.";
          } else if (f.status === "failed" && !f.q && !f.jobType && !f.deliveryMode && f.datePreset === "all") {
            emptyMsg = "No failed email jobs.";
          } else {
            emptyMsg = "No email jobs match your filters.";
          }
        }
        setEmailQueueState(emptyMsg, { isError: false });
        return;
      }

      setEmailQueueState(null);

      jobs.forEach(function (j) {
        var tr = document.createElement("tr");

        var tdType = document.createElement("td");
        tdType.className = "adm-eq-type";
        tdType.textContent = formatEmailJobType(j.job_type);
        tr.appendChild(tdType);

        var tdRecip = document.createElement("td");
        var recipWrap = document.createElement("div");
        recipWrap.className = "adm-eq-recipient";
        var emailSpan = document.createElement("span");
        emailSpan.className = "adm-eq-email";
        emailSpan.textContent = j.recipient_email || "Not recorded";
        if (j.recipient_email) emailSpan.title = j.recipient_email;
        recipWrap.appendChild(emailSpan);
        if (j.recipient_name) {
          var nameSpan = document.createElement("span");
          nameSpan.className = "adm-eq-name";
          nameSpan.textContent = j.recipient_name;
          recipWrap.appendChild(nameSpan);
        }
        tdRecip.appendChild(recipWrap);
        tr.appendChild(tdRecip);

        var tdRef = document.createElement("td");
        tdRef.className = "adm-eq-ref";
        tdRef.textContent = j.reference_code || (j.job_type === "inquiry_reply" ? "Direct Inquiry" : "—");
        tr.appendChild(tdRef);

        var tdStatus = document.createElement("td");
        tdStatus.appendChild(makeEmailStatusBadge(j.status, j.delivery_mode, j.provider));
        tr.appendChild(tdStatus);

        var tdAttempts = document.createElement("td");
        tdAttempts.className = "adm-eq-attempts";
        tdAttempts.textContent = String(j.attempts ?? 0) + " of " + String(j.max_attempts ?? 5);
        tr.appendChild(tdAttempts);

        var tdMode = document.createElement("td");
        tdMode.appendChild(makeDeliveryModeBadge(j.delivery_mode));
        tr.appendChild(tdMode);

        var tdProv = document.createElement("td");
        tdProv.className = "adm-eq-provider";
        tdProv.textContent = formatEmailProviderLabel(j.provider);
        tr.appendChild(tdProv);

        var tdTimes = document.createElement("td");
        var timesWrap = document.createElement("div");
        timesWrap.className = "adm-eq-times";
        appendEmailTimeRow(timesWrap, "Created", j.created_at ? formatIstTimestamp(j.created_at) : "Not recorded");

        if (j.status === "processing" && j.locked_at) {
          appendEmailTimeRow(timesWrap, "Attempted", formatIstTimestamp(j.locked_at));
        } else if (j.sent_at) {
          appendEmailTimeRow(timesWrap, "Last Attempted", formatIstTimestamp(j.sent_at));
        } else if ((j.attempts || 0) > 0 && j.updated_at) {
          appendEmailTimeRow(timesWrap, "Last Attempted", formatIstTimestamp(j.updated_at));
        } else {
          appendEmailTimeRow(timesWrap, "Last Attempted", "Not yet processed");
        }

        if (j.sent_at) {
          appendEmailTimeRow(timesWrap, "Sent", formatIstTimestamp(j.sent_at));
        }
        if (j.delivered_at) {
          appendEmailTimeRow(timesWrap, "Delivered", formatIstTimestamp(j.delivered_at));
        }
        if (j.status === "failed" || j.status === "dead_letter") {
          appendEmailTimeRow(timesWrap, "Failed", j.updated_at ? formatIstTimestamp(j.updated_at) : "Not recorded");
        }
        if (j.status === "failed" && (j.attempts || 0) < (j.max_attempts || 5)) {
          appendEmailTimeRow(timesWrap, "Next Retry", j.next_attempt_at ? formatIstTimestamp(j.next_attempt_at) : "Not available");
        }
        tdTimes.appendChild(timesWrap);
        tr.appendChild(tdTimes);

        var act = document.createElement("td");
        var actWrap = document.createElement("div");
        actWrap.className = "adm-eq-actions-cell";

        var viewBtn = document.createElement("button");
        viewBtn.type = "button";
        viewBtn.className = "adm-btn adm-btn-ghost";
        viewBtn.textContent = "View Details";
        viewBtn.addEventListener("click", function () {
          openEmailDetailModal(j.id, viewBtn);
        });
        actWrap.appendChild(viewBtn);

        var attemptsUsed = Number(j.attempts ?? 0);
        var maxAttemptsAllowed = Number(j.max_attempts ?? 5);
        if (
          (j.status === "failed" || j.status === "dead_letter") &&
          j.delivery_mode !== "unknown" && j.delivery_mode !== "gmail" && j.job_type !== "finalist_pack" &&
          attemptsUsed < maxAttemptsAllowed
        ) {
          var retryBtn = document.createElement("button");
          retryBtn.type = "button";
          retryBtn.className = "adm-btn adm-btn-gold";
          retryBtn.textContent = "Retry";
          retryBtn.addEventListener("click", function () {
            openRetryConfirmModal({ row: j }, retryBtn);
          });
          actWrap.appendChild(retryBtn);
        }
        act.appendChild(actWrap);
        tr.appendChild(act);
        tbody.appendChild(tr);
      });
    } catch (err) {
      if (myReqSeq !== emailQueueState.reqSeq) return;
      if (err && err.isStale) return;
      setEmailQueueState(
        (err && err.message) ? ("Unable to load email jobs: " + err.message) : "Unable to load email jobs. Please retry.",
        { isError: true, showRetry: true }
      );
      handleApiError(err);
    }
  }

  var eqDetailState = {
    jobId: null,
    detail: null,
    triggerEl: null,
    reqSeq: 0,
    previewTab: "html"
  };

  var eqRetryState = {
    jobId: null,
    triggerEl: null,
    inFlight: false
  };

  function formatModeLabel(mode) {
    if (mode === "mock") return "Mock";
    if(mode==="gmail")return "Live / Gmail";
    if (mode === "resend") return "Live / Resend";
    return "Unknown / Historical";
  }

  function setDetailPreviewMode(mode) {
    var detail = eqDetailState.detail;
    var preview = detail && detail.preview;
    var iframe = $("#eqd-prev-iframe");
    var pre = $("#eqd-prev-text");
    var tabHtml = $("#eqd-tab-html");
    var tabText = $("#eqd-tab-text");
    if (!iframe || !pre) return;

    eqDetailState.previewTab = mode;
    if (mode === "html" && preview && preview.isHtmlSupported && preview.html) {
      iframe.srcdoc = preview.html;
      iframe.hidden = false;
      pre.hidden = true;
      if (tabHtml) { tabHtml.className = "adm-btn adm-btn-gold"; tabHtml.setAttribute("aria-pressed", "true"); }
      if (tabText) { tabText.className = "adm-btn adm-btn-ghost"; tabText.setAttribute("aria-pressed", "false"); }
    } else {
      iframe.hidden = true;
      iframe.removeAttribute("srcdoc");
      pre.textContent = (preview && preview.text) ? preview.text : "Plain-text preview unavailable.";
      pre.hidden = !(preview && preview.available);
      if (tabHtml) { tabHtml.className = "adm-btn adm-btn-ghost"; tabHtml.setAttribute("aria-pressed", "false"); }
      if (tabText) { tabText.className = "adm-btn adm-btn-gold"; tabText.setAttribute("aria-pressed", "true"); }
    }
  }

  function closeExpandedPreviewModal() {
    var expModal = $("#adm-eq-expand-modal");
    if (!expModal || expModal.hidden) return;
    expModal.hidden = true;
    var expIframe = $("#eqe-prev-iframe");
    if (expIframe) expIframe.removeAttribute("srcdoc");
    var expandBtn = $("#eqd-expand-btn");
    if (expandBtn && !expandBtn.hidden && typeof expandBtn.focus === "function") {
      expandBtn.focus();
    }
  }

  function syncExpandedPreviewContent(mode) {
    var detail = eqDetailState.detail;
    var preview = detail && detail.preview;
    var expIframe = $("#eqe-prev-iframe");
    var expPre = $("#eqe-prev-text");
    var tabHtml = $("#eqe-tab-html");
    var tabText = $("#eqe-tab-text");
    if (!expIframe || !expPre) return;

    if (mode === "html" && preview && preview.isHtmlSupported && preview.html) {
      expIframe.srcdoc = preview.html;
      expIframe.hidden = false;
      expPre.hidden = true;
      if (tabHtml) { tabHtml.className = "adm-btn adm-btn-gold"; tabHtml.setAttribute("aria-pressed", "true"); }
      if (tabText) { tabText.className = "adm-btn adm-btn-ghost"; tabText.setAttribute("aria-pressed", "false"); }
    } else {
      expIframe.hidden = true;
      expIframe.removeAttribute("srcdoc");
      expPre.textContent = (preview && preview.text) ? preview.text : "Plain-text preview unavailable.";
      expPre.hidden = !(preview && preview.available);
      if (tabHtml) { tabHtml.className = "adm-btn adm-btn-ghost"; tabHtml.setAttribute("aria-pressed", "false"); }
      if (tabText) { tabText.className = "adm-btn adm-btn-gold"; tabText.setAttribute("aria-pressed", "true"); }
    }
  }

  function openExpandedPreviewModal() {
    var expModal = $("#adm-eq-expand-modal");
    var detail = eqDetailState.detail;
    var preview = detail && detail.preview;
    if (!expModal || !preview || !preview.available) return;

    $("#eqe-accuracy").textContent = preview.accuracyNote || "";
    var subjBar = $("#eqe-subject-bar");
    if (preview.subject) {
      $("#eqe-subject").textContent = preview.subject;
      subjBar.hidden = false;
    } else {
      subjBar.hidden = true;
    }
    var expTabs = $("#eqe-prev-tabs");
    if (expTabs) expTabs.hidden = !preview.isHtmlSupported;

    syncExpandedPreviewContent(eqDetailState.previewTab);
    expModal.hidden = false;
    $("#eqe-back-btn").focus();
  }

  function closeEmailDetailModal() {
    closeExpandedPreviewModal();
    var modal = $("#adm-eq-detail-modal");
    if (!modal || modal.hidden) return;
    var trigger = eqDetailState.triggerEl;
    modal.hidden = true;
    eqDetailState.jobId = null;
    eqDetailState.detail = null;
    eqDetailState.triggerEl = null;
    var iframe = $("#eqd-prev-iframe");
    if (iframe) iframe.removeAttribute("srcdoc");
    if (trigger && typeof trigger.focus === "function" && document.body.contains(trigger)) {
      trigger.focus();
    }
  }

  async function openEmailDetailModal(jobId, triggerBtn) {
    var modal = $("#adm-eq-detail-modal");
    if (!modal) return;
    var mySeq = ++eqDetailState.reqSeq;
    eqDetailState.jobId = jobId;
    eqDetailState.detail = null;
    eqDetailState.triggerEl = triggerBtn || document.activeElement;

    var stateBox = $("#eqd-state");
    var bodyBox = $("#eqd-body");
    var retryBtn = $("#eqd-retry-btn");
    if (bodyBox) bodyBox.hidden = true;
    if (retryBtn) retryBtn.hidden = true;
    if (stateBox) {
      stateBox.replaceChildren();
      stateBox.hidden = false;
      stateBox.classList.remove("is-error");
      var loadingSpan = document.createElement("span");
      loadingSpan.textContent = "Loading email job details...";
      stateBox.appendChild(loadingSpan);
    }

    modal.hidden = false;
    $("#eqd-close-btn").focus();

    try {
      var data = await api("/api/admin/email-jobs/" + encodeURIComponent(jobId));
      if (mySeq !== eqDetailState.reqSeq || modal.hidden) return;
      eqDetailState.detail = data;
      var j = data.job;

      $("#eqd-type").textContent = j.human_job_type || formatEmailJobType(j.job_type);
      $("#eqd-recipient-name").textContent = j.recipient_name || "Not recorded";
      $("#eqd-recipient-email").textContent = j.recipient_email || "Not recorded";
      $("#eqd-team-ref").textContent = j.reference_code ? (j.reference_code + (j.team_name ? " (" + j.team_name + ")" : "")) : (j.job_type === "inquiry_reply" ? "Direct Inquiry (No Team)" : "Not applicable");
      $("#eqd-subject").textContent = j.subject || "Not recorded";
      $("#eqd-job-id").textContent = j.id || "Not recorded";
      $("#eqd-inquiry-ref").textContent = j.contact_message_id || "Not applicable";

      $("#eqd-status").textContent = getEmailProcessingLabel(j.status, j.delivery_mode, j.provider);
      $("#eqd-delivery-mode").textContent = formatModeLabel(j.delivery_mode);
      $("#eqd-provider").textContent = formatEmailProviderLabel(j.provider);
      $("#eqd-attempts").textContent = String(j.attempts ?? 0) + " of " + String(j.max_attempts ?? 5);
      $("#eqd-max-attempts").textContent = String(j.max_attempts ?? 5);
      $("#eqd-remaining-attempts").textContent = (j.status === "sent" || j.status === "delivered") ? "Not applicable" : String(j.remaining_attempts ?? 0);
      $("#eqd-provider-id").textContent = j.provider_message_id || "Not recorded";

      $("#eqd-created-at").textContent = j.created_at ? formatIstTimestamp(j.created_at) : "Not recorded";
      if (j.status === "processing" && j.locked_at) {
        $("#eqd-attempted-at").textContent = formatIstTimestamp(j.locked_at);
      } else if (j.sent_at) {
        $("#eqd-attempted-at").textContent = formatIstTimestamp(j.sent_at);
      } else if (j.failed_at && (j.attempts || 0) > 0) {
        $("#eqd-attempted-at").textContent = formatIstTimestamp(j.failed_at);
      } else {
        $("#eqd-attempted-at").textContent = "Not yet processed";
      }
      $("#eqd-sent-at").textContent = j.sent_at ? formatIstTimestamp(j.sent_at) : "Not yet processed";
      $("#eqd-delivered-at").textContent = j.delivered_at ? formatIstTimestamp(j.delivered_at) : "Not recorded";
      $("#eqd-failed-at").textContent = j.failed_at ? formatIstTimestamp(j.failed_at) : "Not applicable";
      $("#eqd-next-retry-at").textContent = j.next_attempt_at ? formatIstTimestamp(j.next_attempt_at) : "Not scheduled";

      // Section D: Preview & Participant Pass Attachment
      var prev = data.preview || {};
      $("#eqd-prev-accuracy").textContent = prev.accuracyNote || "Preview unavailable.";
      var subjBar = $("#eqd-prev-subject-bar");
      if (prev.available && prev.subject) {
        $("#eqd-prev-subject").textContent = prev.subject;
        subjBar.hidden = false;
      } else {
        subjBar.hidden = true;
      }

      var prevTabs = $("#eqd-prev-tabs");
      var expandBtn = $("#eqd-expand-btn");
      if (expandBtn) expandBtn.hidden = !prev.available;
      if (prev.available && prev.isHtmlSupported) {
        prevTabs.hidden = false;
        setDetailPreviewMode("html");
      } else if (prev.available) {
        prevTabs.hidden = true;
        setDetailPreviewMode("text");
      } else {
        prevTabs.hidden = true;
        setDetailPreviewMode("text");
      }

      var attBox = $("#eqd-attachment");
      attBox.replaceChildren();
      if (data.attachment && data.attachment.applicable) {
        attBox.hidden = false;
        var attLeft = document.createElement("div");
        var attTitle = document.createElement("strong");
        attTitle.textContent = "Attachment: " + (data.attachment.label || "Hackwarts Entry Pass") + " (" + (data.attachment.format || "PDF") + ")";
        var attMeta = document.createElement("div");
        attMeta.className = "adm-muted";
        attMeta.textContent = data.attachment.downloadable
          ? ("Pass Code: " + (data.attachment.passCode || "Active"))
          : (data.attachment.unavailableReason || "Attachment unavailable.");
        attLeft.append(attTitle, attMeta);
        attBox.appendChild(attLeft);

        if (data.attachment.downloadable && data.attachment.downloadUrl) {
          var dlLink = document.createElement("a");
          dlLink.href = (apiBase || "") + data.attachment.downloadUrl;
          dlLink.target = "_blank";
          dlLink.rel = "noopener noreferrer";
          dlLink.className = "adm-btn adm-btn-gold";
          dlLink.textContent = "Open Pass PDF";
          attBox.appendChild(dlLink);
        }
      } else {
        attBox.hidden = true;
      }

      // Section E: Diagnostics, Eligibility & Timeline
      var diagBox = $("#eqd-diag-box");
      diagBox.replaceChildren();
      if (data.diagnostics) {
        diagBox.hidden = false;
        var diagTitle = document.createElement("strong");
        diagTitle.textContent = data.diagnostics.summary;
        diagBox.appendChild(diagTitle);
        if (data.diagnostics.sanitizedError) {
          var diagSub = document.createElement("div");
          diagSub.className = "adm-eq-mono";
          diagSub.style.marginTop = "4px";
          diagSub.textContent = "Recorded detail: " + data.diagnostics.sanitizedError;
          diagBox.appendChild(diagSub);
        }
      } else {
        diagBox.hidden = true;
      }

      var elig = data.retryEligibility || { eligible: false };
      $("#eqd-retry-note").textContent = elig.eligible
        ? "Manual retry is available for this job."
        : ("Manual retry unavailable: " + (elig.reason || "Not eligible."));

      if (retryBtn) {
        retryBtn.hidden = !elig.eligible;
      }

      var timelineEl = $("#eqd-timeline");
      timelineEl.replaceChildren();
      var events = (data.timeline && data.timeline.events) || [];
      if (events.length === 0) {
        var emptyEv = document.createElement("li");
        emptyEv.textContent = "No event milestones recorded.";
        timelineEl.appendChild(emptyEv);
      } else {
        events.forEach(function (ev) {
          var li = document.createElement("li");
          var head = document.createElement("strong");
          head.textContent = ev.label + " — " + formatIstTimestamp(ev.timestamp);
          li.appendChild(head);
          var detailLines = Array.isArray(ev.details) && ev.details.length > 0
            ? ev.details
            : (ev.detail ? [ev.detail] : []);
          detailLines.forEach(function (lineText) {
            var det = document.createElement("span");
            det.className = "adm-eq-timeline-sub";
            det.textContent = lineText;
            li.appendChild(det);
          });
          timelineEl.appendChild(li);
        });
      }

      var histNote = $("#eqd-history-note");
      if (data.timeline && data.timeline.historyNote) {
        histNote.textContent = data.timeline.historyNote;
        histNote.hidden = false;
      } else {
        histNote.hidden = true;
      }

      if (stateBox) stateBox.hidden = true;
      if (bodyBox) bodyBox.hidden = false;
    } catch (err) {
      if (mySeq !== eqDetailState.reqSeq) return;
      if (err && err.isStale) return;
      if (stateBox) {
        stateBox.replaceChildren();
        stateBox.hidden = false;
        stateBox.classList.add("is-error");
        var errSpan = document.createElement("span");
        errSpan.textContent = (err && err.message) ? err.message : "Failed to load email job details.";
        stateBox.appendChild(errSpan);
      }
    }
  }

  function closeRetryConfirmModal(skipFocus) {
    var modal = $("#adm-eq-retry-modal");
    if (!modal || modal.hidden || eqRetryState.inFlight) return;
    var trigger = eqRetryState.triggerEl;
    modal.hidden = true;
    eqRetryState.jobId = null;
    eqRetryState.triggerEl = null;
    eqRetryState.inFlight = false;
    var errBox = $("#eqr-error");
    if (errBox) { errBox.hidden = true; errBox.textContent = ""; }
    var confirmBtn = $("#eqr-confirm-btn");
    var cancelBtn = $("#eqr-cancel-btn");
    if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = "Confirm Retry"; }
    if (cancelBtn) cancelBtn.disabled = false;
    if (!skipFocus && trigger && typeof trigger.focus === "function" && document.body.contains(trigger)) {
      trigger.focus();
    }
  }

  async function openRetryConfirmModal(opts, triggerBtn) {
    var modal = $("#adm-eq-retry-modal");
    if (!modal) return;
    var row = opts && opts.row ? opts.row : null;
    var detail = opts && opts.detail ? opts.detail : null;
    var jobId = (detail && detail.job && detail.job.id) || (row && row.id);
    if (!jobId) return;

    eqRetryState.jobId = jobId;
    eqRetryState.triggerEl = triggerBtn || document.activeElement;
    eqRetryState.inFlight = false;

    var errBox = $("#eqr-error");
    if (errBox) { errBox.hidden = true; errBox.textContent = ""; }
    var confirmBtn = $("#eqr-confirm-btn");
    var cancelBtn = $("#eqr-cancel-btn");
    if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = "Confirm Retry"; }
    if (cancelBtn) cancelBtn.disabled = false;

    if (!detail) {
      try {
        detail = await api("/api/admin/email-jobs/" + encodeURIComponent(jobId));
      } catch (err) {
        if (err && err.isStale) return;
        handleApiError(err);
        return;
      }
    }

    var j = detail.job;
    var env = detail.environment || emailQueueState.lastEnvironment || {};
    var diag = detail.diagnostics;

    $("#eqr-recipient-name").textContent = j.recipient_name || "Not recorded";
    $("#eqr-recipient-email").textContent = j.recipient_email || "Not recorded";
    $("#eqr-type").textContent = j.human_job_type || formatEmailJobType(j.job_type);
    $("#eqr-status").textContent = getEmailProcessingLabel(j.status, j.delivery_mode, j.provider);
    $("#eqr-attempts").textContent = String(j.attempts ?? 0) + " of " + String(j.max_attempts ?? 5);
    $("#eqr-reason").textContent = (diag && (diag.summary || diag.sanitizedError)) || "Not recorded";
    $("#eqr-job-mode").textContent = formatModeLabel(j.delivery_mode);
    $("#eqr-app-mode").textContent = env.emailMode ? formatModeLabel(env.emailMode) : "Unavailable";

    var warnBox = $("#eqr-warning");
    warnBox.classList.toggle("is-live", ["gmail","resend"].includes(j.delivery_mode));
    var warnings = [];
    if (j.delivery_mode === "mock") {
      warnings.push("This retry will be simulated. No real email will be sent.");
    } else if (["gmail","resend"].includes(j.delivery_mode)) {
      warnings.push("Warning: This job uses live delivery mode and may dispatch a real email when processed.");
    } else {
      warnings.push("Unknown historical delivery mode: retry is blocked.");
    }
    if (env.workerEnabled === false) {
      warnings.push("Automatic email processing is currently disabled, so an eligible retry will be queued for later processing.");
    }
    warnBox.textContent = warnings.join(" ");

    if (confirmBtn) {
      confirmBtn.disabled = !(detail.retryEligibility && detail.retryEligibility.eligible);
    }

    modal.hidden = false;
    (cancelBtn || confirmBtn).focus();
  }

  async function loadSettings() {
    try {
      var data = await api("/api/admin/event-settings");
      var s = data.settings;
      if (s) {
        $("#st-reg-open").checked = Boolean(s.reg_open);
        $("#st-min-team").value = s.min_team_size;
        $("#st-max-team").value = s.max_team_size;
        $("#st-venue").value = s.venue;
      }
      var tBox = $("#adm-tracks-admin");
      tBox.replaceChildren();
      (data.tracks || []).forEach(function (tr) {
        var card = document.createElement("div");
        card.className = "adm-list-item";
        var lbl = document.createElement("strong");
        lbl.textContent = tr.name + " (" + tr.slug + ")";
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "adm-btn adm-btn-ghost";
        btn.style.marginLeft = "10px";
        btn.textContent = tr.is_active ? "Disable" : "Enable";
        btn.addEventListener("click", async function () {
          await api("/api/admin/tracks/" + encodeURIComponent(tr.id), {
            method: "PATCH",
            body: { isActive: !tr.is_active }
          });
          loadSettings();
        });
        card.append(lbl, btn);
        tBox.appendChild(card);
      });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function loadOrganizers() {
    try {
      var data = await api("/api/admin/organizers");
      var list = data.organizers || [];
      var activeCount = list.filter(function (o) { return o.is_active && o.role === "super_admin"; }).length;
      var box = $("#adm-organizers-list");
      box.replaceChildren();
      list.forEach(function (o) {
        var card = document.createElement("div");
        card.className = "adm-list-item";
        var summary = document.createElement("div");
        var roleLabel = o.role === "super_admin" ? "Super Admin" : o.role;
        summary.textContent = o.display_name + " <" + o.email + "> — " + roleLabel + (o.is_active ? " (Active)" : " (Disabled)");
        card.appendChild(summary);

        var isSelf = Boolean(state.admin && o.id === state.admin.id);
        var isLastActive = Boolean(o.is_active && o.role === "super_admin" && activeCount <= 1);
        var row = document.createElement("div");
        row.className = "adm-btn-row";
        row.style.marginTop = "6px";

        var toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "adm-btn adm-btn-ghost";
        toggleBtn.textContent = o.is_active ? "Disable" : "Activate";
        if (o.is_active && (isSelf || isLastActive)) {
          toggleBtn.disabled = true;
          toggleBtn.title = isSelf
            ? "Cannot disable your own active Super Admin account"
            : "Cannot deactivate the last active Super Admin account";
        }
        toggleBtn.addEventListener("click", async function () {
          if (o.is_active && !window.confirm("Disable Super Admin access for " + o.email + "?")) return;
          try {
            await api("/api/admin/organizers/" + encodeURIComponent(o.id), {
              method: "PATCH",
              body: { isActive: !o.is_active }
            });
            showBanner(o.is_active ? "Super Admin disabled." : "Super Admin activated.");
            loadOrganizers();
          } catch (err) {
            handleApiError(err);
          }
        });
        row.appendChild(toggleBtn);
        card.appendChild(row);
        box.appendChild(card);
      });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function loadAuditLogs() {
    try {
      var data = await api("/api/admin/audit-logs?limit=100");
      var tbody = $("#adm-audit-tbody");
      tbody.replaceChildren();
      (data.logs || []).forEach(function (l) {
        var tr = document.createElement("tr");
        appendCell(tr, new Date(l.created_at).toLocaleString());
        appendCell(tr, l.actor_name || l.actor_email || "System");
        appendCell(tr, l.action);
        appendCell(tr, l.target_type + ":" + l.target_id);
        appendCell(tr, JSON.stringify(l.summary || {}));
        tbody.appendChild(tr);
      });
    } catch (err) {
      handleApiError(err);
    }
  }

  const gate=id=>document.getElementById("gate-"+id);
  let gateTimer, scanTimer, generation=0, verified="", roster=[];
  const feed=gate("feed"), canvas=document.createElement("canvas"), ctx=canvas.getContext("2d",{willReadFrequently:true});
  const arrival=r=>r.arrived_at?new Date(r.arrived_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):"Awaiting arrival";
  function stopScan(){
    generation++;
    clearTimeout(scanTimer);
    if(feed.srcObject) feed.srcObject.getTracks().forEach(t=>t.stop());
    feed.srcObject=null;
    feed.hidden=true;
    gate("camera").textContent="Scan QR";
    gate("confirm").hidden=true;
    verified="";
  }
  function closeGate(){
    clearInterval(gateTimer);
    stopScan();
    roster=[];
    for(const id of ["list","result","count"])gate(id).replaceChildren();
    gate("code").value=gate("filter").value="";
  }
  function drawRoster(){
    const query=gate("filter").value.trim().toLowerCase(), teams=new Map();
    for(const r of roster){
      const c=teams.get(r.reference_code)||[0,0];
      c[1]++;
      if(r.arrived_at)c[0]++;
      teams.set(r.reference_code,c);
    }
    gate("count").textContent=roster.filter(r=>r.arrived_at).length+" / "+roster.length+" people present · "+Array.from(teams.values()).filter(c=>c[0]===c[1]).length+" / "+teams.size+" complete teams";
    const list=gate("list");
    list.replaceChildren();
    for(const r of roster){
      if(![r.team_name,r.full_name,r.reference_code].join(" ").toLowerCase().includes(query))continue;
      const row=list.insertRow();
      for(const value of [r.team_name+" · "+r.reference_code+" ("+teams.get(r.reference_code).join("/")+")",r.full_name+(r.is_leader?" · Leader":""),r.track,arrival(r)])row.insertCell().textContent=value;
    }
  }
  async function loadAttendance(){
    try{
      const response=await api("/api/admin/attendance");
      if(document.getElementById("tab-attendance").hidden)return;
      roster=response.data;
      drawRoster();
    }catch(e){if(state.admin)gate("count").textContent="Refresh failed. "+e.message;}
  }
  async function checkGatePass(code,confirm,token){
    // A lost confirmation response may still mean a recorded arrival.
    const delays=confirm?[0]:[0,2000,5000,10000];
    for(const delay of delays){
      if(delay){
        gate("result").textContent="Server unavailable. Retrying pass verification…";
        await new Promise(resolve=>setTimeout(resolve,delay));
      }
      if(generation!==token)return;
      try{
        return (await api("/api/admin/attendance/"+(confirm?"check-in":"verify"),{method:"POST",body:{code}})).data;
      }catch(e){
        if(generation!==token)return;
        if(e.name!=="TypeError" && ![502,503,504].includes(e.status))throw e;
      }
    }
    throw new Error(confirm
      ?"Entry status unknown. Verify this pass again before admitting or confirming."
      :"Server unavailable. Wait a minute and verify again. Eligibility has not been checked.");
  }
  async function verifyEntry(confirm){
    const code=confirm?verified:gate("code").value.trim();
    stopScan();
    const token=generation;
    gate("result").textContent="Checking…";
    try{
      const r=await checkGatePass(code,confirm,token);
      if(generation!==token)return;
      gate("result").textContent=[r.arrived_at?(confirm?"Entry confirmed":"Already checked in")+" · "+arrival(r):"Eligible · Check college ID",r.full_name,r.team_name,r.reference_code,r.track,r.arrived+"/"+r.total+" present"].join(" | ");
      if(!r.arrived_at){verified=code;gate("confirm").hidden=false;}
      if(confirm)loadAttendance();
    }catch(e){if(generation===token)gate("result").textContent=e.message;}
  }
  gate("form").onsubmit=e=>{e.preventDefault();verifyEntry(false);};
  gate("confirm").onclick=()=>{if(verified)verifyEntry(true);};
  gate("code").oninput=()=>{stopScan();gate("result").textContent="";};
  gate("camera").onclick=async()=>{
    const active=!feed.hidden;
    stopScan();
    gate("result").textContent="";
    if(active)return;
    const token=generation;
    gate("camera").textContent="Stop camera";
    feed.hidden=false;
    try{
      const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"}});
      if(generation!==token){stream.getTracks().forEach(t=>t.stop());return;}
      feed.srcObject=stream;
      await feed.play();
      function read(){
        if(token!==generation)return;
        if(feed.videoWidth){
          const w=canvas.width=Math.min(feed.videoWidth,960),h=canvas.height=Math.round(w*feed.videoHeight/feed.videoWidth);
          ctx.drawImage(feed,0,0,w,h);
          const qr=window.jsQR(ctx.getImageData(0,0,w,h).data,w,h);
          if(qr){gate("code").value=qr.data;verifyEntry(false);return;}
        }
        scanTimer=setTimeout(read,220);
      }
      read();
    }catch(e){if(token===generation){stopScan();gate("result").textContent="Camera unavailable. Use HTTPS and allow camera access, or type the pass identifier.";}}
  };
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stopScan();});
  gate("refresh").onclick=loadAttendance;
  gate("filter").oninput=drawRoster;
  gate("export").onclick=()=>{
    const rows=[["Team","Reference","Name","Leader","Track","Arrival IST"],...roster.map(r=>[r.team_name,r.reference_code,r.full_name,r.is_leader?"Yes":"No",r.track,arrival(r)])];
    const cell=v=>'"'+String(v).replace(/^\s*[=+@-]/,"'$&").replace(/"/g,'""')+'"';
    const a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob(["\uFEFF"+rows.map(row=>row.map(cell).join(",")).join("\r\n")],{type:"text/csv"}));
    a.download="hackwarts-attendance.csv";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
  };

  // Tab switching
  function activateTab(tab) {
    closeGate();
    var targetBtn = document.querySelector('.adm-tab[data-tab="' + tab + '"]');
    if (!targetBtn) return;
    $$(".adm-tab").forEach(function (b) { b.classList.toggle("is-active", b === targetBtn); });
    $$(".adm-panel-group").forEach(function (g) { g.hidden = g.id !== "tab-" + tab; });
    try { sessionStorage.setItem("hw_admin_active_tab", tab); } catch (e) {}
    if (tab === "overview") loadOverview();
    else if (tab === "teams") loadTeams();
    else if (tab === "contact") loadContacts();
    else if (tab === "emails") loadEmailJobs();
    else if (tab === "settings") loadSettings();
    else if (tab === "organizers") loadOrganizers();
    else if (tab === "attendance") {loadAttendance();gateTimer=setInterval(()=>{if(!document.hidden)loadAttendance();},30000);}
    else if (tab === "audit") loadAuditLogs();
  }

  $$(".adm-tab").forEach(function (btn) {
    btn.addEventListener("click", function () {
      clearBanner();
      activateTab(btn.getAttribute("data-tab"));
    });
  });

  // Auth form handlers
  $("#adm-login-form").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var errEl = $("#adm-login-error");
    errEl.hidden = true;
    errEl.textContent = "";
    try {
      var res = await api("/api/admin/auth/login", {
        method: "POST",
        body: {
          email: $("#adm-login-email").value.trim(),
          password: $("#adm-login-password").value
        }
      });
      state.authEpoch += 1;
      state.admin = res.admin;
      state.csrfToken = res.csrfToken;
      $("#adm-login-password").value = "";
      renderAuthState();
    } catch (err) {
      if (err && err.isStale) return;
      clearSessionAndShowLogin(err.message);
    }
  });

  $("#adm-logout-btn").addEventListener("click", async function () {
    var logoutBtn = $("#adm-logout-btn");
    if (logoutBtn) logoutBtn.disabled = true;
    try {
      await api("/api/admin/auth/logout", { method: "POST" });
      clearSessionAndShowLogin(null);
      try { localStorage.setItem("hw_admin_session_revoked", String(Date.now())); } catch (e) {}
    } catch (err) {
      if (err && err.isStale) return;
      if (err && err.status === 401) {
        clearSessionAndShowLogin("Session already ended. Please sign in again.");
        try { localStorage.setItem("hw_admin_session_revoked", String(Date.now())); } catch (e) {}
      } else {
        showBanner("Sign out failed: " + (err && err.message ? err.message : "Unable to revoke session") + ". Please retry.", true);
      }
    } finally {
      if (logoutBtn) logoutBtn.disabled = false;
    }
  });

  // Teams interactions
  $("#btn-team-refresh").addEventListener("click", function () { state.page = 1; loadTeams(); });
  $("#btn-prev-page").addEventListener("click", function () { if (state.page > 1) { state.page--; loadTeams(); } });
  $("#btn-next-page").addEventListener("click", function () { if (state.page < state.totalPages) { state.page++; loadTeams(); } });

  $("#btn-save-remarks").addEventListener("click", async function () {
    if (!state.selectedTeamId) return;
    try {
      await api("/api/admin/teams/" + encodeURIComponent(state.selectedTeamId) + "/remarks", {
        method: "PATCH",
        body: { remarks: $("#dt-remarks").value }
      });
      showBanner("Review remarks saved.");
    } catch (err) {
      handleApiError(err);
    }
  });

  $$("[data-status-action]").forEach(function (btn) {
    btn.addEventListener("click", async function () {
      if (!state.selectedTeamId) return;
      var target = btn.getAttribute("data-status-action");
      var needsConfirm = target === "approved" || target === "rejected" || target === "cancelled";
      if (needsConfirm && !window.confirm("Confirm changing this team's status to '" + target.toUpperCase() + "'? This invalidates all team passes. Inform the leader separately.")) {
        return;
      }
      var reason = $("#dt-remarks").value.trim();
      try {
        await api("/api/admin/teams/" + encodeURIComponent(state.selectedTeamId) + "/status", {
          method: "POST",
          body: { status: target, confirmed: true, reason: reason }
        });
        showBanner("Status updated to '" + target + "'.");
        await loadTeamDetail(state.selectedTeamId);
        loadTeams();
      } catch (err) {
        handleApiError(err);
      }
    });
  });

  var owlSearchTimer = null;
  $("#btn-contact-refresh").addEventListener("click", loadContacts);
  $("#f-contact-status").addEventListener("change", loadContacts);
  $("#f-contact-q").addEventListener("input", function () {
    var clearBtn = $("#btn-contact-clear");
    if (clearBtn) clearBtn.hidden = !$("#f-contact-q").value.trim();
    saveOwlFilters();
    clearTimeout(owlSearchTimer);
    owlSearchTimer = setTimeout(loadContacts, 220);
  });
  $("#f-contact-q").addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") {
      ev.preventDefault();
      clearTimeout(owlSearchTimer);
      loadContacts();
    }
  });
  $("#btn-contact-clear").addEventListener("click", function () {
    $("#f-contact-q").value = "";
    $("#btn-contact-clear").hidden = true;
    clearTimeout(owlSearchTimer);
    loadContacts();
    $("#f-contact-q").focus();
  });

  // Manual Reply Confirmation Modal interactions (keyboard, Escape, focus trap, submit guard)
  $("#rm-cancel-btn").addEventListener("click", function () { closeReplyModal(false); });
  $("#rm-close-btn").addEventListener("click", function () { closeReplyModal(false); });
  $("#adm-reply-modal").addEventListener("click", function (ev) {
    if (ev.target === $("#adm-reply-modal")) closeReplyModal(false);
  });
  document.addEventListener("keydown", function (ev) {
    var composerModal = $("#adm-composer-modal");
    if (composerModal && !composerModal.hidden) {
      if (ev.key === "Escape") {
        ev.preventDefault();
        requestCloseComposerModal();
        return;
      }
      if (ev.key === "Tab") {
        var cFocus = [].slice.call(
          composerModal.querySelectorAll('button:not([disabled]), textarea:not([disabled]), input:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')
        ).filter(function (el) { return !el.closest("[hidden]"); });
        if (cFocus.length > 0) {
          var cFirst = cFocus[0];
          var cLast = cFocus[cFocus.length - 1];
          if (ev.shiftKey && document.activeElement === cFirst) {
            ev.preventDefault();
            cLast.focus();
          } else if (!ev.shiftKey && document.activeElement === cLast) {
            ev.preventDefault();
            cFirst.focus();
          }
        }
      }
      return;
    }

    var modal = $("#adm-reply-modal");
    if (!modal || modal.hidden) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeReplyModal(false);
      return;
    }
    if (ev.key === "Tab") {
      var focusable = [].slice.call(
        modal.querySelectorAll('button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')
      );
      if (focusable.length === 0) return;
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
    }
  });

  // Direct Email Reply Composer handlers
  $("#cm-cancel-btn").addEventListener("click", requestCloseComposerModal);
  $("#cm-close-btn").addEventListener("click", requestCloseComposerModal);
  $("#adm-composer-modal").addEventListener("click", function (ev) {
    if (ev.target === $("#adm-composer-modal")) requestCloseComposerModal();
  });
  $("#cm-keep-btn").addEventListener("click", function () {
    $("#cm-discard-bar").hidden = true;
    $("#cm-body").focus();
  });
  $("#cm-discard-btn").addEventListener("click", function () {
    forceCloseComposerModal(false);
  });
  $("#cm-subject").addEventListener("input", updateComposerPreviewAndCount);
  $("#cm-body").addEventListener("input", updateComposerPreviewAndCount);
  $("#cm-preview-toggle").addEventListener("click", function () {
    var box = $("#cm-preview-box");
    var btn = $("#cm-preview-toggle");
    var show = box.hidden;
    box.hidden = !show;
    btn.textContent = show ? "Hide Email Preview" : "Show Email Preview";
    btn.setAttribute("aria-expanded", String(show));
    if (show) updateComposerPreviewAndCount();
  });

  $("#adm-composer-form").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    if (composerState.inFlight || !composerState.message) return;

    var subjEl = $("#cm-subject");
    var bodyEl = $("#cm-body");
    var subj = subjEl ? subjEl.value.trim() : "";
    var msgBody = bodyEl ? bodyEl.value.trim() : "";
    if (subj.length < 3 || subj.length > 180) {
      setComposerError("Email subject must be between 3 and 180 characters.");
      if (subjEl) subjEl.focus();
      return;
    }
    if (/[\r\n]/.test(subj)) {
      setComposerError("Email subject cannot contain line breaks.");
      if (subjEl) subjEl.focus();
      return;
    }
    if (msgBody.length < 5) {
      setComposerError("Please enter a reply message of at least 5 characters.");
      if (bodyEl) bodyEl.focus();
      return;
    }

    var targetMsgId = composerState.message.id;
    composerState.inFlight = true;
    setComposerError(null);
    $("#cm-discard-bar").hidden = true;
    var sendBtn = $("#cm-send-btn");
    var cancelBtn = $("#cm-cancel-btn");
    var closeBtn = $("#cm-close-btn");
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = "Queuing Reply..."; }
    if (cancelBtn) cancelBtn.disabled = true;
    if (closeBtn) closeBtn.disabled = true;

    try {
      var res = await api("/api/admin/contact-messages/" + encodeURIComponent(targetMsgId) + "/reply", {
        method: "POST",
        body: {
          subject: subj,
          message: msgBody,
          clientRequestId: composerState.clientRequestId
        }
      });
      composerState.inFlight = false;
      forceCloseComposerModal(false);
      var bannerText = res && res.simulatedMode
        ? "Reply queued for simulated mock delivery (EMAIL_MODE=mock; no real email sent). Inquiry status will update once processed."
        : "Reply queued for delivery. Inquiry status will update once sending completes.";
      showBanner(bannerText);
      await loadContacts();
    } catch (err) {
      composerState.inFlight = false;
      if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = "Send Reply"; }
      if (cancelBtn) cancelBtn.disabled = false;
      if (closeBtn) closeBtn.disabled = false;
      if (err && err.isStale) return;
      setComposerError((err && err.message) ? err.message : "Failed to queue direct reply. Please retry.");
    }
  });

  $("#adm-reply-form").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    if (replyModalState.inFlight || !replyModalState.message) return;
    var noteEl = $("#rm-reply-note");
    var note = noteEl ? noteEl.value.trim() : "";
    if (note.length < 3) {
      setReplyModalError("Please enter a confirmation note of at least 3 characters describing the external reply.");
      if (noteEl) noteEl.focus();
      return;
    }

    var targetId = replyModalState.message.id;
    replyModalState.inFlight = true;
    setReplyModalError(null);
    var confirmBtn = $("#rm-confirm-btn");
    var cancelBtn = $("#rm-cancel-btn");
    var closeBtn = $("#rm-close-btn");
    if (confirmBtn) { confirmBtn.disabled = true; confirmBtn.textContent = "Confirming..."; }
    if (cancelBtn) cancelBtn.disabled = true;
    if (closeBtn) closeBtn.disabled = true;

    try {
      await api("/api/admin/contact-messages/" + encodeURIComponent(targetId), {
        method: "PATCH",
        body: { status: "replied", replyRecorded: true, replyNote: note }
      });
      replyModalState.inFlight = false;
      closeReplyModal(false);
      showBanner("Inquiry marked as Replied and logged to audit trail.");
      await loadContacts();
    } catch (err) {
      replyModalState.inFlight = false;
      if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = "Confirm Reply"; }
      if (cancelBtn) cancelBtn.disabled = false;
      if (closeBtn) closeBtn.disabled = false;
      if (err && err.isStale) return;
      setReplyModalError((err && err.message) ? err.message : "Failed to save reply confirmation. Please retry.");
    }
  });

  function triggerEmailFilterChange() {
    emailQueueState.page = 1;
    loadEmailJobs();
  }

  $("#btn-email-refresh").addEventListener("click", loadEmailJobs);
  $("#f-email-status").addEventListener("change", triggerEmailFilterChange);
  $("#f-email-type").addEventListener("change", triggerEmailFilterChange);
  $("#f-email-mode").addEventListener("change", triggerEmailFilterChange);
  $("#f-email-date").addEventListener("change", triggerEmailFilterChange);
  $("#f-email-date-from").addEventListener("change", triggerEmailFilterChange);
  $("#f-email-date-to").addEventListener("change", triggerEmailFilterChange);
  $("#f-email-page-size").addEventListener("change", triggerEmailFilterChange);

  $("#f-email-q").addEventListener("input", function () {
    if (emailQueueState.debounceTimer) clearTimeout(emailQueueState.debounceTimer);
    emailQueueState.debounceTimer = setTimeout(function () {
      emailQueueState.page = 1;
      loadEmailJobs();
    }, 280);
  });

  $("#f-email-q").addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") {
      ev.preventDefault();
      if (emailQueueState.debounceTimer) clearTimeout(emailQueueState.debounceTimer);
      emailQueueState.page = 1;
      loadEmailJobs();
    }
  });

  $("#btn-email-clear").addEventListener("click", function () {
    if (emailQueueState.debounceTimer) clearTimeout(emailQueueState.debounceTimer);
    $("#f-email-q").value = "";
    $("#f-email-status").value = "";
    $("#f-email-type").value = "";
    $("#f-email-mode").value = "";
    $("#f-email-date").value = "all";
    $("#f-email-date-from").value = "";
    $("#f-email-date-to").value = "";
    emailQueueState.page = 1;
    loadEmailJobs();
  });

  document.querySelectorAll("#adm-eq-summary [data-eq-status]").forEach(function (cardBtn) {
    cardBtn.addEventListener("click", function () {
      var st = cardBtn.getAttribute("data-eq-status") || "";
      $("#f-email-status").value = st;
      emailQueueState.page = 1;
      loadEmailJobs();
    });
  });

  $("#btn-email-prev").addEventListener("click", function () {
    if (emailQueueState.page > 1) {
      emailQueueState.page -= 1;
      loadEmailJobs();
    }
  });

  $("#btn-email-next").addEventListener("click", function () {
    emailQueueState.page += 1;
    loadEmailJobs();
  });

  $("#eqd-close-btn").addEventListener("click", closeEmailDetailModal);
  $("#eqd-done-btn").addEventListener("click", closeEmailDetailModal);
  $("#adm-eq-detail-modal").addEventListener("click", function (ev) {
    if (ev.target === $("#adm-eq-detail-modal")) closeEmailDetailModal();
  });
  $("#eqd-tab-html").addEventListener("click", function () {
    setDetailPreviewMode("html");
    syncExpandedPreviewContent("html");
  });
  $("#eqd-tab-text").addEventListener("click", function () {
    setDetailPreviewMode("text");
    syncExpandedPreviewContent("text");
  });
  $("#eqd-expand-btn").addEventListener("click", openExpandedPreviewModal);
  $("#eqe-back-btn").addEventListener("click", closeExpandedPreviewModal);
  $("#eqe-close-btn").addEventListener("click", closeExpandedPreviewModal);
  $("#adm-eq-expand-modal").addEventListener("click", function (ev) {
    if (ev.target === $("#adm-eq-expand-modal")) closeExpandedPreviewModal();
  });
  $("#eqe-tab-html").addEventListener("click", function () {
    setDetailPreviewMode("html");
    syncExpandedPreviewContent("html");
  });
  $("#eqe-tab-text").addEventListener("click", function () {
    setDetailPreviewMode("text");
    syncExpandedPreviewContent("text");
  });
  $("#eqd-retry-btn").addEventListener("click", function () {
    if (eqDetailState.detail) {
      openRetryConfirmModal({ detail: eqDetailState.detail }, $("#eqd-retry-btn"));
    }
  });

  $("#eqr-close-btn").addEventListener("click", function () { closeRetryConfirmModal(false); });
  $("#eqr-cancel-btn").addEventListener("click", function () { closeRetryConfirmModal(false); });
  $("#adm-eq-retry-modal").addEventListener("click", function (ev) {
    if (ev.target === $("#adm-eq-retry-modal")) closeRetryConfirmModal(false);
  });

  $("#eqr-confirm-btn").addEventListener("click", async function () {
    if (eqRetryState.inFlight || !eqRetryState.jobId) return;
    eqRetryState.inFlight = true;
    var targetJobId = eqRetryState.jobId;
    var confirmBtn = $("#eqr-confirm-btn");
    var cancelBtn = $("#eqr-cancel-btn");
    var errBox = $("#eqr-error");
    if (errBox) { errBox.hidden = true; errBox.textContent = ""; }
    if (confirmBtn) { confirmBtn.disabled = true; confirmBtn.textContent = "Queuing Retry..."; }
    if (cancelBtn) cancelBtn.disabled = true;

    try {
      await api("/api/admin/email-jobs/" + encodeURIComponent(targetJobId) + "/retry", { method: "POST" });
      eqRetryState.inFlight = false;
      closeRetryConfirmModal(false);
      showBanner("Email job requeued for processing (not yet delivered).");
      loadEmailJobs();
      if ($("#adm-eq-detail-modal") && !$("#adm-eq-detail-modal").hidden && eqDetailState.jobId === targetJobId) {
        openEmailDetailModal(targetJobId, eqDetailState.triggerEl);
      }
    } catch (err) {
      eqRetryState.inFlight = false;
      if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = "Confirm Retry"; }
      if (cancelBtn) cancelBtn.disabled = false;
      if (err && err.isStale) return;
      if (errBox) {
        errBox.textContent = (err && err.message) ? err.message : "Failed to requeue email job.";
        errBox.hidden = false;
      }
    }
  });

  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape") return;
    var expandModal = $("#adm-eq-expand-modal");
    var retryModal = $("#adm-eq-retry-modal");
    var detailModal = $("#adm-eq-detail-modal");
    if (expandModal && !expandModal.hidden) {
      closeExpandedPreviewModal();
    } else if (retryModal && !retryModal.hidden) {
      closeRetryConfirmModal(false);
    } else if (detailModal && !detailModal.hidden) {
      closeEmailDetailModal();
    }
  });

  $("#adm-settings-form").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    try {
      await api("/api/admin/event-settings", {
        method: "PATCH",
        body: {
          regOpen: $("#st-reg-open").checked,
          minTeamSize: Number($("#st-min-team").value),
          maxTeamSize: Number($("#st-max-team").value),
          venue: $("#st-venue").value.trim()
        }
      });
      showBanner("Event settings updated.");
    } catch (err) {
      handleApiError(err);
    }
  });

  $("#adm-org-form").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    try {
      await api("/api/admin/organizers", {
        method: "POST",
        body: {
          id: $("#org-id").value.trim(),
          email: $("#org-email").value.trim(),
          displayName: $("#org-name").value.trim(),
          role: "super_admin"
        }
      });
      $("#org-id").value = "";
      $("#org-email").value = "";
      $("#org-name").value = "";
      showBanner("Super Admin profile saved.");
      loadOrganizers();
    } catch (err) {
      handleApiError(err);
    }
  });

  // Session verification on initial boot, bfcache restoration, focus & cross-tab logout
  var verifySeq = 0;
  async function verifySession(opts) {
    var isHistoryRestore = Boolean(opts && opts.isHistoryRestore);
    if (isHistoryRestore) {
      state.authEpoch += 1;
      closeGate();
    state.admin = null;
      state.csrfToken = null;
      clearSensitiveDom();
      $("#adm-app-view").hidden = true;
      $("#adm-user-bar").hidden = true;
      $("#adm-login-view").hidden = false;
    }
    var myVerifySeq = ++verifySeq;
    var startEpoch = state.authEpoch;
    try {
      var res = await fetch((apiBase || "") + "/api/admin/auth/me", {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      var text = await res.text();
      var json = {};
      try { json = text ? JSON.parse(text) : {}; } catch (e) {}
      if (myVerifySeq !== verifySeq || startEpoch !== state.authEpoch) return;

      if (res.ok && json && json.admin) {
        var wasSameAdmin = Boolean(state.admin && state.admin.id === json.admin.id && !isHistoryRestore);
        state.admin = json.admin;
        state.csrfToken = json.csrfToken;
        if (!wasSameAdmin) {
          state.authEpoch += 1;
          renderAuthState();
        }
      } else {
        clearSessionAndShowLogin(null);
      }
    } catch (e) {
      if (myVerifySeq !== verifySeq || startEpoch !== state.authEpoch) return;
      clearSessionAndShowLogin(null);
    }
  }

  window.addEventListener("pageshow", function (ev) {
    if (ev.persisted) {
      verifySession({ isHistoryRestore: true });
    } else if (state.admin) {
      verifySession({ isHistoryRestore: false });
    }
  });

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && state.admin) {
      verifySession({ isHistoryRestore: false });
    }
  });

  window.addEventListener("storage", function (ev) {
    if (ev.key === "hw_admin_session_revoked") {
      verifySession({ isHistoryRestore: true });
    }
  });

  verifySession({ isHistoryRestore: false });
})();
