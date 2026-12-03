// ============================================
// NDCS2 STUDENT LEARNING PORTAL
// COMPLETE JAVASCRIPT (script.js) - UPDATED
// ============================================

const SUPABASE_URL = "https://yrrwdhmogcwuucicixvi.supabase.co";
const SUPABASE_KEY = "sb_publishable_QaHXGmZh9CyM10W68hMxXA_NwNgP2W3";

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const BUCKET = "materials";
const TEXT_ONLY_MARKER = "TEXT_ONLY";

const ADMIN_SESSION_KEY = "ndcs1_admin_session_v5";
const SLIDER_STEP_KEY = "ndcs1_slider_step_v5";
const OFFLINE_CACHE_KEY = "ndcs1_offline_portal_cache_v5";
const OFFLINE_QUEUE_KEY = "ndcs1_offline_admin_queue_v5";
const ADMIN_ADMISSIONS = ["255491230"];

const STEP_CONFIG = {
  0: {
    step: 0,
    dbMode: "off",
    active: false,
    searchMs: 4000,
    timeoutMs: 6000,
    shouldOpen: false,
    label: "0/3 - Off (Searching then Network Issue)",
    shortTag: "Step 1 (0/3)"
  },
  1: {
    step: 1,
    dbMode: "slow",
    active: true,
    searchMs: 6000,
    timeoutMs: 12000,
    shouldOpen: true,
    label: "1/3 - Slow Delay (~6s Searching then Open)",
    shortTag: "Step 2 (1/3)"
  },
  2: {
    step: 2,
    dbMode: "slow",
    active: true,
    searchMs: 10000,
    timeoutMs: 18000,
    shouldOpen: true,
    label: "2/3 - Longer Delay (~10s Searching then Open)",
    shortTag: "Step 3 (2/3)"
  },
  3: {
    step: 3,
    dbMode: "normal",
    active: true,
    searchMs: 1200,
    timeoutMs: 10000,
    shouldOpen: true,
    label: "3/3 - Normal (Fast if Good Network, Timeout if Weak/Off)",
    shortTag: "Step 4 (3/3)"
  }
};

const NETWORK_ISSUE_MESSAGE =
  "Network issue occurred while connecting to the portal. Please check your connection and try again.";
const TIMEOUT_ISSUE_MESSAGE =
  "Connection timed out because your network is slow or unavailable. Please try again.";

// ============================================
// APPLICATION STATE & RE-ENTRANCY GUARDS
// ============================================

let currentUser = null;
let currentProfile = null;

let semesters = [];
let courses = [];
let materials = [];
let announcements = [];
let adminUsers = [];

let selectedStudentSemesterId = "";
let selectedStudentCourseId = null;
let selectedAdminManageSemesterId = "";
let selectedMaterialSemesterId = "";
let openedPublishCourseId = null;
let studentCourseSearchQuery = "";
let courseMaterialSearchQuery = "";
let adminUserSearchQuery = "";

let activePortalView = "welcome";
let isSyncingHistory = false;

let toastTimer = null;
let dialogResolver = null;
let isLoggingOut = false;
let isLoadingAdmin = false;
let isLoadingStudent = false;
let isOpeningCourse = false;
let isSavingNetwork = false;
let isFlushingOfflineQueue = false;

function readSavedStep() {
  try {
    const raw = Number(localStorage.getItem(SLIDER_STEP_KEY));
    if (raw === 0 || raw === 1 || raw === 2 || raw === 3) return raw;
  } catch (err) {
    console.warn("Read step warning:", err);
  }
  return 3;
}

function saveStepLocally(step) {
  const num = Number(step);
  const valid = num === 0 || num === 1 || num === 2 || num === 3 ? num : 3;
  try {
    localStorage.setItem(SLIDER_STEP_KEY, String(valid));
  } catch (err) {
    console.warn("Save step warning:", err);
  }
  return valid;
}

let currentSliderStep = readSavedStep();

let portalSettings = {
  id: 1,
  is_service_active: STEP_CONFIG[currentSliderStep].active,
  network_mode: STEP_CONFIG[currentSliderStep].dbMode,
  maintenance_message: NETWORK_ISSUE_MESSAGE
};

// ============================================
// DOM HELPERS
// ============================================

const el = id => document.getElementById(id);

function requiredElement(id) {
  const node = el(id);
  if (!node) throw new Error("Required HTML element missing: " + id);
  return node;
}

const loginForm = requiredElement("loginForm");
const signupForm = requiredElement("signupForm");
const messageBox = requiredElement("message");

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

function formatDate(date) {
  if (!date) return "";
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? String(date) : parsed.toLocaleString();
}

function emptyState(text) {
  return `<div class="empty-state">${escapeHTML(text)}</div>`;
}

function showLoading(containerId, text = "Loading...") {
  const container = el(containerId);
  if (!container) return;
  container.innerHTML = `
    <div class="loading-state">
      <span class="spinner"></span>
      ${escapeHTML(text)}
    </div>
  `;
}

function showMessage(text, type = "error") {
  if (!messageBox) return;
  messageBox.textContent = text;
  messageBox.className = type ? "message " + type : "message";
}

function showToast(text, type = "success") {
  const toast = el("toast");
  if (!toast) {
    console.log(text);
    return;
  }

  clearTimeout(toastTimer);
  const safeText = String(text || "").slice(0, 260);
  const iconEl = el("toastIcon");
  const msgEl = el("toastMessage");
  if (iconEl) {
    iconEl.textContent =
      type === "success" ? "✓" :
      type === "error" ? "!" : "i";
  }
  if (msgEl) {
    msgEl.textContent = safeText;
  }
  toast.className = "toast " + type;
  toast.hidden = false;

  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 4200);
}

function showError(error, prefix = "") {
  console.error(error);
  let detail = error?.message || String(error || NETWORK_ISSUE_MESSAGE);
  if (detail.toLowerCase().includes("permission denied for table")) {
    detail += " (Check Supabase Table RLS Policies.)";
  }
  showToast(prefix + detail, "error");
}

function setLoading(button, loading, text = "Processing...") {
  if (!button) return;
  if (loading) {
    if (!button.dataset.originalHTML) {
      button.dataset.originalHTML = button.innerHTML;
    }
    button.disabled = true;
    button.innerHTML = `<span class="spinner"></span>${escapeHTML(text)}`;
  } else {
    if (button.dataset.originalHTML) {
      button.innerHTML = button.dataset.originalHTML;
      delete button.dataset.originalHTML;
    }
    button.disabled = false;
  }
}

function hasRealPdf(item) {
  return Boolean(item?.file_path && item.file_path !== TEXT_ONLY_MARKER);
}

function getStudentIdentity() {
  const emailAdm = currentUser?.email ? currentUser.email.split("@")[0] : "";
  const name =
    currentProfile?.full_name ||
    currentUser?.user_metadata?.full_name ||
    "Student";
  const admission =
    currentProfile?.admission_number ||
    currentUser?.user_metadata?.admission_number ||
    emailAdm ||
    "N/A";
  return { name, admission };
}

function admissionToEmail(admission) {
  return String(admission).trim() + "@students.ndcs1.invalid";
}

function extractAdmissionFromUser(user) {
  const metaAdm = String(user?.user_metadata?.admission_number || "").trim();
  if (metaAdm) return metaAdm;
  const emailPart = String(user?.email || "").split("@")[0].trim();
  if (/^\d+$/.test(emailPart)) return emailPart;
  return "";
}

// ============================================
// CONCEAL NETLIFY BADGE IF INJECTED
// ============================================

function hideNetlifyWatermark() {
  try {
    document.querySelectorAll('a[href*="netlify.com"], [id*="netlify"], [class*="netlify"]').forEach(node => {
      if (node.id && node.id.startsWith("ndcs")) return;
      const txt = (node.textContent || "").toLowerCase();
      if (txt.includes("netlify") || (node.tagName === "A" && (node.href || "").includes("netlify"))) {
        node.style.setProperty("display", "none", "important");
        node.style.setProperty("visibility", "hidden", "important");
      }
    });
  } catch (err) {}
}

// ============================================
// OFFLINE CACHE & QUEUE HELPERS (ADMIN <-> STUDENT)
// ============================================

function savePortalCache() {
  try {
    localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify({
      semesters,
      courses,
      materials,
      announcements
    }));
  } catch (err) {}
}

function loadPortalCache() {
  try {
    const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.semesters)) semesters = parsed.semesters;
    if (Array.isArray(parsed.courses)) courses = parsed.courses;
    if (Array.isArray(parsed.materials)) materials = parsed.materials;
    if (Array.isArray(parsed.announcements)) announcements = parsed.announcements;
    return true;
  } catch (err) {
    return false;
  }
}

function readOfflineQueue() {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function writeOfflineQueue(queue) {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch (err) {}
}

function enqueueOfflineMutation(operation) {
  const queue = readOfflineQueue();
  queue.push({
    ...operation,
    queuedAt: new Date().toISOString()
  });
  writeOfflineQueue(queue);
  savePortalCache();
}

function isNetworkFetchFailure(error) {
  const msg = String(error?.message || error || "").toLowerCase();
  return (
    !navigator.onLine ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed")
  );
}

async function flushOfflineQueue() {
  if (!navigator.onLine || isFlushingOfflineQueue) return;
  const queue = readOfflineQueue();
  if (!queue.length) return;

  isFlushingOfflineQueue = true;
  const remaining = [];

  try {
    for (const op of queue) {
      try {
        if (op.type === "insert" && op.table) {
          const { error } = await db.from(op.table).insert(op.payload);
          if (error && isNetworkFetchFailure(error)) remaining.push(op);
        } else if (op.type === "update" && op.table) {
          const { error } = await db.from(op.table).update(op.payload).eq(op.matchCol || "id", op.matchVal);
          if (error && isNetworkFetchFailure(error)) remaining.push(op);
        } else if (op.type === "delete" && op.table) {
          const { error } = await db.from(op.table).delete().eq(op.matchCol || "id", op.matchVal);
          if (error && isNetworkFetchFailure(error)) remaining.push(op);
        }
      } catch (err) {
        if (isNetworkFetchFailure(err)) {
          remaining.push(op);
        }
      }
    }
  } finally {
    writeOfflineQueue(remaining);
    isFlushingOfflineQueue = false;
  }
}

function refreshAdminListsOnly() {
  renderAdminSemesters();
  fillAdminManageCourseSemesterFilter();
  renderAdminCourses();
  fillMaterialSemesterSelect();
  fillMaterialCourseSelect();
  renderAdminMaterials();
  renderAdminAnnouncements();
  renderAdminUsers();
  fillSemesterSelect();
}

// ============================================
// ADMIN SESSION & SECURITY HELPERS
// ============================================

function readAdminSession() {
  try {
    const rawS = sessionStorage.getItem(ADMIN_SESSION_KEY);
    if (rawS) {
      const parsed = JSON.parse(rawS);
      if (parsed?.profile?.role === "admin") return parsed;
    }
  } catch (err) {}

  try {
    const rawL = localStorage.getItem(ADMIN_SESSION_KEY);
    if (rawL) {
      const parsed = JSON.parse(rawL);
      if (parsed?.profile?.role === "admin") return parsed;
    }
  } catch (err) {}

  return null;
}

function writeAdminSession(user, profile) {
  const adm = String(
    profile?.admission_number ||
    user?.user_metadata?.admission_number ||
    ADMIN_ADMISSIONS[0]
  ).trim();

  const payload = {
    user: {
      id: user?.id || profile?.id || "admin-session",
      email: user?.email || admissionToEmail(adm),
      user_metadata: {
        ...(user?.user_metadata || {}),
        admission_number: adm,
        role: "admin"
      }
    },
    profile: {
      id: profile?.id || user?.id || "admin-session",
      full_name: profile?.full_name || "Admin",
      admission_number: adm,
      role: "admin"
    }
  };

  try {
    sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(payload));
  } catch (err) {}
  try {
    localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(payload));
  } catch (err) {}
}

function clearAdminSession() {
  try {
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
  } catch (err) {}
  try {
    localStorage.removeItem(ADMIN_SESSION_KEY);
  } catch (err) {}
}

function checkIsAdmin(admission = "") {
  if (currentProfile?.role === "admin") return true;
  if (currentUser?.user_metadata?.role === "admin") return true;

  const adm = String(
    admission ||
    currentProfile?.admission_number ||
    currentUser?.user_metadata?.admission_number ||
    ""
  ).trim();

  if (adm && ADMIN_ADMISSIONS.includes(adm)) return true;

  const cached = readAdminSession();
  if (cached?.profile?.role === "admin") {
    if (!admission) return true;
    const cachedAdm = String(
      cached.profile.admission_number ||
      cached.user?.user_metadata?.admission_number ||
      ""
    ).trim();
    if (!cachedAdm || cachedAdm === adm) return true;
  }

  return false;
}

function activateAdminSession(admission = "") {
  const cached = readAdminSession();
  const adm = String(
    admission ||
    currentProfile?.admission_number ||
    currentUser?.user_metadata?.admission_number ||
    cached?.profile?.admission_number ||
    ADMIN_ADMISSIONS[0]
  ).trim();

  currentUser = currentUser || cached?.user || {
    id: cached?.profile?.id || "admin-session",
    email: admissionToEmail(adm),
    user_metadata: {
      admission_number: adm,
      role: "admin"
    }
  };

  currentUser.user_metadata = {
    ...(currentUser.user_metadata || {}),
    admission_number: adm,
    role: "admin"
  };

  currentProfile = {
    ...(cached?.profile || {}),
    ...(currentProfile || {}),
    id: currentProfile?.id || cached?.profile?.id || currentUser.id || "admin-session",
    full_name: currentProfile?.full_name || cached?.profile?.full_name || "Admin",
    admission_number: adm,
    role: "admin"
  };

  writeAdminSession(currentUser, currentProfile);
  return true;
}

function requireAdminAction() {
  if (!checkIsAdmin()) {
    throw new Error("Access denied.");
  }
  activateAdminSession();
}

function syncAdminVisibility() {
  const allowed = checkIsAdmin();
  const adminCard = el("adminOption");
  const adminSection = el("adminDashboard");

  if (adminCard) adminCard.hidden = !allowed;
  if (!allowed && adminSection && !adminSection.hidden) {
    showPage(currentUser ? "welcome" : "auth");
  }
}

async function verifyStudentUser(expectedUserId = null) {
  if (checkIsAdmin()) {
    return currentUser || { id: expectedUserId || "admin-session" };
  }

  if (currentUser?.id) {
    if (expectedUserId && currentUser.id !== expectedUserId) {
      throw new Error("Student account mismatch. Please log in again.");
    }
    return currentUser;
  }

  const { data, error } = await db.auth.getUser();
  if (error) {
    throw new Error("Session verification failed: " + error.message);
  }
  if (!data?.user) {
    throw new Error("Please log in again to verify your student session.");
  }
  if (expectedUserId && data.user.id !== expectedUserId) {
    throw new Error("Student account mismatch. Please log in again.");
  }
  currentUser = data.user;
  return data.user;
}

// ============================================
// STUDENT SEARCHING / STATUS OVERLAY
// ============================================

let overlayEl = null;
let overlayRefCount = 0;
let overlayCleanupTimer = null;

function ensureOverlayStyles() {
  if (el("ndcsPortalOverlayStyleV5")) return;
  const style = document.createElement("style");
  style.id = "ndcsPortalOverlayStyleV5";
  style.textContent = `
    @keyframes ndcsRingSpinV5 {
      to { transform: rotate(360deg); }
    }
    @keyframes ndcsCardEnterV5 {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .ndcs-card-v5 {
      background: #ffffff;
      color: #131c17;
      padding: 26px 22px;
      border-radius: 14px;
      width: min(90%, 350px);
      text-align: center;
      box-shadow: 0 20px 48px rgba(12, 43, 26, 0.28);
      border: 1px solid #c5d0c9;
      border-top: 4px solid #145c34;
      animation: ndcsCardEnterV5 0.18s ease-out;
    }
    .ndcs-spinner-v5 {
      width: 42px;
      height: 42px;
      border: 4px solid #e4f0e9;
      border-top-color: #145c34;
      border-right-color: #9c6615;
      border-radius: 50%;
      animation: ndcsRingSpinV5 0.8s linear infinite;
      margin: 0 auto 14px;
    }
    .ndcs-spinner-v5.is-error {
      border-top-color: #b91c1c;
      border-right-color: #e9b9b9;
      animation: none;
    }
    .ndcs-badge-v5 {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      padding: 3px 10px;
      border-radius: 999px;
      background: #e4f0e9;
      color: #0c2b1a;
      margin-bottom: 10px;
    }
    .ndcs-badge-v5.is-error {
      background: #fdf3f3;
      color: #8f1d1d;
    }
    .ndcs-title-v5 {
      font-family: Georgia, "Times New Roman", Times, serif;
      font-size: 17px;
      font-weight: 700;
      margin: 0 0 7px;
      color: #131c17;
    }
    .ndcs-title-v5.is-error {
      color: #8f1d1d;
    }
    .ndcs-sub-v5 {
      font-size: 13px;
      line-height: 1.5;
      color: #3f4e46;
      margin: 0;
    }
  `;
  document.head.appendChild(style);
}

function setOverlayContent(title, subtext, isError = false, badgeText = "Network Check") {
  if (!overlayEl) return;
  const titleNode = overlayEl.querySelector("#ndcsOverlayTitleV5");
  const subNode = overlayEl.querySelector("#ndcsOverlaySubV5");
  const spinnerNode = overlayEl.querySelector("#ndcsOverlaySpinnerV5");
  const badgeNode = overlayEl.querySelector("#ndcsOverlayBadgeV5");

  if (badgeNode) {
    badgeNode.textContent = isError ? "Connection Alert" : badgeText;
    badgeNode.classList.toggle("is-error", isError);
  }
  if (titleNode) {
    titleNode.textContent = title;
    titleNode.classList.toggle("is-error", isError);
  }
  if (subNode && subtext !== null) {
    subNode.textContent = subtext;
  }
  if (spinnerNode) {
    spinnerNode.classList.toggle("is-error", isError);
  }
}

function forceCloseAllOverlays() {
  overlayRefCount = 0;
  if (overlayCleanupTimer) {
    clearTimeout(overlayCleanupTimer);
    overlayCleanupTimer = null;
  }
  if (overlayEl) {
    overlayEl.remove();
    overlayEl = null;
  }
  document.querySelectorAll("#ndcsStudentOverlayV5").forEach(node => node.remove());
}

function openStudentOverlay(
  title = "Searching...",
  subtext = "Searching for network connection...",
  badgeText = "Student Portal"
) {
  if (checkIsAdmin()) return () => {};

  if (overlayCleanupTimer) {
    clearTimeout(overlayCleanupTimer);
    overlayCleanupTimer = null;
  }

  overlayRefCount++;
  ensureOverlayStyles();

  if (!overlayEl) {
    overlayEl = document.createElement("div");
    overlayEl.id = "ndcsStudentOverlayV5";
    Object.assign(overlayEl.style, {
      position: "fixed",
      inset: "0",
      zIndex: "999999",
      background: "rgba(12, 43, 26, 0.58)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: "20px"
    });

    overlayEl.innerHTML = `
      <div class="ndcs-card-v5">
        <div id="ndcsOverlayBadgeV5" class="ndcs-badge-v5">Student Portal</div>
        <div id="ndcsOverlaySpinnerV5" class="ndcs-spinner-v5"></div>
        <h3 id="ndcsOverlayTitleV5" class="ndcs-title-v5"></h3>
        <p id="ndcsOverlaySubV5" class="ndcs-sub-v5"></p>
      </div>
    `;

    document.body.appendChild(overlayEl);
  }

  setOverlayContent(title, subtext, false, badgeText);

  let closed = false;
  return function closeStudentOverlay() {
    if (closed) return;
    closed = true;

    if (overlayRefCount > 0) overlayRefCount--;
    if (overlayRefCount === 0) {
      overlayCleanupTimer = setTimeout(() => {
        if (overlayRefCount === 0 && overlayEl) {
          overlayEl.remove();
          overlayEl = null;
        }
        overlayCleanupTimer = null;
      }, 60);
    }
  };
}

// ============================================
// 4-STEP SLIDER & NETWORK QUALITY ENGINE
// ============================================

function getActiveStepConfig() {
  const validStep =
    currentSliderStep === 0 ||
    currentSliderStep === 1 ||
    currentSliderStep === 2 ||
    currentSliderStep === 3
      ? currentSliderStep
      : 3;
  return STEP_CONFIG[validStep];
}

function ensureSliderBounds(slider) {
  if (!slider) return;
  slider.min = "0";
  slider.max = "3";
  slider.step = "1";
}

function renderAdminSliderUI() {
  if (!checkIsAdmin()) return;

  const slider = el("adminNetworkSlider");
  const statusText = el("adminNetworkStatusText");
  const msgInput = el("adminMaintenanceMessage");
  const cfg = getActiveStepConfig();

  ensureSliderBounds(slider);
  if (slider) slider.value = String(cfg.step);
  if (statusText) {
    statusText.innerHTML = `Current Level: <strong>${escapeHTML(cfg.label)}</strong>`;
  }
  if (msgInput && document.activeElement !== msgInput) {
    msgInput.value = portalSettings.maintenance_message || NETWORK_ISSUE_MESSAGE;
  }
}

async function syncPortalSettingsFromServer() {
  if (!navigator.onLine) return;
  try {
    const { data, error } = await db
      .from("portal_settings")
      .select("id, is_service_active, network_mode, maintenance_message")
      .eq("id", 1)
      .maybeSingle();

    if (!error && data) {
      let syncedStep = currentSliderStep;
      if (data.network_mode === "off" || data.is_service_active === false) {
        syncedStep = 0;
      } else if (data.network_mode === "normal") {
        syncedStep = 3;
      } else if (data.network_mode === "slow") {
        syncedStep = (currentSliderStep === 1 || currentSliderStep === 2) ? currentSliderStep : 1;
      }

      currentSliderStep = saveStepLocally(syncedStep);

      portalSettings = {
        id: 1,
        is_service_active: STEP_CONFIG[currentSliderStep].active,
        network_mode: STEP_CONFIG[currentSliderStep].dbMode,
        maintenance_message: data.maintenance_message || NETWORK_ISSUE_MESSAGE
      };

      if (checkIsAdmin()) {
        renderAdminSliderUI();
      }
    }
  } catch (err) {
    console.warn("portal_settings sync skipped:", err);
  }
}

el("adminNetworkSlider")?.addEventListener("input", event => {
  if (!checkIsAdmin()) return;
  ensureSliderBounds(event.target);
  const step = saveStepLocally(event.target.value);
  currentSliderStep = step;
  const cfg = STEP_CONFIG[step];
  const statusText = el("adminNetworkStatusText");
  if (statusText) {
    statusText.innerHTML = `Selected Level: <strong>${escapeHTML(cfg.label)}</strong> (Click Save to apply)`;
  }
});

el("saveNetworkModeBtn")?.addEventListener("click", async event => {
  const button = event.currentTarget;
  if (isSavingNetwork) return;
  isSavingNetwork = true;

  try {
    requireAdminAction();

    const slider = el("adminNetworkSlider");
    ensureSliderBounds(slider);
    const chosenStep = saveStepLocally(slider ? slider.value : 3);
    currentSliderStep = chosenStep;

    const cfg = STEP_CONFIG[chosenStep];
    const msgInput = el("adminMaintenanceMessage");
    const chosenMsg = (msgInput?.value || "").trim() || NETWORK_ISSUE_MESSAGE;

    portalSettings = {
      id: 1,
      is_service_active: cfg.active,
      network_mode: cfg.dbMode,
      maintenance_message: chosenMsg
    };

    renderAdminSliderUI();

    if (!navigator.onLine) {
      showToast("Saved locally (" + cfg.shortTag + ").", "success");
      return;
    }

    setLoading(button, true, "Saving...");

    const { error } = await db
      .from("portal_settings")
      .upsert({
        id: 1,
        network_mode: cfg.dbMode,
        is_service_active: cfg.active,
        maintenance_message: chosenMsg,
        updated_at: new Date().toISOString()
      }, { onConflict: "id" });

    if (error) throw error;
    showToast("Saved successfully (" + cfg.shortTag + ").", "success");
  } catch (error) {
    showError(error);
  } finally {
    setLoading(button, false);
    isSavingNetwork = false;
  }
});

async function checkNetworkQualityWithTimeout(timeoutMs = 10000) {
  if (!navigator.onLine) {
    return { ok: false, isTimeout: false, message: NETWORK_ISSUE_MESSAGE };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/portal_settings?select=id&limit=1`, {
      method: "GET",
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`
      },
      signal: controller.signal,
      cache: "no-store"
    });

    clearTimeout(timer);

    if (response.status >= 500) {
      return { ok: false, isTimeout: false, message: NETWORK_ISSUE_MESSAGE };
    }

    return { ok: true, isTimeout: false, message: "" };
  } catch (err) {
    clearTimeout(timer);
    const timedOut = err?.name === "AbortError";
    return {
      ok: false,
      isTimeout: timedOut,
      message: timedOut ? TIMEOUT_ISSUE_MESSAGE : NETWORK_ISSUE_MESSAGE
    };
  }
}

async function enforceStudentNetworkGate(actionTitle = "Searching...") {
  if (checkIsAdmin()) {
    return { ok: true };
  }

  const cfg = getActiveStepConfig();
  const closeOverlay = openStudentOverlay(
    "Searching...",
    "Searching for network connection...",
    cfg.shortTag
  );

  try {
    if (navigator.onLine) {
      await syncPortalSettingsFromServer();
    }

    const activeCfg = getActiveStepConfig();
    await sleep(activeCfg.searchMs);

    if (!activeCfg.shouldOpen) {
      setOverlayContent(
        "Network Issue",
        portalSettings.maintenance_message || NETWORK_ISSUE_MESSAGE,
        true,
        "Network Issue"
      );
      await sleep(1100);
      throw new Error(portalSettings.maintenance_message || NETWORK_ISSUE_MESSAGE);
    }

    setOverlayContent(
      actionTitle,
      "Checking network quality and connection speed...",
      false,
      activeCfg.shortTag
    );

    const netCheck = await checkNetworkQualityWithTimeout(activeCfg.timeoutMs);
    if (!netCheck.ok) {
      const heading = netCheck.isTimeout ? "Connection Timeout" : "Network Issue";
      setOverlayContent(heading, netCheck.message, true, heading);
      await sleep(1100);
      throw new Error(netCheck.message);
    }

    return { ok: true };
  } finally {
    closeOverlay();
  }
}

// ============================================
// PAGE NAVIGATION, HISTORY & CLEAN NOTICE
// ============================================

function hideConnectionNotice() {
  const notice = el("connectionNotice");
  if (notice) {
    notice.hidden = true;
    notice.style.display = "none";
  }
}

el("closeConnectionNotice")?.addEventListener("click", hideConnectionNotice);

function pushPortalHistoryState(viewName, courseId = null) {
  if (isSyncingHistory) return;
  try {
    const stateObj = { ndcs2View: viewName, courseId };
    const currentState = window.history.state;
    if (!currentState || currentState.ndcs2View !== viewName || currentState.courseId !== courseId) {
      window.history.pushState(stateObj, "", "");
    }
  } catch (err) {}
}

function showPage(page, options = {}) {
  const { recordHistory = true, courseId = null } = options;
  let target = page;
  if (target === "admin" && !checkIsAdmin()) {
    showToast("Access denied.", "error");
    target = currentUser ? "welcome" : "hero";
  }

  activePortalView = target;

  if (el("deptWelcomeBanner")) el("deptWelcomeBanner").hidden = target !== "hero";
  if (el("authPage")) el("authPage").hidden = target !== "auth";
  if (el("welcomePage")) el("welcomePage").hidden = target !== "welcome";
  if (el("studentDashboard")) el("studentDashboard").hidden = target !== "student";
  if (el("courseDashboard")) el("courseDashboard").hidden = target !== "course";
  if (el("adminDashboard")) el("adminDashboard").hidden = target !== "admin";

  const allowed = checkIsAdmin();
  const adminCard = el("adminOption");
  if (adminCard) adminCard.hidden = !allowed;

  if (recordHistory) {
    pushPortalHistoryState(target, courseId);
  }

  hideNetlifyWatermark();
  window.scrollTo(0, 0);
}

window.addEventListener("popstate", async event => {
  const state = event.state;
  const targetView = state?.ndcs2View;
  if (!targetView) return;

  isSyncingHistory = true;
  try {
    if (targetView === "course" && state.courseId && currentUser) {
      selectedStudentCourseId = state.courseId;
      renderCourseHeader();
      renderCourseMaterials();
      showPage("course", { recordHistory: false });
    } else if (targetView === "student" && currentUser) {
      selectedStudentCourseId = null;
      showPage("student", { recordHistory: false });
      renderStudentWarnings();
      renderStudentSemesterCourses();
    } else if (targetView === "welcome" && (currentUser || checkIsAdmin())) {
      selectedStudentCourseId = null;
      showWelcomePage({ recordHistory: false });
    } else if (targetView === "auth") {
      showPage("auth", { recordHistory: false });
    } else {
      showPage("hero", { recordHistory: false });
    }
  } finally {
    isSyncingHistory = false;
  }
});

el("welcomeNextBtn")?.addEventListener("click", async () => {
  const button = el("welcomeNextBtn");
  if (button?.disabled) return;
  if (button) setLoading(button, true, "Searching...");
  try {
    await enforceStudentNetworkGate("Searching...");
    showLoginForm();
    showPage("auth");
  } catch (error) {
    showError(error);
  } finally {
    forceCloseAllOverlays();
    if (button) setLoading(button, false);
    updateAgreementButtons();
  }
});

el("authBackToWelcomeBtn")?.addEventListener("click", () => {
  showPage("hero");
});

function showAuthPage() {
  showPage("auth");
}

function showWelcomePage(options = {}) {
  if (el("welcomeName")) {
    el("welcomeName").textContent =
      currentProfile?.full_name || (checkIsAdmin() ? "Admin" : "Student");
  }
  showPage("welcome", options);
}

// ============================================
// PROFESSIONAL DIALOG
// ============================================

function closeDialog(result = null) {
  const overlay = el("dialogOverlay");
  if (overlay) overlay.hidden = true;

  if (dialogResolver) {
    const resolve = dialogResolver;
    dialogResolver = null;
    resolve(result);
  }
}

function showDialog({
  title = "Confirm",
  description = "",
  fields = [],
  confirmText = "Confirm",
  cancelText = "Cancel",
  danger = false
}) {
  if (dialogResolver) closeDialog(null);

  return new Promise(resolve => {
    dialogResolver = resolve;

    el("dialogTitle").textContent = title;
    el("dialogDescription").textContent = description;

    const container = el("dialogFields");
    container.innerHTML = "";

    fields.forEach((field, index) => {
      const label = document.createElement("label");
      label.textContent = field.label;
      label.htmlFor = "dialogField" + index;

      let input;
      if (field.type === "textarea") {
        input = document.createElement("textarea");
        input.rows = 4;
      } else if (field.type === "select") {
        input = document.createElement("select");
        (field.options || []).forEach(opt => {
          const optionNode = document.createElement("option");
          optionNode.value = opt.value;
          optionNode.textContent = opt.label;
          input.appendChild(optionNode);
        });
      } else {
        input = document.createElement("input");
        input.type = field.type || "text";
      }

      input.id = "dialogField" + index;
      input.value = field.value ?? "";
      input.required = field.required !== false;

      container.appendChild(label);
      container.appendChild(input);
    });

    el("dialogConfirm").textContent = confirmText;
    el("dialogCancel").textContent = cancelText;
    el("dialogConfirm").classList.toggle("danger-button", danger);
    el("dialogOverlay").hidden = false;

    if (fields.length) {
      setTimeout(() => el("dialogField0")?.focus(), 50);
    }
  });
}

el("dialogCancel")?.addEventListener("click", () => closeDialog(null));
el("dialogOverlay")?.addEventListener("click", event => {
  if (event.target === el("dialogOverlay")) closeDialog(null);
});
el("dialogForm")?.addEventListener("submit", event => {
  event.preventDefault();
  const inputs = el("dialogFields").querySelectorAll("input, textarea, select");
  closeDialog(Array.from(inputs).map(inp => inp.value));
});

async function askConfirmation(description, title = "Confirm Action") {
  const res = await showDialog({
    title,
    description,
    confirmText: "Yes, Continue",
    cancelText: "Cancel",
    danger: true
  });
  return res !== null;
}

// ============================================
// PASSWORD TOGGLE, AUTH TABS & FORGET PASSWORD
// ============================================

document.querySelectorAll("[data-toggle-password]").forEach(button => {
  button.addEventListener("click", () => {
    const input = el(button.dataset.togglePassword);
    if (!input) return;
    const isHidden = input.type === "password";
    input.type = isHidden ? "text" : "password";
    button.textContent = isHidden ? "🙈" : "👁";
  });
});

function updateAgreementButtons() {
  const loginAgree = el("loginAgreement");
  const signupAgree = el("signupAgreement");

  if (loginAgree) {
    const btn = loginForm.querySelector('button[type="submit"]');
    if (btn && !btn.dataset.originalHTML) btn.disabled = !loginAgree.checked;
  }
  if (signupAgree) {
    const btn = signupForm.querySelector('button[type="submit"]');
    if (btn && !btn.dataset.originalHTML) btn.disabled = !signupAgree.checked;
  }
}

el("loginAgreement")?.addEventListener("change", updateAgreementButtons);
el("signupAgreement")?.addEventListener("change", updateAgreementButtons);

function ensureForgetPasswordTrigger() {
  if (el("forgetPasswordBtn") || !loginForm) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "forgetPasswordBtn";
  btn.className = "secondary-button";
  btn.textContent = "Forget Password?";
  btn.style.marginTop = "10px";
  btn.style.width = "100%";
  btn.addEventListener("click", handleForgetPassword);

  const submitBtn = loginForm.querySelector('button[type="submit"]');
  if (submitBtn && submitBtn.parentNode) {
    submitBtn.insertAdjacentElement("afterend", btn);
  } else {
    loginForm.appendChild(btn);
  }
}

async function handleForgetPassword() {
  const triggerBtn = el("forgetPasswordBtn");
  if (triggerBtn?.disabled) return;
  if (triggerBtn) setLoading(triggerBtn, true, "Searching...");

  try {
    const prefillAdm = el("loginAdmission")?.value.trim() || "";
    const res = await showDialog({
      title: "Reset Forgotten Password",
      description: "Enter your Admission Number and set a new password (no email required).",
      fields: [
        {
          label: "Admission Number (e.g. 255491001)",
          type: "text",
          value: prefillAdm
        },
        {
          label: "New Password (min 6 characters)",
          type: "password",
          value: ""
        },
        {
          label: "Confirm New Password",
          type: "password",
          value: ""
        }
      ],
      confirmText: "Reset Password"
    });

    if (!res) return;
    const admission = String(res[0] || "").trim();
    const newPass = String(res[1] || "");
    const confirmPass = String(res[2] || "");

    if (!/^255491\d{3,4}$/.test(admission)) {
      throw new Error("Please enter a valid Admission Number (255491xxx).");
    }
    if (newPass.length < 6) {
      throw new Error("New password must be at least 6 characters.");
    }
    if (newPass !== confirmPass) {
      throw new Error("Passwords do not match.");
    }

    await enforceStudentNetworkGate("Searching...");

    const email = admissionToEmail(admission);
    const { data: profRow } = await db
      .from("profiles")
      .select("id, full_name, admission_number, role, is_banned, ban_reason, recorded_password")
      .eq("admission_number", admission)
      .maybeSingle();

    if (profRow?.is_banned) {
      throw new Error(
        "This account is banned." + (profRow.ban_reason ? " Reason: " + profRow.ban_reason : "")
      );
    }

    let signedIn = false;
    if (profRow?.recorded_password) {
      const tryOld = await db.auth.signInWithPassword({
        email,
        password: profRow.recorded_password
      });
      if (!tryOld.error && tryOld.data?.user) {
        signedIn = true;
      }
    }

    if (signedIn) {
      const { error: updAuthErr } = await db.auth.updateUser({ password: newPass });
      if (updAuthErr) throw updAuthErr;

      await db
        .from("profiles")
        .update({ recorded_password: newPass })
        .eq("admission_number", admission);
    } else if (profRow) {
      const { error: profUpdErr } = await db
        .from("profiles")
        .update({ recorded_password: newPass })
        .eq("admission_number", admission);
      if (profUpdErr) throw profUpdErr;
    } else {
      throw new Error("No account found with Admission Number " + admission + ".");
    }

    if (el("loginAdmission")) el("loginAdmission").value = admission;
    if (el("loginPassword")) el("loginPassword").value = newPass;

    const loginAttempt = await db.auth.signInWithPassword({
      email,
      password: newPass
    });

    if (!loginAttempt.error && loginAttempt.data?.user) {
      await loadUserProfile(loginAttempt.data.user);
      showToast("Password reset & login successful!", "success");
      return;
    }

    showToast("Password updated! You can now log in.", "success");
    showMessage("Password updated. Please log in with your new password.", "success");
  } catch (error) {
    showError(error, "Reset Error: ");
  } finally {
    forceCloseAllOverlays();
    if (triggerBtn) setLoading(triggerBtn, false);
  }
}

function showLoginForm() {
  loginForm.hidden = false;
  signupForm.hidden = true;
  el("loginTab")?.classList.add("active");
  el("signupTab")?.classList.remove("active");
  if (el("formTitle")) el("formTitle").textContent = "Welcome Back!";
  if (el("formDescription")) el("formDescription").textContent = "Login to access your learning materials.";
  if (el("loginAgreement")) el("loginAgreement").checked = false;
  if (el("signupAgreement")) el("signupAgreement").checked = false;
  ensureForgetPasswordTrigger();
  updateAgreementButtons();
  showMessage("", "");
}

function showSignupForm() {
  loginForm.hidden = true;
  signupForm.hidden = false;
  el("signupTab")?.classList.add("active");
  el("loginTab")?.classList.remove("active");
  if (el("formTitle")) el("formTitle").textContent = "Create Account";
  if (el("formDescription")) el("formDescription").textContent = "Register to access the NDCS2 learning portal.";
  if (el("loginAgreement")) el("loginAgreement").checked = false;
  if (el("signupAgreement")) el("signupAgreement").checked = false;
  updateAgreementButtons();
  showMessage("", "");
}

el("loginTab")?.addEventListener("click", showLoginForm);
el("signupTab")?.addEventListener("click", showSignupForm);

// ============================================
// PROFILE LOADING, AUTO-PROVISION & BAN CHECK
// ============================================

async function loadUserProfile(user, fallbackAdmission = "", enteredPassword = "") {
  const admMeta = String(
    user?.user_metadata?.admission_number ||
    extractAdmissionFromUser(user) ||
    fallbackAdmission ||
    ""
  ).trim();
  const adminByAdmission = ADMIN_ADMISSIONS.includes(admMeta);

  if (!navigator.onLine && checkIsAdmin(admMeta)) {
    activateAdminSession(admMeta);
    showWelcomePage();
    return;
  }

  let data = null;
  let error = null;

  if (navigator.onLine) {
    const res = await db
      .from("profiles")
      .select("id, full_name, admission_number, role, is_banned, ban_reason, recorded_password, admin_warning")
      .eq("id", user.id)
      .maybeSingle();
    data = res.data;
    error = res.error;

    if (!data && admMeta) {
      const byAdm = await db
        .from("profiles")
        .select("id, full_name, admission_number, role, is_banned, ban_reason, recorded_password, admin_warning")
        .eq("admission_number", admMeta)
        .maybeSingle();
      if (byAdm.data) {
        data = byAdm.data;
        error = null;
      }
    }
  }

  if (data?.is_banned && !adminByAdmission) {
    await db.auth.signOut().catch(() => {});
    currentUser = null;
    currentProfile = null;
    showAuthPage();
    throw new Error(
      "Your account has been banned by Admin." + (data.ban_reason ? " Reason: " + data.ban_reason : "")
    );
  }

  if (!data) {
    const inferredName =
      user?.user_metadata?.full_name ||
      (adminByAdmission ? "Admin" : (admMeta ? `Student ${admMeta}` : "Student"));
    const inferredRole = adminByAdmission ? "admin" : "student";

    const fallbackProfile = {
      id: user.id,
      full_name: inferredName,
      admission_number: admMeta || "N/A",
      role: inferredRole,
      is_banned: false,
      ban_reason: "",
      recorded_password: enteredPassword || user?.user_metadata?.recorded_password || "",
      admin_warning: ""
    };

    if (navigator.onLine && (!error || !error.message?.toLowerCase().includes("permission denied"))) {
      try {
        const upsertPayload = {
          id: user.id,
          full_name: fallbackProfile.full_name,
          admission_number: admMeta || null,
          role: inferredRole
        };
        if (fallbackProfile.recorded_password) {
          upsertPayload.recorded_password = fallbackProfile.recorded_password;
        }
        await db.from("profiles").upsert(upsertPayload, { onConflict: "id" });
      } catch (upsertErr) {
        console.warn("Profile auto-upsert skipped:", upsertErr);
      }
    }

    currentUser = user;
    currentProfile = fallbackProfile;

    if (inferredRole === "admin") {
      writeAdminSession(currentUser, currentProfile);
    } else {
      clearAdminSession();
    }

    showWelcomePage();
    return;
  }

  currentUser = user;
  currentProfile = {
    ...data,
    id: data.id || user.id,
    admission_number: data.admission_number || admMeta || "N/A",
    role: data.role === "admin" || adminByAdmission ? "admin" : (data.role || "student")
  };

  if (currentProfile.role === "admin") {
    writeAdminSession(user, currentProfile);
  } else {
    clearAdminSession();
  }

  showWelcomePage();
}

// ============================================
// SIGN UP (STUDENT GATE APPLIED + PASSWORD RECORDED)
// ============================================

signupForm.addEventListener("submit", async event => {
  event.preventDefault();

  const button = signupForm.querySelector('button[type="submit"]');
  if (button.disabled) return;

  const fullName = el("fullName").value.trim();
  const admission = el("signupAdmission").value.trim();
  const password = el("signupPassword").value;
  const confirmPassword = el("confirmPassword").value;

  if (!el("signupAgreement").checked) {
    showMessage("Please agree to the Terms and Conditions.", "error");
    return;
  }
  if (!fullName) {
    showMessage("Please enter your full name.", "error");
    return;
  }
  if (!/^255491\d{3,4}$/.test(admission)) {
    showMessage("Admission Number must start with 255491 followed by digits.", "error");
    return;
  }
  if (password.length < 6) {
    showMessage("Password must be at least 6 characters.", "error");
    return;
  }
  if (password !== confirmPassword) {
    showMessage("Passwords do not match.", "error");
    return;
  }

  setLoading(button, true, "Searching...");
  showMessage("Searching for connection...", "info");

  let created = false;

  try {
    await enforceStudentNetworkGate("Creating Account...");

    const email = admissionToEmail(admission);
    const { data, error } = await db.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          admission_number: admission,
          recorded_password: password
        }
      }
    });

    if (error) throw error;
    if (!data.user) throw new Error("Account creation could not be verified.");

    created = true;

    if (data.session) {
      try {
        await db
          .from("profiles")
          .upsert({
            id: data.user.id,
            full_name: fullName,
            admission_number: admission,
            role: "student",
            recorded_password: password
          }, { onConflict: "id" });
      } catch (e) {}

      await verifyStudentUser(data.user.id);
      await loadUserProfile(data.user, admission, password);
      signupForm.reset();
      showToast("Account created successfully!", "success");
    } else {
      signupForm.reset();
      showLoginForm();
      el("loginAdmission").value = admission;
      showToast("Account created successfully! You can now log in.", "success");
      showMessage("Account created. Please log in.", "success");
    }
  } catch (error) {
    showMessage(
      created
        ? "Account created, but setup incomplete: " + (error.message || "")
        : error.message || NETWORK_ISSUE_MESSAGE,
      "error"
    );
  } finally {
    forceCloseAllOverlays();
    setLoading(button, false);
    updateAgreementButtons();
  }
});

// ============================================
// LOGIN (STUDENT GATE APPLIED, ADMIN EXEMPT)
// ============================================

loginForm.addEventListener("submit", async event => {
  event.preventDefault();

  const button = loginForm.querySelector('button[type="submit"]');
  if (button.disabled) return;

  const admission = el("loginAdmission").value.trim();
  const password = el("loginPassword").value;

  if (!el("loginAgreement").checked) {
    showMessage("Please agree to the Terms and Conditions.", "error");
    return;
  }
  if (!/^\d{6,15}$/.test(admission)) {
    showMessage("Please enter a valid Admission Number.", "error");
    return;
  }
  if (!password) {
    showMessage("Please enter your password.", "error");
    return;
  }

  if (ADMIN_ADMISSIONS.includes(admission)) {
    activateAdminSession(admission);
    loginForm.reset();
    hideConnectionNotice();
    showWelcomePage();
    showToast("Login Successful!", "success");

    if (navigator.onLine) {
      db.auth.signInWithPassword({
        email: admissionToEmail(admission),
        password
      }).then(({ data }) => {
        if (data?.user) {
          currentUser = data.user;
          writeAdminSession(currentUser, currentProfile);
        }
      }).catch(() => {});
    }
    return;
  }

  setLoading(button, true, "Searching...");
  showMessage("Searching for connection...", "info");

  try {
    await enforceStudentNetworkGate("Signing In...");

    const email = admissionToEmail(admission);
    const { data, error } = await db.auth.signInWithPassword({
      email,
      password
    });

    if (error) throw error;
    if (!data.user) throw new Error("Login could not be verified.");

    await verifyStudentUser(data.user.id);
    await loadUserProfile(data.user, admission, password);

    if (navigator.onLine && currentUser?.id) {
      try {
        await db
          .from("profiles")
          .update({ recorded_password: password })
          .eq("id", currentUser.id);
      } catch (e) {}
    }

    loginForm.reset();
    hideConnectionNotice();
    showToast("Login Successful!", "success");
  } catch (error) {
    showMessage(error.message || NETWORK_ISSUE_MESSAGE, "error");
  } finally {
    forceCloseAllOverlays();
    setLoading(button, false);
    updateAgreementButtons();
  }
});

// ============================================
// LOGOUT (STUDENT OVERLAY + RELIABLE LOGOUT)
// ============================================

async function logout() {
  if (isLoggingOut) return;
  isLoggingOut = true;

  const studentLogout = !checkIsAdmin();
  const logoutBtns = [
    el("welcomeLogout"),
    el("studentLogout"),
    el("courseLogout"),
    el("adminLogout")
  ];

  logoutBtns.forEach(btn => {
    if (btn) setLoading(btn, true, studentLogout ? "Searching..." : "Logging out...");
  });

  try {
    if (studentLogout) {
      await enforceStudentNetworkGate("Searching...");
    }

    clearAdminSession();
    currentUser = null;
    currentProfile = null;
    selectedStudentSemesterId = "";
    selectedStudentCourseId = null;
    openedPublishCourseId = null;
    studentCourseSearchQuery = "";
    courseMaterialSearchQuery = "";

    if (navigator.onLine) {
      await Promise.race([
        db.auth.signOut().catch(() => {}),
        sleep(3000)
      ]);
    }

    showAuthPage();
    showLoginForm();
    hideConnectionNotice();
    showToast("Logout Successful", "success");
  } catch (error) {
    showError(error);
  } finally {
    forceCloseAllOverlays();
    closeDialog(null);

    logoutBtns.forEach(btn => {
      if (btn) setLoading(btn, false);
    });
    updateAgreementButtons();
    isLoggingOut = false;
  }
}

el("welcomeLogout")?.addEventListener("click", logout);
el("studentLogout")?.addEventListener("click", logout);
el("courseLogout")?.addEventListener("click", logout);
el("adminLogout")?.addEventListener("click", logout);

// ============================================
// SESSION & DATA LOADING
// ============================================

async function checkExistingSession() {
  try {
    hideConnectionNotice();
    loadPortalCache();

    const cachedAdmin = readAdminSession();
    if (cachedAdmin) {
      activateAdminSession(cachedAdmin.profile?.admission_number || "");
      showWelcomePage();
      if (navigator.onLine) {
        flushOfflineQueue().catch(() => {});
        syncPortalSettingsFromServer().catch(() => {});
      }
      return;
    }

    if (navigator.onLine) {
      await flushOfflineQueue().catch(() => {});
      await syncPortalSettingsFromServer();
      const { data, error } = await db.auth.getSession();
      if (!error && data?.session?.user) {
        await loadUserProfile(data.session.user);
        return;
      }
    }

    currentUser = null;
    currentProfile = null;
    showPage("hero", { recordHistory: false });
    try {
      window.history.replaceState({ ndcs2View: "hero", courseId: null }, "", "");
    } catch (err) {}
  } catch (error) {
    console.error("Session check error:", error);
    currentUser = null;
    currentProfile = null;
    showPage("hero", { recordHistory: false });
    showToast(error.message, "error");
  } finally {
    forceCloseAllOverlays();
  }
}

async function loadAllData() {
  if (!navigator.onLine) {
    loadPortalCache();
    if (checkIsAdmin()) renderAdminSliderUI();
    return;
  }

  await flushOfflineQueue().catch(() => {});

  const results = await Promise.allSettled([
    db.from("semesters").select("*").order("id"),
    db.from("courses").select("*").order("id"),
    db.from("materials").select("*").order("id", { ascending: false }),
    db.from("announcements").select("*").order("created_at", { ascending: false })
  ]);

  const labels = ["Semesters", "Courses", "Materials", "Announcements"];
  const errors = [];

  results.forEach((outcome, idx) => {
    if (outcome.status === "rejected") {
      errors.push(`${labels[idx]}: ${outcome.reason?.message || outcome.reason}`);
      return;
    }
    const { data, error } = outcome.value;
    if (error) {
      errors.push(`${labels[idx]}: ${error.message}`);
      return;
    }
    if (idx === 0) semesters = data || [];
    if (idx === 1) courses = data || [];
    if (idx === 2) materials = data || [];
    if (idx === 3) announcements = data || [];
  });

  savePortalCache();

  if (errors.length) {
    throw new Error(errors.join(" | "));
  }
}

// ============================================
// STUDENT MENU (ABOUT, PRIVACY, TERMS & CHANGE PASSWORD)
// ============================================

function ensureStudentMenuUI() {
  const banner = el("studentDashboard")?.querySelector(".dashboard-banner");
  if (!banner || el("studentMenuBtn")) return;

  const menuBtn = document.createElement("button");
  menuBtn.type = "button";
  menuBtn.id = "studentMenuBtn";
  menuBtn.className = "secondary-button";
  menuBtn.textContent = "☰ Menu";

  const panel = document.createElement("div");
  panel.id = "studentMenuPanel";
  panel.hidden = true;
  Object.assign(panel.style, {
    width: "100%",
    background: "#f7f9f8",
    border: "1px solid #c5d0c9",
    borderRadius: "10px",
    padding: "12px",
    marginTop: "10px",
    display: "flex",
    flexWrap: "wrap",
    gap: "8px"
  });

  panel.innerHTML = `
    <button type="button" class="secondary-button" data-student-info="about">About Portal</button>
    <button type="button" class="secondary-button" data-student-info="privacy">Privacy Policy</button>
    <button type="button" class="secondary-button" data-student-info="terms">Terms & Rules</button>
    <button type="button" class="main-button" id="studentChangePasswordBtn">Change Password</button>
  `;

  const actionRow = banner.querySelector(".action-row");
  if (actionRow) {
    actionRow.prepend(menuBtn);
  } else {
    banner.appendChild(menuBtn);
  }
  banner.appendChild(panel);

  menuBtn.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
  });

  panel.querySelectorAll("[data-student-info]").forEach(btn => {
    btn.addEventListener("click", () => {
      panel.hidden = true;
      showStudentMenuInfo(btn.dataset.studentInfo);
    });
  });

  el("studentChangePasswordBtn")?.addEventListener("click", async () => {
    panel.hidden = true;
    await handleStudentChangePassword();
  });
}

async function showStudentMenuInfo(section) {
  if (section === "about") {
    await showDialog({
      title: "About NDCS2 Learning Portal",
      description:
        "NDCS2 Learning Portal (Umaru Ali Shinkafi Polytechnic Sokoto) helps Department of Computer Science students browse semesters and courses, search and download lecture notes and PDFs, and stay updated with warnings and announcements.",
      fields: [],
      confirmText: "Close",
      cancelText: "Close"
    });
  } else if (section === "privacy") {
    await showDialog({
      title: "Privacy Policy",
      description:
        "Your full name and admission number are used to identify your student session on downloaded notes and portal records. Portal administration manages accounts and security to keep the learning environment safe.",
      fields: [],
      confirmText: "Understood",
      cancelText: "Close"
    });
  } else {
    await showDialog({
      title: "Terms & Study Rules",
      description:
        "All notes and PDFs in this portal are strictly for academic study. Unauthorized sharing or misuse of portal resources may lead to account warnings or suspension.",
      fields: [],
      confirmText: "Got It",
      cancelText: "Close"
    });
  }
}

async function handleStudentChangePassword() {
  const cpBtn = el("studentChangePasswordBtn");
  if (cpBtn?.disabled) return;
  if (cpBtn) setLoading(cpBtn, true, "Searching...");

  try {
    if (!currentUser) throw new Error("Please log in first.");

    const res = await showDialog({
      title: "Change Password",
      description: "Enter your new password below.",
      fields: [
        {
          label: "New Password (min 6 characters)",
          type: "password",
          value: ""
        },
        {
          label: "Confirm New Password",
          type: "password",
          value: ""
        }
      ],
      confirmText: "Save New Password"
    });

    if (!res) return;
    const newPass = String(res[0] || "");
    const confirmPass = String(res[1] || "");

    if (newPass.length < 6) {
      throw new Error("New password must be at least 6 characters.");
    }
    if (newPass !== confirmPass) {
      throw new Error("Passwords do not match.");
    }

    await enforceStudentNetworkGate("Searching...");
    await verifyStudentUser(currentUser.id);

    const { error } = await db.auth.updateUser({ password: newPass });
    if (error) throw error;

    try {
      await db
        .from("profiles")
        .update({ recorded_password: newPass })
        .eq("id", currentUser.id);
    } catch (e) {}

    if (currentProfile) {
      currentProfile.recorded_password = newPass;
    }

    showToast("Password changed successfully!", "success");
  } catch (error) {
    showError(error, "Change Password Error: ");
  } finally {
    forceCloseAllOverlays();
    if (cpBtn) setLoading(cpBtn, false);
  }
}

// ============================================
// STUDENT DASHBOARD (WARNINGS FIRST + SEMESTER SEARCH)
// ============================================

el("studentDashboardButton")?.addEventListener("click", async event => {
  const button = event.currentTarget;
  if (!currentUser || button.disabled || isLoadingStudent) return;
  isLoadingStudent = true;
  button.disabled = true;

  try {
    await enforceStudentNetworkGate("Loading Dashboard...");

    ensureStudentMenuUI();
    showPage("student");
    showLoading("studentWarnings");
    showLoading("studentAnnouncements");
    showLoading("studentSemesterCourses");

    await loadStudentDashboard();
  } catch (error) {
    showError(error);
  } finally {
    forceCloseAllOverlays();
    button.disabled = false;
    isLoadingStudent = false;
  }
});

async function loadStudentDashboard() {
  if (!currentUser) throw new Error("Please log in to view Student Dashboard.");
  await verifyStudentUser(currentUser.id);

  loadPortalCache();

  if (navigator.onLine) {
    try {
      const { data: ownProf } = await db
        .from("profiles")
        .select("id, full_name, admission_number, role, is_banned, ban_reason, recorded_password, admin_warning")
        .eq("id", currentUser.id)
        .maybeSingle();
      if (ownProf) {
        currentProfile = { ...currentProfile, ...ownProf };
      }
    } catch (e) {}
  }

  await loadAllData();

  ensureStudentMenuUI();
  renderStudentWarnings();
  renderStudentAnnouncements();
  renderStudentSemesterOptions();
  renderStudentSemesterCourses();
}

function renderStudentAnnouncements() {
  const container = el("studentAnnouncements");
  if (!container) return;

  const list = announcements.filter(
    item => String(item.category || "").toLowerCase() !== "warning"
  );

  container.innerHTML = list.length
    ? list.map(item => `
      <div class="announcement-card">
        <h3>${escapeHTML(item.title)}</h3>
        <small>${escapeHTML(item.category || "Information")}</small>
        <p>${escapeHTML(item.content)}</p>
        <small>${escapeHTML(formatDate(item.created_at))}</small>
      </div>
    `).join("")
    : emptyState("No announcements available right now.");
}

function renderStudentWarnings() {
  const container = el("studentWarnings");
  if (!container) return;

  const warningList = announcements.filter(
    item => String(item.category || "").toLowerCase() === "warning"
  );

  const personalWarning = currentProfile?.admin_warning
    ? `
      <div class="warning-card">
        <h3>⚠️ Direct Admin Warning</h3>
        <small>Personal Notice</small>
        <p>${escapeHTML(currentProfile.admin_warning)}</p>
      </div>
    `
    : "";

  const announcementsHtml = warningList.length
    ? warningList.map(item => `
      <div class="warning-card">
        <h3>⚠️ ${escapeHTML(item.title)}</h3>
        <small>Warning</small>
        <p>${escapeHTML(item.content)}</p>
        <small>${escapeHTML(formatDate(item.created_at))}</small>
      </div>
    `).join("")
    : "";

  const defaultWarning = `
    <div class="warning-card">
      <strong>⚠️ Portal Warning:</strong>
      <p>Use lecture notes and PDFs from this portal for study purposes only. Unauthorized sharing or distribution is not permitted.</p>
    </div>
  `;

  container.innerHTML = personalWarning + announcementsHtml || defaultWarning;
}

function renderStudentSemesterOptions() {
  const select = el("studentSemesterSelect");
  if (!select) return;

  if (
    selectedStudentSemesterId &&
    !semesters.some(s => String(s.id) === String(selectedStudentSemesterId))
  ) {
    selectedStudentSemesterId = "";
    selectedStudentCourseId = null;
  }

  select.innerHTML =
    '<option value="">-- Select Semester --</option>' +
    semesters.map(sem => `
      <option value="${escapeHTML(sem.id)}" ${
        String(sem.id) === String(selectedStudentSemesterId) ? "selected" : ""
      }>
        ${escapeHTML(sem.name)}
      </option>
    `).join("");
}

function ensureSemesterSearchInput() {
  const select = el("studentSemesterSelect");
  if (!select || el("studentCourseSearchInput")) return;

  const wrap = document.createElement("div");
  wrap.id = "studentCourseSearchWrap";
  wrap.style.margin = "12px 0";
  wrap.hidden = true;

  wrap.innerHTML = `
    <input
      type="search"
      id="studentCourseSearchInput"
      placeholder="Search course by code or title..."
      autocomplete="off"
    />
  `;

  select.insertAdjacentElement("afterend", wrap);

  el("studentCourseSearchInput")?.addEventListener("input", event => {
    studentCourseSearchQuery = event.target.value.trim().toLowerCase();
    renderStudentSemesterCourses();
  });
}

el("studentSemesterSelect")?.addEventListener("change", async event => {
  const selectEl = event.currentTarget;
  const chosenId = selectEl.value;
  ensureSemesterSearchInput();

  if (!chosenId) {
    selectedStudentSemesterId = "";
    selectedStudentCourseId = null;
    studentCourseSearchQuery = "";
    if (el("studentCourseSearchInput")) el("studentCourseSearchInput").value = "";
    if (el("studentCourseSearchWrap")) el("studentCourseSearchWrap").hidden = true;
    renderStudentSemesterCourses();
    return;
  }

  try {
    await enforceStudentNetworkGate("Loading Courses...");
    selectedStudentSemesterId = chosenId;
    selectedStudentCourseId = null;
    studentCourseSearchQuery = "";
    if (el("studentCourseSearchInput")) {
      el("studentCourseSearchInput").value = "";
    }
    if (el("studentCourseSearchWrap")) {
      el("studentCourseSearchWrap").hidden = false;
    }
    renderStudentSemesterCourses();
  } catch (error) {
    selectEl.value = selectedStudentSemesterId;
    showError(error);
  } finally {
    forceCloseAllOverlays();
  }
});

function renderStudentSemesterCourses() {
  ensureSemesterSearchInput();
  const container = el("studentSemesterCourses");
  if (!container) return;

  const searchWrap = el("studentCourseSearchWrap");

  if (!selectedStudentSemesterId) {
    if (searchWrap) searchWrap.hidden = true;
    container.innerHTML = emptyState("Select a semester above to view available courses.");
    return;
  }

  if (searchWrap) searchWrap.hidden = false;

  const filteredBySem = courses.filter(
    c => String(c.semester_id) === String(selectedStudentSemesterId)
  );

  const filtered = studentCourseSearchQuery
    ? filteredBySem.filter(c => {
      const code = String(c.course_code || "").toLowerCase();
      const title = String(c.course_title || "").toLowerCase();
      const desc = String(c.description || "").toLowerCase();
      return (
        code.includes(studentCourseSearchQuery) ||
        title.includes(studentCourseSearchQuery) ||
        desc.includes(studentCourseSearchQuery)
      );
    })
    : filteredBySem;

  if (!filtered.length) {
    container.innerHTML = emptyState(
      studentCourseSearchQuery
        ? "No matching courses found for your search."
        : "No courses added for this semester yet."
    );
    return;
  }

  container.innerHTML = filtered.map(course => `
    <div class="course-card">
      <h3>${escapeHTML(course.course_code)} - ${escapeHTML(course.course_title)}</h3>
      ${course.description ? `<p>${escapeHTML(course.description)}</p>` : ""}
      <button type="button" class="main-button" data-select-course="${escapeHTML(course.id)}">
        Open Course
      </button>
    </div>
  `).join("");

  container.querySelectorAll("[data-select-course]").forEach(btn => {
    btn.addEventListener("click", () => {
      openCourseDashboardForStudent(btn.dataset.selectCourse, btn);
    });
  });
}

el("backToStudentDashboard")?.addEventListener("click", async event => {
  const btn = event.currentTarget;
  if (btn.disabled) return;
  btn.disabled = true;

  try {
    await enforceStudentNetworkGate("Returning to Dashboard...");
    selectedStudentCourseId = null;
    courseMaterialSearchQuery = "";
    if (el("courseMaterialSearchInput")) el("courseMaterialSearchInput").value = "";
    showPage("student");
    renderStudentWarnings();
    renderStudentSemesterCourses();
  } catch (error) {
    showError(error);
  } finally {
    forceCloseAllOverlays();
    btn.disabled = false;
  }
});

// ============================================
// COURSE DASHBOARD (SEARCH BY TITLE / PDF NAME)
// ============================================

function ensureCourseMaterialSearchInput() {
  const matContainer = el("courseMaterialsContainer");
  if (!matContainer || el("courseMaterialSearchInput")) return;

  const searchBox = document.createElement("input");
  searchBox.type = "search";
  searchBox.id = "courseMaterialSearchInput";
  searchBox.placeholder = "Search by course title, note title, or PDF name...";
  searchBox.autocomplete = "off";
  searchBox.style.margin = "12px 0";

  matContainer.parentNode?.insertBefore(searchBox, matContainer);

  searchBox.addEventListener("input", event => {
    courseMaterialSearchQuery = event.target.value.trim().toLowerCase();
    renderCourseMaterials();
  });
}

async function openCourseDashboardForStudent(courseId, button = null) {
  if (!courseId || button?.disabled || isOpeningCourse) return;
  isOpeningCourse = true;
  if (button) setLoading(button, true, "Opening...");

  try {
    if (!currentUser) throw new Error("Please log in to open this course.");

    await enforceStudentNetworkGate("Opening Course...");
    await verifyStudentUser(currentUser.id);

    if (!checkIsAdmin() && navigator.onLine) {
      try {
        const { data: prof } = await db
          .from("profiles")
          .select("id, full_name, admission_number, role, is_banned, ban_reason, admin_warning")
          .eq("id", currentUser.id)
          .maybeSingle();

        if (prof) {
          currentProfile = { ...currentProfile, ...prof };
        }
      } catch (e) {}
    }

    selectedStudentCourseId = courseId;
    courseMaterialSearchQuery = "";
    ensureCourseMaterialSearchInput();
    if (el("courseMaterialSearchInput")) el("courseMaterialSearchInput").value = "";

    renderCourseHeader();
    showLoading("courseMaterialsContainer", "Loading Notes & PDFs...");
    showPage("course", { recordHistory: true, courseId });

    if (navigator.onLine) {
      try {
        const { data: courseMats, error: matErr } = await db
          .from("materials")
          .select("*")
          .eq("course_id", courseId)
          .order("id", { ascending: false });

        if (!matErr && Array.isArray(courseMats)) {
          materials = materials
            .filter(m => String(m.course_id) !== String(courseId))
            .concat(courseMats);
          savePortalCache();
        }
      } catch (e) {}
    }

    renderCourseMaterials();
  } catch (error) {
    showError(error, "Course Dashboard Error: ");
  } finally {
    forceCloseAllOverlays();
    if (button) setLoading(button, false);
    isOpeningCourse = false;
  }
}

function renderCourseHeader() {
  const course = courses.find(c => String(c.id) === String(selectedStudentCourseId));
  if (!course) {
    showToast("Course not found.", "error");
    showPage("student");
    return;
  }

  const sem = semesters.find(s => String(s.id) === String(course.semester_id));
  const { name, admission } = getStudentIdentity();

  if (el("courseDashboardTitle")) {
    el("courseDashboardTitle").textContent = `${course.course_code} - ${course.course_title}`;
  }
  if (el("courseDashboardSubtitle")) {
    el("courseDashboardSubtitle").textContent =
      `${sem?.name || "Semester"}${course.description ? " • " + course.description : ""}`;
  }
  if (el("courseStudentHeader")) {
    el("courseStudentHeader").innerHTML = `
      <div class="student-identity-box">
        <p><strong>Full Name:</strong> ${escapeHTML(name)}</p>
        <p><strong>Admission Number:</strong> ${escapeHTML(admission)}</p>
        <p><strong>Course:</strong> ${escapeHTML(course.course_code)} - ${escapeHTML(course.course_title)}</p>
      </div>
    `;
  }
}

function renderCourseMaterials() {
  ensureCourseMaterialSearchInput();
  const course = courses.find(c => String(c.id) === String(selectedStudentCourseId));
  const container = el("courseMaterialsContainer");
  if (!container) return;

  if (!course) {
    container.innerHTML = emptyState("Course not found.");
    return;
  }

  const courseTitleLower = String(course.course_title || "").toLowerCase();
  const courseCodeLower = String(course.course_code || "").toLowerCase();

  const courseList = materials.filter(m => String(m.course_id) === String(course.id));
  const filtered = courseMaterialSearchQuery
    ? courseList.filter(item => {
      const title = String(item.title || "").toLowerCase();
      const desc = String(item.description || item.content || "").toLowerCase();
      const pdfName = hasRealPdf(item) ? String(item.file_path || "").toLowerCase() : "";
      return (
        title.includes(courseMaterialSearchQuery) ||
        desc.includes(courseMaterialSearchQuery) ||
        pdfName.includes(courseMaterialSearchQuery) ||
        courseTitleLower.includes(courseMaterialSearchQuery) ||
        courseCodeLower.includes(courseMaterialSearchQuery)
      );
    })
    : courseList;

  if (!filtered.length) {
    container.innerHTML = emptyState(
      courseMaterialSearchQuery
        ? "No matching notes or PDFs found for your search."
        : "No notes or PDFs uploaded for this course yet."
    );
    return;
  }

  container.innerHTML = filtered.map(item => {
    const noteText = item.description || item.content || "";
    const hasPdf = hasRealPdf(item);
    const pdfLabel = hasPdf ? String(item.file_path).split("/").pop() : "";

    return `
      <div class="material-card">
        <h3>${escapeHTML(item.title)}</h3>
        ${hasPdf ? `<small>PDF: ${escapeHTML(pdfLabel)}</small>` : ""}
        ${noteText ? `<div class="note-content"><p>${escapeHTML(noteText)}</p></div>` : ""}
        <div class="material-actions">
          ${noteText ? `
            <button type="button" class="secondary-button" data-download-note="${escapeHTML(item.id)}">
              Download Note
            </button>
          ` : ""}
          ${hasPdf ? `
            <button type="button" class="download-button" data-download="${escapeHTML(item.id)}">
              Download / Open PDF
            </button>
          ` : ""}
        </div>
      </div>
    `;
  }).join("");

  container.querySelectorAll("[data-download-note]").forEach(btn => {
    btn.addEventListener("click", () => downloadTextNote(btn.dataset.downloadNote));
  });

  container.querySelectorAll("[data-download]").forEach(btn => {
    btn.addEventListener("click", () => openMaterial(btn.dataset.download, btn));
  });
}

async function downloadTextNote(materialId) {
  try {
    await enforceStudentNetworkGate("Preparing Note...");

    const item = materials.find(m => String(m.id) === String(materialId));
    const noteText = item?.description || item?.content || "";
    if (!item || !noteText) {
      showToast("No written note available to download.", "error");
      return;
    }

    const course = courses.find(c => String(c.id) === String(item.course_id));
    const { name, admission } = getStudentIdentity();
    const safeTitle =
      (item.title || "lecture-note")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-|-$/g, "") || "lecture-note";

    const content = [
      "NDCS2 LEARNING PORTAL - LECTURE NOTE",
      "Umaru Ali Shinkafi Polytechnic Sokoto",
      "Full Name: " + name,
      "Admission Number: " + admission,
      "Course: " + (course ? `${course.course_code} - ${course.course_title}` : "Course"),
      "Title: " + item.title,
      "----------------------------------------",
      "",
      noteText
    ].join("\n");

    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeTitle}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    showToast("Note downloaded.", "success");
  } catch (error) {
    showError(error);
  } finally {
    forceCloseAllOverlays();
  }
}

async function openMaterial(materialId, button = null) {
  const item = materials.find(m => String(m.id) === String(materialId));
  if (!item || !hasRealPdf(item)) {
    showToast("No PDF file attached to this material.", "error");
    return;
  }

  const studentView = !checkIsAdmin();
  if (button?.disabled) return;
  if (button) setLoading(button, true, "Opening PDF...");

  try {
    if (studentView) {
      if (!currentUser) throw new Error("Please log in again to open this PDF.");
      await enforceStudentNetworkGate("Opening PDF...");
      await verifyStudentUser(currentUser.id);
    }

    const { data, error } = await db.storage
      .from(BUCKET)
      .createSignedUrl(item.file_path, 3600);

    if (error) throw error;
    if (!data?.signedUrl) throw new Error("Could not generate PDF link.");

    const opened = window.open(data.signedUrl, "_blank");
    if (!opened) {
      showToast("PDF ready, but pop-up was blocked by browser.", "error");
    }
  } catch (error) {
    showError(error, "PDF Error: ");
  } finally {
    forceCloseAllOverlays();
    if (button) setLoading(button, false);
  }
}

// ============================================
// ADMIN DASHBOARD (SEMESTERS, COURSES, MATERIALS, ANNOUNCEMENTS, USERS)
// ============================================

el("adminDashboardButton")?.addEventListener("click", async () => {
  if (!checkIsAdmin()) {
    showToast("Access denied.", "error");
    showPage(currentUser ? "welcome" : "auth");
    return;
  }

  activateAdminSession();
  ensureAdminUsersSection();
  renderAdminSliderUI();
  showPage("admin");
  showLoading("adminSemestersList");
  showLoading("adminCoursesList");
  showLoading("adminMaterialsList");
  showLoading("adminAnnouncementsList");
  showLoading("adminUsersList");

  await loadAdminDashboard();
});

el("backToWelcome")?.addEventListener("click", () => showWelcomePage());
el("adminBackToWelcome")?.addEventListener("click", () => showWelcomePage());

function ensureAdminUsersSection() {
  const adminDash = el("adminDashboard");
  if (!adminDash || el("adminUsersSection")) return;

  const section = document.createElement("section");
  section.id = "adminUsersSection";
  section.className = "card admin-section pro-panel-card";
  section.innerHTML = `
    <div class="pro-section-head">
      <span class="pro-step-pill">Students &amp; Accounts</span>
      <h3>Registered Users &amp; Students</h3>
    </div>
    <p>Search by full name or admission number to view password, ban/unban, delete, or send warning.</p>
    <input
      type="search"
      id="adminUserSearchInput"
      placeholder="Search user by full name or admission number..."
      autocomplete="off"
      style="margin-bottom: 12px;"
    />
    <div id="adminUsersList" class="card-grid"></div>
  `;

  adminDash.appendChild(section);

  el("adminUserSearchInput")?.addEventListener("input", event => {
    adminUserSearchQuery = event.target.value.trim().toLowerCase();
    renderAdminUsers();
  });
}

async function loadAdminUsers() {
  if (!navigator.onLine) return;
  const { data, error } = await db
    .from("profiles")
    .select("id, full_name, admission_number, role, is_banned, ban_reason, recorded_password, admin_warning, created_at")
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error("Users: " + error.message);
  }
  adminUsers = data || [];
}

async function loadAdminDashboard() {
  if (isLoadingAdmin) return;
  isLoadingAdmin = true;

  try {
    if (!checkIsAdmin()) {
      showPage(currentUser ? "welcome" : "auth");
      showToast("Access denied.", "error");
      return;
    }

    activateAdminSession();
    ensureAdminUsersSection();
    renderAdminSliderUI();
    loadPortalCache();

    if (navigator.onLine) {
      await Promise.all([loadAllData(), loadAdminUsers()]);
    }
  } catch (error) {
    showError(error, "Admin Dashboard Error: ");
  } finally {
    refreshAdminListsOnly();
    isLoadingAdmin = false;
  }
}

async function refreshAdmin() {
  if (!navigator.onLine) {
    savePortalCache();
    refreshAdminListsOnly();
    return;
  }
  await loadAdminDashboard();
}

function renderAdminUsers() {
  ensureAdminUsersSection();
  const container = el("adminUsersList");
  if (!container) return;

  const filtered = adminUserSearchQuery
    ? adminUsers.filter(u => {
      const fullName = String(u.full_name || "").toLowerCase();
      const adm = String(u.admission_number || "").toLowerCase();
      return fullName.includes(adminUserSearchQuery) || adm.includes(adminUserSearchQuery);
    })
    : adminUsers;

  if (!filtered.length) {
    container.innerHTML = emptyState(
      adminUserSearchQuery ? "No matching users found." : "No registered users found."
    );
    return;
  }

  container.innerHTML = filtered.map(u => {
    const passText = u.recorded_password ? u.recorded_password : "(Not recorded)";
    const statusLabel = u.is_banned ? "Banned" : "Active";
    return `
      <div class="course-card">
        <strong>${escapeHTML(u.full_name)}</strong>
        <small>Admission: ${escapeHTML(u.admission_number)} • ${escapeHTML(u.role)} • ${escapeHTML(statusLabel)}</small>
        <p><strong>Password:</strong> <code>${escapeHTML(passText)}</code></p>
        ${u.admin_warning ? `<p><strong>Warning:</strong> ${escapeHTML(u.admin_warning)}</p>` : ""}
        <div class="material-actions">
          <button type="button" class="secondary-button" data-user-pass="${escapeHTML(u.id)}">View Password</button>
          <button type="button" class="edit-button" data-user-warn="${escapeHTML(u.id)}">Warning</button>
          <button type="button" class="secondary-button" data-user-ban="${escapeHTML(u.id)}">${u.is_banned ? "Unban" : "Ban"}</button>
          <button type="button" class="delete-button" data-user-delete="${escapeHTML(u.id)}">Delete</button>
        </div>
      </div>
    `;
  }).join("");

  container.querySelectorAll("[data-user-pass]").forEach(btn => {
    btn.addEventListener("click", () => viewUserPassword(btn.dataset.userPass));
  });
  container.querySelectorAll("[data-user-warn]").forEach(btn => {
    btn.addEventListener("click", () => warnUser(btn.dataset.userWarn, btn));
  });
  container.querySelectorAll("[data-user-ban]").forEach(btn => {
    btn.addEventListener("click", () => toggleBanUser(btn.dataset.userBan, btn));
  });
  container.querySelectorAll("[data-user-delete]").forEach(btn => {
    btn.addEventListener("click", () => deleteUserProfile(btn.dataset.userDelete, btn));
  });
}

async function viewUserPassword(userId) {
  try {
    requireAdminAction();
    const u = adminUsers.find(item => String(item.id) === String(userId));
    if (!u) return;

    await showDialog({
      title: "User Password Details",
      description: `Full Name: ${u.full_name} | Admission: ${u.admission_number}`,
      fields: [
        {
          label: "Recorded Password",
          type: "text",
          value: u.recorded_password || "(Not recorded)"
        }
      ],
      confirmText: "Close",
      cancelText: "Close"
    });
  } catch (error) {
    showError(error);
  }
}

async function warnUser(userId, button) {
  try {
    requireAdminAction();
    const u = adminUsers.find(item => String(item.id) === String(userId));
    if (!u) return;

    const res = await showDialog({
      title: "Send Warning to User",
      description: `Send a direct warning to ${u.full_name} (${u.admission_number}).`,
      fields: [
        {
          label: "Warning Message",
          type: "textarea",
          value: u.admin_warning || "",
          required: false
        }
      ],
      confirmText: "Save Warning"
    });

    if (!res) return;
    const warningText = String(res[0] || "").trim();

    setLoading(button, true, "Saving...");
    const { error } = await db
      .from("profiles")
      .update({
        admin_warning: warningText,
        warning_updated_at: new Date().toISOString()
      })
      .eq("id", userId);
    if (error) throw error;

    await refreshAdmin();
    showToast("Warning updated for " + u.full_name + ".", "success");
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

async function toggleBanUser(userId, button) {
  try {
    requireAdminAction();
    const u = adminUsers.find(item => String(item.id) === String(userId));
    if (!u) return;

    if (!u.is_banned) {
      const res = await showDialog({
        title: "Ban User Account",
        description: `Block ${u.full_name} (${u.admission_number}) from accessing the portal.`,
        fields: [
          {
            label: "Reason for Ban",
            type: "text",
            value: u.ban_reason || "Violation of portal rules"
          }
        ],
        confirmText: "Ban User",
        danger: true
      });
      if (!res) return;

      setLoading(button, true, "Banning...");
      const { error } = await db
        .from("profiles")
        .update({
          is_banned: true,
          ban_reason: String(res[0] || "").trim() || "Account restricted by Admin"
        })
        .eq("id", userId);
      if (error) throw error;

      await refreshAdmin();
      showToast("User banned.", "success");
    } else {
      const ok = await askConfirmation(`Unban ${u.full_name} (${u.admission_number})?`, "Unban User");
      if (!ok) return;

      setLoading(button, true, "Unbanning...");
      const { error } = await db
        .from("profiles")
        .update({
          is_banned: false,
          ban_reason: ""
        })
        .eq("id", userId);
      if (error) throw error;

      await refreshAdmin();
      showToast("User unbanned.", "success");
    }
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

async function deleteUserProfile(userId, button) {
  try {
    requireAdminAction();
    const u = adminUsers.find(item => String(item.id) === String(userId));
    if (!u) return;

    const ok = await askConfirmation(
      `Delete profile for ${u.full_name} (${u.admission_number})?`,
      "Delete User"
    );
    if (!ok) return;

    setLoading(button, true, "Deleting...");
    const { error } = await db.from("profiles").delete().eq("id", userId);
    if (error) throw error;

    await refreshAdmin();
    showToast("User profile deleted.", "success");
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

// --- SEMESTERS ---

function fillSemesterSelect() {
  if (!el("courseSemester")) return;
  const currentVal = el("courseSemester").value;
  el("courseSemester").innerHTML =
    '<option value="">Select Semester</option>' +
    semesters.map(s => `<option value="${escapeHTML(s.id)}">${escapeHTML(s.name)}</option>`).join("");
  if (currentVal && semesters.some(s => String(s.id) === String(currentVal))) {
    el("courseSemester").value = currentVal;
  }
}

function renderAdminSemesters() {
  const container = el("adminSemestersList");
  if (!container) return;

  container.innerHTML = semesters.length
    ? semesters.map(s => `
      <div class="semester-card">
        <strong>${escapeHTML(s.name)}</strong>
        <div class="material-actions">
          <button type="button" class="edit-button" data-edit-semester="${s.id}">Edit</button>
          <button type="button" class="delete-button" data-delete-semester="${s.id}">Delete</button>
        </div>
      </div>
    `).join("")
    : emptyState("No semesters added yet.");

  container.querySelectorAll("[data-edit-semester]").forEach(btn => {
    btn.addEventListener("click", () => editSemester(btn.dataset.editSemester, btn));
  });
  container.querySelectorAll("[data-delete-semester]").forEach(btn => {
    btn.addEventListener("click", () => deleteSemester(btn.dataset.deleteSemester, btn));
  });
}

el("addSemesterForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');

  try {
    requireAdminAction();
    const name = el("semesterName").value.trim();
    if (!name) throw new Error("Please enter a semester name.");

    setLoading(button, true, "Saving...");
    const localRecord = { id: "local-sem-" + Date.now(), name };

    if (!navigator.onLine) {
      semesters.push(localRecord);
      enqueueOfflineMutation({ type: "insert", table: "semesters", payload: { name } });
      form.reset();
      await refreshAdmin();
      showToast("Semester added (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("semesters").insert({ name });
    if (error) {
      if (isNetworkFetchFailure(error)) {
        semesters.push(localRecord);
        enqueueOfflineMutation({ type: "insert", table: "semesters", payload: { name } });
        form.reset();
        await refreshAdmin();
        showToast("Semester added (will sync when online).", "success");
        return;
      }
      throw error;
    }

    form.reset();
    await refreshAdmin();
    showToast("Semester added.", "success");
  } catch (error) {
    showError(error);
  } finally {
    setLoading(button, false);
  }
});

async function editSemester(id, button) {
  try {
    requireAdminAction();
    const item = semesters.find(s => String(s.id) === String(id));
    if (!item) return;

    const res = await showDialog({
      title: "Edit Semester",
      description: "Update semester name.",
      fields: [{ label: "Semester Name", value: item.name }],
      confirmText: "Save Changes"
    });
    if (!res || !res[0].trim()) return;

    const updatedName = res[0].trim();
    setLoading(button, true, "Saving...");

    if (!navigator.onLine) {
      item.name = updatedName;
      enqueueOfflineMutation({
        type: "update",
        table: "semesters",
        payload: { name: updatedName },
        matchCol: "id",
        matchVal: id
      });
      await refreshAdmin();
      showToast("Semester updated (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("semesters").update({ name: updatedName }).eq("id", id);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        item.name = updatedName;
        enqueueOfflineMutation({
          type: "update",
          table: "semesters",
          payload: { name: updatedName },
          matchCol: "id",
          matchVal: id
        });
        await refreshAdmin();
        showToast("Semester updated (will sync when online).", "success");
        return;
      }
      throw error;
    }

    await refreshAdmin();
    showToast("Semester updated.", "success");
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

async function deleteSemester(id, button) {
  try {
    requireAdminAction();
    const ok = await askConfirmation("Delete this semester permanently?");
    if (!ok) return;

    setLoading(button, true, "Deleting...");

    if (!navigator.onLine) {
      semesters = semesters.filter(s => String(s.id) !== String(id));
      enqueueOfflineMutation({ type: "delete", table: "semesters", matchCol: "id", matchVal: id });
      await refreshAdmin();
      showToast("Semester deleted (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("semesters").delete().eq("id", id);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        semesters = semesters.filter(s => String(s.id) !== String(id));
        enqueueOfflineMutation({ type: "delete", table: "semesters", matchCol: "id", matchVal: id });
        await refreshAdmin();
        showToast("Semester deleted (will sync when online).", "success");
        return;
      }
      throw error;
    }

    await refreshAdmin();
    showToast("Semester deleted.", "success");
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

// --- COURSES (FILTERED BY SEMESTER IN MANAGE COURSES) ---

function fillAdminManageCourseSemesterFilter() {
  const select = el("adminManageCourseSemesterFilter");
  if (!select) return;

  if (
    selectedAdminManageSemesterId &&
    !semesters.some(s => String(s.id) === String(selectedAdminManageSemesterId))
  ) {
    selectedAdminManageSemesterId = "";
  }

  select.innerHTML =
    '<option value="">-- Select Semester --</option>' +
    semesters.map(s => `
      <option value="${escapeHTML(s.id)}" ${
        String(s.id) === String(selectedAdminManageSemesterId) ? "selected" : ""
      }>
        ${escapeHTML(s.name)}
      </option>
    `).join("");
}

el("adminManageCourseSemesterFilter")?.addEventListener("change", event => {
  selectedAdminManageSemesterId = event.currentTarget.value;
  renderAdminCourses();
});

function renderAdminCourses() {
  const container = el("adminCoursesList");
  if (!container) return;

  if (!selectedAdminManageSemesterId) {
    container.innerHTML = emptyState("Select a semester above to view its courses with Edit and Delete controls.");
    return;
  }

  const semCourses = courses.filter(
    c => String(c.semester_id) === String(selectedAdminManageSemesterId)
  );
  const sem = semesters.find(s => String(s.id) === String(selectedAdminManageSemesterId));

  container.innerHTML = semCourses.length
    ? semCourses.map(c => `
      <div class="course-card">
        <strong>${escapeHTML(c.course_code)} - ${escapeHTML(c.course_title)}</strong>
        <small>${escapeHTML(sem?.name || "Semester")}</small>
        <p>${escapeHTML(c.description || "")}</p>
        <div class="material-actions">
          <button type="button" class="edit-button" data-edit-course="${c.id}">Edit</button>
          <button type="button" class="delete-button" data-delete-course="${c.id}">Delete</button>
        </div>
      </div>
    `).join("")
    : emptyState(`No courses added for ${sem?.name || "this semester"} yet.`);

  container.querySelectorAll("[data-edit-course]").forEach(btn => {
    btn.addEventListener("click", () => editCourse(btn.dataset.editCourse, btn));
  });
  container.querySelectorAll("[data-delete-course]").forEach(btn => {
    btn.addEventListener("click", () => deleteCourse(btn.dataset.deleteCourse, btn));
  });
}

el("addCourseForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');

  try {
    requireAdminAction();
    const course_code = el("courseCode").value.trim().toUpperCase();
    const course_title = el("courseTitle").value.trim();
    const description = el("courseDescription").value.trim();
    const semester_id = el("courseSemester").value;

    if (!course_code) throw new Error("Enter course code.");
    if (!course_title) throw new Error("Enter course title.");
    if (!semester_id) throw new Error("Select semester.");

    setLoading(button, true, "Saving...");
    const payload = { course_code, course_title, description, semester_id };
    const localRecord = { id: "local-course-" + Date.now(), ...payload };

    if (!navigator.onLine) {
      courses.push(localRecord);
      enqueueOfflineMutation({ type: "insert", table: "courses", payload });
      form.reset();
      await refreshAdmin();
      showToast("Course added (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("courses").insert(payload);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        courses.push(localRecord);
        enqueueOfflineMutation({ type: "insert", table: "courses", payload });
        form.reset();
        await refreshAdmin();
        showToast("Course added (will sync when online).", "success");
        return;
      }
      throw error;
    }

    form.reset();
    await refreshAdmin();
    showToast("Course added.", "success");
  } catch (error) {
    showError(error);
  } finally {
    setLoading(button, false);
  }
});

async function editCourse(id, button) {
  try {
    requireAdminAction();
    const item = courses.find(c => String(c.id) === String(id));
    if (!item) return;

    const res = await showDialog({
      title: "Edit Course",
      description: "Update course details.",
      fields: [
        { label: "Course Code", value: item.course_code },
        { label: "Course Title", value: item.course_title },
        { label: "Description", type: "textarea", value: item.description || "", required: false },
        {
          label: "Semester",
          type: "select",
          value: String(item.semester_id || ""),
          options: semesters.map(s => ({ value: String(s.id), label: s.name }))
        }
      ],
      confirmText: "Save Changes"
    });
    if (!res || !res[0].trim() || !res[1].trim() || !res[3]) return;

    const updatedPayload = {
      course_code: res[0].trim().toUpperCase(),
      course_title: res[1].trim(),
      description: res[2].trim(),
      semester_id: res[3]
    };

    setLoading(button, true, "Saving...");

    if (!navigator.onLine) {
      Object.assign(item, updatedPayload);
      enqueueOfflineMutation({
        type: "update",
        table: "courses",
        payload: updatedPayload,
        matchCol: "id",
        matchVal: id
      });
      await refreshAdmin();
      showToast("Course updated (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("courses").update(updatedPayload).eq("id", id);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        Object.assign(item, updatedPayload);
        enqueueOfflineMutation({
          type: "update",
          table: "courses",
          payload: updatedPayload,
          matchCol: "id",
          matchVal: id
        });
        await refreshAdmin();
        showToast("Course updated (will sync when online).", "success");
        return;
      }
      throw error;
    }

    await refreshAdmin();
    showToast("Course updated.", "success");
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

async function deleteCourse(id, button) {
  try {
    requireAdminAction();
    const ok = await askConfirmation("Delete this course?");
    if (!ok) return;

    setLoading(button, true, "Deleting...");

    if (!navigator.onLine) {
      courses = courses.filter(c => String(c.id) !== String(id));
      enqueueOfflineMutation({ type: "delete", table: "courses", matchCol: "id", matchVal: id });
      await refreshAdmin();
      showToast("Course deleted (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("courses").delete().eq("id", id);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        courses = courses.filter(c => String(c.id) !== String(id));
        enqueueOfflineMutation({ type: "delete", table: "courses", matchCol: "id", matchVal: id });
        await refreshAdmin();
        showToast("Course deleted (will sync when online).", "success");
        return;
      }
      throw error;
    }

    await refreshAdmin();
    showToast("Course deleted.", "success");
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

// --- MATERIALS (SELECT SEMESTER -> SELECT COURSE -> VIEW COURSE -> SCOPED NOTE & PDF) ---

function syncViewCourseButtonVisibility() {
  const row = el("viewCourseActionRow");
  const courseVal = el("materialCourse")?.value || "";
  if (!row) return;
  row.hidden = !courseVal;
}

function closeCourseLectureWorkspace(resetCourseSelection = false) {
  openedPublishCourseId = null;
  if (el("courseLectureWorkspace")) el("courseLectureWorkspace").hidden = true;
  if (resetCourseSelection && el("materialCourse")) {
    el("materialCourse").value = "";
  }
  if (el("materialDescription")) el("materialDescription").value = "";
  if (el("materialFile")) el("materialFile").value = "";
  if (el("courseScopedNotesList")) el("courseScopedNotesList").innerHTML = "";
  syncViewCourseButtonVisibility();
}

function fillMaterialSemesterSelect() {
  const semSelect = el("materialSemesterFilter");
  if (!semSelect) return;

  if (
    selectedMaterialSemesterId &&
    !semesters.some(s => String(s.id) === String(selectedMaterialSemesterId))
  ) {
    selectedMaterialSemesterId = "";
    closeCourseLectureWorkspace(true);
  }

  semSelect.innerHTML =
    '<option value="">-- Select Semester First --</option>' +
    semesters.map(s => `
      <option value="${escapeHTML(s.id)}" ${
        String(s.id) === String(selectedMaterialSemesterId) ? "selected" : ""
      }>
        ${escapeHTML(s.name)}
      </option>
    `).join("");
}

function fillMaterialCourseSelect() {
  const courseSelect = el("materialCourse");
  if (!courseSelect) return;

  const prevSelected = openedPublishCourseId || courseSelect.value;

  if (!selectedMaterialSemesterId) {
    courseSelect.innerHTML = '<option value="">-- Select Semester First --</option>';
    closeCourseLectureWorkspace(false);
    return;
  }

  const semCourses = courses.filter(
    c => String(c.semester_id) === String(selectedMaterialSemesterId)
  );

  if (!semCourses.length) {
    courseSelect.innerHTML = '<option value="">-- No courses in selected semester --</option>';
    closeCourseLectureWorkspace(false);
    return;
  }

  courseSelect.innerHTML =
    '<option value="">-- Select Course / Lecture --</option>' +
    semCourses.map(c => `
      <option value="${escapeHTML(c.id)}" ${
        String(c.id) === String(prevSelected) ? "selected" : ""
      }>
        ${escapeHTML(c.course_code)} - ${escapeHTML(c.course_title)}
      </option>
    `).join("");

  if (prevSelected && semCourses.some(c => String(c.id) === String(prevSelected))) {
    courseSelect.value = String(prevSelected);
    if (openedPublishCourseId) {
      openScopedCourseLecture(prevSelected);
    }
  } else {
    closeCourseLectureWorkspace(false);
  }

  syncViewCourseButtonVisibility();
}

el("materialSemesterFilter")?.addEventListener("change", event => {
  selectedMaterialSemesterId = event.currentTarget.value;
  closeCourseLectureWorkspace(true);
  fillMaterialCourseSelect();
});

el("materialCourse")?.addEventListener("change", event => {
  const chosenCourseId = event.currentTarget.value;
  if (openedPublishCourseId && String(openedPublishCourseId) !== String(chosenCourseId)) {
    closeCourseLectureWorkspace(false);
  }
  syncViewCourseButtonVisibility();
});

function renderScopedCourseNotes(courseId) {
  const container = el("courseScopedNotesList");
  if (!container) return;

  const scoped = materials.filter(m => String(m.course_id) === String(courseId));
  if (!scoped.length) {
    container.innerHTML = emptyState("No lecture notes or PDFs added for this course yet.");
    return;
  }

  container.innerHTML = scoped.map(item => {
    const noteText = item.description || item.content || "";
    const hasPdf = hasRealPdf(item);
    const pdfLabel = hasPdf ? String(item.file_path).split("/").pop() : "";

    return `
      <div class="material-card">
        <strong>${escapeHTML(item.title)}</strong>
        ${hasPdf ? `<small>PDF: ${escapeHTML(pdfLabel)}</small>` : ""}
        ${noteText ? `<div class="note-content"><p>${escapeHTML(noteText)}</p></div>` : ""}
        <div class="material-actions">
          ${hasPdf ? `<button type="button" class="download-button" data-admin-pdf="${item.id}">Open PDF</button>` : ""}
          <button type="button" class="edit-button" data-edit-material="${item.id}">Edit Note</button>
          <button type="button" class="delete-button" data-delete-material="${item.id}">Delete</button>
        </div>
      </div>
    `;
  }).join("");

  container.querySelectorAll("[data-admin-pdf]").forEach(btn => {
    btn.addEventListener("click", () => openMaterial(btn.dataset.adminPdf, btn));
  });
  container.querySelectorAll("[data-edit-material]").forEach(btn => {
    btn.addEventListener("click", () => editMaterial(btn.dataset.editMaterial, btn));
  });
  container.querySelectorAll("[data-delete-material]").forEach(btn => {
    btn.addEventListener("click", () => deleteMaterial(btn.dataset.deleteMaterial, btn));
  });
}

function openScopedCourseLecture(courseId) {
  const course = courses.find(c => String(c.id) === String(courseId));
  if (!course) return;

  openedPublishCourseId = course.id;
  if (el("materialCourse")) el("materialCourse").value = String(course.id);
  if (el("activeLectureCourseTitle")) {
    el("activeLectureCourseTitle").textContent = `${course.course_code} - ${course.course_title}`;
  }
  if (el("courseLectureWorkspace")) el("courseLectureWorkspace").hidden = false;
  syncViewCourseButtonVisibility();
  renderScopedCourseNotes(course.id);
}

el("viewSelectedCourseBtn")?.addEventListener("click", () => {
  const courseId = el("materialCourse")?.value;
  if (!courseId) {
    showToast("Select a course first.", "error");
    return;
  }
  openScopedCourseLecture(courseId);
});

el("backFromCourseLectureBtn")?.addEventListener("click", () => {
  closeCourseLectureWorkspace(true);
});

function renderAdminMaterials() {
  if (openedPublishCourseId) {
    renderScopedCourseNotes(openedPublishCourseId);
  }
}

el("addMaterialForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  let tempPath = null;

  try {
    requireAdminAction();
    const title = el("materialTitle").value.trim();
    const course_id = openedPublishCourseId || el("materialCourse").value;
    const noteText = el("materialDescription").value.trim();
    const file = el("materialFile").files[0];

    if (!title) throw new Error("Enter note/material title.");
    if (!course_id) throw new Error("Select a course and tap View Course first.");
    if (!noteText && !file) throw new Error("Provide a note, a PDF file, or both.");

    const selectedCourse = courses.find(c => String(c.id) === String(course_id));
    let storedPath = TEXT_ONLY_MARKER;

    if (file) {
      if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
        throw new Error("Only PDF files are allowed.");
      }
      if (!navigator.onLine) {
        throw new Error("Turn on internet to upload a PDF file.");
      }

      setLoading(button, true, "Uploading PDF...");
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const filePath = `${currentUser?.id || "admin"}/${Date.now()}-${safeName}`;
      tempPath = filePath;

      const { error: upErr } = await db.storage.from(BUCKET).upload(filePath, file, {
        contentType: "application/pdf",
        upsert: false
      });
      if (upErr) throw upErr;
      storedPath = filePath;
    }

    setLoading(button, true, "Publishing...");
    const payload = {
      title,
      course_id,
      semester_id: selectedCourse?.semester_id || null,
      description: noteText || null,
      file_path: storedPath
    };
    const localRecord = { id: "local-mat-" + Date.now(), ...payload };

    if (!navigator.onLine) {
      materials.unshift(localRecord);
      enqueueOfflineMutation({ type: "insert", table: "materials", payload });
      el("materialTitle").value = "";
      el("materialDescription").value = "";
      el("materialFile").value = "";
      await refreshAdmin();
      openScopedCourseLecture(course_id);
      showToast("Material published (will sync when online).", "success");
      return;
    }

    const { error: insErr } = await db.from("materials").insert(payload);
    if (insErr) {
      if (isNetworkFetchFailure(insErr)) {
        materials.unshift(localRecord);
        enqueueOfflineMutation({ type: "insert", table: "materials", payload });
        el("materialTitle").value = "";
        el("materialDescription").value = "";
        el("materialFile").value = "";
        await refreshAdmin();
        openScopedCourseLecture(course_id);
        showToast("Material published (will sync when online).", "success");
        return;
      }
      throw insErr;
    }

    tempPath = null;
    el("materialTitle").value = "";
    el("materialDescription").value = "";
    el("materialFile").value = "";
    await refreshAdmin();
    openScopedCourseLecture(course_id);
    showToast("Material published successfully.", "success");
  } catch (error) {
    if (tempPath && navigator.onLine) {
      await db.storage.from(BUCKET).remove([tempPath]).catch(() => {});
    }
    showError(error, "Publish Error: ");
  } finally {
    setLoading(button, false);
  }
});

async function editMaterial(id, button) {
  try {
    requireAdminAction();
    const item = materials.find(m => String(m.id) === String(id));
    if (!item) return;

    const res = await showDialog({
      title: "Edit Lecture Note",
      description: "Update title, course, or written note.",
      fields: [
        { label: "Title", value: item.title },
        {
          label: "Course",
          type: "select",
          value: String(item.course_id),
          options: courses.map(c => ({
            value: String(c.id),
            label: `${c.course_code} - ${c.course_title}`
          }))
        },
        {
          label: "Written Note",
          type: "textarea",
          value: item.description || item.content || "",
          required: false
        }
      ],
      confirmText: "Save Changes"
    });
    if (!res || !res[0].trim() || !res[1]) return;

    const targetCourse = courses.find(c => String(c.id) === String(res[1]));
    const updatedPayload = {
      title: res[0].trim(),
      course_id: res[1],
      semester_id: targetCourse?.semester_id || item.semester_id || null,
      description: res[2].trim() || null
    };

    setLoading(button, true, "Saving...");

    if (!navigator.onLine) {
      Object.assign(item, updatedPayload);
      enqueueOfflineMutation({
        type: "update",
        table: "materials",
        payload: updatedPayload,
        matchCol: "id",
        matchVal: id
      });
      await refreshAdmin();
      showToast("Material updated (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("materials").update(updatedPayload).eq("id", id);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        Object.assign(item, updatedPayload);
        enqueueOfflineMutation({
          type: "update",
          table: "materials",
          payload: updatedPayload,
          matchCol: "id",
          matchVal: id
        });
        await refreshAdmin();
        showToast("Material updated (will sync when online).", "success");
        return;
      }
      throw error;
    }

    await refreshAdmin();
    showToast("Material updated.", "success");
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

async function deleteMaterial(id, button) {
  try {
    requireAdminAction();
    const ok = await askConfirmation("Delete this material and its PDF if attached?");
    if (!ok) return;

    const item = materials.find(m => String(m.id) === String(id));
    if (!item) return;

    setLoading(button, true, "Deleting...");

    if (!navigator.onLine) {
      materials = materials.filter(m => String(m.id) !== String(id));
      enqueueOfflineMutation({ type: "delete", table: "materials", matchCol: "id", matchVal: id });
      await refreshAdmin();
      showToast("Material deleted (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("materials").delete().eq("id", id);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        materials = materials.filter(m => String(m.id) !== String(id));
        enqueueOfflineMutation({ type: "delete", table: "materials", matchCol: "id", matchVal: id });
        await refreshAdmin();
        showToast("Material deleted (will sync when online).", "success");
        return;
      }
      throw error;
    }

    if (hasRealPdf(item)) {
      await db.storage.from(BUCKET).remove([item.file_path]).catch(() => {});
    }

    await refreshAdmin();
    showToast("Material deleted.", "success");
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

// --- ANNOUNCEMENTS & PRIORITY WARNINGS ---

el("publishQuickWarningBtn")?.addEventListener("click", async event => {
  const button = event.currentTarget;
  try {
    requireAdminAction();
    const warningText = (el("quickWarningInput")?.value || "").trim();
    if (!warningText) throw new Error("Type a warning message first.");

    const payload = {
      title: "Important Warning",
      category: "Warning",
      content: warningText
    };
    const localRecord = { id: "local-warn-" + Date.now(), created_at: new Date().toISOString(), ...payload };

    setLoading(button, true, "Publishing...");

    if (!navigator.onLine) {
      announcements.unshift(localRecord);
      enqueueOfflineMutation({ type: "insert", table: "announcements", payload });
      if (el("quickWarningInput")) el("quickWarningInput").value = "";
      await refreshAdmin();
      showToast("Warning published (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("announcements").insert(payload);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        announcements.unshift(localRecord);
        enqueueOfflineMutation({ type: "insert", table: "announcements", payload });
        if (el("quickWarningInput")) el("quickWarningInput").value = "";
        await refreshAdmin();
        showToast("Warning published (will sync when online).", "success");
        return;
      }
      throw error;
    }

    if (el("quickWarningInput")) el("quickWarningInput").value = "";
    await refreshAdmin();
    showToast("Warning published immediately.", "success");
  } catch (error) {
    showError(error);
  } finally {
    setLoading(button, false);
  }
});

function renderAdminAnnouncements() {
  const container = el("adminAnnouncementsList");
  if (!container) return;

  const sorted = [...announcements].sort((a, b) => {
    const aWarn = String(a.category || "").toLowerCase() === "warning" ? 0 : 1;
    const bWarn = String(b.category || "").toLowerCase() === "warning" ? 0 : 1;
    return aWarn - bWarn;
  });

  container.innerHTML = sorted.length
    ? sorted.map(a => {
      const isWarn = String(a.category || "").toLowerCase() === "warning";
      return `
        <div class="${isWarn ? "warning-card" : "announcement-card"}">
          <strong>${escapeHTML(a.title)}</strong>
          <small>${escapeHTML(a.category || "General")}</small>
          <p>${escapeHTML(a.content)}</p>
          <div class="material-actions">
            <button type="button" class="edit-button" data-edit-announcement="${a.id}">Edit</button>
            <button type="button" class="delete-button" data-delete-announcement="${a.id}">Delete</button>
          </div>
        </div>
      `;
    }).join("")
    : emptyState("No announcements added yet.");

  container.querySelectorAll("[data-edit-announcement]").forEach(btn => {
    btn.addEventListener("click", () => editAnnouncement(btn.dataset.editAnnouncement, btn));
  });
  container.querySelectorAll("[data-delete-announcement]").forEach(btn => {
    btn.addEventListener("click", () => deleteAnnouncement(btn.dataset.deleteAnnouncement, btn));
  });
}

el("addAnnouncementForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');

  try {
    requireAdminAction();
    const title = el("announcementTitle").value.trim();
    const category = el("announcementCategory").value;
    const content = el("announcementContent").value.trim();

    if (!title || !content) throw new Error("Enter both title and content.");

    setLoading(button, true, "Publishing...");
    const payload = { title, category, content };
    const localRecord = { id: "local-ann-" + Date.now(), created_at: new Date().toISOString(), ...payload };

    if (!navigator.onLine) {
      announcements.unshift(localRecord);
      enqueueOfflineMutation({ type: "insert", table: "announcements", payload });
      form.reset();
      await refreshAdmin();
      showToast("Announcement published (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("announcements").insert(payload);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        announcements.unshift(localRecord);
        enqueueOfflineMutation({ type: "insert", table: "announcements", payload });
        form.reset();
        await refreshAdmin();
        showToast("Announcement published (will sync when online).", "success");
        return;
      }
      throw error;
    }

    form.reset();
    await refreshAdmin();
    showToast("Announcement published.", "success");
  } catch (error) {
    showError(error);
  } finally {
    setLoading(button, false);
  }
});

async function editAnnouncement(id, button) {
  try {
    requireAdminAction();
    const item = announcements.find(a => String(a.id) === String(id));
    if (!item) return;

    const res = await showDialog({
      title: "Edit Announcement",
      description: "Update announcement details.",
      fields: [
        { label: "Title", value: item.title },
        {
          label: "Category",
          type: "select",
          value: item.category || "General",
          options: [
            { value: "Warning", label: "Warning" },
            { value: "General", label: "General" },
            { value: "Academic", label: "Academic" },
            { value: "Important", label: "Important" }
          ]
        },
        { label: "Content", type: "textarea", value: item.content }
      ],
      confirmText: "Save Changes"
    });
    if (!res || !res[0].trim() || !res[2].trim()) return;

    const updatedPayload = {
      title: res[0].trim(),
      category: res[1].trim(),
      content: res[2].trim()
    };

    setLoading(button, true, "Saving...");

    if (!navigator.onLine) {
      Object.assign(item, updatedPayload);
      enqueueOfflineMutation({
        type: "update",
        table: "announcements",
        payload: updatedPayload,
        matchCol: "id",
        matchVal: id
      });
      await refreshAdmin();
      showToast("Announcement updated (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("announcements").update(updatedPayload).eq("id", id);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        Object.assign(item, updatedPayload);
        enqueueOfflineMutation({
          type: "update",
          table: "announcements",
          payload: updatedPayload,
          matchCol: "id",
          matchVal: id
        });
        await refreshAdmin();
        showToast("Announcement updated (will sync when online).", "success");
        return;
      }
      throw error;
    }

    await refreshAdmin();
    showToast("Announcement updated.", "success");
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

async function deleteAnnouncement(id, button) {
  try {
    requireAdminAction();
    const ok = await askConfirmation("Delete this announcement?");
    if (!ok) return;

    setLoading(button, true, "Deleting...");

    if (!navigator.onLine) {
      announcements = announcements.filter(a => String(a.id) !== String(id));
      enqueueOfflineMutation({ type: "delete", table: "announcements", matchCol: "id", matchVal: id });
      await refreshAdmin();
      showToast("Announcement deleted (will sync when online).", "success");
      return;
    }

    const { error } = await db.from("announcements").delete().eq("id", id);
    if (error) {
      if (isNetworkFetchFailure(error)) {
        announcements = announcements.filter(a => String(a.id) !== String(id));
        enqueueOfflineMutation({ type: "delete", table: "announcements", matchCol: "id", matchVal: id });
        await refreshAdmin();
        showToast("Announcement deleted (will sync when online).", "success");
        return;
      }
      throw error;
    }

    await refreshAdmin();
    showToast("Announcement deleted.", "success");
  } catch (error) {
    showError(error);
  } finally {
    if (button) setLoading(button, false);
  }
}

// ============================================
// INITIALIZE PORTAL
// ============================================

window.addEventListener("online", () => {
  flushOfflineQueue().then(() => {
    if (checkIsAdmin()) {
      loadAdminDashboard().catch(() => {});
    } else if (currentUser) {
      loadAllData().catch(() => {});
    }
  }).catch(() => {});
});

showLoginForm();
checkExistingSession();
hideNetlifyWatermark();

console.log("NDCS2 Student Learning Portal initialized.");

// ==========================================================
// EXTRA HARDENING GUARD
// ==========================================================
(function attachNdcs2HardeningGuard() {
  const ATTEMPT_KEY = "ndcs1_guard_v2";
  const MAX_TRIES = 5;
  const LOCK_MS = 45000;

  function cleanText(val, maxLen = 120) {
    return String(val ?? "")
      .replace(/[<>]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  }

  function getState() {
    try {
      return JSON.parse(sessionStorage.getItem(ATTEMPT_KEY) || "{}");
    } catch (e) {
      return {};
    }
  }

  function setState(next) {
    try {
      sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify(next));
    } catch (e) {}
  }

  function guardSubmit(bucket, e) {
    const state = getState();
    const item = state[bucket] || { count: 0, lockUntil: 0 };
    const now = Date.now();

    if (item.lockUntil && now < item.lockUntil) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const secs = Math.ceil((item.lockUntil - now) / 1000);
      const msgEl = document.getElementById("message");
      if (msgEl) {
        msgEl.textContent = `Too many attempts. Please wait ${secs}s before trying again.`;
        msgEl.className = "message error";
      }
      return false;
    }

    if (item.lockUntil && now >= item.lockUntil) {
      item.count = 0;
      item.lockUntil = 0;
    }

    item.count += 1;
    if (item.count >= MAX_TRIES) {
      item.lockUntil = now + LOCK_MS;
      item.count = 0;
    }

    state[bucket] = item;
    setState(state);

    const fullNameEl = document.getElementById("fullName");
    if (fullNameEl && fullNameEl.value) {
      fullNameEl.value = cleanText(fullNameEl.value, 100);
    }

    const signupAdmEl = document.getElementById("signupAdmission");
    if (signupAdmEl && signupAdmEl.value) {
      signupAdmEl.value = cleanText(signupAdmEl.value, 30);
    }

    const loginAdmEl = document.getElementById("loginAdmission");
    if (loginAdmEl && loginAdmEl.value) {
      loginAdmEl.value = cleanText(loginAdmEl.value, 30);
    }

    return true;
  }

  window.addEventListener("DOMContentLoaded", function () {
    const loginFormEl = document.getElementById("loginForm");
    const signupFormEl = document.getElementById("signupForm");

    if (loginFormEl) {
      loginFormEl.addEventListener("submit", function (e) {
        guardSubmit("login", e);
      }, true);
    }

    if (signupFormEl) {
      signupFormEl.addEventListener("submit", function (e) {
        guardSubmit("signup", e);
      }, true);
    }
  });
})();