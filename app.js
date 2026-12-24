(function () {
  const seed = window.RELUMEOW_DATA || {};
  const site = seed.site || {};
  const project = seed.project || null;
  let docs = Array.isArray(seed.docs) ? seed.docs : [];
  const projects = Array.isArray(seed.projects) ? seed.projects : (project ? [projectSummary(project, docs)] : []);
  let tree = Array.isArray(seed.tree) ? seed.tree : [];
  const configuredApiUrl = String(site.access_api_url || "").trim();
  const API_URL = (configuredApiUrl === "same-origin"
    ? window.location.origin
    : (configuredApiUrl || site.api_url || window.location.origin)
  ).replace(/\/+$/, "");
  const ACCESS_KEY = "relumeow-access-v1";
  const ADMIN_REALM = "__admin__";
  const THEME_KEY = "relumeow-theme-v1";
  const DIRECTORY_KEY = "relumeow-directory-expanded-v1";
  const DIRECTORY_MODE_KEY = "relumeow-directory-mode-v1";
  const DISCUSSION_KEY = "relumeow-discussion-v1";
  const LAYOUT_KEY = "relumeow-layout-v1";
  const PREVIEW_MODE = new URLSearchParams(window.location.search).get("preview") === "1";

  let activeDocId = "";
  let activeQuery = "";
  let accessState = { checked: false, allowed: false, reason: "" };
  let protectedDataLoaded = !seed.protected;
  let pendingLoginRoute = "";
  let expandedDirs = new Set([""]);
  let activeSelection = null;
  let expandedDirsLoadedFor = "";
  let directoryMode = "content";
  let activeDiscussion = { comments: [], annotations: [] };
  let editMode = false;
  let renderedDoc = null;
  let docOverrides = {};
  let outlineObserver = null;
  const searchFieldCache = new Map();

  const $ = (id) => document.getElementById(id);
  const els = {
    directoryTree: $("directoryTree"),
    routeLabel: $("routeLabel"),
    pageTitle: $("pageTitle"),
    searchInput: $("searchInput"),
    homeView: $("homeView"),
    projectView: $("projectView"),
    loginView: $("loginView"),
    adminView: $("adminView"),
    documentPanel: $("documentPanel"),
    accountButton: $("accountButton"),
    accountAvatar: $("accountAvatar"),
    accountLabel: $("accountLabel"),
    accountPopover: $("accountPopover"),
    themeToggle: $("themeToggle"),
    themeLabel: $("themeLabel"),
    projectDemoLink: $("projectDemoLink"),
    railToggle: $("railToggle"),
    railResizer: $("railResizer"),
    directoryContentMode: $("directoryContentMode"),
    directoryDateMode: $("directoryDateMode"),
    tocToggle: $("tocToggle"),
    tocEdgeToggle: $("tocEdgeToggle"),
    tocResizer: $("tocResizer"),
    outlineTree: $("outlineTree"),
  };
  if (PREVIEW_MODE) document.body.classList.add("preview-mode");

  const escapeHtml = (value) => String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

  const stripMarkdown = (value) => String(value || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_\-|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const slugify = (value) => {
    const slug = String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[\s_/\\]+/g, "-")
      .replace(/[^\w\u4e00-\u9fff.-]+/g, "")
      .replace(/^-+|-+$/g, "");
    return slug || "section";
  };

  function currentPath() {
    const path = window.location.pathname.replace(/\/+$/, "/");
    if (path === "/") return "/home/";
    return path;
  }

  function projectSummary(item, projectDocs) {
    return {
      slug: item.slug,
      route: item.route,
      title: item.title,
      brand: item.brand || item.title,
      mark: item.mark || String(item.title || "P").slice(0, 3),
      subtitle: item.subtitle || "",
      description: item.description || "",
      access: item.access || {},
      doc_count: item.doc_count ?? projectDocs.length,
      overview_id: item.overview_id || projectDocs.find((doc) => doc.is_overview && !doc.directory)?.id || projectDocs[0]?.id || "",
      updated: item.updated || projectDocs.reduce((max, doc) => String(doc.updated || "") > max ? doc.updated : max, ""),
    };
  }

  function storedAccess(realm) {
    try {
      const all = JSON.parse(localStorage.getItem(ACCESS_KEY) || "{}");
      return all[realm] || null;
    } catch (_error) {
      return null;
    }
  }

  function normalizedRole(role) {
    return role === "admin" ? "admin" : "visitor";
  }

  function saveAccess(realm, token, expiresAt, role = "visitor", username = "") {
    try {
      const all = JSON.parse(localStorage.getItem(ACCESS_KEY) || "{}");
      all[realm] = { token, expiresAt, role: normalizedRole(role), username };
      localStorage.setItem(ACCESS_KEY, JSON.stringify(all));
    } catch (_error) {
      // Access can still work for the current response; persistence is best-effort.
    }
  }

  function adminEntry() {
    const stored = storedAccess(ADMIN_REALM);
    if (!stored?.token) return null;
    return {
      project: project || projects[0] || { slug: "admin", title: "relumeow.top", mark: "管", route: "/home/" },
      realm: ADMIN_REALM,
      token: stored.token,
      expiresAt: stored.expiresAt,
      role: "admin",
      username: stored.username || "relumeow",
    };
  }

  function accessEntries() {
    const admin = adminEntry();
    const entries = projects
      .map((item) => {
        const realm = item.access?.realm || item.slug;
        const stored = storedAccess(realm);
        return stored?.token ? { project: item, realm, ...stored, role: normalizedRole(stored.role) } : null;
      })
      .filter(Boolean);
    return admin ? [admin, ...entries] : entries;
  }

  function primaryAccessEntry() {
    const admin = adminEntry();
    if (admin) return admin;
    if (project) {
      const realm = project.access?.realm || project.slug;
      const stored = storedAccess(realm);
      if (stored?.token) return { project, realm, ...stored, role: normalizedRole(stored.role) };
      return null;
    }
    return accessEntries()[0] || null;
  }

  function clearAccess(realm) {
    try {
      const all = JSON.parse(localStorage.getItem(ACCESS_KEY) || "{}");
      if (realm) delete all[realm];
      else Object.keys(all).forEach((key) => delete all[key]);
      localStorage.setItem(ACCESS_KEY, JSON.stringify(all));
    } catch (_error) {
      localStorage.removeItem(ACCESS_KEY);
    }
  }

  function loadJson(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "null");
      return value == null ? fallback : value;
    } catch (_error) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_error) {
      // Local persistence is best-effort; the UI still works for this session.
    }
  }

  function storageScope() {
    return project?.slug || "home";
  }

  function directoryStorageScope() {
    return `${storageScope()}::${directoryMode}`;
  }

  function discussionKey(docId = activeDocId) {
    return `${storageScope()}::${docId || "none"}`;
  }

  function loadDiscussions(docId = activeDocId) {
    const all = loadJson(DISCUSSION_KEY, {});
    const entry = all[discussionKey(docId)] || {};
    return {
      comments: Array.isArray(entry.comments) ? entry.comments : [],
      annotations: Array.isArray(entry.annotations) ? entry.annotations : [],
    };
  }

  function saveDiscussions(docId, entry) {
    const all = loadJson(DISCUSSION_KEY, {});
    all[discussionKey(docId)] = {
      comments: Array.isArray(entry.comments) ? entry.comments : [],
      annotations: Array.isArray(entry.annotations) ? entry.annotations : [],
    };
    saveJson(DISCUSSION_KEY, all);
  }

  async function loadRemoteDiscussions(docId) {
    if (!project || !docId) return loadDiscussions(docId);
    try {
      const realm = project.access?.realm || project.slug;
      const headers = authHeadersForRealm(realm);
      const res = await fetch(`${API_URL}/api/discussions/${encodeURIComponent(realm)}/${encodeURIComponent(docId)}`, { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "discussion unavailable");
      if (data.persisted === false) return loadDiscussions(docId);
      const entry = {
        comments: Array.isArray(data.comments) ? data.comments : [],
        annotations: Array.isArray(data.annotations) ? data.annotations : [],
      };
      saveDiscussions(docId, entry);
      return entry;
    } catch (_error) {
      return loadDiscussions(docId);
    }
  }

  async function postRemoteDiscussion(docId, kind, payload) {
    if (!project || !docId) throw new Error("missing project");
    const realm = project.access?.realm || project.slug;
    const res = await fetch(`${API_URL}/api/discussions/${encodeURIComponent(realm)}/${encodeURIComponent(docId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeadersForRealm(realm) },
      body: JSON.stringify({ kind, ...payload }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || "discussion save failed");
    if (data.persisted === false) throw new Error("shared discussion storage is not configured");
    return {
      comments: Array.isArray(data.comments) ? data.comments : [],
      annotations: Array.isArray(data.annotations) ? data.annotations : [],
    };
  }

  function authHeadersForRealm(realm) {
    const admin = adminEntry();
    if (admin?.token) return { Authorization: `Bearer ${admin.token}` };
    const stored = storedAccess(realm);
    return stored?.token ? { Authorization: `Bearer ${stored.token}` } : {};
  }

  function initLayoutControls() {
    const saved = loadJson(LAYOUT_KEY, {});
    const width = Number(saved.railWidth || 292);
    const tocWidth = Number(saved.tocWidth || 236);
    const compact = isCompactLayout();
    setRailWidth(width);
    setTocWidth(tocWidth);
    setRailCollapsed(compact ? true : Boolean(saved.railCollapsed), { persist: false });
    setTocCollapsed(compact ? true : Boolean(saved.tocCollapsed), { persist: false });
  }

  function isCompactLayout() {
    return Boolean(window.matchMedia?.("(max-width: 1080px)")?.matches);
  }

  function setRailWidth(width) {
    const next = Math.max(220, Math.min(520, Number(width) || 292));
    document.documentElement.style.setProperty("--rail-width", `${next}px`);
  }

  function setRailCollapsed(collapsed, options = {}) {
    document.body.classList.toggle("rail-collapsed", Boolean(collapsed));
    els.railToggle?.setAttribute("aria-pressed", collapsed ? "true" : "false");
    els.railToggle?.setAttribute("aria-label", collapsed ? "展开目录" : "隐藏目录");
    if (options.persist !== false) {
      const saved = loadJson(LAYOUT_KEY, {});
      saved.railCollapsed = Boolean(collapsed);
      const currentWidth = getComputedStyle(document.documentElement).getPropertyValue("--rail-width");
      saved.railWidth = Number.parseInt(currentWidth, 10) || saved.railWidth || 292;
      saveJson(LAYOUT_KEY, saved);
    }
  }

  function toggleRail() {
    const expanding = document.body.classList.contains("rail-collapsed");
    if (expanding && isCompactLayout()) setTocCollapsed(true, { persist: false });
    setRailCollapsed(!expanding);
  }

  function setTocWidth(width) {
    const next = Math.max(190, Math.min(380, Number(width) || 236));
    document.documentElement.style.setProperty("--toc-width", `${next}px`);
  }

  function setTocCollapsed(collapsed, options = {}) {
    document.body.classList.toggle("toc-collapsed", Boolean(collapsed));
    els.tocToggle?.setAttribute("aria-pressed", collapsed ? "true" : "false");
    els.tocToggle?.setAttribute("aria-label", collapsed ? "展开标题导航" : "隐藏标题导航");
    els.tocEdgeToggle?.setAttribute("aria-pressed", collapsed ? "true" : "false");
    els.tocEdgeToggle?.setAttribute("aria-label", collapsed ? "展开标题导航" : "隐藏标题导航");
    if (options.persist !== false) {
      const saved = loadJson(LAYOUT_KEY, {});
      saved.tocCollapsed = Boolean(collapsed);
      const currentWidth = getComputedStyle(document.documentElement).getPropertyValue("--toc-width");
      saved.tocWidth = Number.parseInt(currentWidth, 10) || saved.tocWidth || 236;
      saveJson(LAYOUT_KEY, saved);
    }
  }

  function toggleToc() {
    const expanding = document.body.classList.contains("toc-collapsed");
    if (expanding && isCompactLayout()) setRailCollapsed(true, { persist: false });
    setTocCollapsed(!expanding);
  }

  function initRailResize() {
    const resizer = els.railResizer;
    if (!resizer) return;
    let startX = 0;
    let startWidth = 292;
    const finish = () => {
      document.body.classList.remove("rail-resizing");
      const saved = loadJson(LAYOUT_KEY, {});
      saved.railWidth = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--rail-width"), 10) || 292;
      saveJson(LAYOUT_KEY, saved);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
    };
    const move = (event) => {
      setRailWidth(startWidth + event.clientX - startX);
    };
    resizer.addEventListener("pointerdown", (event) => {
      if (document.body.classList.contains("rail-collapsed")) return;
      startX = event.clientX;
      startWidth = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--rail-width"), 10) || 292;
      document.body.classList.add("rail-resizing");
      resizer.setPointerCapture?.(event.pointerId);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", finish);
    });
    resizer.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const current = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--rail-width"), 10) || 292;
      setRailWidth(current + (event.key === "ArrowRight" ? 16 : -16));
      const saved = loadJson(LAYOUT_KEY, {});
      saved.railWidth = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--rail-width"), 10) || current;
      saveJson(LAYOUT_KEY, saved);
      event.preventDefault();
    });
  }

  function initTocResize() {
    const resizer = els.tocResizer;
    if (!resizer) return;
    let startX = 0;
    let startWidth = 236;
    const finish = () => {
      document.body.classList.remove("toc-resizing");
      const saved = loadJson(LAYOUT_KEY, {});
      saved.tocWidth = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--toc-width"), 10) || 236;
      saveJson(LAYOUT_KEY, saved);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
    };
    const move = (event) => {
      setTocWidth(startWidth - (event.clientX - startX));
    };
    resizer.addEventListener("pointerdown", (event) => {
      if (document.body.classList.contains("toc-collapsed")) return;
      startX = event.clientX;
      startWidth = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--toc-width"), 10) || 236;
      document.body.classList.add("toc-resizing");
      resizer.setPointerCapture?.(event.pointerId);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", finish);
    });
    resizer.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const current = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--toc-width"), 10) || 236;
      setTocWidth(current + (event.key === "ArrowLeft" ? 16 : -16));
      const saved = loadJson(LAYOUT_KEY, {});
      saved.tocWidth = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--toc-width"), 10) || current;
      saveJson(LAYOUT_KEY, saved);
      event.preventDefault();
    });
  }

  function initTheme() {
    const saved = (() => {
      try { return localStorage.getItem(THEME_KEY); } catch (_error) { return ""; }
    })();
    setTheme(saved === "light" ? "light" : "dark", { persist: false });
  }

  function setTheme(theme, options = {}) {
    const next = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    if (options.persist !== false) {
      try { localStorage.setItem(THEME_KEY, next); } catch (_error) { /* ignore */ }
    }
    if (els.themeLabel) els.themeLabel.textContent = next === "dark" ? "白天" : "夜间";
    if (els.themeToggle) {
      els.themeToggle.setAttribute("aria-label", next === "dark" ? "切换白天模式" : "切换暗黑模式");
      els.themeToggle.dataset.theme = next;
    }
  }

  function toggleTheme() {
    setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  }

  function initDirectoryMode() {
    const saved = loadJson(DIRECTORY_MODE_KEY, {});
    directoryMode = saved[storageScope()] === "date" ? "date" : "content";
    syncDirectoryModeControls();
  }

  function loadExpandedDirs() {
    const all = loadJson(DIRECTORY_KEY, {});
    const saved = all[directoryStorageScope()] || (directoryMode === "content" ? all[storageScope()] : null);
    expandedDirs = new Set(Array.isArray(saved) ? saved : [""]);
    expandedDirs.add("");
  }

  function saveExpandedDirs() {
    const all = loadJson(DIRECTORY_KEY, {});
    all[directoryStorageScope()] = Array.from(expandedDirs);
    saveJson(DIRECTORY_KEY, all);
  }

  async function verifyAccess() {
    if (!project || project.access?.mode === "public") {
      accessState = { checked: true, allowed: true, reason: "public" };
      return accessState;
    }
    const realm = project.access?.realm || project.slug;
    const admin = adminEntry();
    if (admin?.token) {
      try {
        const res = await fetch(`${API_URL}/api/access/verify`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ realm, token: admin.token }),
        });
        const data = await res.json().catch(() => ({}));
        accessState = { checked: true, allowed: Boolean(res.ok && data.ok && data.role === "admin"), reason: data.error || "" };
        if (!accessState.allowed && res.status === 401) clearAccess(ADMIN_REALM);
        return accessState;
      } catch (error) {
        accessState = { checked: true, allowed: false, reason: error.message || "verify failed" };
        return accessState;
      }
    }
    const stored = storedAccess(realm);
    if (!stored?.token) {
      accessState = { checked: true, allowed: false, reason: "missing-token" };
      return accessState;
    }
    try {
      const res = await fetch(`${API_URL}/api/access/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ realm, token: stored.token }),
      });
      const data = await res.json().catch(() => ({}));
      accessState = { checked: true, allowed: Boolean(res.ok && data.ok), reason: data.error || "" };
      if (!accessState.allowed && res.status === 401) clearAccess(realm);
      if (accessState.allowed && data.role && stored.token) saveAccess(realm, stored.token, stored.expiresAt, data.role);
    } catch (error) {
      accessState = { checked: true, allowed: false, reason: error.message || "verify failed" };
    }
    return accessState;
  }

  async function loadProtectedProjectData() {
    if (!project || !seed.protected || protectedDataLoaded) return;
    const realm = project.access?.realm || project.slug;
    const stored = storedAccess(realm);
    if (!stored?.token && !adminEntry()?.token) throw new Error("missing access token");
    const res = await fetch(`${API_URL}/api/projects/${encodeURIComponent(realm)}/data`, {
      headers: authHeadersForRealm(realm),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const error = new Error(data.error || "项目文档加载失败");
      error.status = res.status;
      error.realm = realm;
      throw error;
    }
    docs = Array.isArray(data.docs) ? data.docs : [];
    tree = Array.isArray(data.tree) ? data.tree : [];
    protectedDataLoaded = true;
  }

  async function loadProjectOverlays() {
    if (!project) return;
    const realm = project.access?.realm || project.slug;
    try {
      const res = await fetch(`${API_URL}/api/overlays/${encodeURIComponent(realm)}`, {
        headers: authHeadersForRealm(realm),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "overlay unavailable");
      docOverrides = data.docs && typeof data.docs === "object" ? data.docs : {};
      searchFieldCache.clear();
    } catch (_error) {
      docOverrides = {};
      searchFieldCache.clear();
    }
  }

  async function saveDocOverride(docId, body) {
    if (!project || !docId) throw new Error("missing project");
    const realm = project.access?.realm || project.slug;
    const res = await fetch(`${API_URL}/api/overlays/${encodeURIComponent(realm)}/${encodeURIComponent(docId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeadersForRealm(realm) },
      body: JSON.stringify({ body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || "保存失败");
    docOverrides[docId] = { body: data.body || body, updatedAt: data.updatedAt || new Date().toISOString() };
    searchFieldCache.clear();
    return docOverrides[docId];
  }

  async function uploadDocImage(docId, file) {
    if (!project || !docId || !file) throw new Error("missing file");
    const realm = project.access?.realm || project.slug;
    const form = new FormData();
    form.set("file", file);
    const res = await fetch(`${API_URL}/api/uploads/${encodeURIComponent(realm)}/${encodeURIComponent(docId)}`, {
      method: "POST",
      headers: authHeadersForRealm(realm),
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.url) throw new Error(data.error || "上传失败");
    return data;
  }

  async function submitPasscode(realm, passcode, stayRoute, role = "visitor", username = "") {
    const isAdmin = normalizedRole(role) === "admin";
    const res = await fetch(`${API_URL}/api/access/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(isAdmin
        ? { role: "admin", username, password: passcode }
        : { realm, passcode, role: "visitor" }
      ),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.token) throw new Error(data.error || "口令验证失败");
    if (isAdmin) saveAccess(ADMIN_REALM, data.token, data.expires_at || "", "admin", data.username || username);
    else saveAccess(realm, data.token, data.expires_at || "", data.role || role);
    if (stayRoute) window.location.href = stayRoute;
    else window.location.reload();
  }

  function setVisible(view) {
    document.body.dataset.view = view;
    if (view !== "home") destroyHomeScene();
    els.homeView.hidden = view !== "home";
    els.projectView.hidden = view !== "project";
    els.loginView.hidden = view !== "login";
    els.adminView.hidden = view !== "admin";
    if (els.projectDemoLink) {
      const configuredDemo = project?.demo || (
        project?.slug === "video2mesh"
          ? { href: "/video2mesh/web-demo/", label: "Web Demo" }
          : null
      );
      const showDemoLink = view === "project" && Boolean(configuredDemo?.href) && accessState.allowed;
      els.projectDemoLink.hidden = !showDemoLink;
      if (showDemoLink) {
        els.projectDemoLink.href = configuredDemo.href;
        els.projectDemoLink.textContent = configuredDemo.label || "Web Demo";
      }
    }
  }

  function renderDirectoryTree() {
    ensureExpandedScope();
    syncDirectoryModeControls();
    if (!project || !tree.length) {
      els.directoryTree.innerHTML = `
        <a class="home-rail-link" href="/home/">
          <span>⌂</span>
          <strong>Home</strong>
        </a>
        <span class="muted-note">项目入口集中在 Home。</span>
      `;
      return;
    }
    els.directoryTree.innerHTML = `
      <a class="home-rail-link" href="/home/">
        <span>⌂</span>
        <strong>Home</strong>
      </a>
      ${renderDirectoryNodes().map((node) => renderTreeNode(node, 0)).join("")}
    `;
    els.directoryTree.querySelectorAll("[data-doc-id], [data-dir-path]").forEach((button) => {
      button.addEventListener("click", () => {
        const dirPath = button.dataset.dirPath;
        if (dirPath != null) {
          if (expandedDirs.has(dirPath) && dirPath !== "") expandedDirs.delete(dirPath);
          else expandedDirs.add(dirPath);
          saveExpandedDirs();
        }
        if (button.dataset.docId) {
          clearSearchInput();
          showDoc(button.dataset.docId || "", { keepDirectoryState: dirPath != null, allowQueryOverride: false });
        } else renderDirectoryTree();
      });
    });
  }

  function renderDirectoryNodes() {
    return directoryMode === "date" ? buildDateTree() : tree;
  }

  function buildDateTree() {
    const byDate = new Map();
    docs.forEach((doc) => {
      const date = normalizeDocDate(doc.updated);
      if (!date) return;
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push(doc);
    });
    const nodes = Array.from(byDate.entries())
      .sort(([left], [right]) => right.localeCompare(left))
      .map(([date, items]) => ({
        type: "dir",
        title: formatDirectoryDate(date, items.length),
        path: `date/${date}`,
        children: items
          .slice()
          .sort((left, right) => {
            const updated = String(right.updated || "").localeCompare(String(left.updated || ""));
            if (updated) return updated;
            return String(left.title || "").localeCompare(String(right.title || ""), "zh-Hans-CN");
          })
          .map((doc) => ({
            type: "doc",
            id: doc.id,
            title: doc.title,
          })),
      }));
    if (!nodes.length) return [];
    if (expandedDirs.size <= 1) expandedDirs.add(nodes[0].path);
    const activeDoc = docs.find((doc) => doc.id === activeDocId);
    const activeDatePath = activeDoc ? `date/${normalizeDocDate(activeDoc.updated)}` : "";
    if (activeDatePath) expandedDirs.add(activeDatePath);
    return nodes;
  }

  function normalizeDocDate(value) {
    const raw = String(value || "").trim();
    const match = raw.match(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/);
    if (!match) return "";
    const [year, month, day] = match[0].split(/[-/.]/).map((part) => part.padStart(2, "0"));
    return `${year}-${month}-${day}`;
  }

  function formatDirectoryDate(date, count) {
    return `${date} · ${count} 篇`;
  }

  function syncDirectoryModeControls() {
    els.directoryContentMode?.setAttribute("aria-pressed", directoryMode === "content" ? "true" : "false");
    els.directoryDateMode?.setAttribute("aria-pressed", directoryMode === "date" ? "true" : "false");
  }

  function setDirectoryMode(mode) {
    const next = mode === "date" ? "date" : "content";
    if (next === directoryMode) return;
    saveExpandedDirs();
    directoryMode = next;
    expandedDirsLoadedFor = "";
    ensureExpandedScope();
    if (directoryMode === "date") buildDateTree();
    const saved = loadJson(DIRECTORY_MODE_KEY, {});
    saved[storageScope()] = directoryMode;
    saveJson(DIRECTORY_MODE_KEY, saved);
    renderDirectoryTree();
  }

  function renderTreeNode(node, depth) {
    if (node.type === "doc") {
      return `<button class="tree-doc ${activeDocId === node.id ? "active" : ""}" data-doc-id="${escapeHtml(node.id)}" style="--depth:${depth}" type="button">
        <span class="tree-file-icon" aria-hidden="true"></span><span>${escapeHtml(node.title)}</span>
      </button>`;
    }
    const overviewId = node.overview_id || "";
    const children = (node.children || []).map((child) => renderTreeNode(child, depth + 1)).join("");
    const isExpanded = expandedDirs.has(node.path || "");
    return `<div class="tree-group ${isExpanded ? "expanded" : "collapsed"}" style="--depth:${depth}" data-tree-path="${escapeHtml(node.path || "")}">
      <button class="tree-directory ${activeDocId === overviewId ? "active" : ""}" data-dir-path="${escapeHtml(node.path || "")}" ${overviewId ? `data-doc-id="${escapeHtml(overviewId)}"` : ""} type="button" aria-expanded="${isExpanded ? "true" : "false"}">
        <span class="tree-caret" aria-hidden="true"></span><span>${escapeHtml(node.title)}</span>
      </button>
      <div class="tree-children">${children}</div>
    </div>`;
  }

  function ensureExpandedScope() {
    const scope = directoryStorageScope();
    if (expandedDirsLoadedFor === scope) return;
    loadExpandedDirs();
    expandedDirsLoadedFor = scope;
  }

  function expandDocAncestors(doc) {
    if (directoryMode === "date") {
      const date = normalizeDocDate(doc?.updated);
      expandedDirs.add("");
      if (date) expandedDirs.add(`date/${date}`);
      saveExpandedDirs();
      return;
    }
    const directory = String(doc?.directory || "");
    expandedDirs.add("");
    if (!directory) return;
    const parts = directory.split("/");
    for (let index = 1; index <= parts.length; index += 1) {
      expandedDirs.add(parts.slice(0, index).join("/"));
    }
    saveExpandedDirs();
  }

  function renderAccount() {
    const entry = primaryAccessEntry();
    const signedIn = Boolean(entry);
    els.accountAvatar.textContent = signedIn ? (entry.role === "admin" ? "管" : (entry.project.mark || "访")) : "访";
    els.accountLabel.textContent = signedIn ? (entry.role === "admin" ? `管理员 ${entry.username || "relumeow"}` : "访客已登录") : "访客";
    els.accountButton.classList.toggle("signed-in", signedIn);
    els.accountButton.classList.toggle("admin-session", signedIn && entry.role === "admin");
    if (!els.accountPopover.hidden) renderAccountPopover();
  }

  function openAccountPopover(route = "") {
    pendingLoginRoute = route || pendingLoginRoute;
    els.accountPopover.hidden = false;
    els.accountButton.setAttribute("aria-expanded", "true");
    renderAccountPopover();
  }

  function closeAccountPopover() {
    els.accountPopover.hidden = true;
    els.accountButton.setAttribute("aria-expanded", "false");
  }

  function renderAccountPopover() {
    const entries = accessEntries();
    if (!entries.length || (project && !primaryAccessEntry())) {
      renderAccountLogin();
      return;
    }
    renderAdminPopover(entries);
  }

  function renderAccountLogin() {
    const preferredRealm = project?.access?.realm || project?.slug || "";
    const projectOptions = projects.map((item) => {
      const realm = item.access?.realm || item.slug;
      const selected = realm === preferredRealm ? " selected" : "";
      return `<option value="${escapeHtml(realm)}" data-route="${escapeHtml(item.route)}"${selected}>${escapeHtml(item.title)}</option>`;
    }).join("");
    els.accountPopover.innerHTML = `
      <form class="account-login" id="accountLoginForm">
        <h2>访客登录</h2>
        <p>输入项目口令以浏览受保护的项目空间。口令只发送到后台验证。</p>
        <label>
          <span>项目空间</span>
          <select name="realm">${projectOptions}</select>
        </label>
        <input name="role" type="hidden" value="visitor" />
        <label>
          <span>口令</span>
          <input name="passcode" type="password" autocomplete="current-password" placeholder="Enter project passcode" required />
        </label>
        <button type="submit">进入项目</button>
        <p class="form-status" id="accountLoginStatus"></p>
      </form>
    `;
    bindAccountLoginForm();
  }

  function renderAdminPopover(entries) {
    const active = primaryAccessEntry() || entries[0];
    const roleLabel = active.role === "admin" ? "管理员会话已验证" : "访客会话已验证";
    const canElevate = active.role !== "admin";
    const activeTitle = active.role === "admin" ? `管理员 ${active.username || "relumeow"}` : active.project.title;
    els.accountPopover.innerHTML = `
      <section class="admin-card compact">
        <div class="admin-head">
          <span class="account-avatar signed-in">${active.role === "admin" ? "管" : escapeHtml(active.project.mark || "管")}</span>
          <span>
            <strong>${escapeHtml(activeTitle)}</strong>
            <em>${escapeHtml(roleLabel)}</em>
          </span>
        </div>
        <p>${active.role === "admin"
          ? "管理员可在线编辑正文、上传图片、回复评论；修改会写入后台覆盖层，不直接改项目仓库。"
          : "访客可浏览文档、发布评论、回复评论，并对选中的正文添加公开批注。"
        }</p>
        <div class="admin-actions">
          <a class="open-button" href="${escapeHtml(active.project.route)}">打开项目</a>
          ${canElevate ? `<button class="ghost-button" id="adminLoginButton" type="button">管理员登录</button>` : `<a class="ghost-button" href="/admin/">管理面板</a>`}
          <a class="ghost-button" href="${escapeHtml(API_URL)}/api/health">API health</a>
          <button class="ghost-button" id="logoutButton" type="button">退出全部</button>
        </div>
      </section>
    `;
    $("adminLoginButton")?.addEventListener("click", () => renderAccountLoginForAdmin(active));
    $("logoutButton")?.addEventListener("click", () => {
      clearAccess();
      closeAccountPopover();
      renderAccount();
      if (project) window.location.reload();
    });
  }

  function renderAccountLoginForAdmin(active) {
    const targetProject = active?.project || project || projects[0];
    pendingLoginRoute = targetProject?.route || pendingLoginRoute || "/home/";
    els.accountPopover.innerHTML = `
      <form class="account-login" id="accountLoginForm">
        <h2>管理员登录</h2>
        <p>管理员账号全站唯一，登录后可管理所有项目空间。</p>
        <input name="realm" type="hidden" value="${escapeHtml(targetProject?.access?.realm || targetProject?.slug || "")}" />
        <input name="role" type="hidden" value="admin" />
        <label>
          <span>管理员账号</span>
          <input name="username" value="relumeow" autocomplete="username" required />
        </label>
        <label>
          <span>管理员密码</span>
          <input name="passcode" type="password" autocomplete="current-password" placeholder="Enter admin password" required />
        </label>
        <button type="submit">进入管理</button>
        <p class="form-status" id="accountLoginStatus"></p>
      </form>
    `;
    bindAccountLoginForm();
  }

  function bindAccountLoginForm() {
    const form = $("accountLoginForm");
    if (!form) return;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const status = $("accountLoginStatus");
      const data = new FormData(form);
      const realm = String(data.get("realm") || "");
      const role = normalizedRole(String(data.get("role") || "visitor"));
      const username = String(data.get("username") || "");
      const passcode = String(data.get("passcode") || "");
      const realmField = form.elements.realm;
      const option = realmField?.options ? Array.from(realmField.options).find((item) => item.value === realm) : null;
      const target = pendingLoginRoute || option?.dataset.route || "/home/";
      status.textContent = "验证中...";
      try {
        await submitPasscode(realm, passcode, target, role, username);
      } catch (error) {
        status.textContent = error.message || "验证失败";
      }
    });
  }

  // ------------------------------------------------------------------
  // 首页「旅途纪行」场景：Canvas 2D 多层剪影景深 + 时间流转 + 轻交互。
  // 无外部资源；几何在 resize 时构建为 Path2D，逐帧只做填充/描边。
  // 预算：≤30fps、离屏/隐藏时暂停 rAF、prefers-reduced-motion 时只画静帧。
  // ------------------------------------------------------------------
  const HOME_TIME_KEY = "relumeow-home-time-v1";
  const HOME_TIMES = ["dawn", "day", "dusk", "night"];
  const HOME_TIME_LABELS = { dawn: "黎明", day: "白昼", dusk: "黄昏", night: "星夜" };
  const HOME_COLOR_KEYS = ["skyTop", "skyMid", "skyLow", "sun", "glow", "cloud", "cloudLit", "far", "snow", "mid", "forest", "near", "grass", "fog", "rim", "particle", "window"];
  const HOME_NUM_KEYS = ["sunX", "sunY", "stars", "lights", "fogA", "rays", "fire", "moon", "magic"];
  const HOME_PALETTES = (() => {
    const hex = (value) => [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
    const src = {
      dawn: ["#2b3768", "#c77d9b", "#ffc99c", "#fff1d6", "#ffae7d", "#866b98", "#ffd4b6", "#76709f", "#f6dceb", "#4e4f7f", "#323b5f", "#222b47", "#334460", "#f2bcc6", "#ffd8b4", "#ffe6f1", "#ffcf8a",
        0.8, 0.4, 0.35, 0.45, 0.34, 0.55, 0.2, 0, 0.35],
      day: ["#3b7bd0", "#8cc3ee", "#e7f4f3", "#fffbe9", "#fff1bc", "#e8eff9", "#ffffff", "#8ea9ca", "#ffffff", "#6d9a90", "#3f7a62", "#3e6b4b", "#5e9150", "#eef6f6", "#fff6dc", "#ffffff", "#ffe4a0",
        0.72, 0.2, 0, 0, 0.3, 0.25, 0, 0, 0.18],
      dusk: ["#2a1f4f", "#b9567a", "#ffa85c", "#ffd9a2", "#ff8a4c", "#6b3f6a", "#ffb47c", "#6d4b79", "#ffc8b2", "#4a3461", "#2f2347", "#22192f", "#3b2b3d", "#ff9f8c", "#ffb46c", "#ffd08a", "#ffc46a",
        0.22, 0.4, 0.22, 0.85, 0.3, 0.6, 0.7, 0, 0.5],
      night: ["#050a1e", "#132050", "#2d3e7a", "#f4f1ff", "#8ea6ff", "#252f5a", "#8a9be0", "#1d2553", "#bac6f2", "#151c41", "#0f1534", "#0a0f26", "#141c3a", "#5a6cc2", "#aabaff", "#fff1b4", "#ffd27a",
        0.8, 0.2, 1, 1, 0.22, 0, 1, 1, 0.85],
    };
    const out = {};
    Object.keys(src).forEach((key) => {
      const row = src[key];
      const palette = { c: {}, n: {} };
      HOME_COLOR_KEYS.forEach((name, index) => { palette.c[name] = hex(row[index]); });
      HOME_NUM_KEYS.forEach((name, index) => { palette.n[name] = row[HOME_COLOR_KEYS.length + index]; });
      out[key] = palette;
    });
    return out;
  })();
  let homeScene = null;

  function destroyHomeScene() {
    if (homeScene) homeScene.destroy();
    homeScene = null;
  }

  function createHomeScene(root) {
    const canvas = root.querySelector("canvas");
    const ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
    if (!ctx) return { destroy() {} };
    const reduceQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    let reduce = Boolean(reduceQuery && reduceQuery.matches);
    const TAU = Math.PI * 2;
    const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    const ease = (v) => v * v * (3 - 2 * v);
    const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

    let seedState = 20251224;
    const rand = () => {
      seedState = (seedState * 1664525 + 1013904223) >>> 0;
      return seedState / 4294967296;
    };

    let W = 0;
    let H = 0;
    let dpr = 1;
    let S = 1;
    let raf = 0;
    let last = 0;
    let clock = 0;
    let visible = true;
    let destroyed = false;
    let geo = null;
    let starCanvas = null;
    let paletteDirty = true;
    let autoFlow = !reduce;
    let autoTimer = 0;
    const P = { c: {}, n: {}, s: {} };
    HOME_COLOR_KEYS.forEach((key) => { P.c[key] = [0, 0, 0]; });
    const G = {};

    let timeKey = (() => {
      try {
        const saved = localStorage.getItem(HOME_TIME_KEY);
        if (HOME_TIMES.includes(saved)) return saved;
      } catch (_error) { /* ignore */ }
      return document.documentElement.dataset.theme === "light" ? "day" : "dusk";
    })();
    let mix = 1;
    const fromPal = { c: {}, n: {} };
    let fromReady = false;

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    const PARTICLES = 64;
    const parts = [];
    for (let i = 0; i < PARTICLES; i += 1) {
      parts.push({ x: rand(), y: rand(), vx: 0, vy: 0, r: 0.6 + rand() * 1.4, ph: rand() * TAU, burst: 0 });
    }
    const birds = [];
    for (let i = 0; i < 9; i += 1) birds.push({ x: 0, y: 0, vx: 0, vy: 0, ph: rand() * TAU, life: 0 });
    const circles = [];
    for (let i = 0; i < 3; i += 1) circles.push({ x: 0, y: 0, life: 0, r: 0 });
    let circleSlot = 0;

    function setTime(key, instant) {
      if (!HOME_TIMES.includes(key)) return;
      if (key !== timeKey) {
        // 以「当前看到的颜色」为起点过渡，切换中途再切也不会跳色
        const base = fromReady ? P : HOME_PALETTES[timeKey];
        HOME_COLOR_KEYS.forEach((name) => { fromPal.c[name] = base.c[name].slice(); });
        HOME_NUM_KEYS.forEach((name) => { fromPal.n[name] = base.n[name]; });
        timeKey = key;
        mix = instant || reduce ? 1 : 0;
        if (!instant) {
          try { localStorage.setItem(HOME_TIME_KEY, key); } catch (_error) { /* ignore */ }
        }
      }
      paletteDirty = true;
      autoTimer = 0;
      root.dataset.time = key;
      root.querySelectorAll("[data-time]").forEach((button) => {
        if (button.tagName === "BUTTON") button.setAttribute("aria-pressed", String(button.dataset.time === key));
      });
      requestStill();
    }

    function nextTime() {
      setTime(HOME_TIMES[(HOME_TIMES.indexOf(timeKey) + 1) % HOME_TIMES.length]);
    }

    function updatePalette() {
      const b = HOME_PALETTES[timeKey];
      const a = mix < 1 ? fromPal : b;
      const t = ease(clamp01(mix));
      HOME_COLOR_KEYS.forEach((key) => {
        const ca = a.c[key];
        const cb = b.c[key];
        const out = P.c[key];
        out[0] = ca[0] + (cb[0] - ca[0]) * t;
        out[1] = ca[1] + (cb[1] - ca[1]) * t;
        out[2] = ca[2] + (cb[2] - ca[2]) * t;
        P.s[key] = rgba(out, 1);
      });
      HOME_NUM_KEYS.forEach((key) => { P.n[key] = a.n[key] + (b.n[key] - a.n[key]) * t; });
      // 太阳 / 月亮沿弧线移动，而不是直线穿过天空
      if (a !== b) P.n.sunY -= Math.sin(Math.PI * t) * 0.12;
      fromReady = true;
      const sky = ctx.createLinearGradient(0, 0, 0, H * 0.82);
      sky.addColorStop(0, P.s.skyTop);
      sky.addColorStop(0.55, P.s.skyMid);
      sky.addColorStop(1, P.s.skyLow);
      G.sky = sky;
      const glowR = Math.max(W, H) * 0.42;
      const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, glowR);
      glow.addColorStop(0, rgba(P.c.glow, 0.55));
      glow.addColorStop(0.18, rgba(P.c.glow, 0.22));
      glow.addColorStop(1, rgba(P.c.glow, 0));
      G.glow = glow;
      G.glowR = glowR;
      const fogA = P.n.fogA;
      const fog1 = ctx.createLinearGradient(0, H * 0.46, 0, H * 0.7);
      fog1.addColorStop(0, rgba(P.c.fog, 0));
      fog1.addColorStop(0.55, rgba(P.c.fog, fogA));
      fog1.addColorStop(1, rgba(P.c.fog, 0));
      G.fog1 = fog1;
      const fog2 = ctx.createLinearGradient(0, H * 0.66, 0, H * 0.84);
      fog2.addColorStop(0, rgba(P.c.fog, 0));
      fog2.addColorStop(0.5, rgba(P.c.fog, fogA * 0.8));
      fog2.addColorStop(1, rgba(P.c.fog, 0));
      G.fog2 = fog2;
      const lantern = ctx.createRadialGradient(0, 0, 0, 0, 0, 70 * S);
      lantern.addColorStop(0, rgba(P.c.window, 0.55));
      lantern.addColorStop(1, rgba(P.c.window, 0));
      G.lantern = lantern;
      paletteDirty = false;
    }

    // ---------- 几何：resize 时构建一次 ----------
    function ridge(points) {
      const path = new Path2D();
      points.forEach((p, i) => (i ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1])));
      return path;
    }

    function filledFrom(points, bottom) {
      const path = ridge(points);
      path.lineTo(points[points.length - 1][0], bottom);
      path.lineTo(points[0][0], bottom);
      path.closePath();
      return path;
    }

    function buildGeometry() {
      seedState = 7771;
      const M = 60;
      const step = Math.max(4, W / 260);
      const farPts = [];
      const snow = new Path2D();
      const snowLine = H * 0.4;
      const farY = (x) => {
        const u = x / W;
        const peaks = Math.pow(1 - Math.abs(Math.sin(u * 4.3 + 0.9)), 2.4) * 0.24
          + Math.pow(1 - Math.abs(Math.sin(u * 9.7 + 2.1)), 2.2) * 0.09
          + Math.pow(1 - Math.abs(Math.sin(u * 23 + 0.3)), 3) * 0.02
          + Math.sin(u * 41) * 0.004;
        return H * (0.585 - peaks);
      };
      // 更远一层：淡、矮、起伏缓 → 空气透视
      const hazePts = [];
      for (let x = -M; x <= W + M; x += step * 2) {
        const u = x / W;
        hazePts.push([x, H * (0.5 - Math.pow(1 - Math.abs(Math.sin(u * 2.6 + 2.4)), 2) * 0.16 - Math.sin(u * 13) * 0.01)]);
      }
      for (let x = -M; x <= W + M; x += step) farPts.push([x, farY(x)]);
      // 雪顶：沿山脊向下一条锯齿带，止于雪线
      let inSnow = false;
      let run = [];
      const flushSnow = () => {
        if (run.length > 2) {
          run.forEach((p, i) => (i ? snow.lineTo(p[0], p[1]) : snow.moveTo(p[0], p[1])));
          for (let i = run.length - 1; i >= 0; i -= 1) {
            const p = run[i];
            const jag = (Math.sin(p[0] * 0.21) + Math.sin(p[0] * 0.067) + Math.sin(p[0] * 0.53) * 0.6) * 5 * S;
            snow.lineTo(p[0], Math.max(p[1], Math.min(snowLine + jag, p[1] + 34 * S + jag)));
          }
          snow.closePath();
        }
        run = [];
      };
      farPts.forEach((p) => {
        if (p[1] < snowLine) { inSnow = true; run.push(p); } else if (inSnow) { inSnow = false; flushSnow(); }
      });
      flushSnow();

      const midY = (x) => {
        const u = x / W;
        return H * (0.685 - 0.055 * Math.sin(u * 3.1 + 0.5) - 0.028 * Math.sin(u * 7.3 + 1.1) - 0.006 * Math.sin(u * 23));
      };
      const midPts = [];
      for (let x = -M; x <= W + M; x += step) midPts.push([x, midY(x)]);

      // 古城遗迹（中景山丘上）
      const ruins = new Path2D();
      const ruinX = W * 0.6;
      const ruinBase = midY(ruinX) + 4 * S;
      const tower = (cx, w, h, broken) => {
        const top = ruinBase - h;
        ruins.moveTo(cx - w / 2, ruinBase);
        ruins.lineTo(cx - w / 2, top);
        if (broken) {
          ruins.lineTo(cx - w * 0.2, top + 8 * S);
          ruins.lineTo(cx, top - 4 * S);
          ruins.lineTo(cx + w * 0.25, top + 14 * S);
          ruins.lineTo(cx + w / 2, top + 6 * S);
        } else {
          const merlons = 4;
          const mw = w / (merlons * 2 - 1);
          for (let i = 0; i < merlons * 2 - 1; i += 1) {
            const x0 = cx - w / 2 + i * mw;
            const y0 = i % 2 === 0 ? top - 5 * S : top;
            ruins.lineTo(x0, y0);
            ruins.lineTo(x0 + mw, y0);
          }
        }
        ruins.lineTo(cx + w / 2, ruinBase);
        ruins.closePath();
      };
      tower(ruinX - 34 * S, 16 * S, 62 * S, false);
      tower(ruinX + 30 * S, 13 * S, 44 * S, true);
      tower(ruinX + 2 * S, 22 * S, 86 * S, false);
      // 断拱
      const archL = ruinX + 44 * S;
      const archW = 42 * S;
      const archTop = ruinBase - 34 * S;
      ruins.moveTo(archL, ruinBase);
      ruins.lineTo(archL, archTop);
      ruins.lineTo(archL + archW * 0.7, archTop - 3 * S);
      ruins.lineTo(archL + archW * 0.6, archTop + 6 * S);
      ruins.lineTo(archL + archW, archTop + 10 * S);
      ruins.lineTo(archL + archW, ruinBase);
      ruins.lineTo(archL + archW - 7 * S, ruinBase);
      ruins.arc(archL + archW / 2, ruinBase - 8 * S, archW / 2 - 7 * S, 0, Math.PI, true);
      ruins.lineTo(archL + 7 * S, ruinBase);
      ruins.closePath();
      // 尖塔窗口
      const ruinWindows = [[ruinX - 1 * S, ruinBase - 66 * S], [ruinX + 3 * S, ruinBase - 50 * S], [ruinX - 35 * S, ruinBase - 40 * S]];

      // 风车 + 小镇
      const millX = W * 0.17;
      const millBase = midY(millX) + 3 * S;
      const mill = new Path2D();
      mill.moveTo(millX - 9 * S, millBase);
      mill.lineTo(millX - 5 * S, millBase - 40 * S);
      mill.lineTo(millX, millBase - 47 * S);
      mill.lineTo(millX + 5 * S, millBase - 40 * S);
      mill.lineTo(millX + 9 * S, millBase);
      mill.closePath();
      const hub = [millX, millBase - 40 * S];
      const town = new Path2D();
      const townWindows = [];
      for (let i = 0; i < 7; i += 1) {
        const hx = W * 0.23 + i * 17 * S + rand() * 6 * S;
        const base = midY(hx) + 6 * S;
        const w = (10 + rand() * 7) * S;
        const h = (9 + rand() * 9) * S;
        town.rect(hx - w / 2, base - h, w, h + 2);
        town.moveTo(hx - w / 2 - 2 * S, base - h);
        town.lineTo(hx, base - h - (8 + rand() * 6) * S);
        town.lineTo(hx + w / 2 + 2 * S, base - h);
        town.closePath();
        if (rand() > 0.3) townWindows.push([hx - 1.5 * S, base - h * 0.6]);
      }

      // 森林带：针叶树三角
      const forestY = (x) => H * (0.765 - 0.02 * Math.sin((x / W) * 4 + 2));
      const forest = new Path2D();
      const forestPts = [];
      for (let x = -M; x <= W + M; x += step) forestPts.push([x, forestY(x)]);
      forestPts.forEach((p, i) => (i ? forest.lineTo(p[0], p[1]) : forest.moveTo(p[0], p[1])));
      forest.lineTo(W + M, H);
      forest.lineTo(-M, H);
      forest.closePath();
      const forestRim = new Path2D();
      for (let x = -M; x <= W + M; x += (7 + rand() * 9) * S) {
        const grove = Math.sin(x * 0.011) + Math.sin(x * 0.0043 + 1);
        if (grove < -0.6 && rand() < 0.85) continue;
        const base = forestY(x) + 6 * S;
        const h = (18 + rand() * 26 + Math.max(0, grove) * 12) * S;
        const w = h * (0.26 + rand() * 0.08);
        forest.moveTo(x - w, base);
        forest.lineTo(x - w * 0.45, base - h * 0.42);
        forest.lineTo(x - w * 0.7, base - h * 0.4);
        forest.lineTo(x, base - h);
        forest.lineTo(x + w * 0.7, base - h * 0.4);
        forest.lineTo(x + w * 0.45, base - h * 0.42);
        forest.lineTo(x + w, base);
        forest.closePath();
        forestRim.moveTo(x - w * 0.7, base - h * 0.4);
        forestRim.lineTo(x, base - h);
      }

      // 近景草坡 + 石板路 + 灯笼 + 旅人剪影
      const nearY = (x) => {
        const u = x / W;
        return H * (0.905 - 0.11 * ease(clamp01((u - 0.3) / 0.7)) + 0.008 * Math.sin(u * 9));
      };
      const nearPts = [];
      for (let x = -M; x <= W + M; x += step) nearPts.push([x, nearY(x)]);
      const nearRidge = ridge(nearPts);
      const near = filledFrom(nearPts, H + 4);
      const road = new Path2D();
      const travelerX = W * 0.735;
      road.moveTo(W * 0.5, H + 4);
      road.quadraticCurveTo(W * 0.66, nearY(W * 0.66) + 20 * S, travelerX, nearY(travelerX) + 2 * S);
      road.quadraticCurveTo(W * 0.8, nearY(W * 0.8) - 2 * S, W * 0.93, nearY(W * 0.93) + 1);
      const lanternX = W * 0.84;
      const lanternBase = nearY(lanternX) + 2 * S;
      const lantern = new Path2D();
      lantern.rect(lanternX - 1.2 * S, lanternBase - 36 * S, 2.4 * S, 36 * S);
      lantern.moveTo(lanternX, lanternBase - 36 * S);
      lantern.lineTo(lanternX + 9 * S, lanternBase - 36 * S);
      lantern.rect(lanternX + 6 * S, lanternBase - 34 * S, 6 * S, 8 * S);
      const traveler = new Path2D();
      const tb = nearY(travelerX) + 3 * S;
      // 没有脸的斗篷剪影：兜帽 + 斗篷 + 法杖
      traveler.moveTo(travelerX - 7 * S, tb);
      traveler.quadraticCurveTo(travelerX - 6 * S, tb - 14 * S, travelerX - 3.4 * S, tb - 22 * S);
      traveler.quadraticCurveTo(travelerX - 4 * S, tb - 30 * S, travelerX + 0.5 * S, tb - 31 * S);
      traveler.quadraticCurveTo(travelerX + 4.5 * S, tb - 30 * S, travelerX + 3.6 * S, tb - 22 * S);
      traveler.quadraticCurveTo(travelerX + 7 * S, tb - 12 * S, travelerX + 8 * S, tb);
      traveler.closePath();
      traveler.rect(travelerX + 8.5 * S, tb - 34 * S, 1.3 * S, 34 * S);
      const staffTip = [travelerX + 9.2 * S, tb - 35 * S];

      const grass = [];
      const grassCount = Math.min(150, Math.round(W / 7));
      for (let i = 0; i < grassCount; i += 1) {
        const x = (i / grassCount) * (W + 40) - 20 + rand() * 6;
        grass.push({ x, h: (10 + rand() * 22) * S, ph: rand() * TAU, lit: rand() < 0.25 });
      }

      const cloudShapes = [];
      for (let i = 0; i < 6; i += 1) {
        const path = new Path2D();
        const width = (70 + rand() * 110) * S;
        const puffs = 6 + Math.floor(rand() * 4);
        for (let k = 0; k < puffs; k += 1) {
          const t = k / (puffs - 1);
          const r = (8 + Math.sin(t * Math.PI) * 16 + rand() * 7) * S;
          path.moveTo(t * width - r, -r * 0.4);
          path.arc(t * width, -r * 0.4, r, Math.PI, TAU);
          path.closePath();
        }
        path.rect(-6 * S, -14 * S, width + 12 * S, 14 * S);
        cloudShapes.push({ path, width, x: (i / 6) * W * 1.1 + rand() * 60, y: H * (0.1 + rand() * 0.22), speed: (4 + rand() * 6) * S, depth: 0.3 + rand() * 0.5 });
      }
      // 长条薄云（黄昏/黎明的光带）
      const streaks = new Path2D();
      for (let i = 0; i < 7; i += 1) {
        const sx = rand() * W;
        const sy = H * (0.2 + rand() * 0.22);
        const rx = (120 + rand() * 220) * S;
        const ry = (2 + rand() * 4) * S;
        streaks.moveTo(sx + rx, sy);
        streaks.ellipse(sx, sy, rx, ry, 0, 0, TAU);
      }

      return {
        far: filledFrom(farPts, H), farRidge: ridge(farPts), snow,
        mid: filledFrom(midPts, H), midRidge: ridge(midPts), ruins, ruinWindows, ruinTop: ruinBase - 86 * S, ruinX,
        mill, hub, town, townWindows, forest, forestRim, forestY,
        near, nearRidge, road, lantern, lanternLight: [lanternX + 9 * S, lanternBase - 30 * S], traveler, staffTip,
        grass, cloudShapes, streaks, haze: filledFrom(hazePts, H),
      };
    }

    function buildStars() {
      starCanvas = document.createElement("canvas");
      starCanvas.width = Math.ceil((W + 40) * dpr);
      starCanvas.height = Math.ceil(H * 0.7 * dpr);
      const sc = starCanvas.getContext("2d");
      sc.scale(dpr, dpr);
      seedState = 4242;
      // 星河：沿一条斜带撒密集暗点
      const band = sc.createLinearGradient(0, H * 0.6, W, 0);
      band.addColorStop(0, "rgba(150,160,255,0)");
      band.addColorStop(0.5, "rgba(170,175,255,0.10)");
      band.addColorStop(1, "rgba(150,160,255,0)");
      sc.save();
      sc.translate(W / 2, H * 0.32);
      sc.rotate(-Math.atan2(H * 0.45, W + 40));
      sc.fillStyle = band;
      sc.fillRect(-W, -H * 0.07, W * 2, H * 0.14);
      sc.restore();
      for (let i = 0; i < 900; i += 1) {
        const t = rand();
        const off = (rand() - 0.5) * (rand() - 0.5) * H * 0.5;
        const x = t * (W + 40);
        const y = H * 0.55 - t * H * 0.45 + off;
        sc.fillStyle = `rgba(220,225,255,${0.05 + rand() * 0.16})`;
        sc.fillRect(x, y, 1, 1);
      }
      for (let i = 0; i < 170; i += 1) {
        const r = rand() < 0.08 ? 1.4 : 0.6 + rand() * 0.6;
        sc.fillStyle = `rgba(255,250,240,${0.35 + rand() * 0.6})`;
        sc.beginPath();
        sc.arc(rand() * (W + 40), rand() * H * 0.62, r, 0, TAU);
        sc.fill();
      }
    }

    function resize() {
      const rect = root.getBoundingClientRect();
      const nextW = Math.max(1, Math.round(rect.width));
      const nextH = Math.max(1, Math.round(rect.height));
      if (nextW === W && nextH === H && geo) return;
      W = nextW;
      H = nextH;
      dpr = Math.min(window.devicePixelRatio || 1, W < 700 ? 2 : 1.5);
      S = Math.max(0.65, Math.min(1.35, Math.min(W / 1100, H / 480)));
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      geo = buildGeometry();
      buildStars();
      paletteDirty = true;
      requestStill();
    }

    // ---------- 交互 ----------
    function sunPoint() {
      return [P.n.sunX * W + pointer.x * 3, P.n.sunY * H + pointer.y * 2];
    }

    function burst(x, y, count) {
      let made = 0;
      for (let i = 0; i < parts.length && made < count; i += 1) {
        const p = parts[(i + Math.floor(clock * 7)) % parts.length];
        if (p.burst > 0) continue;
        const a = rand() * TAU;
        const v = (30 + rand() * 90) * S;
        p.x = x / W;
        p.y = y / H;
        p.vx = Math.cos(a) * v;
        p.vy = Math.sin(a) * v - 30 * S;
        p.burst = 1.4 + rand();
        made += 1;
      }
    }

    function scareBirds(x, y) {
      birds.forEach((bird, i) => {
        bird.x = x + (rand() - 0.5) * 40 * S;
        bird.y = y - rand() * 12 * S;
        const dir = x < W / 2 ? 1 : -1;
        bird.vx = dir * (50 + rand() * 50) * S;
        bird.vy = -(40 + rand() * 40) * S;
        bird.life = 6 + i * 0.2;
        bird.ph = rand() * TAU;
      });
    }

    function onClick(event) {
      if (event.target.closest("a, button")) return;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const sun = sunPoint();
      if (Math.hypot(x - sun[0], y - sun[1]) < 46 * S + 10) {
        nextTime();
        return;
      }
      if (reduce) return;
      const fy = geo.forestY(x);
      if (y > fy - 40 * S && y < fy + 22 * S) {
        scareBirds(x, fy - 10 * S);
        return;
      }
      const c = circles[circleSlot];
      circleSlot = (circleSlot + 1) % circles.length;
      c.x = x;
      c.y = y;
      c.r = (36 + rand() * 18) * S;
      c.life = 1;
      burst(x, y, 22);
    }

    function onMove(event) {
      if (reduce) return;
      const rect = canvas.getBoundingClientRect();
      pointer.tx = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.ty = ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
    }

    function onLeave() {
      pointer.tx = 0;
      pointer.ty = 0;
    }

    // ---------- 逐帧 ----------
    function step(dt) {
      clock += dt;
      if (mix < 1) {
        mix = Math.min(1, mix + dt / 2.2);
        paletteDirty = true;
      }
      if (autoFlow) {
        autoTimer += dt;
        if (autoTimer > 40) nextTime();
      }
      pointer.x += (pointer.tx * 10 - pointer.x) * Math.min(1, dt * 3);
      pointer.y += (pointer.ty * 10 - pointer.y) * Math.min(1, dt * 3);
      const wind = Math.sin(clock * 0.4) * 6 + 10;
      parts.forEach((p) => {
        if (p.burst > 0) {
          p.burst -= dt;
          p.vy += 22 * S * dt;
          p.vx *= 1 - dt * 1.2;
          p.x += (p.vx * dt) / W;
          p.y += (p.vy * dt) / H;
          return;
        }
        p.ph += dt * (0.6 + p.r * 0.3);
        if (P.n.fire > 0.5) {
          p.x += (Math.cos(p.ph) * 8 * dt) / W;
          p.y += (Math.sin(p.ph * 0.7) * 6 * dt - 3 * dt) / H;
        } else {
          p.x += ((wind + p.r * 6) * dt * S) / W;
          p.y += ((8 + Math.sin(p.ph) * 10) * dt * S) / H;
        }
        if (p.x > 1.05) p.x = -0.05;
        if (p.x < -0.05) p.x = 1.05;
        if (p.y > 1.02) p.y = 0.35 + rand() * 0.2;
        if (p.y < 0.3) p.y = 0.98;
      });
      birds.forEach((bird) => {
        if (bird.life <= 0) return;
        bird.life -= dt;
        bird.ph += dt * 12;
        bird.x += bird.vx * dt;
        bird.y += bird.vy * dt;
        bird.vy *= 1 - dt * 0.35;
      });
      circles.forEach((c) => { if (c.life > 0) c.life -= dt / 3; });
      geo.cloudShapes.forEach((cloud) => {
        cloud.x += cloud.speed * dt;
        if (cloud.x > W + 40) cloud.x = -cloud.width - 40;
      });
    }

    function drawMagicCircle(x, y, r, alpha, spin) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, 0.38);
      ctx.rotate(spin);
      ctx.strokeStyle = rgba(P.c.rim, alpha);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.moveTo(r * 0.82, 0);
      ctx.arc(0, 0, r * 0.82, 0, TAU);
      for (let k = 0; k < 6; k += 1) {
        const a = (k / 6) * TAU;
        const b = ((k + 2) / 6) * TAU;
        ctx.moveTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
        ctx.lineTo(Math.cos(b) * r * 0.82, Math.sin(b) * r * 0.82);
      }
      for (let k = 0; k < 24; k += 1) {
        const a = (k / 24) * TAU;
        const len = k % 3 === 0 ? 0.08 : 0.04;
        ctx.moveTo(Math.cos(a) * r * 0.86, Math.sin(a) * r * 0.86);
        ctx.lineTo(Math.cos(a) * r * (0.86 + len), Math.sin(a) * r * (0.86 + len));
      }
      ctx.stroke();
      ctx.restore();
    }

    function draw() {
      if (!geo) return;
      if (paletteDirty) updatePalette();
      const c = P.c;
      const n = P.n;
      const t = clock;
      const px = pointer.x;
      const py = pointer.y;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = G.sky;
      ctx.fillRect(0, 0, W, H);

      if (n.stars > 0.02) {
        ctx.globalAlpha = n.stars * (0.85 + Math.sin(t * 0.7) * 0.15);
        ctx.drawImage(starCanvas, 0, 0, starCanvas.width, starCanvas.height, -20 - px * 0.6, -py * 0.4, W + 40, H * 0.7);
        ctx.globalAlpha = 1;
      }

      // 太阳 / 月亮 + 光晕 + 光束
      const sun = sunPoint();
      ctx.save();
      ctx.translate(sun[0], sun[1]);
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = G.glow;
      ctx.fillRect(-G.glowR, -G.glowR, G.glowR * 2, G.glowR * 2);
      if (n.rays > 0.05) {
        ctx.rotate(Math.sin(t * 0.05) * 0.2);
        ctx.fillStyle = rgba(c.glow, 0.05 * n.rays);
        ctx.beginPath();
        for (let k = 0; k < 7; k += 1) {
          const a = (k / 7) * Math.PI + 0.15;
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a - 0.04) * W, Math.sin(a - 0.04) * W);
          ctx.lineTo(Math.cos(a + 0.04) * W, Math.sin(a + 0.04) * W);
        }
        ctx.fill();
      }
      ctx.restore();
      const sunR = (n.moon > 0.5 ? 20 : 26) * S;
      ctx.fillStyle = P.s.sun;
      ctx.beginPath();
      ctx.arc(sun[0], sun[1], sunR, 0, TAU);
      ctx.fill();
      if (n.moon > 0.05) {
        ctx.fillStyle = rgba(c.cloudLit, 0.25 * n.moon);
        ctx.beginPath();
        ctx.arc(sun[0] - sunR * 0.3, sun[1] - sunR * 0.2, sunR * 0.22, 0, TAU);
        ctx.arc(sun[0] + sunR * 0.35, sun[1] + sunR * 0.3, sunR * 0.15, 0, TAU);
        ctx.fill();
      }

      ctx.save();
      ctx.translate(-px * 0.3 + Math.sin(t * 0.03) * 20, 0);
      ctx.fillStyle = rgba(c.cloudLit, 0.1 + n.rays * 0.3);
      ctx.fill(geo.streaks);
      ctx.restore();

      // 云：先画上沿受光，再画云体 → 动画背景常见的亮边
      geo.cloudShapes.forEach((cloud) => {
        const cx = cloud.x - px * cloud.depth * 0.6;
        const cy = cloud.y + Math.sin(t * 0.2 + cloud.width) * 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, 0.72);
        ctx.fillStyle = rgba(c.cloudLit, 0.8);
        ctx.translate(0, -3 * S);
        ctx.fill(cloud.path);
        ctx.translate(1.5 * S, 3 * S);
        ctx.fillStyle = rgba(c.cloud, 0.86);
        ctx.fill(cloud.path);
        ctx.restore();
      });

      ctx.save();
      ctx.translate(-px * 0.25, -py * 0.08);
      ctx.fillStyle = rgba(c.far, 0.42);
      ctx.fill(geo.haze);
      ctx.restore();

      // 远山 + 雪顶 + 山脊高光
      ctx.save();
      ctx.translate(-px * 0.5, -py * 0.15);
      ctx.fillStyle = P.s.far;
      ctx.fill(geo.far);
      ctx.fillStyle = rgba(c.snow, 0.9);
      ctx.fill(geo.snow);
      ctx.strokeStyle = rgba(c.rim, 0.55);
      ctx.lineWidth = 1.2;
      ctx.stroke(geo.farRidge);
      ctx.restore();
      ctx.fillStyle = G.fog1;
      ctx.fillRect(0, H * 0.46, W, H * 0.24);

      // 中景：丘陵、古城、风车、小镇
      const mx = -px * 1;
      const my = -py * 0.3;
      ctx.save();
      ctx.translate(mx, my);
      ctx.fillStyle = P.s.mid;
      ctx.fill(geo.mid);
      ctx.fill(geo.town);
      ctx.fill(geo.mill);
      ctx.fill(geo.ruins);
      ctx.strokeStyle = rgba(c.rim, 0.4);
      ctx.lineWidth = 1;
      ctx.stroke(geo.midRidge);
      ctx.stroke(geo.ruins);
      // 风车叶片
      ctx.save();
      ctx.translate(geo.hub[0], geo.hub[1]);
      ctx.rotate(t * 0.5);
      ctx.strokeStyle = P.s.mid;
      ctx.lineWidth = 2.2 * S;
      ctx.beginPath();
      for (let k = 0; k < 4; k += 1) {
        const a = (k / 4) * TAU;
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * 24 * S, Math.sin(a) * 24 * S);
      }
      ctx.stroke();
      ctx.lineWidth = 5 * S;
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      for (let k = 0; k < 4; k += 1) {
        const a = (k / 4) * TAU;
        ctx.moveTo(Math.cos(a) * 8 * S, Math.sin(a) * 8 * S);
        ctx.lineTo(Math.cos(a) * 23 * S, Math.sin(a) * 23 * S);
      }
      ctx.stroke();
      ctx.restore();
      // 窗灯
      if (n.lights > 0.03) {
        ctx.fillStyle = rgba(c.window, n.lights * (0.85 + Math.sin(t * 2.3) * 0.08));
        geo.townWindows.forEach((w) => ctx.fillRect(w[0], w[1], 3 * S, 3 * S));
        geo.ruinWindows.forEach((w) => ctx.fillRect(w[0], w[1], 2.5 * S, 4 * S));
      }
      // 遗迹上空：魔法阵 + 浮空书
      const magicA = 0.12 + n.magic * 0.35;
      drawMagicCircle(geo.ruinX + 2 * S, geo.ruinTop - 22 * S, 46 * S, magicA, t * 0.15);
      ctx.fillStyle = rgba(c.window, 0.25 + n.magic * 0.6);
      for (let k = 0; k < 3; k += 1) {
        const bx = geo.ruinX + (k - 1) * 38 * S;
        const by = geo.ruinTop - 30 * S + Math.sin(t * 0.9 + k * 2) * 5 * S - (k === 1 ? 18 * S : 0);
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(Math.sin(t * 0.6 + k) * 0.25);
        ctx.beginPath();
        ctx.moveTo(-6 * S, 0);
        ctx.lineTo(0, 2 * S);
        ctx.lineTo(6 * S, 0);
        ctx.lineTo(6 * S, -5 * S);
        ctx.lineTo(0, -3 * S);
        ctx.lineTo(-6 * S, -5 * S);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();

      // 森林
      ctx.save();
      ctx.translate(-px * 1.5, -py * 0.45);
      ctx.fillStyle = P.s.forest;
      ctx.fill(geo.forest);
      ctx.strokeStyle = rgba(c.rim, 0.28);
      ctx.lineWidth = 1;
      ctx.stroke(geo.forestRim);
      ctx.restore();
      ctx.fillStyle = G.fog2;
      ctx.fillRect(0, H * 0.66, W, H * 0.18);

      // 飞鸟
      ctx.strokeStyle = rgba(c.near, 0.9);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      birds.forEach((bird) => {
        if (bird.life <= 0) return;
        const flap = Math.sin(bird.ph) * 4 * S;
        ctx.moveTo(bird.x - 5 * S, bird.y - flap);
        ctx.quadraticCurveTo(bird.x - 2 * S, bird.y - 1, bird.x, bird.y + 1);
        ctx.quadraticCurveTo(bird.x + 2 * S, bird.y - 1, bird.x + 5 * S, bird.y - flap);
      });
      ctx.stroke();

      // 近景草坡
      ctx.save();
      ctx.translate(-px * 2.2, -py * 0.6);
      ctx.fillStyle = P.s.near;
      ctx.fill(geo.near);
      ctx.strokeStyle = rgba(c.rim, 0.35);
      ctx.lineWidth = 1.2;
      ctx.stroke(geo.nearRidge);
      ctx.strokeStyle = rgba(c.rim, 0.16);
      ctx.lineWidth = 7 * S;
      ctx.stroke(geo.road);
      ctx.fillStyle = P.s.near;
      ctx.fill(geo.lantern);
      ctx.fill(geo.traveler);
      ctx.strokeStyle = rgba(c.rim, 0.5);
      ctx.lineWidth = 1;
      ctx.stroke(geo.traveler);
      if (n.lights > 0.03) {
        ctx.globalCompositeOperation = "lighter";
        const flick = 0.85 + Math.sin(t * 7) * 0.05 + Math.sin(t * 3.1) * 0.05;
        ctx.globalAlpha = n.lights * flick;
        ctx.translate(geo.lanternLight[0], geo.lanternLight[1]);
        ctx.fillStyle = G.lantern;
        ctx.fillRect(-70 * S, -70 * S, 140 * S, 140 * S);
        ctx.fillStyle = P.s.window;
        ctx.fillRect(-2 * S, -2 * S, 4 * S, 5 * S);
        ctx.translate(geo.staffTip[0] - geo.lanternLight[0], geo.staffTip[1] - geo.lanternLight[1]);
        ctx.beginPath();
        ctx.arc(0, 0, 2.2 * S, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = n.lights * 0.25;
        ctx.beginPath();
        ctx.arc(0, 0, 7 * S, 0, TAU);
        ctx.fill();
      }
      ctx.restore();

      // 光粒 / 花瓣 / 萤火（一次 path 批量绘制）
      const fire = n.fire;
      ctx.globalCompositeOperation = fire > 0.5 ? "lighter" : "source-over";
      ctx.fillStyle = rgba(c.particle, fire > 0.5 ? 0.85 : 0.75);
      ctx.beginPath();
      parts.forEach((p) => {
        const x = p.x * W - px * 1.8;
        const y = p.y * H;
        if (fire > 0.5 || p.burst > 0) {
          const pulse = 0.6 + Math.sin(p.ph * 2.2) * 0.4;
          ctx.moveTo(x + p.r * pulse * S + 0.6, y);
          ctx.arc(x, y, p.r * pulse * S + 0.6, 0, TAU);
        } else {
          ctx.moveTo(x + p.r * 2.4 * S, y);
          ctx.ellipse(x, y, p.r * 2.4 * S, p.r * 1.1 * S, p.ph, 0, TAU);
        }
      });
      ctx.fill();
      if (fire > 0.5) {
        ctx.fillStyle = rgba(c.particle, 0.08 * fire);
        ctx.beginPath();
        parts.forEach((p, i) => {
          if (i % 2) return;
          const x = p.x * W - px * 1.8;
          const y = p.y * H;
          ctx.moveTo(x + 7 * S, y);
          ctx.arc(x, y, 7 * S, 0, TAU);
        });
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";

      circles.forEach((circle) => {
        if (circle.life <= 0) return;
        const life = circle.life;
        drawMagicCircle(circle.x, circle.y, circle.r * (1.25 - life * 0.25), Math.min(1, life * 1.6) * 0.9, t * 0.8);
      });

      // 前景草叶：随风摆，一次 stroke
      const sway = Math.sin(t * 0.8) * 0.5 + 0.5;
      ctx.save();
      ctx.translate(-px * 3, 0);
      ctx.lineCap = "round";
      ctx.lineWidth = 1.6 * S;
      ctx.strokeStyle = P.s.grass;
      ctx.beginPath();
      geo.grass.forEach((g) => {
        const bend = (Math.sin(t * 1.4 + g.ph + g.x * 0.01) * 0.5 + sway) * g.h * 0.35;
        ctx.moveTo(g.x, H + 2);
        ctx.quadraticCurveTo(g.x + bend * 0.3, H - g.h * 0.55, g.x + bend, H - g.h);
      });
      ctx.stroke();
      ctx.strokeStyle = rgba(c.rim, 0.35);
      ctx.lineWidth = 1;
      ctx.beginPath();
      geo.grass.forEach((g) => {
        if (!g.lit) return;
        const bend = (Math.sin(t * 1.4 + g.ph + g.x * 0.01) * 0.5 + sway) * g.h * 0.35;
        ctx.moveTo(g.x + bend * 0.3, H - g.h * 0.55);
        ctx.lineTo(g.x + bend, H - g.h);
      });
      ctx.stroke();
      ctx.restore();
    }

    function requestStill() {
      if (!reduce && raf) return;
      if (!geo) return;
      if (reduce) mix = 1;
      paletteDirty = true;
      draw();
    }

    function loop(now) {
      raf = 0;
      if (destroyed) return;
      raf = requestAnimationFrame(loop);
      if (now - last < 32) return; // ≈30fps
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      step(dt);
      draw();
    }

    function syncRunning() {
      const should = !destroyed && !reduce && visible && !document.hidden && root.isConnected;
      if (should && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(loop);
      } else if (!should && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    }

    const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(() => resize()) : null;
    const intersection = typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        syncRunning();
      })
      : null;
    const onVisibility = () => syncRunning();
    const onWindowResize = () => resize();
    const onReduceChange = () => {
      reduce = Boolean(reduceQuery && reduceQuery.matches);
      if (reduce) autoFlow = false;
      syncRunning();
      requestStill();
    };
    const onControls = (event) => {
      const timeButton = event.target.closest("button[data-time]");
      if (timeButton) {
        setTime(timeButton.dataset.time);
        return;
      }
      const autoButton = event.target.closest("button[data-scene-auto]");
      if (autoButton) {
        autoFlow = !autoFlow && !reduce;
        autoTimer = 0;
        autoButton.setAttribute("aria-pressed", String(autoFlow));
      }
    };

    root.addEventListener("click", onControls);
    canvas.addEventListener("click", onClick);
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerleave", onLeave);
    document.addEventListener("visibilitychange", onVisibility);
    if (resizeObserver) resizeObserver.observe(root);
    else window.addEventListener("resize", onWindowResize);
    if (intersection) intersection.observe(root);
    if (reduceQuery && reduceQuery.addEventListener) reduceQuery.addEventListener("change", onReduceChange);
    const autoButton = root.querySelector("button[data-scene-auto]");
    if (autoButton) autoButton.setAttribute("aria-pressed", String(autoFlow));

    resize();
    setTime(timeKey, true);
    syncRunning();

    return {
      destroy() {
        destroyed = true;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        root.removeEventListener("click", onControls);
        canvas.removeEventListener("click", onClick);
        root.removeEventListener("pointermove", onMove);
        root.removeEventListener("pointerleave", onLeave);
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("resize", onWindowResize);
        if (resizeObserver) resizeObserver.disconnect();
        if (intersection) intersection.disconnect();
        if (reduceQuery && reduceQuery.removeEventListener) reduceQuery.removeEventListener("change", onReduceChange);
        starCanvas = null;
        geo = null;
      },
    };
  }

  function renderHome() {
    setVisible("home");
    els.routeLabel.textContent = "relumeow.top";
    els.pageTitle.textContent = "Project spaces";
    const projectTone = (item) => item.slug.includes("challenge") ? "agent" : "mesh";
    const shortcuts = Array.isArray(site.links) ? site.links.filter((item) => item && item.route) : [];
    // 首页分三块：项目文档 / 小玩意工具 / 课程文档。分组元数据来自 projects.yaml 的 site.groups，
    // 每条 shortcuts 用 group 字段归类；项目列表默认归到 docs。
    const groups = Array.isArray(site.groups) && site.groups.length ? site.groups : [
      { key: "docs", title: "项目文档" },
      { key: "tools", title: "小玩意工具" },
      { key: "course", title: "课程文档" },
    ];
    const itemsByGroup = {
      docs: projects,
      tools: shortcuts.filter((item) => (item.group || "tools") === "tools"),
      course: shortcuts.filter((item) => item.group === "course"),
    };
    const toolCount = itemsByGroup.tools.length;
    const courseCount = itemsByGroup.course.length;

    const renderToolCard = (item) => `
      <a class="home-tool" href="${escapeHtml(item.route)}">
        <span class="home-tool-mark">${escapeHtml(item.mark || "→")}</span>
        <strong class="home-tool-title">${escapeHtml(item.label || item.route)}</strong>
        ${item.detail ? `<em class="home-tool-detail">${escapeHtml(item.detail)}</em>` : ""}
        <span class="home-tool-go">打开<span aria-hidden="true"> →</span></span>
      </a>`;

    const renderGroup = (group, index) => {
      const items = itemsByGroup[group.key] || [];
      if (!items.length) return "";
      const head = `
        <div class="home-group-head">
          <span class="home-group-index">${String(index + 1).padStart(2, "0")}</span>
          <h2>${escapeHtml(group.title)}</h2>
          <span class="home-group-count">${items.length}</span>
          ${group.detail ? `<p>${escapeHtml(group.detail)}</p>` : ""}
        </div>`;
      const body = group.key === "docs"
        ? `<section class="home-project-list" aria-label="${escapeHtml(group.title)}">
            ${items.map((item) => `
              <article class="home-project home-project--${projectTone(item)}">
                <span class="project-mark large">${escapeHtml(item.mark || item.title.slice(0, 2))}</span>
                <div class="home-project-copy">
                  <div class="home-project-titleline">
                    <h3>${escapeHtml(item.title)}</h3>
                    ${item.subtitle ? `<span class="home-project-sub">${escapeHtml(item.subtitle)}</span>` : ""}
                  </div>
                  <p>${escapeHtml(item.description || "")}</p>
                </div>
                <span class="home-project-status">${item.access && item.access.mode === "passcode" ? "需口令" : "公开"}</span>
                <a class="open-button" href="${escapeHtml(item.route)}">进入<span class="open-button-arrow" aria-hidden="true">→</span></a>
              </article>
            `).join("")}
          </section>`
        : `<div class="home-tool-grid${items.length === 1 ? " home-tool-grid--single" : ""}">
            ${items.map(renderToolCard).join("")}
          </div>`;
      return `<section class="home-group home-group--${escapeHtml(group.key)}">${head}${body}</section>`;
    };

    destroyHomeScene();
    const timeButtons = HOME_TIMES.map((key) => `<button type="button" data-time="${key}" aria-pressed="false">${HOME_TIME_LABELS[key]}</button>`).join("");
    els.homeView.innerHTML = `
      <section class="home-scene" aria-label="旅途纪行 · 首页场景">
        <canvas class="home-scene-canvas" role="img" aria-label="异世界风景：远山、古城遗迹、风车小镇、森林与草坡，一位没有面孔的斗篷旅人站在路上"></canvas>
        <div class="home-scene-scrim" aria-hidden="true"></div>
        <div class="home-scene-top">
          <span class="home-scene-chip">Travelogue · 旅途纪行</span>
          <div class="home-scene-times" role="group" aria-label="切换时间">
            ${timeButtons}
            <button type="button" data-scene-auto aria-pressed="true" title="让时间自己流动">流转</button>
          </div>
        </div>
        <div class="home-scene-copy">
          <p class="home-scene-kicker">relumeow.top · 稀疏视角 · Gaussian Splatting · 动态重建</p>
          <h2>从零散的光里，<br />把世界重新拼回来。</h2>
          <div class="home-status-line">
            <span>${projects.length} 个项目文档</span>
            <span>${toolCount} 个小工具</span>
            <span>${courseCount} 份课程资料</span>
          </div>
          <div class="home-scene-actions">
            <a class="home-scene-cta" href="/island/">登岛 <span aria-hidden="true">→</span> <small>Aletheia Isle · 旅途之岛</small></a>
            <button type="button" class="home-scene-ghost" data-scene-library>进入图书馆 <span aria-hidden="true">↓</span></button>
          </div>
        </div>
        <p class="home-scene-hint">点太阳 / 月亮换时间 · 点森林惊起飞鸟 · 点别处点亮魔法阵</p>
      </section>
      <div id="homeLibrary" class="home-library">
        ${groups.map(renderGroup).join("")}
      </div>
    `;
    const sceneRoot = els.homeView.querySelector(".home-scene");
    if (sceneRoot) {
      homeScene = createHomeScene(sceneRoot);
      sceneRoot.querySelector("[data-scene-library]")?.addEventListener("click", () => {
        const library = $("homeLibrary");
        if (library) library.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
    renderAccount();
  }

  function renderLogin(route = "") {
    pendingLoginRoute = route || "";
    setVisible("home");
    renderHome();
    openAccountPopover(route);
  }

  function renderAdmin() {
    setVisible("home");
    renderHome();
    pendingLoginRoute = project?.route || pendingLoginRoute || "/home/";
    els.accountPopover.hidden = false;
    els.accountButton.setAttribute("aria-expanded", "true");
    if (adminEntry()) renderAccountPopover();
    else renderAccountLoginForAdmin(primaryAccessEntry() || { project: project || projects[0] });
  }

  function renderProjectLocked() {
    setVisible("project");
    els.routeLabel.textContent = project.title;
    els.pageTitle.textContent = project.title;
    renderOutline(null, { message: "解锁后显示当前文档标题。" });
    els.documentPanel.innerHTML = `
      <section class="locked-panel">
        <div class="lock-symbol">⌕</div>
        <h2>${escapeHtml(project.title)} requires access</h2>
        <p>这个项目空间受后台访问控制保护。请输入正确口令后继续浏览。</p>
        <button class="open-button" id="lockedLoginButton" type="button">访客登录</button>
      </section>
    `;
    $("lockedLoginButton")?.addEventListener("click", (event) => {
      event.stopPropagation();
      openAccountPopover(project.route);
    });
    renderAccount();
  }

  function renderProject() {
    setVisible("project");
    els.routeLabel.textContent = project.title;
    els.pageTitle.textContent = project.title;
    if (activeQuery.trim()) {
      renderSearchResults(activeQuery);
      renderAccount();
      return;
    }
    const hashDoc = location.hash.match(/^#\/doc\/(.+)$/)?.[1];
    const overview = docs.find((doc) => doc.is_overview && !doc.directory) || docs[0];
    showDoc(hashDoc ? decodeURIComponent(hashDoc) : overview?.id || "", { skipHash: true, allowQueryOverride: !hashDoc });
    renderAccount();
  }

  function showDoc(id, options = {}) {
    const query = activeQuery.trim().toLowerCase();
    let doc = docs.find((item) => item.id === id) || docs[0];
    if (query && options.allowQueryOverride !== false) {
      const hit = searchDocs(query)[0]?.doc;
      if (hit) doc = hit;
    }
    if (!doc) return;
    activeDocId = doc.id;
    renderedDoc = doc;
    if (!options.keepDirectoryState) expandDocAncestors(doc);
    if (!options.skipHash) history.replaceState(null, "", `${project.route}#/doc/${encodeURIComponent(doc.id)}`);
    const effectiveBody = docOverrides[doc.id]?.body || doc.body || "";
    const isEditing = editMode && canEditProject();
    els.documentPanel.innerHTML = `
      <div class="doc-meta">
        <span>${escapeHtml(doc.category)}</span>
        <span>${escapeHtml(doc.updated)}</span>
        <span>${doc.reading_minutes || 1} min read</span>
        <span>${escapeHtml(doc.project_path || "")}</span>
        ${docOverrides[doc.id]?.updatedAt ? `<span>后台已更新 ${escapeHtml(docOverrides[doc.id].updatedAt)}</span>` : ""}
      </div>
      ${renderDocTools(doc, effectiveBody, isEditing)}
      ${isEditing ? renderDocEditor(effectiveBody) : `<div class="doc-body">${renderMarkdown(effectiveBody)}</div>`}
      ${renderDiscussionPanel({ comments: [], annotations: [] })}
    `;
    hydrateProtectedImages(els.documentPanel);
    bindDocTools(doc);
    if (!isEditing) bindTaskCheckboxes(doc, effectiveBody);
    bindDiscussionPanel(doc);
    if (!isEditing) bindSelectionAnnotations(doc);
    if (!isEditing) bindDocLinkPreviews();
    renderOutline(doc, { editing: isEditing });
    loadRemoteDiscussions(doc.id).then((entry) => {
      if (activeDocId !== doc.id) return;
      activeDiscussion = entry;
      saveDiscussions(doc.id, entry);
      refreshDiscussionPanel(entry);
    });
    renderDirectoryTree();
  }

  function normalizeSearchText(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[_/\\|.,:;()[\]{}"'`~!?@#$%^&*=+<>-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function compactSearchText(value) {
    return normalizeSearchText(value).replace(/\s+/g, "");
  }

  function searchTokens(rawQuery) {
    return normalizeSearchText(rawQuery).split(/\s+/).filter(Boolean);
  }

  function docSearchText(doc) {
    return [
      doc.title,
      doc.summary,
      doc.category,
      doc.project_path,
      (doc.tags || []).join(" "),
      stripMarkdown(doc.body),
    ].join(" ");
  }

  function searchFields(doc) {
    const cacheKey = `${doc.id || ""}::${doc.updated || ""}::${Boolean(docOverrides[doc.id]?.body)}`;
    if (searchFieldCache.has(cacheKey)) return searchFieldCache.get(cacheKey);
    const title = normalizeSearchText(doc.title);
    const summary = normalizeSearchText(doc.summary);
    const category = normalizeSearchText(doc.category);
    const path = normalizeSearchText(doc.project_path);
    const tags = normalizeSearchText((doc.tags || []).join(" "));
    const bodySource = docOverrides[doc.id]?.body || doc.body;
    const body = normalizeSearchText(stripMarkdown(bodySource));
    const compact = {
      title: compactSearchText(doc.title),
      summary: compactSearchText(doc.summary),
      category: compactSearchText(doc.category),
      path: compactSearchText(doc.project_path),
      tags: compactSearchText((doc.tags || []).join(" ")),
      body: compactSearchText(stripMarkdown(bodySource)),
    };
    const terms = new Set([title, summary, category, path, tags].join(" ").split(/\s+/).filter((term) => term.length >= 3));
    const fields = { title, summary, category, path, tags, body, compact, terms: Array.from(terms) };
    searchFieldCache.set(cacheKey, fields);
    return fields;
  }

  function boundedEditDistance(a, b, maxDistance) {
    if (!a || !b) return maxDistance + 1;
    if (Math.abs(a.length - b.length) > maxDistance) return maxDistance + 1;
    const prev = Array.from({ length: b.length + 1 }, (_item, index) => index);
    const curr = Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i += 1) {
      curr[0] = i;
      let rowMin = curr[0];
      for (let j = 1; j <= b.length; j += 1) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        rowMin = Math.min(rowMin, curr[j]);
      }
      if (rowMin > maxDistance) return maxDistance + 1;
      for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
    }
    return prev[b.length];
  }

  function editDistanceLimit(length) {
    if (length < 4) return 0;
    if (length <= 5) return 1;
    if (length <= 9) return 2;
    return 3;
  }

  function subsequenceScore(needle, haystack, baseScore) {
    if (needle.length < 3 || !haystack) return 0;
    let cursor = 0;
    let first = -1;
    let last = -1;
    for (const char of needle) {
      const hit = haystack.indexOf(char, cursor);
      if (hit === -1) return 0;
      if (first === -1) first = hit;
      last = hit;
      cursor = hit + 1;
    }
    const span = Math.max(1, last - first + 1);
    const looseness = Math.max(0, span - needle.length);
    return Math.max(1, baseScore - Math.min(36, looseness * 3));
  }

  function tokenScore(token, fields) {
    if (!token) return 0;
    const compactToken = compactSearchText(token);
    const directChecks = [
      [fields.title, 180], [fields.path, 90], [fields.tags, 76], [fields.category, 70], [fields.summary, 52], [fields.body, 18],
      [fields.compact.title, 170], [fields.compact.path, 88], [fields.compact.tags, 72], [fields.compact.category, 66], [fields.compact.summary, 48], [fields.compact.body, 14],
    ];
    let score = 0;
    directChecks.forEach(([field, weight]) => {
      if (field && field.includes(token)) score = Math.max(score, weight);
      if (compactToken && field && field.includes(compactToken)) score = Math.max(score, Math.max(1, weight - 4));
    });
    const limit = editDistanceLimit(compactToken.length);
    if (limit > 0) {
      fields.terms.forEach((term) => {
        const compactTerm = compactSearchText(term);
        const distance = boundedEditDistance(compactToken, compactTerm, limit);
        if (distance <= limit) score = Math.max(score, 116 - distance * 24);
      });
    }
    score = Math.max(
      score,
      subsequenceScore(compactToken, fields.compact.title, 82),
      subsequenceScore(compactToken, fields.compact.path, 48),
      subsequenceScore(compactToken, fields.compact.tags, 42),
      subsequenceScore(compactToken, fields.compact.category, 38),
      subsequenceScore(compactToken, fields.compact.summary, 30),
    );
    return score;
  }

  function searchDocs(rawQuery) {
    const query = normalizeSearchText(rawQuery);
    if (!query) return [];
    const compactQuery = compactSearchText(query);
    const tokens = searchTokens(query);
    return docs
      .map((doc) => {
        const fields = searchFields(doc);
        const wholeScore = tokenScore(query, fields);
        const compactWholeScore = compactQuery === query ? 0 : tokenScore(compactQuery, fields);
        const tokenScores = tokens.map((token) => tokenScore(token, fields));
        const fuzzyMatched = tokenScores.length ? tokenScores.every(Boolean) : false;
        const matched = wholeScore || compactWholeScore || fuzzyMatched;
        if (!matched) return null;
        const titleBoost = fields.compact.title === compactQuery ? 240 : fields.compact.title.includes(compactQuery) ? 150 : 0;
        const score = titleBoost + wholeScore + compactWholeScore + tokenScores.reduce((total, item) => total + item, 0);
        return { doc, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score || String(a.doc.title).localeCompare(String(b.doc.title), "zh-CN"))
      .slice(0, 24);
  }

  function searchSnippet(doc, rawQuery) {
    const query = normalizeSearchText(rawQuery);
    const tokens = searchTokens(query);
    const source = stripMarkdown(doc.body) || doc.summary || "";
    const lower = normalizeSearchText(source);
    const hit = [query, ...tokens].find((token) => token && lower.includes(token));
    if (!hit) return doc.summary || source.slice(0, 150);
    const index = lower.indexOf(hit);
    const start = Math.max(0, index - 58);
    const end = Math.min(source.length, index + hit.length + 110);
    return `${start > 0 ? "..." : ""}${source.slice(start, end)}${end < source.length ? "..." : ""}`;
  }

  function renderSearchResults(rawQuery) {
    const query = String(rawQuery || "").trim();
    const results = searchDocs(query);
    activeDocId = "";
    renderedDoc = null;
    if (outlineObserver) {
      outlineObserver.disconnect();
      outlineObserver = null;
    }
    renderOutline(null, { message: "搜索结果不生成标题目录。" });
    els.documentPanel.innerHTML = `
      <section class="search-results-panel">
        <div class="search-results-head">
          <span>Search</span>
          <h1>搜索文档</h1>
          <p>${results.length ? `找到 ${results.length} 篇匹配 “${escapeHtml(query)}” 的文档。` : `没有找到匹配 “${escapeHtml(query)}” 的文档。`}</p>
        </div>
        ${results.length ? `
          <div class="search-result-list">
            ${results.map(({ doc }) => `
              <button class="search-result-card" type="button" data-doc-id="${escapeHtml(doc.id)}">
                <span class="search-result-meta">
                  <span>${escapeHtml(doc.category || "文档")}</span>
                  <span>${escapeHtml(doc.updated || "")}</span>
                  <span>${escapeHtml(doc.project_path || "")}</span>
                </span>
                <strong>${escapeHtml(doc.title)}</strong>
                <em>${escapeHtml(doc.summary || "")}</em>
                <p>${escapeHtml(searchSnippet(doc, query))}</p>
              </button>
            `).join("")}
          </div>
        ` : `
          <div class="empty-state">换一个关键词试试，可以搜索标题、目录、标签、摘要和正文内容。</div>
        `}
      </section>
    `;
    els.documentPanel.querySelectorAll("[data-doc-id]").forEach((button) => {
      button.addEventListener("click", () => {
        openSearchResult(button.dataset.docId || "");
      });
    });
    renderDirectoryTree();
  }

  function clearSearchInput() {
    activeQuery = "";
    if (els.searchInput) els.searchInput.value = "";
  }

  function openSearchResult(docId) {
    clearSearchInput();
    showDoc(docId || "", { allowQueryOverride: false });
  }

  function canEditProject() {
    if (!project) return false;
    const entry = primaryAccessEntry();
    return entry?.role === "admin";
  }

  function currentAuthorName() {
    const entry = primaryAccessEntry();
    if (entry?.role === "admin") return `管理员 ${entry.username || "relumeow"}`;
    return "访客";
  }

  function renderDocTools(doc, body, isEditing) {
    if (!canEditProject()) return "";
    return `
      <div class="doc-tools">
        <span id="docToolStatus">${docOverrides[doc.id] ? "正在使用后台覆盖版本" : "正文来自项目仓库"}</span>
        <div>
          ${isEditing ? "" : `<button class="ghost-button" id="editDocButton" type="button">编辑正文</button>`}
        </div>
      </div>
    `;
  }

  function renderDocEditor(body) {
    return `
      <section class="doc-editor-panel">
        <div class="editor-toolbar">
          <label class="ghost-button">
            上传图片
            <input id="docImageUpload" type="file" accept="image/*" hidden />
          </label>
          <span id="docEditorStatus"></span>
        </div>
        <textarea id="docBodyEditor" spellcheck="false">${escapeHtml(body)}</textarea>
        <div class="editor-actions">
          <button class="ghost-button" id="cancelEditDoc" type="button">取消</button>
          <button class="open-button" id="saveEditDoc" type="button">保存正文</button>
        </div>
      </section>
    `;
  }

  function bindDocTools(doc) {
    $("editDocButton")?.addEventListener("click", () => {
      editMode = true;
      showDoc(doc.id, { skipHash: true });
    });
    $("cancelEditDoc")?.addEventListener("click", () => {
      editMode = false;
      showDoc(doc.id, { skipHash: true });
    });
    $("saveEditDoc")?.addEventListener("click", async () => {
      const editor = $("docBodyEditor");
      const status = $("docEditorStatus");
      if (!editor) return;
      status.textContent = "保存中...";
      try {
        await saveDocOverride(doc.id, editor.value);
        editMode = false;
        status.textContent = "已保存";
        showDoc(doc.id, { skipHash: true });
      } catch (error) {
        status.textContent = error.message || "保存失败";
      }
    });
    $("docImageUpload")?.addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      const editor = $("docBodyEditor");
      const status = $("docEditorStatus");
      if (!file || !editor) return;
      status.textContent = "上传中...";
      try {
        const uploaded = await uploadDocImage(doc.id, file);
        insertAtCursor(editor, `![${uploaded.name || file.name}](${uploaded.url})`);
        status.textContent = "图片已插入";
      } catch (error) {
        status.textContent = error.message || "上传失败";
      } finally {
        event.target.value = "";
      }
    });
  }

  function bindTaskCheckboxes(doc, body) {
    const checkboxes = Array.from(els.documentPanel.querySelectorAll(".doc-body input[data-task-index]"));
    if (!checkboxes.length) return;
    const editable = canEditProject();
    checkboxes.forEach((box) => {
      if (!editable) {
        box.disabled = true;
        return;
      }
      box.addEventListener("change", async () => {
        const index = Number(box.dataset.taskIndex || "-1");
        const checked = box.checked;
        const status = $("docToolStatus");
        const nextBody = updateTaskMarker(body, index, checked);
        if (!nextBody || nextBody === body) return;
        box.disabled = true;
        if (status) status.textContent = "正在保存任务状态...";
        try {
          await saveDocOverride(doc.id, nextBody);
          if (status) status.textContent = "任务状态已保存到后台";
          showDoc(doc.id, { skipHash: true, keepDirectoryState: true });
        } catch (error) {
          box.checked = !checked;
          box.disabled = false;
          if (status) status.textContent = error.message || "任务状态保存失败";
        }
      });
    });
  }

  function updateTaskMarker(markdown, taskIndex, checked) {
    let seen = -1;
    return String(markdown || "").replace(/^(\s*(?:[-*]|\d+\.)\s+\[)([ xX])(\]\s+)/gm, (match, before, _flag, after) => {
      seen += 1;
      if (seen !== taskIndex) return match;
      return `${before}${checked ? "x" : " "}${after}`;
    });
  }

  function insertAtCursor(textarea, text) {
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    const before = textarea.value.slice(0, start);
    const after = textarea.value.slice(end);
    const needsBefore = before && !before.endsWith("\n") ? "\n\n" : "";
    const needsAfter = after && !after.startsWith("\n") ? "\n\n" : "";
    textarea.value = `${before}${needsBefore}${text}${needsAfter}${after}`;
    const cursor = before.length + needsBefore.length + text.length;
    textarea.focus();
    textarea.setSelectionRange(cursor, cursor);
  }

  function renderDiscussionPanel(entry) {
    return `
      <section class="doc-discussion" aria-label="文档评论与批注">
        <div class="discussion-head">
          <span class="discussion-kicker">Discussion</span>
          <h2>评论与批注</h2>
          <p>评论显示在文档底部；选中文档正文可以添加公开批注。</p>
        </div>
        <div class="annotation-list" id="annotationList">
          ${renderAnnotations(entry.annotations)}
        </div>
        <form class="comment-form" id="commentForm">
          <label>
            <span>添加评论</span>
            <textarea name="comment" rows="3" placeholder="写下这篇文档需要补充、修正或继续验证的点"></textarea>
          </label>
          <button type="submit">发布评论</button>
        </form>
        <div class="comment-list" id="commentList">
          ${renderComments(entry.comments)}
        </div>
      </section>
      <aside class="annotation-popover" id="annotationPopover" hidden>
        <strong>添加批注</strong>
        <p id="annotationQuote"></p>
        <textarea id="annotationText" rows="3" placeholder="写一句批注"></textarea>
        <div class="annotation-actions">
          <button class="ghost-button" id="annotationCancel" type="button">取消</button>
          <button class="open-button" id="annotationSave" type="button">保存</button>
        </div>
      </aside>
    `;
  }

  function refreshDiscussionPanel(entry = activeDiscussion) {
    const annotations = $("annotationList");
    const comments = $("commentList");
    if (annotations) annotations.innerHTML = renderAnnotations(entry.annotations || []);
    if (comments) comments.innerHTML = renderComments(entry.comments || []);
  }

  function renderComments(comments) {
    if (!comments.length) return `<p class="discussion-empty">还没有评论。</p>`;
    return comments.map((comment) => `
      <article class="discussion-item" data-comment-id="${escapeHtml(comment.id || "")}">
        <div>
          <strong>${escapeHtml(comment.author || "访客")}</strong>
          <time>${escapeHtml(comment.createdAt || "")}</time>
        </div>
        <p>${escapeHtml(comment.text || "")}</p>
        <button class="reply-button" type="button" data-reply-id="${escapeHtml(comment.id || "")}">回复</button>
        <div class="reply-list">
          ${renderReplies(comment.replies || [])}
        </div>
      </article>
    `).join("");
  }

  function renderReplies(replies) {
    if (!Array.isArray(replies) || !replies.length) return "";
    return replies.map((reply) => `
      <article class="reply-item">
        <strong>${escapeHtml(reply.author || "访客")}</strong>
        <time>${escapeHtml(reply.createdAt || "")}</time>
        <p>${escapeHtml(reply.text || "")}</p>
      </article>
    `).join("");
  }

  function renderAnnotations(annotations) {
    if (!annotations.length) return `<p class="discussion-empty">选中正文即可添加批注。</p>`;
    return annotations.map((item) => `
      <article class="discussion-item annotation-item">
        <blockquote>${escapeHtml(item.quote || "")}</blockquote>
        <p>${escapeHtml(item.text || "")}</p>
        <time>${escapeHtml(item.createdAt || "")}</time>
      </article>
    `).join("");
  }

  function bindDiscussionPanel(doc) {
    const form = $("commentForm");
    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const textarea = form.elements.comment;
      const text = String(textarea.value || "").trim();
      if (!text) return;
      const entry = loadDiscussions(doc.id);
      const comment = {
        id: `c-${Date.now()}`,
        author: currentAuthorName(),
        text,
        createdAt: new Date().toLocaleString("zh-CN", { hour12: false }),
      };
      entry.comments.unshift(comment);
      activeDiscussion = entry;
      saveDiscussions(doc.id, entry);
      textarea.value = "";
      refreshDiscussionPanel(entry);
      try {
        const remote = await postRemoteDiscussion(doc.id, "comment", comment);
        activeDiscussion = remote;
        saveDiscussions(doc.id, remote);
        refreshDiscussionPanel(remote);
      } catch (_error) {
        // The local copy remains visible when the optional shared backend is unavailable.
      }
    });
    $("commentList")?.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-reply-id]");
      if (!button) return;
      const commentId = button.dataset.replyId || "";
      const text = window.prompt("回复评论");
      if (!text || !text.trim()) return;
      const reply = {
        id: `r-${Date.now()}`,
        author: currentAuthorName(),
        text: text.trim(),
        createdAt: new Date().toLocaleString("zh-CN", { hour12: false }),
        parentId: commentId,
      };
      const entry = loadDiscussions(doc.id);
      const target = entry.comments.find((item) => item.id === commentId);
      if (target) {
        target.replies = Array.isArray(target.replies) ? target.replies : [];
        target.replies.push(reply);
      }
      activeDiscussion = entry;
      saveDiscussions(doc.id, entry);
      refreshDiscussionPanel(entry);
      try {
        const remote = await postRemoteDiscussion(doc.id, "reply", reply);
        activeDiscussion = remote;
        saveDiscussions(doc.id, remote);
        refreshDiscussionPanel(remote);
      } catch (_error) {
        // Local reply remains visible if shared persistence is not configured.
      }
    });
  }

  function bindSelectionAnnotations(doc) {
    const body = els.documentPanel.querySelector(".doc-body");
    const popover = $("annotationPopover");
    const quote = $("annotationQuote");
    const input = $("annotationText");
    if (!body || !popover || !quote || !input) return;

    const hidePopover = () => {
      popover.hidden = true;
      activeSelection = null;
      input.value = "";
    };

    body.addEventListener("mouseup", () => {
      window.setTimeout(() => {
        const selection = window.getSelection();
        const selected = String(selection?.toString() || "").trim().replace(/\s+/g, " ");
        if (!selection || selected.length < 2 || !body.contains(selection.anchorNode) || !body.contains(selection.focusNode)) {
          return;
        }
        const range = selection.getRangeAt(0);
        const rect = range.getBoundingClientRect();
        activeSelection = selected.slice(0, 280);
        quote.textContent = activeSelection;
        popover.hidden = false;
        popover.style.left = `${Math.min(window.innerWidth - 330, Math.max(16, rect.left + window.scrollX))}px`;
        popover.style.top = `${Math.max(16, rect.bottom + window.scrollY + 10)}px`;
        input.focus();
      }, 0);
    });

    $("annotationCancel")?.addEventListener("click", hidePopover);
    $("annotationSave")?.addEventListener("click", async () => {
      const text = String(input.value || "").trim();
      if (!text || !activeSelection) return;
      const entry = loadDiscussions(doc.id);
      const annotation = {
        id: `a-${Date.now()}`,
        quote: activeSelection,
        text,
        author: currentAuthorName(),
        createdAt: new Date().toLocaleString("zh-CN", { hour12: false }),
      };
      entry.annotations.unshift(annotation);
      activeDiscussion = entry;
      saveDiscussions(doc.id, entry);
      refreshDiscussionPanel(entry);
      window.getSelection()?.removeAllRanges();
      hidePopover();
      try {
        const remote = await postRemoteDiscussion(doc.id, "annotation", annotation);
        activeDiscussion = remote;
        saveDiscussions(doc.id, remote);
        refreshDiscussionPanel(remote);
      } catch (_error) {
        // Local annotation is retained if shared persistence is not configured.
      }
    });
  }

  function bindDocLinkPreviews() {
    if (PREVIEW_MODE) return;
    const body = els.documentPanel.querySelector(".doc-body");
    if (!body) return;
    let preview = null;
    let hideTimer = null;
    let activeAnchor = null;
    const removePreview = () => {
      window.clearTimeout(hideTimer);
      preview?.remove();
      preview = null;
      activeAnchor = null;
    };
    const scheduleHide = () => {
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(removePreview, 120);
    };
    const showPreview = (anchor) => {
      const doc = anchor.dataset.docPreview ? docs.find((item) => item.id === anchor.dataset.docPreview) : null;
      const previewUrl = anchor.dataset.previewUrl || previewUrlForHref(anchor.getAttribute("href") || "");
      if (!doc && !previewUrl) return;
      window.clearTimeout(hideTimer);
      if (preview && activeAnchor === anchor) {
        positionLinkPreview(anchor, preview);
        return;
      }
      activeAnchor = anchor;
      preview?.remove();
      preview = document.createElement("aside");
      preview.className = "link-preview-card";
      preview.innerHTML = renderLinkPreview(doc, previewUrl, anchor.textContent || anchor.getAttribute("href") || "");
      document.body.appendChild(preview);
      preview.addEventListener("mouseenter", () => window.clearTimeout(hideTimer));
      preview.addEventListener("mouseleave", scheduleHide);
      positionLinkPreview(anchor, preview);
      hydrateProtectedImages(preview);
    };
    const previewAnchor = (target) => target?.closest?.("a[data-doc-preview], a[data-site-preview]");
    const showFromEvent = (event) => {
      const anchor = previewAnchor(event.target);
      if (anchor && body.contains(anchor)) showPreview(anchor);
    };
    body.addEventListener("mouseover", showFromEvent);
    body.addEventListener("mousemove", showFromEvent);
    body.addEventListener("pointerover", showFromEvent);
    body.addEventListener("focusin", (event) => {
      const anchor = previewAnchor(event.target);
      if (anchor && body.contains(anchor)) showPreview(anchor);
    });
    const hideFromEvent = (event) => {
      const anchor = previewAnchor(event.target);
      if (!anchor) return;
      const next = event.relatedTarget;
      if (next && (anchor.contains(next) || preview?.contains(next))) return;
      scheduleHide();
    };
    body.addEventListener("mouseout", hideFromEvent);
    body.addEventListener("pointerout", hideFromEvent);
    body.addEventListener("focusout", scheduleHide);
    window.addEventListener("scroll", removePreview, { passive: true });
    window.addEventListener("resize", removePreview, { passive: true });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") removePreview();
    });
  }

  function renderLinkPreview(doc, previewUrl, fallbackTitle = "") {
    const title = doc?.title || fallbackTitle || "站内页面";
    const summary = doc?.summary || stripMarkdown(doc?.body || "").slice(0, 140) || "打开站内页面查看完整内容。";
    const meta = doc?.updated || doc?.category || "站内链接";
    const cleanUrl = previewUrl ? readablePreviewUrl(previewUrl) : "";
    return `
      ${previewUrl ? `
        <div class="link-preview-browser" aria-hidden="true">
          <div class="link-preview-chrome">
            <span class="link-preview-dots"><i></i><i></i><i></i></span>
            <span class="link-preview-url">${escapeHtml(cleanUrl || previewUrl)}</span>
          </div>
          <div class="link-preview-viewport">
            <iframe class="link-preview-frame" src="${escapeHtml(previewUrl)}" title="${escapeHtml(title)} preview" tabindex="-1" loading="lazy"></iframe>
          </div>
        </div>
      ` : `<div class="link-preview-fallback">${escapeHtml(project?.mark || "DOC")}</div>`}
      <div class="link-preview-body">
        <span>${escapeHtml(meta)}</span>
        <strong>${escapeHtml(title)}</strong>
        <p>${escapeHtml(summary)}</p>
      </div>
    `;
  }

  function previewUrlForHref(href) {
    const raw = String(href || "").trim();
    if (!raw || raw.startsWith("#") || /^(mailto:|tel:|data:|\/api\/)/i.test(raw)) return "";
    try {
      const url = new URL(raw, window.location.href);
      if (!isPreviewableSiteUrl(url)) return "";
      url.searchParams.set("preview", "1");
      return `${url.pathname}${url.search}${url.hash}`;
    } catch (_error) {
      return "";
    }
  }

  function readablePreviewUrl(previewUrl) {
    try {
      const url = new URL(previewUrl, window.location.origin);
      url.searchParams.delete("preview");
      return `${url.pathname}${url.search}${url.hash}`;
    } catch (_error) {
      return String(previewUrl || "").replace(/([?&])preview=1(&?)/, (_m, prefix, suffix) => suffix ? prefix : "").replace(/\?$/, "");
    }
  }

  function isPreviewableSiteUrl(url) {
    if (url.origin !== window.location.origin) return false;
    const pathname = url.pathname || "/";
    if (pathname.startsWith("/api/") || pathname.includes("/assets/") || pathname.includes("/static/")) return false;
    const lastSegment = pathname.split("/").filter(Boolean).pop() || "";
    if (/\.[a-z0-9]{2,6}$/i.test(lastSegment) && !lastSegment.endsWith(".html")) return false;
    const normalizedPath = pathname.replace(/\/+$/, "/");
    const routes = new Set(["/home/", "/login/", "/admin/", ...projects.map((item) => item.route).filter(Boolean)]);
    return Array.from(routes).some((route) => {
      const normalizedRoute = String(route || "/").replace(/\/+$/, "/");
      return normalizedPath === normalizedRoute || normalizedPath.startsWith(normalizedRoute);
    });
  }

  function positionLinkPreview(anchor, preview) {
    const anchorRect = anchor.getBoundingClientRect();
    const previewRect = preview.getBoundingClientRect();
    const gap = 12;
    const maxLeft = Math.max(16, window.innerWidth - previewRect.width - 16);
    const left = Math.min(maxLeft, Math.max(16, anchorRect.left));
    const belowTop = anchorRect.bottom + gap;
    const aboveTop = anchorRect.top - previewRect.height - gap;
    const top = belowTop + previewRect.height <= window.innerHeight - 16
      ? belowTop
      : Math.max(16, aboveTop);
    preview.style.left = `${Math.round(left)}px`;
    preview.style.top = `${Math.round(top)}px`;
  }

  async function hydrateProtectedImages(container) {
    if (!project || project.access?.mode !== "passcode") return;
    const realm = project.access?.realm || project.slug;
    const headers = authHeadersForRealm(realm);
    if (!headers.Authorization) return;
    const images = Array.from(container.querySelectorAll("img"));
    await Promise.all(images.map(async (img) => {
      const rawSrc = img.dataset.protectedSrc || img.getAttribute("src") || "";
      const url = new URL(rawSrc, window.location.origin);
      if (!url.pathname.startsWith(`/api/projects/${realm}/assets/`) && !url.pathname.startsWith(`/api/content-assets/${realm}/`)) return;
      try {
        const res = await fetch(url.toString(), {
          headers,
        });
        if (!res.ok) throw new Error(`image ${res.status}`);
        const blob = await res.blob();
        const previous = img.dataset.objectUrl;
        if (previous) URL.revokeObjectURL(previous);
        const objectUrl = URL.createObjectURL(blob);
        img.dataset.objectUrl = objectUrl;
        img.src = objectUrl;
      } catch (_error) {
        img.classList.add("image-load-failed");
      }
    }));
  }

  function renderMarkdown(markdown) {
    const lines = preprocessMarkdown(markdown).split("\n");
    let html = "";
    let paragraph = [];
    let listStack = [];
    let inCode = false;
    let inMath = false;
    let codeLang = "";
    let codeLines = [];
    let mathLines = [];
    let table = [];
    let taskIndex = 0;
    const headingCounts = {};
    const flushParagraph = () => {
      if (paragraph.length) {
        html += `<p>${inline(paragraph.join(" "))}</p>`;
        paragraph = [];
      }
    };
    const closeLists = (target = 0) => {
      while (listStack.length > target) html += `</${listStack.pop()}>`;
    };
    const flushTable = () => {
      if (!table.length) return;
      const rows = table.map((row) => row.trim()).filter(Boolean);
      if (rows.length >= 2 && /^\|?\s*:?-{3,}/.test(rows[1])) {
        const split = (row) => row.replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
        html += "<table><thead><tr>" + split(rows[0]).map((cell) => `<th>${inline(cell)}</th>`).join("") + "</tr></thead><tbody>";
        rows.slice(2).forEach((row) => { html += "<tr>" + split(row).map((cell) => `<td>${inline(cell)}</td>`).join("") + "</tr>"; });
        html += "</tbody></table>";
      }
      table = [];
    };
    lines.forEach((line) => {
      if (line.startsWith("```")) {
        flushParagraph(); flushTable(); closeLists();
        if (inCode) {
          html += `<pre><code class="language-${escapeHtml(codeLang)}">${escapeHtml(codeLines.join("\n"))}</code></pre>`;
          inCode = false; codeLang = ""; codeLines = [];
        } else {
          inCode = true; codeLang = line.replace(/^```/, "").trim(); codeLines = [];
        }
        return;
      }
      if (inCode) { codeLines.push(line); return; }
      if (line.trim() === "$$") {
        flushParagraph(); flushTable(); closeLists();
        if (inMath) {
          html += renderFormula(mathLines.join("\n"), true);
          inMath = false; mathLines = [];
        } else {
          inMath = true; mathLines = [];
        }
        return;
      }
      if (inMath) { mathLines.push(line); return; }
      if (/^\s*\|/.test(line)) { flushParagraph(); closeLists(); table.push(line); return; }
      flushTable();
      if (!line.trim()) { flushParagraph(); closeLists(); return; }
      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      if (heading) {
        flushParagraph(); closeLists();
        const level = heading[1].length;
        const text = stripMarkdown(heading[2]);
        const baseSlug = slugify(text);
        headingCounts[baseSlug] = (headingCounts[baseSlug] || 0) + 1;
        const headingId = headingCounts[baseSlug] === 1 ? baseSlug : `${baseSlug}-${headingCounts[baseSlug]}`;
        html += `<h${level} id="${headingId}">${inline(heading[2])}</h${level}>`;
        return;
      }
      const unordered = /^(\s*)[-*]\s+(.+)$/.exec(line);
      const ordered = /^(\s*)\d+\.\s+(.+)$/.exec(line);
      if (unordered || ordered) {
        flushParagraph();
        const indent = Math.floor(((unordered || ordered)[1] || "").length / 2);
        const type = ordered ? "ol" : "ul";
        let body = ordered ? ordered[2] : unordered[2];
        const task = /^\[([ xX])\]\s+(.+)$/.exec(body);
        if (task) {
          const index = taskIndex;
          taskIndex += 1;
          body = `<label class="task-item"><input type="checkbox" data-task-index="${index}" ${task[1].toLowerCase() === "x" ? "checked" : ""}> <span>${inline(task[2])}</span></label>`;
        } else {
          body = inline(body);
        }
        while (listStack.length > indent + 1) html += `</${listStack.pop()}>`;
        while (listStack.length < indent + 1) { listStack.push(type); html += `<${type}>`; }
        html += `<li>${body}</li>`;
        return;
      }
      paragraph.push(line.trim());
    });
    if (inMath) html += renderFormula(mathLines.join("\n"), true);
    flushParagraph(); flushTable(); closeLists();
    return html;
  }

  function renderOutline(doc, options = {}) {
    if (!els.outlineTree) return;
    if (outlineObserver) {
      outlineObserver.disconnect();
      outlineObserver = null;
    }
    if (!doc) {
      els.outlineTree.innerHTML = `<p class="outline-empty">${escapeHtml(options.message || "打开文档后显示标题。")}</p>`;
      return;
    }
    if (options.editing) {
      els.outlineTree.innerHTML = `<p class="outline-empty">编辑模式下保存后刷新标题导航。</p>`;
      return;
    }
    const body = els.documentPanel?.querySelector(".doc-body");
    const headings = Array.from(body?.querySelectorAll("h1, h2, h3") || [])
      .map((heading, index) => {
        if (!heading.id) heading.id = `${slugify(heading.textContent || "section")}-${index + 1}`;
        return {
          id: heading.id,
          level: Math.min(3, Number(heading.tagName.slice(1)) || 1),
          text: String(heading.textContent || "").trim() || `Section ${index + 1}`,
        };
      })
      .filter((item) => item.text);
    if (!headings.length) {
      els.outlineTree.innerHTML = `<p class="outline-empty">这篇文档还没有可跳转标题。</p>`;
      return;
    }
    els.outlineTree.innerHTML = headings.map((item) => `
      <button class="outline-link outline-level-${item.level}" type="button" data-heading-id="${escapeHtml(item.id)}">
        <span>${escapeHtml(item.text)}</span>
      </button>
    `).join("");
    els.outlineTree.querySelectorAll("[data-heading-id]").forEach((button) => {
      button.addEventListener("click", () => {
        const target = document.getElementById(button.dataset.headingId || "");
        if (!target) return;
        els.outlineTree.querySelectorAll(".active").forEach((item) => item.classList.remove("active"));
        button.classList.add("active");
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
    initOutlineSpy(headings);
  }

  function initOutlineSpy(headings) {
    if (!("IntersectionObserver" in window)) return;
    const links = new Map(Array.from(els.outlineTree.querySelectorAll("[data-heading-id]")).map((button) => [button.dataset.headingId, button]));
    outlineObserver = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      const activeId = visible[0]?.target?.id;
      if (!activeId || !links.has(activeId)) return;
      links.forEach((button) => button.classList.remove("active"));
      links.get(activeId)?.classList.add("active");
    }, { rootMargin: "-14% 0px -70% 0px", threshold: [0, 1] });
    headings.forEach((item) => {
      const target = document.getElementById(item.id);
      if (target) outlineObserver.observe(target);
    });
    links.get(headings[0]?.id)?.classList.add("active");
  }

  function preprocessMarkdown(markdown) {
    return String(markdown || "")
      .replace(/\r\n/g, "\n")
      .replace(/!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, label) => `![${label || target}](${target})`)
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_m, target, label) => `[${label}](${target})`)
      .replace(/\[\[([^\]]+)\]\]/g, (_m, target) => `[${target}](${target})`);
  }

  function inline(value) {
    let text = escapeHtml(value);
    text = text
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt, rawSrc) => {
        const { url, title } = splitImageTarget(rawSrc);
        const protectedAttr = isProtectedAssetUrl(url) ? `data-protected-src="${escapeHtml(url)}"` : `src="${escapeHtml(url)}"`;
        const placeholder = isProtectedAssetUrl(url) ? ` src="${transparentPixel()}"` : "";
        return `<figure><img ${protectedAttr}${placeholder} alt="${escapeHtml(alt)}">${title ? `<figcaption>${escapeHtml(title)}</figcaption>` : ""}</figure>`;
      })
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => {
        const resolved = resolveMarkdownHref(href);
        const target = resolved.external ? "_blank" : "_self";
        const previewUrl = previewUrlForHref(resolved.href);
        const previewAttrs = [
          (resolved.docId || previewUrl) ? `class="doc-preview-link"` : "",
          resolved.docId ? `data-doc-preview="${escapeHtml(resolved.docId)}"` : "",
          previewUrl ? `data-site-preview="true"` : "",
          previewUrl ? `data-preview-url="${escapeHtml(previewUrl)}"` : "",
        ].filter(Boolean).join(" ");
        return `<a href="${escapeHtml(resolved.href)}" target="${target}" rel="noreferrer"${previewAttrs ? ` ${previewAttrs}` : ""}>${label}</a>`;
      })
      .replace(/\$\$([^$]+)\$\$/g, (_m, tex) => renderFormula(tex, true))
      .replace(/\$([^$\n]+)\$/g, (_m, tex) => renderFormula(tex, false))
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
    return text;
  }

  function renderFormula(tex, displayMode) {
    const raw = String(tex || "").trim();
    if (!raw) return "";
    if (window.katex?.renderToString) {
      try {
        return window.katex.renderToString(raw, {
          displayMode,
          throwOnError: false,
          strict: "ignore",
        });
      } catch (_error) {
        // Fall through to escaped text.
      }
    }
    const className = displayMode ? "math-block" : "math-inline";
    return `<span class="${className}">${escapeHtml(raw)}</span>`;
  }

  function resolveMarkdownHref(href) {
    const raw = String(href || "").trim();
    const routeTarget = resolveRouteDocTarget(raw);
    if (routeTarget) {
      return {
        href: `${project.route}#/doc/${encodeURIComponent(routeTarget.id)}`,
        external: false,
        docId: routeTarget.id,
      };
    }
    if (/^(https?:|mailto:|tel:|data:|\/api\/|#)/i.test(raw)) {
      return { href: raw, external: /^https?:/i.test(raw) };
    }
    if (!project || !renderedDoc) return { href: raw, external: false };
    const [pathPart, hashPart = ""] = raw.split("#", 2);
    if (!pathPart.endsWith(".md") && !/^[^./][^:]*$/.test(pathPart)) return { href: raw, external: false };
    const baseDir = renderedDoc.directory || "";
    const rootNormalized = normalizeDocPath(pathPart);
    const normalized = normalizeDocPath(baseDir ? `${baseDir}/${pathPart}` : pathPart);
    const candidates = [
      rootNormalized,
      normalized,
      rootNormalized.endsWith(".md") ? rootNormalized : `${rootNormalized}.md`,
      normalized.endsWith("/README.md") ? normalized.replace(/README\.md$/, "overview.md") : "",
      normalized === "README.md" ? "README.md" : "",
      normalized.endsWith(".md") ? normalized : `${normalized}.md`,
    ].filter(Boolean);
    const target = docs.find((doc) => candidates.includes(doc.project_path));
    if (!target) return { href: raw, external: false };
    return {
      href: `${project.route}#/doc/${encodeURIComponent(target.id)}`,
      external: false,
      docId: target.id,
    };
  }

  function resolveRouteDocTarget(rawHref) {
    if (!project) return null;
    try {
      const url = new URL(String(rawHref || ""), window.location.origin);
      const normalizedRoute = String(project.route || "").replace(/\/+$/, "/");
      const normalizedPath = url.pathname.replace(/\/+$/, "/");
      if (normalizedPath !== normalizedRoute || !url.hash.startsWith("#/doc/")) return null;
      const id = decodeURIComponent(url.hash.replace(/^#\/doc\//, ""));
      return docs.find((doc) => doc.id === id) || null;
    } catch (_error) {
      return null;
    }
  }

  function normalizeDocPath(path) {
    const parts = [];
    String(path || "").split("/").forEach((part) => {
      if (!part || part === ".") return;
      if (part === "..") parts.pop();
      else parts.push(part);
    });
    return parts.join("/");
  }

  function firstMarkdownImage(doc) {
    const match = String(doc?.body || "").match(/!\[([^\]]*)\]\(([^)]+)\)/);
    if (!match) return null;
    const { url } = splitImageTarget(match[2]);
    const resolved = resolveAssetUrl(url, doc);
    return { alt: match[1] || "", url: resolved };
  }

  function resolveAssetUrl(url, doc = renderedDoc) {
    const raw = String(url || "").trim();
    if (/^(https?:|data:|\/)/i.test(raw)) return raw;
    const route = project?.route || "/";
    if (/^(assets|static)\//i.test(raw)) return `${route}${raw}`;
    const baseDir = doc?.directory || "";
    const basePath = doc?.project_path || "";
    const docDir = basePath.includes("/") ? basePath.split("/").slice(0, -1).join("/") : baseDir;
    const normalized = normalizeDocPath(docDir ? `${docDir}/${raw}` : raw);
    return normalized ? `${route}${normalized}` : raw;
  }

  function splitImageTarget(raw) {
    const normalized = String(raw || "").replace(/&quot;/g, '"');
    const match = normalized.match(/^(\S+)(?:\s+"([^"]*)")?$/);
    return { url: match?.[1] || normalized, title: match?.[2] || "" };
  }

  function isProtectedAssetUrl(url) {
    try {
      const parsed = new URL(String(url || ""), window.location.origin);
      return parsed.pathname.startsWith("/api/projects/") || parsed.pathname.startsWith("/api/content-assets/");
    } catch (_error) {
      return false;
    }
  }

  function transparentPixel() {
    return "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
  }

  async function route() {
    ensureExpandedScope();
    renderDirectoryTree();
    renderAccount();
    const path = currentPath();
    if (path.startsWith("/login/")) {
      const next = new URLSearchParams(location.search).get("next") || "";
      renderLogin(next);
      return;
    }
    if (path.startsWith("/admin/")) {
      renderAdmin();
      return;
    }
    if (!project) {
      renderHome();
      return;
    }
    await verifyAccess();
    if (!accessState.allowed) renderProjectLocked();
    else {
      try {
        await loadProtectedProjectData();
        await loadProjectOverlays();
        renderProject();
      } catch (error) {
        const realm = project.access?.realm || project.slug;
        clearAccess(realm);
        accessState = { checked: true, allowed: false, reason: error.message || "load failed" };
        protectedDataLoaded = false;
        renderProjectLocked();
      }
    }
  }

  els.searchInput.addEventListener("input", () => {
    activeQuery = els.searchInput.value;
    if (project && accessState.allowed) renderProject();
  });
  els.searchInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !project || !accessState.allowed || !activeQuery.trim()) return;
    const hit = searchDocs(activeQuery)[0]?.doc;
    if (!hit) return;
    event.preventDefault();
    openSearchResult(hit.id);
  });
  document.addEventListener("keydown", (event) => {
    const key = String(event.key || "").toLowerCase();
    if (key !== "k" || !(event.metaKey || event.ctrlKey)) return;
    if (!els.searchInput || els.searchInput.disabled) return;
    event.preventDefault();
    els.searchInput.focus();
    els.searchInput.select();
  });
  els.themeToggle?.addEventListener("click", toggleTheme);
  els.directoryContentMode?.addEventListener("click", () => setDirectoryMode("content"));
  els.directoryDateMode?.addEventListener("click", () => setDirectoryMode("date"));
  els.railToggle?.addEventListener("click", toggleRail);
  els.tocToggle?.addEventListener("click", toggleToc);
  els.tocEdgeToggle?.addEventListener("click", toggleToc);
  window.addEventListener("hashchange", () => {
    if (project && accessState.allowed) renderProject();
  });
  els.accountButton.addEventListener("click", (event) => {
    event.stopPropagation();
    if (els.accountPopover.hidden) openAccountPopover();
    else closeAccountPopover();
  });
  document.addEventListener("click", (event) => {
    if (els.accountPopover.hidden) return;
    if (els.accountPopover.contains(event.target) || els.accountButton.contains(event.target)) return;
    closeAccountPopover();
  });

  initTheme();
  initDirectoryMode();
  initLayoutControls();
  initRailResize();
  initTocResize();
  route().catch((error) => {
    if (project) {
      const realm = project.access?.realm || project.slug;
      clearAccess(realm);
      accessState = { checked: true, allowed: false, reason: error.message || "load failed" };
      renderProjectLocked();
      return;
    }
    els.homeView.innerHTML = `<div class="empty-state">加载失败：${escapeHtml(error.message || error)}</div>`;
  });
})();
