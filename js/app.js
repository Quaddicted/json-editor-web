/*!
 * quaddicted-data web editor - UI application.
 * Plain IIFE, no build step required. All DOM data is rendered via
 * textContent/setAttribute only; no innerHTML is used anywhere.
 */
(function (root) {
  "use strict";

    var Serialize = root.Serialize;
  var Tagdata = root.Tagdata;
  var Validate = root.Validate;
  var Scan = root.Scan;
  var Github = root.Github;

  var DRAFT_KEY = "quaddicted-web-editor:draft";
  var PAT_KEY = "quaddicted-web-editor:pat";
  var API_BASE = "https://www.quaddicted.com/api/v1/";
  var API_FIELDS = "sha256,tags,urls,notes,bytes,description,install,files,json_version";

  var state = {
    pkg: null,
    origin: null,
    originText: "",
    scanErrors: {},
    validation: null,
    rawParseError: null,
    collapsedDirs: null
  };

  var rawTimer = null;
  var draftTimer = null;
  var updateTimer = null;
  var previewTimer = null;
  var pendingFocusTagIndex = null;
  var QD_ENDPOINT = "https://www.quaddicted.com/db/json_upload";
  var QD_USER_KEY = "quaddicted-web-editor:qd-username";
  var qdTitleDirty = false;
  var TAGS_CACHE_KEY = "quaddicted-web-editor:tagstats";
  var TAGS_CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
  var tagStats = null;
  var tagStatsFetching = false;

  function loadTagStatsCache() {
    try {
      var raw = root.localStorage.getItem(TAGS_CACHE_KEY);
      if (!raw) {
        return null;
      }
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed.fetchedAt === "number" &&
          Array.isArray(parsed.tags)) {
        return parsed;
      }
    } catch (e) {
      /* ignore */
    }
    return null;
  }

  async function fetchCommonTags(quiet) {
    if (tagStatsFetching) {
      return;
    }
    tagStatsFetching = true;
    try {
      await fetchCommonTagsInner(quiet);
    } finally {
      tagStatsFetching = false;
    }
  }

  async function fetchCommonTagsInner(quiet) {
    if (!quiet) {
      setStatus("Fetching common tags from the Quaddicted API...");
    }
    var pairCounts = {};
    var start = 0;
    var rows = 500;
    var total = 0;
    for (var page = 0; page < 40; page++) {
      var url = API_BASE + "?q=" + encodeURIComponent("*") +
        "&fl=" + encodeURIComponent("sha256,tags") +
        "&rows=" + rows + "&start=" + start +
        "&sort=" + encodeURIComponent("sha256 ASC");
      var res = await fetch(url);
      if (!res.ok) {
        throw new Error("API returned HTTP " + res.status);
      }
      var docs = await res.json();
      if (!Array.isArray(docs) || docs.length === 0) {
        break;
      }
      for (var i = 0; i < docs.length; i++) {
        var pkgTags = docs[i].tags;
        if (!Array.isArray(pkgTags)) {
          continue;
        }
        var seenInPkg = {};
        for (var t = 0; t < pkgTags.length; t++) {
          var tag = String(pkgTags[t]);
          var eq = tag.indexOf("=");
          if (eq < 1) {
            continue;
          }
          if (!seenInPkg[tag]) {
            seenInPkg[tag] = true;
            pairCounts[tag] = (pairCounts[tag] || 0) + 1;
          }
        }
      }
      total += docs.length;
      start += docs.length;
      if (!quiet) {
        setStatus("Fetching common tags from the Quaddicted API... " + total + " packages");
      }
      if (docs.length < rows) {
        break;
      }
    }
    var flatTags = [];
    Object.keys(pairCounts).forEach(function (pair) {
      flatTags.push({ tag: pair, count: pairCounts[pair] });
    });
    flatTags.sort(function (a, b) {
      return b.count - a.count || (a.tag < b.tag ? -1 : 1);
    });
    flatTags = flatTags.slice(0, 500);
    tagStats = { fetchedAt: Date.now(), tags: flatTags };
    try {
      root.localStorage.setItem(TAGS_CACHE_KEY, JSON.stringify(tagStats));
    } catch (e) {
      /* ignore */
    }
    renderForm();
    updateAll();
    setStatus("Tag suggestions loaded from " + total + " packages (" +
      flatTags.length + " common tags). Continue typing a tag to see them.");
  }

  // Refreshes the cached common tags automatically when they are missing
  // or older than TAGS_CACHE_TTL (a week). Runs in the background; failures
  // only show a status message.
  async function maybeRefreshTagStats() {
    if (tagStatsFetching) {
      return;
    }
    var cached = loadTagStatsCache();
    var age = cached && typeof cached.fetchedAt === "number"
      ? Date.now() - cached.fetchedAt
      : Infinity;
    if (age <= TAGS_CACHE_TTL) {
      if (cached && (!tagStats || cached.fetchedAt >= (tagStats.fetchedAt || 0))) {
        tagStats = cached;
      }
      return;
    }
    try {
      await fetchCommonTags(true);
    } catch (e) {
      setStatus("Could not refresh common tag suggestions: " + e.message);
    }
  }

  function focusAtEnd(input) {
    try {
      if (typeof input.focus === "function") {
        input.focus();
      }
      if (typeof input.setSelectionRange === "function") {
        input.setSelectionRange(input.value.length, input.value.length);
      }
    } catch (e) {
      /* focus not available */
    }
  }

  function scheduleUpdateAll() {
    if (updateTimer) {
      clearTimeout(updateTimer);
    }
    updateTimer = setTimeout(function () {
      updateTimer = null;
      updateAll();
    }, 250);
  }
  var reloadMetaBtn = null;
  var rawEditor = null;
  var syncingFromRaw = false;

  function jsonHighlightStyle(CM) {
    // Token colors for the raw JSON editor, from the quaddicted palette.
    // CM6 tags tokens with generated classes; a proper HighlightStyle is the
    // supported way to color them.
    if (!CM || !CM.HighlightStyle || !CM.tags || !CM.syntaxHighlighting) {
      return null;
    }
    var T = CM.tags;
    return CM.syntaxHighlighting(CM.HighlightStyle.define([
      { tag: [T.string, T.number], color: "var(--q-gold-bright)" },
      { tag: T.bool, color: "var(--q-gold)" },
      { tag: T.null, color: "var(--q-warn)" },
      { tag: T.propertyName, color: "var(--q-text-bright)" },
      { tag: T.keyword, color: "#ffffff" },
      { tag: T.comment, color: "var(--q-hint)" },
      { tag: T.invalid, color: "var(--q-danger)" }
    ]));
  }

  function setupRawEditor() {
    // the vendored CodeMirror 6 bundle is always available
    var host = $("raw-cm");
    var CM = root.QeCM;
    var suppress = false;
    var extensions = [
      CM.basicSetup,
      CM.json(),
      CM.EditorView.lineWrapping,
      CM.EditorView.updateListener.of(function (update) {
        if (update.docChanged && !suppress) {
          onRawInput();
        }
      })
    ];
    var highlight = jsonHighlightStyle(CM);
    if (highlight) {
      extensions.push(highlight);
    }
    var view = new CM.EditorView({
      doc: "",
      parent: host,
      extensions: extensions
    });
    rawEditor = {
      getValue: function () { return view.state.doc.toString(); },
      setValue: function (v) {
        suppress = true;
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: String(v) }
        });
        suppress = false;
      },
      focus: function () { view.focus(); }
    };
  }

  function collapsedDirs() {
    if (!state.collapsedDirs) {
      state.collapsedDirs = new Set();
    }
    return state.collapsedDirs;
  }

  var STYLE_NONCE = "editorstyle2417";

  // CodeMirror 6 injects its stylesheet as an at-runtime <style> element;
  // the CSP meta allows exactly that via this nonce, which we stamp onto
  // every <style> created after this point (instead of 'unsafe-inline').
  (function installStyleNonce() {
    if (typeof document === "undefined" || typeof document.createElement !== "function") {
      return;
    }
    if (document.__styleNonceInstalled) {
      return;
    }
    document.__styleNonceInstalled = true;
    var orig = document.createElement.bind(document);
    document.createElement = function (tag) {
      var el = orig(tag);
      if (String(tag).toLowerCase() === "style") {
        el.setAttribute("nonce", STYLE_NONCE);
      }
      return el;
    };
  })();

  function $(id) {
    return document.getElementById(id);
  }

  function h(tag, attrs) {
    var el = document.createElement(tag);
    var kids = Array.prototype.slice.call(arguments, 2);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        var value = attrs[key];
        if (value === undefined || value === null) {
          continue;
        }
        if (key === "text") {
          el.textContent = value;
        } else if (key === "class") {
          el.setAttribute("class", value);
        } else if (key === "value" || key === "checked" || key === "disabled" || key === "selected") {
          el[key] = value;
        } else if (key.indexOf("on") === 0) {
          el.addEventListener(key.slice(2), value);
        } else {
          el.setAttribute(key, value);
        }
      }
    }
    for (var k = 0; k < kids.length; k++) {
      var kid = kids[k];
      if (kid === null || kid === undefined) {
        continue;
      }
      if (typeof kid === "string") {
        el.appendChild(document.createTextNode(kid));
      } else {
        el.appendChild(kid);
      }
    }
    return el;
  }

  function setStatus(message) {
    var el = $("status");
    if (el) {
      el.textContent = message || "";
    }
  }

  function clear(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  // ---------------------------------------------------------------- draft

  function saveDraft() {
    if (!state.pkg) {
      return;
    }
    try {
      root.localStorage.setItem(DRAFT_KEY, JSON.stringify({
        pkg: state.pkg,
        origin: state.origin,
        originText: state.originText
      }));
      var banner = $("draft-banner");
      if (banner) {
        banner.setAttribute("data-visible", "true");
      }
    } catch (e) {
      /* storage unavailable */
    }
  }

  function scheduleDraftSave() {
    if (draftTimer) {
      clearTimeout(draftTimer);
    }
    draftTimer = setTimeout(saveDraft, 800);
  }

  function loadDraft() {
    try {
      var raw = root.localStorage.getItem(DRAFT_KEY);
      if (!raw) {
        return false;
      }
      var draft = JSON.parse(raw);
      if (!draft || !draft.pkg || !Validate.isValidSha256(draft.pkg.sha256)) {
        return false;
      }
      state.pkg = draft.pkg;
      state.origin = draft.origin || { type: "paste", expectedSha256: null, filename: null };
      state.originText = draft.originText || "";
      return true;
    } catch (e) {
      return false;
    }
  }

  function resetAll() {
    state.pkg = null;
    state.origin = null;
    state.originText = "";
    state.validation = null;
    state.scanErrors = {};
    state.rawParseError = null;
    state.collapsedDirs = new Set();
    qdTitleDirty = false;
    clearQdResult();
    try {
      root.localStorage.removeItem(DRAFT_KEY);
    } catch (e) {
      /* ignore */
    }
    updateRaw();
    var pane = $("form-pane");
    if (pane) {
      clear(pane);
    }
    var prLog = $("pr-log");
    if (prLog) {
      prLog.textContent = "";
    }
    var prLink = $("pr-link");
    if (prLink) {
      clear(prLink);
    }
    var banner = $("draft-banner");
    if (banner) {
      banner.setAttribute("data-visible", "false");
    }
    renderValidation();
    updateButtons();
    setStatus("Cleared. Load or create a package to begin (saved PAT is kept).");
  }

  function discardDraft() {
    try {
      root.localStorage.removeItem(DRAFT_KEY);
    } catch (e) {
      /* ignore */
    }
    var banner = $("draft-banner");
    if (banner) {
      banner.setAttribute("data-visible", "false");
    }
    setStatus("Draft discarded.");
  }

  // ------------------------------------------------------------- canonical

  function canonicalText() {
    return state.pkg ? Serialize.serializeCanonical(state.pkg) : "";
  }

  function updateRaw() {
    if (!rawEditor) {
      return;
    }
    var text = canonicalText();
    if (!syncingFromRaw && rawEditor.getValue() !== text) {
      rawEditor.setValue(text);
    }
  }

  // ------------------------------------------------------------ validation

  function validate() {
    if (!state.pkg) {
      state.validation = null;
      return;
    }
    var expected = state.origin && state.origin.expectedSha256 ? state.origin.expectedSha256 : null;
    state.validation = Validate.validatePackage(state.pkg, { expectedSha256: expected });
  }

  function renderValidation() {
    var box = $("validation");
    if (!box) {
      return;
    }
    clear(box);
    if (state.rawParseError) {
      box.appendChild(h("div", { class: "val-errors", text: "JSON parse error: " + state.rawParseError }));
      return;
    }
    if (!state.validation) {
      box.appendChild(h("div", { class: "val-empty", text: "No package loaded." }));
      return;
    }
    var v = state.validation;
    if (v.errors.length === 0) {
      box.appendChild(h("div", {
        class: "val-ok",
        text: "Valid package (0 errors, " + v.warnings.length + " warning" +
          (v.warnings.length === 1 ? "" : "s") + ")."
      }));
    } else {
      var errBox = h("div", { class: "val-errors" });
      errBox.appendChild(h("div", { text: v.errors.length + " error(s):" }));
      for (var i = 0; i < v.errors.length; i++) {
        errBox.appendChild(h("div", {
          class: "val-error",
          text: (v.errors[i].path ? v.errors[i].path + ": " : "") + v.errors[i].message
        }));
      }
      box.appendChild(errBox);
    }
    if (v.warnings.length) {
      var warnBox = h("div", { class: "val-warnings" });
      warnBox.appendChild(h("div", { text: v.warnings.length + " warning(s):" }));
      for (var w = 0; w < v.warnings.length; w++) {
        warnBox.appendChild(h("div", {
          class: "val-warning",
          text: (v.warnings[w].path ? v.warnings[w].path + ": " : "") + v.warnings[w].message
        }));
      }
      box.appendChild(warnBox);
    }
    if (state.scanErrors && Object.keys(state.scanErrors).length) {
      var scanBox = h("div", { class: "val-warnings" });
      scanBox.appendChild(h("div", { text: "Archive scan errors:" }));
      var paths = Object.keys(state.scanErrors);
      for (var s = 0; s < paths.length; s++) {
        scanBox.appendChild(h("div", {
          class: "val-warning",
          text: (paths[s] ? paths[s] + ": " : "") + state.scanErrors[paths[s]]
        }));
      }
      box.appendChild(scanBox);
    }
  }

  function qdTitleValue(pkg) {
    var tags = (pkg && Array.isArray(pkg.tags)) ? pkg.tags : [];
    for (var i = 0; i < tags.length; i++) {
      if (tags[i].indexOf("title=") === 0) {
        return tags[i].slice(6);
      }
    }
    for (var j = 0; j < tags.length; j++) {
      if (tags[j].indexOf("filename=") === 0) {
        return tags[j].slice(9);
      }
    }
    return "package";
  }

  function resetQdTitle() {
    qdTitleDirty = false;
    var el = $("inp-qd-title");
    if (el) {
      el.value = qdAutoTitle();
    }
    clearQdResult();
  }

  function qdAutoTitle() {
    var p = state.pkg;
    if (!p || !Validate.isValidSha256(p.sha256)) {
      return "";
    }
    var prefix = state.origin && state.origin.type === "api"
      ? "Update: "
      : "Add package: ";
    return prefix + qdTitleValue(p) + " (" + p.sha256.slice(0, 12) + ")";
  }

  function clearQdResult() {
    var box = $("qd-result");
    if (box) {
      clear(box);
    }
  }

  function setQdResult(link, message) {
    var box = $("qd-result");
    if (!box) {
      return;
    }
    clear(box);
    var row = h("div", { class: "hint" });
    row.appendChild(document.createTextNode(message + " "));
    if (link) {
      row.appendChild(h("a", {
        href: link,
        target: "_blank",
        rel: "noopener noreferrer",
        text: link
      }));
    }
    box.appendChild(row);
  }

  async function submitToQuaddicted() {
    if (!state.pkg || !state.validation || state.validation.errors.length !== 0) {
      setStatus("Quaddicted submission: fix the validation errors first.");
      return;
    }
    var titleIn = $("inp-qd-title");
    var userIn = $("inp-qd-user");
    var btn = $("btn-qd");
    var title = ((titleIn && titleIn.value) || "").trim() || qdAutoTitle();
    var username = ((userIn && userIn.value) || "").trim() || "Anonymous";
    if (btn) {
      btn.disabled = true;
    }
    setStatus("Submitting package to Quaddicted (json_upload)...");
    try {
      var body = JSON.stringify({
        title: title,
        username: username,
        packages: [state.pkg]
      });
      var res = await fetch(QD_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body
      });
      var text = await res.text();
      var data = null;
      try {
        data = JSON.parse(text);
      } catch (e) {
        data = null;
      }
      if (!res.ok) {
        throw new Error("HTTP " + res.status + " " + String(text).slice(0, 200));
      }
      var link = null;
      if (data && typeof data === "object") {
        link = data.url || data.pr_url || data.pr || data.html_url ||
          data.pull_request_url || data.link || null;
      }
      if (!link) {
        var m = /https?:\/\/[^\s"'<>]+/.exec(String(text));
        if (m) {
          link = m[0];
        }
      }
      if (link && !/^https?:\//.test(link)) {
        link = null;
      }
      setQdResult(link, "Submitted!");
      setStatus(link ? "Submitted via Quaddicted: " + link
        : "Submitted to Quaddicted.");
    } catch (e) {
      setQdResult(null, "Submission failed: " + e.message);
      setStatus("Quaddicted submission failed: " + e.message);
    } finally {
      updateButtons();
    }
  }

  function updateButtons() {
    var ok = !!(state.pkg && state.validation && state.validation.errors.length === 0 &&
      Validate.isValidSha256(state.pkg.sha256));
    var ids = ["btn-pr", "btn-qd"];
    var qdTitle = $("inp-qd-title");
    if (qdTitle && !qdTitleDirty) {
      qdTitle.value = qdAutoTitle();
    }
    for (var i = 0; i < ids.length; i++) {
      var el = $(ids[i]);
      if (el) {
        el.disabled = !ok;
      }
    }
    var badge = $("modified-badge");
    if (badge) {
      var modified = !!(state.pkg && canonicalText() !== state.originText);
      badge.setAttribute("data-visible", modified ? "true" : "false");
    }
    if (reloadMetaBtn) {
      reloadMetaBtn.disabled = !(state.pkg && Validate.isValidSha256(state.pkg.sha256));
    }
    var guideBtn = $("btn-guide");
    if (guideBtn) {
      guideBtn.disabled = !state.pkg;
    }
    var patIn = $("inp-pat");
    var patStored = false;
    try {
      patStored = !!root.localStorage.getItem(PAT_KEY);
    } catch (e) {
      /* storage unavailable */
    }
    var btnSavePat = $("btn-save-pat");
    if (btnSavePat) {
      btnSavePat.disabled = !(patIn && patIn.value.trim());
    }
    var btnForgetPat = $("btn-forget-pat");
    if (btnForgetPat) {
      btnForgetPat.disabled = !patStored;
    }
  }

  function updateAll() {
    validate();
    renderValidation();
    updateRaw();
    updateButtons();
    scheduleDraftSave();
  }

  // ------------------------------------------------------------ raw editor

  function onRawInput() {
    if (rawTimer) {
      clearTimeout(rawTimer);
    }
    rawTimer = setTimeout(function () {
      if (!rawEditor) {
        return;
      }
      var text = rawEditor.getValue();
      if (!text.trim()) {
        state.rawParseError = null;
        state.pkg = null;
        state.validation = null;
        syncingFromRaw = true;
        updateAll();
        syncingFromRaw = false;
        return;
      }
      try {
        var parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          state.rawParseError = "Top-level value must be a JSON object.";
        } else {
          state.rawParseError = null;
          state.pkg = parsed;
          renderForm();
        }
      } catch (e) {
        state.rawParseError = e.message;
      }
      syncingFromRaw = true;
      updateAll();
      syncingFromRaw = false;
    }, 400);
  }

  // ------------------------------------------------------------- API fetch

  async function fetchMetadata(sha256) {
    var url = API_BASE + "?q=" + encodeURIComponent('+sha256:"' + sha256 + '"') +
      "&fl=" + encodeURIComponent(API_FIELDS) + "&rows=2";
    var res = await fetch(url);
    if (!res.ok) {
      throw new Error("Quaddicted API returned HTTP " + res.status + ".");
    }
    var docs = await res.json();
    if (!Array.isArray(docs) || docs.length === 0) {
      return null;
    }
    return pkgFromApiDoc(docs[0]);
  }

  function pkgFromApiDoc(doc) {
    var keys = ["bytes", "sha256", "description", "files", "install", "json_version", "notes", "tags", "urls"];
    var pkg = {};
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (doc[key] !== undefined && doc[key] !== null) {
        pkg[key] = doc[key];
      }
    }
    return pkg;
  }

  function shaFromUrlHash() {
    try {
      var hash = root.location && root.location.hash ? root.location.hash : "";
      var m = /(?:^#|&)sha256=([a-f0-9]{64})/i.exec(hash);

      // clear URL, so that the user does not lose data if they edit and refresh/bookmark
      if (root.history && typeof root.history.pushState === "function") {
        root.history.pushState("", document.title, root.location.pathname + root.location.search);
      } else if (root.location) {
        root.location.hash = "";
      }

      return m ? m[1].toLowerCase() : null;
    } catch (e) {
      return null;
    }
  }

  async function loadFromUrlHash() {
    var sha = shaFromUrlHash();
    if (sha) {
      await openBySha256(sha);
      return true;
    }
    return false;
  }

  function sizeWithUnits(bytes) {
    var n = typeof bytes === "number" ? bytes : parseInt(bytes, 10);
    if (!isFinite(n) || isNaN(n) || n < 1024) {
      return "";
    }
    var units = [["GB", 1024 * 1024 * 1024], ["MB", 1024 * 1024], ["KB", 1024]];
    for (var i = 0; i < units.length; i++) {
      if (n >= units[i][1]) {
        return " (" + (Math.round(n / units[i][1] * 10) / 10) + " " + units[i][0] + ")";
      }
    }
    return "";
  }

  function pkgBytesText(bytes) {
    if (bytes === undefined || bytes === null) {
      return "\u2014";
    }
    return String(bytes) + sizeWithUnits(bytes);
  }

  function askSha256(message) {
    var v = null;
    try {
      if (typeof root.prompt === "function") {
        v = root.prompt(message, "");
      }
    } catch (e) {
      return undefined;
    }
    if (v === null) {
      return undefined;
    }
    var m = /[a-f0-9]{64}/i.exec(String(v).trim());
    return m ? m[0].toLowerCase() : null;
  }

  async function openBySha256(sha256) {
    resetAll();
    setStatus("Fetching metadata for " + sha256.slice(0, 12) + "...");
    try {
      var doc = await fetchMetadata(sha256);
    } catch (e) {
      setStatus("Could not fetch metadata: " + e.message);
      return;
    }
    if (!doc) {
      setStatus("No metadata found in the Quaddicted API for this sha256.");
      return;
    }
    state.pkg = doc;
    state.origin = { type: "api", expectedSha256: sha256, filename: null };
    state.originText = canonicalText();
    state.rawParseError = null;
    state.scanErrors = {};
    resetQdTitle();
    renderForm();
    updateAll();
    setStatus("Loaded metadata for " + sha256.slice(0, 12) + " from the Quaddicted API.");
  }

  async function reloadMetadata() {
    if (!state.pkg || !Validate.isValidSha256(state.pkg.sha256)) {
      return;
    }
    var sha = state.pkg.sha256;
    setStatus("Reloading metadata for " + sha.slice(0, 12) + "...");
    try {
      var doc = await fetchMetadata(sha);
    } catch (e) {
      setStatus("Could not reload metadata: " + e.message);
      return;
    }
    if (!doc) {
      setStatus("No metadata found in the Quaddicted API for this sha256.");
      return;
    }
    var fresh = doc;
    var metaKeys = ["description", "files", "install", "json_version", "notes", "tags", "urls"];
    for (var i = 0; i < metaKeys.length; i++) {
      if (fresh[metaKeys[i]] !== undefined) {
        state.pkg[metaKeys[i]] = fresh[metaKeys[i]];
      } else {
        delete state.pkg[metaKeys[i]];
      }
    }
    state.pkg.sha256 = sha;
    state.rawParseError = null;
    renderForm();
    updateAll();
    setStatus("Reloaded metadata for " + sha.slice(0, 12) + ".");
  }

  // ----------------------------------------------------------------- flows

  async function hashBlob(blob, onProgress) {
    var chunkSize = 4 * 1024 * 1024;
    var chunks = [];
    var offset = 0;
    while (offset < blob.size) {
      var slice = blob.slice(offset, Math.min(offset + chunkSize, blob.size));
      chunks.push(new Uint8Array(await slice.arrayBuffer()));
      offset += chunkSize;
      if (onProgress) {
        onProgress(Math.min(offset / blob.size, 1));
      }
    }
    var total = new Uint8Array(blob.size);
    var pos = 0;
    for (var i = 0; i < chunks.length; i++) {
      total.set(chunks[i], pos);
      pos += chunks[i].length;
    }
    return await Scan.sha256Hex(total);
  }

  async function newFromFile(file) {
    resetAll();
    setStatus("Hashing " + file.name + "...");
    var sha256;
    try {
      sha256 = await hashBlob(file, function (frac) {
        setStatus("Hashing " + file.name + "... " + Math.round(frac * 100) + "%");
      });
    } catch (e) {
      setStatus("Could not read file: " + e.message);
      return;
    }
    setStatus("Scanning archive...");
    var bytes = new Uint8Array(await file.arrayBuffer());
    var scan = await Scan.scanArchive(bytes);

    // A file with archive magic that does not scan is corrupt: abort and reset.
    var looksLikeZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b &&
      (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07);
    var looksLikePak = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x41 &&
      bytes[2] === 0x43 && bytes[3] === 0x4b;
    if ((looksLikeZip || looksLikePak) && scan.kind === null) {
      var reason = scan.errors && scan.errors[""] ? scan.errors[""] : "unknown error";
      resetAll();
      setStatus("Not loaded: " + file.name + " looks like a " +
        (looksLikeZip ? "zip" : "pak") + " archive but is corrupt (" + reason + "). " +
        "The editor was reset; nothing from this file was kept.");
      return;
    }

    // Always check the API for existing metadata for this sha256.
    setStatus("Checking the Quaddicted API for existing metadata...");
    var existing = null;
    var apiProblem = null;
    try {
      existing = await fetchMetadata(sha256);
    } catch (e) {
      apiProblem = e.message;
    }

    if (existing) {
        state.pkg = existing;
      state.origin = { type: "api", expectedSha256: sha256, filename: file.name };
      state.scanErrors = {};
      state.originText = canonicalText();
      state.rawParseError = null;
      resetQdTitle();
      renderForm();
      updateAll();
      setStatus("Found existing metadata for this file in the Quaddicted API and loaded it.");
      return;
    }

    state.scanErrors = scan.errors || {};
    var pkg = Scan.buildNewPackage({
      bytes: file.size,
      sha256: sha256,
      filename: file.name,
      files: scan.files
    });
    if (!scan.files) {
      delete pkg.files;
    }
    state.pkg = pkg;
    state.origin = { type: "new", expectedSha256: sha256, filename: file.name };
    state.originText = canonicalText();
    state.rawParseError = null;
    resetQdTitle();
    renderForm();
    updateAll();
    var kindMsg = scan.kind ? scan.kind : "not an archive (no files map added)";
    var msg = "New package for " + file.name + " (" + kindMsg + ").";
    if (apiProblem) {
      msg += " (Could not check the API for existing metadata: " + apiProblem + ")";
    }
    setStatus(msg);
  }

  async function openJsonFile(file) {
    resetAll();
    var text = await file.text();
    loadPackageFromText(text, {
      type: "json",
      expectedSha256: /^[a-f0-9]{64}\.json$/.test(file.name) ? file.name.slice(0, 64) : null,
      filename: file.name
    });
    setStatus("Loaded " + file.name + ".");
  }

  function loadPackageFromText(text, origin) {
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      setStatus("Invalid JSON: " + e.message);
      return false;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      setStatus("Top-level JSON value must be an object.");
      return false;
    }
    state.pkg = parsed;
    state.origin = origin || { type: "paste", expectedSha256: null, filename: null };
    resetQdTitle();
    state.originText = canonicalText();
    state.rawParseError = null;
    state.scanErrors = {};
    renderForm();
    updateAll();
    return true;
  }

  // ----------------------------------------------------------- form render

  function numberInput(value, onchange) {
    var input = h("input", { type: "number", value: value === undefined || value === null ? "" : String(value) });
    input.addEventListener("input", function () {
      var n = parseInt(input.value, 10);
      onchange(isNaN(n) ? null : n);
    });
    return input;
  }

  function textInput(value, onchange) {
    var input = h("input", { type: "text", value: value === undefined || value === null ? "" : String(value) });
    input.addEventListener("input", function () {
      onchange(input.value);
    });
    return input;
  }

  function textArea(value, onchange) {
    var ta = h("textarea", { rows: "3" });
    ta.value = value === undefined || value === null ? "" : String(value);
    ta.addEventListener("input", function () {
      onchange(ta.value);
    });
    return ta;
  }

  function markdownInline(text) {
    var span = h("span", {});
    var re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
    var last = 0;
    var m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) {
        span.appendChild(document.createTextNode(text.slice(last, m.index)));
      }
      var tok = m[0];
      if (tok.slice(0, 2) === "**") {
        span.appendChild(h("strong", { text: tok.slice(2, -2) }));
      } else if (tok[0] === "*") {
        span.appendChild(h("em", { text: tok.slice(1, -1) }));
      } else if (tok[0] === "`") {
        span.appendChild(h("code", { text: tok.slice(1, -1) }));
      } else {
        var linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(tok);
        span.appendChild(h("a", { href: linkMatch[2], rel: "noopener noreferrer", text: linkMatch[1] }));
      }
      last = re.lastIndex;
    }
    if (last < text.length) {
      span.appendChild(document.createTextNode(text.slice(last)));
    }
    return span;
  }

  function renderMarkdown(container, text) {
    clear(container);
    var lines = String(text || "").split(/\r?\n/);
    var list = null;
    var any = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line.trim()) {
        list = null;
        continue;
      }
      any = true;
      if (/^\s*[-*]\s+/.test(line)) {
        if (!list) {
          list = h("ul", {});
          container.appendChild(list);
        }
        list.appendChild(h("li", {}, markdownInline(line.replace(/^\s*[-*]\s+/, ""))));
        continue;
      }
      list = null;
      container.appendChild(h("p", {}, markdownInline(line)));
    }
    if (!any) {
      container.appendChild(h("div", { class: "hint", text: "(no description)" }));
    }
  }

  function openLink(label, url, enabled) {
    var attrs = { class: "button-link", text: label };
    if (enabled) {
      attrs.href = url;
      attrs.target = "_blank";
      attrs.rel = "noopener noreferrer";
    } else {
      attrs["class"] = "button-link disabled";
      attrs.title = "Enter a valid sha256 first";
    }
    return h("a", attrs);
  }

  function section(title) {
    var sec = h("section", { class: "form-section" });
    sec.appendChild(h("h2", { text: title }));
    return sec;
  }

  function setPkg(key, value) {
    if (value === null || value === undefined || value === "") {
      delete state.pkg[key];
    } else {
      state.pkg[key] = value;
    }
    scheduleUpdateAll();
  }

  function renderForm() {
    var pane = $("form-pane");
    if (!pane || !state.pkg) {
      return;
    }
    clear(pane);
    var pkg = state.pkg;

    // Package ------------------------------------------------------------
    var secPkg = section("Package");
    var bytesRow = h("div", { class: "row" });
    bytesRow.appendChild(h("label", { text: "bytes" }));
    bytesRow.appendChild(h("code", {
      class: "readonly-value",
      text: pkgBytesText(pkg.bytes)
    }));
    secPkg.appendChild(bytesRow);
    var shaRow = h("div", { class: "row" });
    shaRow.appendChild(h("label", { text: "sha256" }));
    shaRow.appendChild(h("code", {
      class: "readonly-value",
      text: pkg.sha256 || "\u2014"
    }));
    reloadMetaBtn = h("button", {
      type: "button",
      id: "btn-reload-meta",
      text: "Reload metadata from API",
      onclick: reloadMetadata
    });
    shaRow.appendChild(reloadMetaBtn);
    secPkg.appendChild(shaRow);
    var shaOk = Validate.isValidSha256(pkg.sha256);
    var sha = shaOk ? pkg.sha256 : "";
    var linksRow = h("div", { class: "row open-links-row" });
    linksRow.appendChild(openLink(
      "Open at the Quaddicted API",
      "https://www.quaddicted.com/api/v1/?q=" +
        encodeURIComponent('+sha256:"' + sha + '"'),
      shaOk
    ));
    linksRow.appendChild(openLink(
      "Open in quaddicted-data repo",
      "https://github.com/Quaddicted/quaddicted-data/blob/main/json/by-sha256/" +
        sha.slice(0, 2) + "/" + sha + ".json",
      shaOk
    ));
    linksRow.appendChild(openLink(
      "Open in the Quaddicted Database",
      "https://www.quaddicted.com/db/canonical/" + sha,
      shaOk
    ));
    secPkg.appendChild(linksRow);
    var descRow = h("div", { class: "row" });
    descRow.appendChild(h("label", { text: "description" }));
    var descCol = h("div", { class: "desc-col" });
    var descPreview = h("div", { class: "md-preview" });
    descCol.appendChild(textArea(pkg.description, function (v) {
      setPkg("description", v || null);
      if (previewTimer) {
        clearTimeout(previewTimer);
      }
      previewTimer = setTimeout(function () {
        previewTimer = null;
        renderMarkdown(descPreview, v);
      }, 200);
    }));
    descCol.appendChild(h("div", { class: "hint", text: "Markdown preview:" }));
    descCol.appendChild(descPreview);
    descRow.appendChild(descCol);
    secPkg.appendChild(descRow);
    renderMarkdown(descPreview, pkg.description);
    pane.appendChild(secPkg);

    // Tags ---------------------------------------------------------------
    var secTags = section("Tags");
    var tags = Array.isArray(pkg.tags) ? pkg.tags.slice() : [];
    var tagsList = h("div", { class: "tag-list" });
    for (var t = 0; t < tags.length; t++) {
      tagsList.appendChild(tagRow(tags[t], t));
    }
    secTags.appendChild(tagsList);
    var addRow = h("div", { class: "row" });
    addRow.appendChild(h("button", {
      type: "button",
      text: "Add tag",
      onclick: function () {
        if (!Array.isArray(state.pkg.tags)) {
          state.pkg.tags = [];
        }
        state.pkg.tags.push("");
        pendingFocusTagIndex = state.pkg.tags.length - 1;
        renderForm();
        updateAll();
      }
    }));
    secTags.appendChild(addRow);
    var commonRow = h("div", { class: "row" });
    commonRow.appendChild(h("button", {
      type: "button",
      text: "Add common tags (game=quake, game_mode=, type=)",
      onclick: function () {
        if (!Array.isArray(state.pkg.tags)) {
          state.pkg.tags = [];
        }
        var common = ["game=quake", "game_mode=", "type="];
        var added = 0;
        for (var i = 0; i < common.length; i++) {
          var eq = common[i].indexOf("=");
          var key = common[i].slice(0, eq);
          var existsWithValue = false;
          for (var e = 0; e < state.pkg.tags.length; e++) {
            if (state.pkg.tags[e].indexOf(key + "=") === 0 &&
                state.pkg.tags[e].slice(key.length + 1)) {
              existsWithValue = true;
              break;
            }
          }
          if (!existsWithValue && state.pkg.tags.indexOf(common[i]) === -1) {
            state.pkg.tags.push(common[i]);
            added++;
          }
        }
        renderForm();
        updateAll();
        setStatus(added > 0
          ? "Added " + added + " common tag(s); fill in the empty values."
          : "All common tags are already present.");
      }
    }));
    secTags.appendChild(commonRow);
    var fetchRow = h("div", { class: "row" });
    fetchRow.appendChild(h("button", {
      type: "button",
      text: "Fetch common tag suggestions from the API",
      title: "Downloads the tags of all packages once and caches counts for autocompletion",
      onclick: function () {
        fetchCommonTags().catch(function (e) {
          setStatus("Could not fetch tag suggestions: " + e.message);
        });
      }
    }));
    secTags.appendChild(fetchRow);
    var copyRow = h("div", { class: "row" });
    copyRow.appendChild(h("button", {
      type: "button",
      text: "Copy tags from sha256",
      onclick: function () {
        var sha = askSha256("Enter the sha256 of the package to copy the tags from:");
        if (sha === undefined) {
          return;
        }
        if (sha === null) {
          setStatus("Enter a 64-hex sha256 to copy tags from.");
          return;
        }
        copyTagsFromSha(sha);
      }
    }));
    secTags.appendChild(copyRow);
    pane.appendChild(secTags);

    // URLs ---------------------------------------------------------------
    var secUrls = section("URLs");
    var urls = Array.isArray(pkg.urls) ? pkg.urls.slice() : [];
    var urlsList = h("div", { class: "url-list" });
    for (var u = 0; u < urls.length; u++) {
      (function (index) {
        var row = h("div", { class: "row url-row" });
        row.appendChild(h("button", {
          type: "button",
          class: "remove-x",
          text: "X",
          title: "Remove URL",
          onclick: function () {
            state.pkg.urls.splice(index, 1);
            renderForm();
            updateAll();
          }
        }));
        row.appendChild(textInput(urls[index], function (v) {
          if (!Array.isArray(state.pkg.urls)) {
            state.pkg.urls = [];
          }
          state.pkg.urls[index] = v;
          scheduleUpdateAll();
        }));
        urlsList.appendChild(row);
      })(u);
    }
    secUrls.appendChild(urlsList);
    var urlBtns = h("div", { class: "row" });
    urlBtns.appendChild(h("button", {
      type: "button",
      text: "Add URL",
      onclick: function () {
        if (!Array.isArray(state.pkg.urls)) {
          state.pkg.urls = [];
        }
        state.pkg.urls.push("https://");
        renderForm();
        updateAll();
      }
    }));
    urlBtns.appendChild(h("button", {
      type: "button",
      text: "Add by-sha256 URL",
      onclick: function () {
        if (!Array.isArray(state.pkg.urls)) {
          state.pkg.urls = [];
        }
        var sha = state.pkg.sha256 || "";
        var name = filenameTagValue() || "file.zip";
        state.pkg.urls.push("https://www.quaddicted.com/files/by-sha256/" +
          sha.slice(0, 2) + "/" + sha + "/" + name);
        renderForm();
        updateAll();
      }
    }));
    secUrls.appendChild(urlBtns);
    pane.appendChild(secUrls);

    // Files --------------------------------------------------------------
    var secFiles = section("Files");
    secFiles.appendChild(h("div", {
      class: "hint",
      text: "Read-only view. The files map is generated by scanning an archive; edit it via the raw JSON if really needed."
    }));
    if (pkg.files && typeof pkg.files === "object" && !Array.isArray(pkg.files)) {
      var filesBox = h("div", { class: "files-tree" });
      renderFilesTree(filesBox, buildFilesTree(pkg.files));
      secFiles.appendChild(filesBox);
    } else {
      secFiles.appendChild(h("div", { class: "hint", text: "No files map. Add one via the raw JSON if needed." }));
    }
    pane.appendChild(secFiles);

    // Install ------------------------------------------------------------
    var secInstall = section("Install");
    var install = pkg.install && typeof pkg.install === "object" && !Array.isArray(pkg.install) ? pkg.install : null;
    if (install && install.extractmapping && typeof install.extractmapping === "object" && !Array.isArray(install.extractmapping)) {
      var mapKeys = Object.keys(install.extractmapping);
      var mapList = h("div", { class: "mapping-list" });
      for (var m = 0; m < mapKeys.length; m++) {
        (function (src) {
          var wrapper = h("div", { class: "mapping-entry" });
          var row = h("div", { class: "row mapping-row" });
          var srcInput = h("input", { type: "text", value: src });
          srcInput.addEventListener("change", function () {
            var v = srcInput.value;
            if (!v || v === src) {
              return;
            }
            var mapping = state.pkg.install.extractmapping;
            var target = mapping[src];
            delete mapping[src];
            mapping[v] = target;
            renderForm();
            updateAll();
          });
          var pathBox = h("div", { class: "suggest-box hidden" });
          function hidePathSuggestions() {
            clear(pathBox);
            pathBox.setAttribute("class", "suggest-box hidden");
          }
          function refreshPathSuggestions() {
            fillPathSuggestions(srcInput.value, pathBox, function (chosen) {
              srcInput.value = chosen;
              hidePathSuggestions();
              var mapping = state.pkg.install.extractmapping;
              if (chosen && chosen !== src) {
                var target = mapping[src];
                delete mapping[src];
                mapping[chosen] = target;
              }
              renderForm();
              updateAll();
            });
          }
          srcInput.addEventListener("input", refreshPathSuggestions);
          srcInput.addEventListener("focus", refreshPathSuggestions);
          srcInput.addEventListener("keydown", function (e) {
            if (e && e.key === "Escape") {
              hidePathSuggestions();
            }
          });
          row.appendChild(srcInput);
          row.appendChild(h("span", { text: " \u2192 " }));
          row.appendChild(textInput(install.extractmapping[src], function (v) {
            state.pkg.install.extractmapping[src] = v;
            scheduleUpdateAll();
          }));
          row.appendChild(h("button", {
            type: "button",
            text: "Remove",
            onclick: function () {
              delete state.pkg.install.extractmapping[src];
              renderForm();
              updateAll();
            }
          }));
          wrapper.appendChild(row);
          wrapper.appendChild(pathBox);
          mapList.appendChild(wrapper);
        })(mapKeys[m]);
      }
      secInstall.appendChild(mapList);
    }
    var mapAdd = h("div", { class: "row" });
    mapAdd.appendChild(h("button", {
      type: "button",
      text: "Visual extract mapping editor",
      onclick: openExtractMappingEditor
    }));
    mapAdd.appendChild(h("button", {
      type: "button",
      text: "Add extractmapping",
      onclick: function () {
        if (!state.pkg.install || typeof state.pkg.install !== "object" || Array.isArray(state.pkg.install)) {
          state.pkg.install = {};
        }
        if (!state.pkg.install.extractmapping || typeof state.pkg.install.extractmapping !== "object" || Array.isArray(state.pkg.install.extractmapping)) {
          state.pkg.install.extractmapping = {};
        }
        state.pkg.install.extractmapping["/source/path"] = "/target/path";
        renderForm();
        updateAll();
      }
    }));
    secInstall.appendChild(mapAdd);
    if (install && "extract" in install) {
      var exRow = h("div", { class: "row" });
      exRow.appendChild(h("label", { text: "extract (legacy)" }));
      exRow.appendChild(textInput(install.extract, function (v) { setPkgInstall("extract", v || null); }));
      exRow.appendChild(h("button", {
        type: "button",
        class: "remove-x",
        text: "X",
        title: "Remove extract",
        onclick: function () {
          delete state.pkg.install.extract;
          renderForm();
          updateAll();
        }
      }));
      exRow.appendChild(h("span", { class: "hint", text: "legacy; prefer extractmapping" }));
      secInstall.appendChild(exRow);
    }
    pane.appendChild(secInstall);

    // Notes --------------------------------------------------------------
    var secNotes = section("Notes");
    var notes = Array.isArray(pkg.notes) ? pkg.notes : (pkg.notes ? [String(pkg.notes)] : []);
    var notesList = h("div", { class: "notes-list" });
    for (var n = 0; n < notes.length; n++) {
      (function (index) {
        var row = h("div", { class: "row note-row" });
        row.appendChild(textArea(notes[index], function (v) {
          if (!Array.isArray(state.pkg.notes)) {
            state.pkg.notes = [];
          }
          // an empty note stays an empty note while typing; only the Remove
          // button deletes a row
          state.pkg.notes[index] = v;
          scheduleUpdateAll();
        }));
        row.appendChild(h("button", {
          type: "button",
          text: "Remove",
          onclick: function () {
            state.pkg.notes.splice(index, 1);
            renderForm();
            updateAll();
          }
        }));
        notesList.appendChild(row);
      })(n);
    }
    secNotes.appendChild(notesList);
    secNotes.appendChild(h("button", {
      type: "button",
      text: "Add note",
      onclick: function () {
        if (!Array.isArray(state.pkg.notes)) {
          state.pkg.notes = [];
        }
        state.pkg.notes.push("");
        renderForm();
        updateAll();
      }
    }));
    pane.appendChild(secNotes);
  }

  function setPkgInstall(key, value) {
    if (!state.pkg.install || typeof state.pkg.install !== "object" || Array.isArray(state.pkg.install)) {
      state.pkg.install = {};
    }
    if (value === null) {
      delete state.pkg.install[key];
    } else {
      state.pkg.install[key] = value;
    }
    updateAll();
  }

  async function copyTagsFromSha(input) {
    var m = /[a-f0-9]{64}/i.exec(String(input || "").trim());
    if (!m) {
      setStatus("Enter a 64-hex sha256 to copy tags from.");
      return;
    }
    var sha = m[0].toLowerCase();
    if (sha === state.pkg.sha256) {
      setStatus("That is the sha256 of the current package.");
      return;
    }
    setStatus("Fetching tags for " + sha.slice(0, 12) + "...");
    try {
      var source = await fetchMetadata(sha);
    } catch (e) {
      setStatus("Could not fetch tags: " + e.message);
      return;
    }
    if (!source) {
      setStatus("No metadata found in the Quaddicted API for this sha256.");
      return;
    }
    var sourceTags = Array.isArray(source.tags) ? source.tags : [];
    if (!Array.isArray(state.pkg.tags)) {
      state.pkg.tags = [];
    }
    var added = 0;
    for (var i = 0; i < sourceTags.length; i++) {
      var tag = sourceTags[i];
      if (tag.indexOf("filename=") === 0) {
        continue;
      }
      if (state.pkg.tags.indexOf(tag) === -1) {
        state.pkg.tags.push(tag);
        added++;
      }
    }
    renderForm();
    updateAll();
    setStatus("Copied " + added + " tag(s) from " + sha.slice(0, 12) +
      " (filename tag and duplicates skipped).");
  }

  // Candidate source paths for extractmapping rules: every file and
  // directory of the package's files map (plus implied parent directories).
  function packagePathSuggestions() {
    var paths = [];
    var seen = {};
    var filesObj = state.pkg && state.pkg.files;
    if (!filesObj || typeof filesObj !== "object" || Array.isArray(filesObj)) {
      return paths;
    }
    function add(p) {
      if (p && !seen[p]) {
        seen[p] = true;
        paths.push(p);
      }
    }
    Object.keys(filesObj).forEach(function (name) {
      var clean = name.slice(-1) === "/" ? name.slice(0, -1) : name;
      add("/" + clean);
      var slash = clean.indexOf("/");
      while (slash !== -1) {
        add("/" + clean.slice(0, slash + 1));
        slash = clean.indexOf("/", slash + 1);
      }
    });
    paths.sort();
    return paths;
  }

  function fillPathSuggestions(value, box, onPick) {
    clear(box);
    var v = String(value || "");
    if (!v) {
      box.setAttribute("class", "suggest-box hidden");
      return;
    }
    var lowerV = v.toLowerCase();
    var candidates = packagePathSuggestions();
    var matches = [];
    for (var i = 0; i < candidates.length && matches.length < 12; i++) {
      if (candidates[i].toLowerCase().indexOf(lowerV) !== -1) {
        matches.push(candidates[i]);
      }
    }
    if (!matches.length) {
      box.setAttribute("class", "suggest-box hidden");
      return;
    }
    box.setAttribute("class", "suggest-box");
    for (var m = 0; m < matches.length; m++) {
      (function (path) {
        var item = h("button", {
          type: "button",
          class: "suggest-item",
          text: path,
          onclick: function () {
            onPick(path);
          }
        });
        item.addEventListener("mousedown", function (e) {
          // keep the focus in the input so its change event (which would
          // re-render the form and destroy this box) does not fire on click
          if (e && e.preventDefault) {
            e.preventDefault();
          }
        });
        box.appendChild(item);
      })(matches[m]);
    }
  }

  function fillTagSuggestions(value, box, onPick) {
    clear(box);
    var v = String(value || "");
    if (!v) {
      box.setAttribute("class", "suggest-box hidden");
      return;
    }
    var lowerV = v.toLowerCase();
    var matches = [];
    var seen = {};
    if (tagStats && Array.isArray(tagStats.tags)) {
      for (var i = 0; i < tagStats.tags.length && matches.length < 12; i++) {
        var s = tagStats.tags[i];
        if (s.tag.toLowerCase().indexOf(lowerV) === 0 && !seen[s.tag]) {
          seen[s.tag] = true;
          matches.push({ tag: s.tag, count: s.count });
        }
      }
    }
    for (var d = 0; d < Tagdata.KNOWN_TAGS.length && matches.length < 12; d++) {
      var ex = Tagdata.KNOWN_TAGS[d].example;
      if (ex.toLowerCase().indexOf(lowerV) === 0 && !seen[ex]) {
        seen[ex] = true;
        matches.push({ tag: ex, count: null });
      }
    }
    if (!matches.length) {
      box.setAttribute("class", "suggest-box hidden");
      return;
    }
    box.setAttribute("class", "suggest-box");
    for (var m = 0; m < matches.length; m++) {
      (function (entry) {
        box.appendChild(h("button", {
          type: "button",
          class: "suggest-item",
          text: entry.count === null || entry.count === undefined
            ? entry.tag
            : entry.tag + " \u2014 " + entry.count + " packages",
          onclick: function () {
            onPick(entry.tag);
          }
        }));
      })(matches[m]);
    }
  }

  function tagRow(tagString, index) {
    var row = h("div", { class: "tag-row" });
    var input = h("input", { type: "text", value: String(tagString) });
    var hint = h("div", { class: "tag-hint" });
    var mark = h("span", { class: "tag-mark" });
    var suggestBox = h("div", { class: "suggest-box hidden" });
    function hideSuggestions() {
      clear(suggestBox);
      suggestBox.setAttribute("class", "suggest-box hidden");
    }
    function refreshHint() {
      clear(hint);
      var valid = false;
      try {
        var parsed = Validate.parseTag(input.value);
        var validator = Validate.KEY_VALIDATORS[parsed.key];
        valid = validator ? validator(parsed.value) : true;
        var info = Tagdata.infoFor(parsed.key);
        if (info) {
          hint.appendChild(document.createTextNode(info.hint));
        } else {
          hint.appendChild(document.createTextNode("Unknown key '" + parsed.key + "'."));
        }
      } catch (e) {
        hint.appendChild(document.createTextNode(e.message));
      }
      mark.textContent = valid ? "\u2713" : "\u2717";
      mark.setAttribute("class", "tag-mark " + (valid ? "tag-mark-ok" : "tag-mark-bad"));
      mark.setAttribute("title", valid
        ? "Tag passes the validation checks."
        : "Tag does not pass the validation checks.");
    }
    input.addEventListener("input", function () {
      if (Array.isArray(state.pkg.tags)) {
        state.pkg.tags[index] = input.value;
      }
      refreshHint();
      scheduleUpdateAll();
      fillTagSuggestions(input.value, suggestBox, function (chosen) {
        input.value = chosen;
        if (Array.isArray(state.pkg.tags)) {
          state.pkg.tags[index] = chosen;
        }
        hideSuggestions();
        refreshHint();
        scheduleUpdateAll();
        if (typeof input.focus === "function") {
          input.focus();
        }
      });
    });
    input.addEventListener("keydown", function (e) {
      if (e && e.key === "Escape") {
        hideSuggestions();
      }
    });
    if (index === pendingFocusTagIndex) {
      pendingFocusTagIndex = null;
      focusAtEnd(input);
    }
    refreshHint();
    var inputRow = h("div", { class: "row tag-input-row" });
    inputRow.appendChild(h("button", {
      type: "button",
      class: "remove-x",
      text: "X",
      title: "Remove tag",
      onclick: function () {
        state.pkg.tags.splice(index, 1);
        renderForm();
        updateAll();
      }
    }));
    inputRow.appendChild(input);
    inputRow.appendChild(mark);
    row.appendChild(inputRow);
    row.appendChild(hint);
    row.appendChild(suggestBox);
    return row;
  }

  function filenameTagValue() {
    var tags = state.pkg && Array.isArray(state.pkg.tags) ? state.pkg.tags : [];
    for (var i = 0; i < tags.length; i++) {
      if (tags[i].indexOf("filename=") === 0) {
        return tags[i].slice(9);
      }
    }
    return null;
  }

  function buildFilesTree(filesObj) {
    var root = { dirs: {}, files: [] };
    var names = Object.keys(filesObj).sort();
    for (var i = 0; i < names.length; i++) {
      var key = names[i];
      var entry = filesObj[key];
      var segs = key.split("/");
      var node = root;
      var dirPath = "";
      for (var s = 0; s < segs.length - 1; s++) {
        dirPath += segs[s] + "/";
        if (!node.dirs[segs[s]]) {
          node.dirs[segs[s]] = { dirs: {}, files: [], path: dirPath };
        }
        node = node.dirs[segs[s]];
      }
      var leafName = segs[segs.length - 1];
      if (leafName === "") {
        node.entry = entry;
      } else {
        var leaf = { name: leafName, entry: entry };
        if (entry.files && typeof entry.files === "object" && !Array.isArray(entry.files)) {
          leaf.subtree = entry.files;
        }
        node.files.push(leaf);
      }
    }
    return root;
  }

  function humanBytes(n) {
    if (n === undefined || n === null) {
      return "";
    }
    var t = typeof n === "number" ? n : parseInt(n, 10);
    if (isNaN(t) || !isFinite(t)) {
      return String(n);
    }
    if (t < 1024) {
      return t + " B";
    }
    var units = [["GB", 1024 * 1024 * 1024], ["MB", 1024 * 1024], ["KB", 1024]];
    for (var i = 0; i < units.length; i++) {
      if (t >= units[i][1]) {
        return (Math.round(t / units[i][1] * 10) / 10) + " " + units[i][0];
      }
    }
    return t + " B";
  }

  function shortTimestamp(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) {
      return ts;
    }
    return d.toISOString().slice(0, 19).replace("T", " ");
  }

  function dirSize(node) {
    var total = 0;
    for (var f = 0; f < node.files.length; f++) {
      var b = node.files[f].entry && node.files[f].entry.bytes;
      var n = typeof b === "number" ? b : parseInt(b, 10);
      if (!isNaN(n) && isFinite(n)) {
        total += n;
      }
    }
    var dirNames = Object.keys(node.dirs);
    for (var d = 0; d < dirNames.length; d++) {
      total += dirSize(node.dirs[dirNames[d]]);
    }
    return total;
  }

  function filesTreeMetaRow(entry, isDir, node) {
    var parts = [];
    if (isDir) {
      parts.push(humanBytes(dirSize(node)));
    } else if (entry && entry.bytes !== undefined && entry.bytes !== null) {
      parts.push(humanBytes(entry.bytes));
    }
    if (!isDir && entry && entry.sha256) {
      parts.push(entry.sha256.slice(0, 12) + "\u2026");
    }
    if (entry && entry.timestamp) {
      parts.push(shortTimestamp(entry.timestamp));
    }
    if (!parts.length) {
      return null;
    }
    var attrs = { class: "tree-meta-row", text: parts.join(" \u00b7 ") };
    if (!isDir && entry && entry.sha256) {
      attrs.title = entry.sha256;
    }
    return h("div", attrs);
  }

  function renderFilesTree(container, node) {
    var dirNames = Object.keys(node.dirs);
    for (var d = 0; d < dirNames.length; d++) {
      (function (dirName) {
        var child = node.dirs[dirName];
        var isCollapsed = collapsedDirs().has(child.path);
        var row = h("div", { class: "tree-row dir-row" });
        var toggle = h("button", {
          type: "button",
          class: "tree-toggle",
          text: isCollapsed ? "+" : "-"
        });
        toggle.addEventListener("click", function () {
          if (collapsedDirs().has(child.path)) {
            collapsedDirs().delete(child.path);
          } else {
            collapsedDirs().add(child.path);
          }
          renderForm();
          updateAll();
        });
        row.appendChild(toggle);
        row.appendChild(h("span", { class: "tree-name dir", text: dirName + "/" }));
        container.appendChild(row);
        var meta = filesTreeMetaRow(child.entry, true, child);
        if (meta) {
          container.appendChild(meta);
        }
        if (!isCollapsed) {
          var childBox = h("div", { class: "files-tree nested" });
          renderFilesTree(childBox, child);
          container.appendChild(childBox);
        }
      })(dirNames[d]);
    }
    for (var f = 0; f < node.files.length; f++) {
      (function (leaf) {
        var row = h("div", { class: "tree-row file-row" });
        row.appendChild(h("span", { class: "tree-toggle-spacer", text: "\u00b7" }));
        row.appendChild(h("span", { class: "tree-name", text: leaf.name }));
        container.appendChild(row);
        var leafMeta = filesTreeMetaRow(leaf.entry, false, null);
        if (leafMeta) {
          container.appendChild(leafMeta);
        }
        if (leaf.subtree) {
          var subBox = h("div", { class: "files-tree nested archive" });
          renderFilesTree(subBox, buildFilesTree(leaf.subtree));
          container.appendChild(subBox);
        }
      })(node.files[f]);
    }
  }

  // --------------------------------------------------------------- export

  function exportFilename() {
    return state.pkg && Validate.isValidSha256(state.pkg.sha256) ? state.pkg.sha256 + ".json" : "package.json";
  }

  function download() {
    if (!state.pkg) {
      return;
    }
    var blob = new Blob([canonicalText()], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = h("a", { href: url, download: exportFilename() });
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    setStatus("Downloaded " + exportFilename() + ".");
  }

  async function copyToClipboard() {
    if (!state.pkg) {
      return;
    }
    var text = canonicalText();
    try {
      await root.navigator.clipboard.writeText(text);
      setStatus("Copied canonical JSON to clipboard.");
    } catch (e) {
      setStatus("Clipboard copy failed: " + e.message);
    }
  }

  // ------------------------------------------------------------------- PR

  function appendPrLog(message) {
    var logBox = $("pr-log");
    if (!logBox) {
      return;
    }
    logBox.textContent += message + "\n";
  }

  async function createPr() {
    if (!state.pkg || !state.validation || state.validation.errors.length) {
      return;
    }
    var patInput = $("inp-pat");
    var token = patInput ? patInput.value.trim() : "";
    if (!token) {
      setStatus("Enter a GitHub PAT first.");
      return;
    }
    var logBox = $("pr-log");
    if (logBox) {
      logBox.textContent = "";
    }
    var linkBox = $("pr-link");
    if (linkBox) {
      clear(linkBox);
    }
    setStatus("Creating pull request...");
    try {
      var result = await Github.createPullRequest({
        token: token,
        sha256: state.pkg.sha256,
        contentText: canonicalText(),
        pkg: state.pkg,
        validation: state.validation,
        isNew: state.origin ? state.origin.type === "new" : undefined,
        log: appendPrLog
      });
      setStatus("Pull request created.");
      if (linkBox && /^https:\/\/github\.com\//.test(result.url)) {
        clear(linkBox);
        linkBox.appendChild(h("a", {
          href: result.url,
          rel: "noopener noreferrer",
          text: result.url
        }));
      }
    } catch (e) {
      setStatus("PR creation failed: " + e.message);
      appendPrLog("Error: " + e.message);
    }
  }

  function savePat() {
    var patInput = $("inp-pat");
    if (!patInput) {
      return;
    }
    try {
      root.localStorage.setItem(PAT_KEY, patInput.value);
      setStatus("PAT saved in this browser's localStorage.");
      updateButtons();
    } catch (e) {
      setStatus("Could not save PAT: " + e.message);
    }
  }

  function forgetPat() {
    try {
      root.localStorage.removeItem(PAT_KEY);
    } catch (e) {
      /* ignore */
    }
    var patInput = $("inp-pat");
    if (patInput) {
      patInput.value = "";
    }
    setStatus("PAT removed from localStorage.");
    updateButtons();
  }

  // ------------------------------------------------------- tag access
  // Small helpers for reading/writing tags in state.pkg. Reused by the
  // guided entry wizard and available for future interactive UIs.

  function pkgTags() {
    if (!Array.isArray(state.pkg.tags)) {
      state.pkg.tags = [];
    }
    return state.pkg.tags;
  }

  function tagValues(key) {
    var out = [];
    var tags = state.pkg && Array.isArray(state.pkg.tags) ? state.pkg.tags : [];
    for (var i = 0; i < tags.length; i++) {
      if (tags[i].indexOf(key + "=") === 0) {
        out.push(tags[i].slice(key.length + 1));
      }
    }
    return out;
  }

  function tagValue(key) {
    var values = tagValues(key);
    return values.length > 0 ? values[0] : null;
  }

  function hasTagValue(key, value) {
    return pkgTags().indexOf(key + "=" + value) !== -1;
  }

  function setSingleTag(key, value) {
    var tags = pkgTags();
    for (var i = tags.length - 1; i >= 0; i--) {
      if (tags[i].indexOf(key + "=") === 0) {
        tags.splice(i, 1);
      }
    }
    if (value) {
      tags.push(key + "=" + value);
    }
  }

  function toggleTagValue(key, value, on) {
    var tags = pkgTags();
    var tag = key + "=" + value;
    var idx = tags.indexOf(tag);
    if (on && idx === -1) {
      tags.push(tag);
    } else if (!on && idx !== -1) {
      tags.splice(idx, 1);
    }
  }

  function setMultiTag(key, csv) {
    var tags = pkgTags();
    for (var i = tags.length - 1; i >= 0; i--) {
      if (tags[i].indexOf(key + "=") === 0) {
        tags.splice(i, 1);
      }
    }
    var parts = String(csv || "").split(",");
    for (var p = 0; p < parts.length; p++) {
      var v = parts[p].trim();
      if (v) {
        tags.push(key + "=" + v);
      }
    }
  }

  function bspNamesFromFiles() {
    var names = [];
    function walk(filesObj) {
      if (!filesObj || typeof filesObj !== "object" || Array.isArray(filesObj)) {
        return;
      }
      var keys = Object.keys(filesObj);
      for (var i = 0; i < keys.length; i++) {
        var name = keys[i];
        var entry = filesObj[name];
        if (/\.bsp$/i.test(name)) {
          names.push(name.slice(0, -4).split("/").pop());
        } else if (entry && typeof entry.files === "object" && !Array.isArray(entry.files)) {
          walk(entry.files);
        }
      }
    }
    if (state.pkg && state.pkg.files) {
      walk(state.pkg.files);
    }
    return names;
  }

  // ---------------------------------------------------- guide framework
  // Reusable step-by-step guide framework for interactive data entry.
  // A guide spec is:
  //   { title, steps: [{ title, fields: [...] } | { title, render: fn(box, ctx) }],
  //     onFinish: fn, onCancel: fn }
  // A field is { label, hint, widget, options, get, set, has, refresh } with
  // widgets: "text", "textarea", "dropdown", "checkboxes", "toggle".
  // Single-value widgets use get()/set(value); checkbox groups use
  // has(value)/set(value, on); toggles use has()/set(on).

  var guideOpen = false;

  function guideField(f) {
    var row = h("div", { class: "guide-field" });
    row.setAttribute("data-field", f.id || f.label);
    row.appendChild(h("label", { text: f.label }));
    var control;
    if (f.widget === "textarea") {
      var ta = h("textarea", { rows: "4" });
      ta.value = f.get() || "";
      var mdPreview = null;
      if (f.markdown) {
        mdPreview = h("div", { class: "md-preview" });
        renderMarkdown(mdPreview, ta.value);
      }
      ta.addEventListener("input", function () {
        f.set(ta.value);
        if (mdPreview) {
          renderMarkdown(mdPreview, ta.value);
        }
      });
      control = h("div", { class: "guide-desc-col" }, ta);
      if (mdPreview) {
        control.appendChild(h("div", { class: "hint", text: "Markdown preview:" }));
        control.appendChild(mdPreview);
      }
    } else if (f.widget === "text") {
      var input = h("input", { type: "text" });
      input.value = f.get() || "";
      input.addEventListener("input", function () { f.set(input.value); });
      control = input;
    } else if (f.widget === "combo") {
      control = h("div", { class: "guide-combo" });
      var comboInput = h("input", { type: "text" });
      comboInput.value = f.get() || "";
      var comboBox = h("div", { class: "suggest-box hidden" });
      function hideComboBox() {
        clear(comboBox);
        comboBox.setAttribute("class", "suggest-box hidden");
      }
      function lastSegment(value) {
        return f.multi ? String(value).split(",").pop().trim() : String(value).trim();
      }
      function withLastSegment(value, segment) {
        if (!f.multi) {
          return segment;
        }
        var parts = String(value).split(",");
        parts[parts.length - 1] = " " + segment;
        return parts.join(",").replace(/^,/, "").replace(/^\s+/, "");
      }
      function refreshComboBox() {
        clear(comboBox);
        var typed = lastSegment(comboInput.value).toLowerCase();
        var matches = (f.options || []).filter(function (o) {
          return o.toLowerCase().indexOf(typed) !== -1;
        });
        if (matches.length === 0) {
          comboBox.setAttribute("class", "suggest-box hidden");
          return;
        }
        for (var m = 0; m < matches.length; m++) {
          (function (value) {
            comboBox.appendChild(h("button", {
              type: "button",
              class: "suggest-item",
              text: value,
              onclick: function () {
                comboInput.value = withLastSegment(comboInput.value, value);
                f.set(comboInput.value);
                hideComboBox();
              }
            }));
          })(matches[m]);
        }
        comboBox.setAttribute("class", "suggest-box");
      }
      comboInput.addEventListener("input", function () {
        f.set(comboInput.value);
        refreshComboBox();
      });
      comboInput.addEventListener("focus", refreshComboBox);
      comboInput.addEventListener("keydown", function (e) {
        if (e && e.key === "Escape") {
          hideComboBox();
        }
      });
      control.appendChild(comboInput);
      control.appendChild(comboBox);
    } else if (f.widget === "dropdown") {
      control = h("select", {});
      var opts = [""].concat(f.options || []);
      for (var i = 0; i < opts.length; i++) {
        control.appendChild(h("option", {
          value: opts[i],
          text: opts[i] === "" ? "(leave unset)" : opts[i]
        }));
      }
      control.value = f.get() || "";
      control.addEventListener("change", function () { f.set(control.value || null); });
    } else if (f.widget === "checkboxes") {
      control = h("div", { class: "guide-checks" });
      var values = f.options || [];
      for (var c = 0; c < values.length; c++) {
        (function (value) {
          var box = h("input", { type: "checkbox" });
          box.checked = f.has(value);
          box.addEventListener("change", function () {
            f.set(value, box.checked);
            if (f.refresh) {
              f.refresh();
            }
          });
          control.appendChild(h("label", { class: "guide-check" }, box, " " + value));
        })(values[c]);
      }
    } else if (f.widget === "toggle") {
      control = h("input", { type: "checkbox" });
      control.checked = f.has();
      control.addEventListener("change", function () { f.set(control.checked); });
    } else {
      control = h("div", { class: "hint", text: "Unknown widget: " + f.widget });
    }
    row.appendChild(control);
    if (f.hint) {
      row.appendChild(h("div", { class: "hint", text: f.hint }));
    }
    return row;
  }

  function runGuide(spec) {
    if (guideOpen) {
      return;
    }
    guideOpen = true;
    var overlay = h("div", { class: "guide-overlay" });
    var panel = h("div", { class: "guide-panel" });
    var stepBox = h("div", { class: "guide-body" });
    var nav = h("div", { class: "guide-nav row" });
    var index = 0;

    function close() {
      guideOpen = false;
      if (overlay.parentNode) {
        overlay.parentNode.removeChild(overlay);
      }
    }

    var ctx = {
      close: close,
      refresh: function () { renderStep(); }
    };

    function renderStep() {
      clear(stepBox);
      var step = spec.steps[index];
      stepBox.appendChild(h("h3", {
        text: (index + 1) + "/" + spec.steps.length + " \u00b7 " + step.title
      }));
      if (typeof step.render === "function") {
        step.render(stepBox, ctx);
      } else {
        for (var i = 0; i < step.fields.length; i++) {
          stepBox.appendChild(guideField(step.fields[i]));
        }
      }
      clear(nav);
      if (index > 0) {
        nav.appendChild(h("button", {
          type: "button", text: "Back",
          onclick: function () { index--; renderStep(); }
        }));
      }
      if (index < spec.steps.length - 1) {
        nav.appendChild(h("button", {
          type: "button", text: "Next",
          onclick: function () { index++; renderStep(); }
        }));
      } else {
        nav.appendChild(h("button", {
          type: "button", text: "Finish",
          onclick: function () {
            if (spec.onFinish) {
              spec.onFinish();
            }
            close();
          }
        }));
      }
      nav.appendChild(h("button", {
        type: "button", text: "Cancel",
        onclick: function () {
          if (spec.onCancel) {
            spec.onCancel();
          }
          close();
        }
      }));
    }

    panel.appendChild(h("h2", { text: spec.title }));
    panel.appendChild(stepBox);
    panel.appendChild(nav);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    renderStep();
  }

  // ---------------------------------------------------- guided entry
  // Interactive wizard for the usual package data, driven by the corpus
  // profiles in Tagdata (KNOWN_VALUES / TYPE_PROFILES).

  var GUIDE_FIELD_ORDER = ["startmap", "commandline", "map_size", "map_layout",
    "theme", "exceeds_quake_limits", "mod", "playstyle", "source"];

  function guideFieldSpec(key) {
    switch (key) {
      case "startmap":
        return {
          id: "startmap", label: "startmap", widget: "combo", multi: true, options: bspNamesFromFiles(),
          hint: "Several maps: comma separated. Suggestions come from the scanned archive.",
          get: function () { return tagValues("startmap").join(", "); },
          set: function (v) { setMultiTag("startmap", v); }
        };
      case "commandline":
        return {
          id: "commandline", label: "commandline", widget: "text",
          hint: "e.g. -game quoth",
          get: function () { return tagValue("commandline"); },
          set: function (v) { setSingleTag("commandline", v); }
        };
      case "game":
        return {
          id: "game", label: "game", widget: "combo", options: Tagdata.KNOWN_VALUES.game,
          hint: "Prefilled with quake; the game this package is for.",
          get: function () { return tagValue("game"); },
          set: function (v) { setSingleTag("game", v); }
        };
      case "map_size":
        return {
          id: "map_size", label: "map_size", widget: "combo", options: Tagdata.KNOWN_VALUES.map_size,
          get: function () { return tagValue("map_size"); },
          set: function (v) { setSingleTag("map_size", v); }
        };
      case "map_layout":
        return {
          id: "map_layout", label: "map_layout", widget: "checkboxes", options: Tagdata.KNOWN_VALUES.map_layout,
          has: function (v) { return hasTagValue("map_layout", v); },
          set: function (v, on) { toggleTagValue("map_layout", v, on); }
        };
      case "theme":
        return {
          id: "theme", label: "theme", widget: "combo", multi: true, options: Tagdata.TAG_SUGGESTIONS.theme,
          hint: "Several themes: comma separated, e.g. base, medieval, wizard.",
          get: function () { return tagValues("theme").join(", "); },
          set: function (v) { setMultiTag("theme", v); }
        };
      case "exceeds_quake_limits":
        return {
          id: "exceeds_quake_limits", label: "exceeds_quake_limits", widget: "toggle",
          hint: "Check if the content exceeds the vanilla engine limits.",
          has: function () { return hasTagValue("exceeds_quake_limits", "yes"); },
          set: function (on) { toggleTagValue("exceeds_quake_limits", "yes", on); }
        };
      case "mod":
        return {
          id: "mod", label: "mod (required mod)", widget: "combo", options: Tagdata.KNOWN_VALUES.mod,
          hint: "General information only. Tool-assisted installation and " +
            "launching requires a dependency tag to be specified instead.",
          get: function () { return tagValue("mod"); },
          set: function (v) { setSingleTag("mod", v); }
        };
      case "playstyle":
        return {
          id: "playstyle", label: "playstyle", widget: "checkboxes", options: Tagdata.KNOWN_VALUES.playstyle,
          has: function (v) { return hasTagValue("playstyle", v); },
          set: function (v, on) { toggleTagValue("playstyle", v, on); }
        };
      case "source":
        return {
          id: "source", label: "source (included)", widget: "toggle",
          hint: "Source files are included in the archive.",
          has: function () { return hasTagValue("source", "included"); },
          set: function (on) { toggleTagValue("source", "included", on); }
        };
      default:
        return null;
    }
  }

  function guideFieldsForTypes(types) {
    var wanted = {};
    for (var t = 0; t < types.length; t++) {
      var profile = Tagdata.TYPE_PROFILES[types[t]] || [];
      for (var p = 0; p < profile.length; p++) {
        wanted[profile[p]] = true;
      }
    }
    var fields = [];
    for (var i = 0; i < GUIDE_FIELD_ORDER.length; i++) {
      if (wanted[GUIDE_FIELD_ORDER[i]]) {
        var spec = guideFieldSpec(GUIDE_FIELD_ORDER[i]);
        if (spec) {
          fields.push(spec);
        }
      }
    }
    return fields;
  }

  function guideReviewList(box) {
    var tags = pkgTags();
    if (tags.length === 0) {
      box.appendChild(h("div", { class: "hint", text: "No tags yet." }));
      return;
    }
    var list = h("div", { class: "guide-review" });
    for (var i = 0; i < tags.length; i++) {
      var valid = false;
      try {
        var parsed = Validate.parseTag(tags[i]);
        var validator = Validate.KEY_VALIDATORS[parsed.key];
        valid = validator ? validator(parsed.value) : true;
      } catch (e) {
        valid = false;
      }
      list.appendChild(h("div", { class: "guide-review-row" },
        h("span", {
          class: "tag-mark " + (valid ? "tag-mark-ok" : "tag-mark-bad"),
          text: valid ? "\u2713" : "\u2717"
        }),
        " " + tags[i]));
    }
    box.appendChild(list);
  }

  function openGuidedEntry() {
    if (!state.pkg) {
      setStatus("Load or create a package first; the guided entry fills in its data.");
      return;
    }
    var snapshot = JSON.parse(JSON.stringify(state.pkg));
    if (!tagValue("game")) {
      setSingleTag("game", "quake");
    }
    var spec = {
      title: "Guided entry",
      steps: [
        {
          title: "Basics",
          fields: [
            {
              id: "title", label: "title", widget: "text",
              get: function () { return tagValue("title"); },
              set: function (v) { setSingleTag("title", v); }
            },
            {
              id: "author", label: "author", widget: "text",
              hint: "Several authors: comma separated.",
              get: function () { return tagValues("author").join(", "); },
              set: function (v) { setMultiTag("author", v); }
            },
            {
              id: "release_date", label: "release_date", widget: "text",
              hint: "YYYY, YYYY-MM or YYYY-MM-DD.",
              get: function () { return tagValue("release_date"); },
              set: function (v) { setSingleTag("release_date", v); }
            },
            {
              id: "description", label: "description", widget: "textarea", markdown: true,
              get: function () { return state.pkg.description || ""; },
              set: function (v) { setPkg("description", v || null); }
            },
            {
              id: "link:homepage", label: "link:homepage", widget: "combo", multi: true,
              hint: "URL of the homepage. Several links: comma separated; " +
                "each becomes its own tag.",
              get: function () { return tagValues("link:homepage").join(", "); },
              set: function (v) { setMultiTag("link:homepage", v); }
            },
            {
              id: "link:review", label: "link:review", widget: "combo", multi: true,
              hint: "URL of a review, or a markdown link [title](url). " +
                "Several: comma separated; each becomes its own tag.",
              get: function () { return tagValues("link:review").join(", "); },
              set: function (v) { setMultiTag("link:review", v); }
            },
            {
              id: "link", label: "link", widget: "combo", multi: true,
              hint: "Any other link: plain URL or markdown link [title](url). " +
                "Several: comma separated; each becomes its own tag.",
              get: function () { return tagValues("link").join(", "); },
              set: function (v) { setMultiTag("link", v); }
            }
          ]
        },
        {
          title: "Classification",
          render: function (box, ctx) {
            box.appendChild(guideField({
              id: "game", label: "game", widget: "combo",
              options: Tagdata.KNOWN_VALUES.game,
              hint: "Prefilled with quake; the game this package is for.",
              get: function () { return tagValue("game"); },
              set: function (v) { setSingleTag("game", v); },
              refresh: ctx.refresh
            }));
            box.appendChild(guideField({
              id: "type", label: "type (may pick several)", widget: "checkboxes",
              options: Tagdata.KNOWN_VALUES.type,
              has: function (v) { return hasTagValue("type", v); },
              set: function (v, on) { toggleTagValue("type", v, on); },
              refresh: ctx.refresh
            }));
            box.appendChild(guideField({
              id: "game_mode", label: "game_mode", widget: "checkboxes",
              options: Tagdata.KNOWN_VALUES.game_mode,
              has: function (v) { return hasTagValue("game_mode", v); },
              set: function (v, on) { toggleTagValue("game_mode", v, on); }
            }));
            var fields = guideFieldsForTypes(tagValues("type"));
            if (fields.length === 0) {
              box.appendChild(h("div", {
                class: "hint",
                text: "Pick a type to get fields relevant for it, or continue without one."
              }));
            }
            for (var i = 0; i < fields.length; i++) {
              box.appendChild(guideField(fields[i]));
            }
          }
        },
        {
          title: "Review",
          render: function (box) {
            guideReviewList(box);
            box.appendChild(h("div", {
              class: "hint",
              text: "Finish applies everything and returns to the form."
            }));
          }
        }
      ],
      onFinish: function () {
        renderForm();
        updateAll();
        setStatus("Guided entry finished; review the result in the form.");
      },
      onCancel: function () {
        state.pkg = snapshot;
        renderForm();
        updateAll();
        setStatus("Guided entry cancelled; nothing was changed.");
      }
    };
    runGuide(spec);
  }

  // ----------------------------------------------- extract mapping editor
  // Resolves which target path each file of the archive gets for a given
  // extractmapping, per the quaddicted-data wiki ("Installation extraction
  // instructions"): the most specific (longest) matching rule wins; exact
  // file rules rename verbatim; directory rules preserve the sub-path after
  // the match (/foo -> /fart maps /foo/baz/boop to /fart/baz/boop);
  // null targets and files without a matching rule are not installed.

  function normalizeRulePath(p) {
    var s = String(p || "");
    return s.indexOf("/") === 0 ? s : "/" + s;
  }

  function resolveExtractTargets(filesObj, extractmapping) {
    var mapping = extractmapping && typeof extractmapping === "object" &&
      !Array.isArray(extractmapping) ? extractmapping : {};
    var rules = Object.keys(mapping).map(function (from, index) {
      return { from: normalizeRulePath(from), raw: mapping[from], number: index + 1 };
    });
    var out = [];
    if (!filesObj || typeof filesObj !== "object" || Array.isArray(filesObj)) {
      return out;
    }
    Object.keys(filesObj).sort().forEach(function (name) {
      if (!name || name.slice(-1) === "/") {
        return;
      }
      var src = "/" + name;
      var rule = null;
      var target = null;
      for (var i = 0; i < rules.length; i++) {
        if (rules[i].from === src) {
          rule = rules[i];
          break;
        }
      }
      if (rule) {
        target = rule.raw === null || rule.raw === undefined ? null : String(rule.raw);
        if (target === "") {
          target = null;
        }
        // a target ending in '/' is a directory target: keep the file name
        // (e.g. /foo -> / results in /foo), otherwise rename verbatim
        if (target !== null && target.slice(-1) === "/") {
          var toDir = target === "/" ? "/" : target;
          target = toDir + src.slice(src.lastIndexOf("/") + 1);
        }
      } else {
        var best = null;
        for (var r = 0; r < rules.length; r++) {
          var dir = rules[r].from.slice(-1) === "/" ? rules[r].from : rules[r].from + "/";
          if (dir === "/" || src.indexOf(dir) === 0) {
            if (!best || rules[r].from.length > best.from.length) {
              best = rules[r];
            }
          }
        }
        if (best) {
          rule = best;
          if (best.raw !== null && best.raw !== undefined) {
            var to = String(best.raw);
            var remainder = best.from === "/" ? src.slice(1) :
              (best.from.slice(-1) === "/" ? src.slice(best.from.length)
                : src.slice(best.from.length + 1));
            var toDir = to.slice(-1) === "/" ? to : to + "/";
            if (to === "/") {
              toDir = "/";
            }
            target = toDir + remainder;
          }
        }
      }
      out.push({
        source: src,
        target: target,
        rule: rule ? rule.from : null,
        ruleNumber: rule ? rule.number : null
      });
    });
    return out;
  }

  function openExtractMappingEditor() {
    var emCollapsedDirs = new Set();
    if (!state.pkg) {
      setStatus("Load or create a package first; the extract mapping editor fills in its data.");
      return;
    }
    var snapshot = JSON.parse(JSON.stringify(state.pkg));
    function mapping() {
      if (!state.pkg.install || typeof state.pkg.install !== "object" ||
          Array.isArray(state.pkg.install)) {
        state.pkg.install = {};
      }
      if (!state.pkg.install.extractmapping || typeof state.pkg.install.extractmapping !== "object" ||
          Array.isArray(state.pkg.install.extractmapping)) {
        state.pkg.install.extractmapping = {};
      }
      return state.pkg.install.extractmapping;
    }
    var spec = {
      title: "Extract mapping editor",
      steps: [{
        title: "Rules and installation preview",
        render: function (box, ctx) {
          var map = mapping();
          box.appendChild(h("div", {
            class: "hint",
            text: "Rules map source paths (leading / = archive root) to target paths " +
              "(leading / = the Quake directory). The most specific (longest) matching " +
              "rule wins; directory rules preserve the sub-path after the match " +
              "(e.g. /foo -> /fart maps /foo/baz/boop to /fart/baz/boop); " +
              "an empty target ignores the matched files; files without a matching " +
              "rule are not installed."
          }));
          var rulesBox = h("div", { class: "em-rules" });
          var vizBox = h("div", { class: "em-viz" });

          function renderViz() {
            clear(vizBox);
            var entries = resolveExtractTargets(state.pkg.files, mapping());
            var targetCounts = {};
            for (var i = 0; i < entries.length; i++) {
              if (entries[i].target !== null) {
                targetCounts[entries[i].target] = (targetCounts[entries[i].target] || 0) + 1;
              }
            }
            var installed = 0;
            for (var c = 0; c < entries.length; c++) {
              if (entries[c].target !== null) {
                installed++;
              }
            }
            var grid = h("div", { class: "em-grid" });
            var left = h("div", { class: "em-col" });
            left.appendChild(h("h4", { text: "Included files (" + entries.length + ")" }));
            var right = h("div", { class: "em-col" });
            right.appendChild(h("h4", { text: "Installation result (" + installed + ")" }));
            if (entries.length === 0) {
              left.appendChild(h("div", {
                class: "hint",
                text: "No files map. Load or scan an archive to see the installation preview."
              }));
            }
            for (var e = 0; e < entries.length; e++) {
              (function (entry) {
                var row = h("div", { class: "em-row" });
                if (entry.target !== null) {
                  row.appendChild(h("span", {
                    class: "em-file em-hit",
                    text: entry.source,
                    title: entry.rule ? "via " + entry.rule : ""
                  }));
                  row.appendChild(h("span", {
                    class: "em-badge",
                    text: entry.rule ? "via rule " + entry.ruleNumber + " (" + entry.rule + ")" : ""
                  }));
                } else if (entry.rule) {
                  row.appendChild(h("span", { class: "em-file em-ignore", text: entry.source }));
                  row.appendChild(h("span", { class: "em-badge em-badge-ignore", text: "ignored" }));
                } else {
                  row.appendChild(h("span", { class: "em-file em-miss", text: entry.source }));
                  row.appendChild(h("span", { class: "em-badge em-badge-ignore", text: "not installed" }));
                }
                left.appendChild(row);
              })(entries[e]);
            }
            var sortedTargets = entries.filter(function (entry) { return entry.target !== null; })
              .sort(function (a, b) { return a.target < b.target ? -1 : 1; });
            var treeRoot = { dirs: {}, files: [], path: "" };
            for (var t = 0; t < sortedTargets.length; t++) {
              var targetEntry = sortedTargets[t];
              var segs = targetEntry.target.slice(1).split("/");
              var node = treeRoot;
              var dirPath = "";
              for (var s = 0; s < segs.length - 1; s++) {
                dirPath += segs[s] + "/";
                if (!node.dirs[segs[s]]) {
                  node.dirs[segs[s]] = { dirs: {}, files: [], path: dirPath };
                }
                node = node.dirs[segs[s]];
              }
              node.files.push({
                name: segs[segs.length - 1],
                ruleNumber: targetEntry.ruleNumber,
                collision: targetCounts[targetEntry.target] > 1,
                source: targetEntry.source
              });
            }
            function renderEmTree(container, node) {
              var dirNames = Object.keys(node.dirs).sort();
              for (var d = 0; d < dirNames.length; d++) {
                (function (dirName) {
                  var child = node.dirs[dirName];
                  var isCollapsed = emCollapsedDirs.has(child.path);
                  var row = h("div", { class: "tree-row dir-row" });
                  var toggle = h("button", {
                    type: "button",
                    class: "tree-toggle",
                    text: isCollapsed ? "+" : "-"
                  });
                  toggle.addEventListener("click", function () {
                    if (emCollapsedDirs.has(child.path)) {
                      emCollapsedDirs.delete(child.path);
                    } else {
                      emCollapsedDirs.add(child.path);
                    }
                    renderViz();
                  });
                  row.appendChild(toggle);
                  row.appendChild(h("span", { class: "tree-name dir", text: dirName + "/" }));
                  container.appendChild(row);
                  if (!isCollapsed) {
                    var childBox = h("div", { class: "files-tree nested" });
                    renderEmTree(childBox, child);
                    container.appendChild(childBox);
                  }
                })(dirNames[d]);
              }
              for (var f = 0; f < node.files.length; f++) {
                (function (leaf) {
                  var row = h("div", { class: "tree-row file-row" });
                  row.appendChild(h("span", { class: "tree-toggle-spacer", text: "\u00b7" }));
                  row.appendChild(h("span", {
                    class: "tree-name" + (leaf.collision ? " em-collision" : ""),
                    text: leaf.name,
                    title: "from " + leaf.source +
                      (leaf.collision ? " (multiple files map to this path!)" : "")
                  }));
                  row.appendChild(h("sup", { class: "em-rule-ref", text: String(leaf.ruleNumber) }));
                  container.appendChild(row);
                })(node.files[f]);
              }
            }
            var treeBox = h("div", { class: "files-tree" });
            renderEmTree(treeBox, treeRoot);
            right.appendChild(treeBox);
            grid.appendChild(left);
            grid.appendChild(right);
            vizBox.appendChild(grid);
          }

          function renderRules() {
            clear(rulesBox);
            var keys = Object.keys(map);
            for (var k = 0; k < keys.length; k++) {
              (function (src, number) {
                var wrapper = h("div", { class: "em-rule-entry" });
                var row = h("div", { class: "row em-rule" });
                row.appendChild(h("span", { class: "em-rule-num", text: number + "." }));
                var srcInput = h("input", { type: "text", value: src });
                srcInput.addEventListener("change", function () {
                  var v = srcInput.value;
                  if (!v || v === src) {
                    return;
                  }
                  var m = mapping();
                  var target = m[src];
                  delete m[src];
                  m[v] = target;
                  renderRules();
                  renderViz();
                });
                var pathBox = h("div", { class: "suggest-box hidden" });
                function hidePathSuggestions() {
                  clear(pathBox);
                  pathBox.setAttribute("class", "suggest-box hidden");
                }
                function refreshPathSuggestions() {
                  fillPathSuggestions(srcInput.value, pathBox, function (chosen) {
                    srcInput.value = chosen;
                    hidePathSuggestions();
                    var m = mapping();
                    if (chosen && chosen !== src) {
                      var target = m[src];
                      delete m[src];
                      m[chosen] = target;
                    }
                    renderRules();
                    renderViz();
                  });
                }
                srcInput.addEventListener("input", refreshPathSuggestions);
                srcInput.addEventListener("focus", refreshPathSuggestions);
                srcInput.addEventListener("keydown", function (e) {
                  if (e && e.key === "Escape") {
                    hidePathSuggestions();
                  }
                });
                row.appendChild(srcInput);
                row.appendChild(h("span", { text: " \u2192 " }));
                var targetInput = h("input", {
                  type: "text",
                  value: map[src] === null || map[src] === undefined ? "" : String(map[src])
                });
                targetInput.addEventListener("input", function () {
                  mapping()[src] = targetInput.value === "" ? null : targetInput.value;
                  renderViz();
                });
                row.appendChild(targetInput);
                row.appendChild(h("button", {
                  type: "button",
                  class: "remove-x",
                  text: "X",
                  title: "Remove rule",
                  onclick: function () {
                    delete mapping()[src];
                    renderRules();
                    renderViz();
                  }
                }));
                wrapper.appendChild(row);
                wrapper.appendChild(pathBox);
                rulesBox.appendChild(wrapper);
              })(keys[k], k + 1);
            }
            var addRow = h("div", { class: "row" });
            addRow.appendChild(h("button", {
              type: "button",
              text: "Add rule",
              onclick: function () {
                var m = mapping();
                var i = 1;
                while (m["/source/path" + (i > 1 ? i : "")] !== undefined) {
                  i++;
                }
                m["/source/path" + (i > 1 ? i : "")] = "/target/path";
                renderRules();
                renderViz();
              }
            }));
            rulesBox.appendChild(addRow);
          }

          box.appendChild(rulesBox);
          box.appendChild(vizBox);
          renderRules();
          renderViz();
        }
      }],
      onFinish: function () {
        renderForm();
        updateAll();
        setStatus("Extract mapping editor finished; review the result in the form.");
      },
      onCancel: function () {
        state.pkg = snapshot;
        renderForm();
        updateAll();
        setStatus("Extract mapping editor cancelled; nothing was changed.");
      }
    };
    runGuide(spec);
  }

  // ------------------------------------------------------------------ boot

  function wire() {
    var fileNew = $("file-new");
    if (fileNew) {
      fileNew.addEventListener("change", function () {
        if (fileNew.files && fileNew.files[0]) {
          newFromFile(fileNew.files[0]);
        }
        fileNew.value = "";
      });
    }
    var btnNew = $("btn-new");
    if (btnNew) {
      btnNew.addEventListener("click", function () {
        if (fileNew) {
          fileNew.click();
        }
      });
    }
    var btnOpenSha = $("btn-open-sha");
    if (btnOpenSha) {
      btnOpenSha.addEventListener("click", function () {
        var sha = askSha256("Enter the sha256 of the package to open:");
        if (sha === undefined) {
          return;
        }
        if (sha === null) {
          setStatus("Enter a 64-hex sha256 to open.");
          return;
        }
        openBySha256(sha);
      });
    }
    var fileJson = $("file-json");
    if (fileJson) {
      fileJson.addEventListener("change", function () {
        if (fileJson.files && fileJson.files[0]) {
          openJsonFile(fileJson.files[0]);
        }
        fileJson.value = "";
      });
    }
    var btnGuide = $("btn-guide");
    if (btnGuide) {
      btnGuide.addEventListener("click", openGuidedEntry);
    }
    var btnOpenJson = $("btn-open-json");
    if (btnOpenJson) {
      btnOpenJson.addEventListener("click", function () {
        if (fileJson) {
          fileJson.click();
        }
      });
    }
    var btnReset = $("btn-reset");
    if (btnReset) {
      btnReset.addEventListener("click", resetAll);
    }
    var btnDiscard = $("btn-discard-draft");
    if (btnDiscard) {
      btnDiscard.addEventListener("click", discardDraft);
    }
    var btnLoadDraft = $("btn-load-draft");
    if (btnLoadDraft) {
      btnLoadDraft.addEventListener("click", function () {
        if (loadDraft()) {
          renderForm();
          updateAll();
          setStatus("Draft restored.");
        } else {
          setStatus("No valid draft found.");
        }
      });
    }
    var btnDownload = $("btn-download");
    if (btnDownload) {
      btnDownload.addEventListener("click", download);
    }
    var btnCopy = $("btn-copy");
    if (btnCopy) {
      btnCopy.addEventListener("click", copyToClipboard);
    }
    var btnPr = $("btn-pr");
    if (btnPr) {
      btnPr.addEventListener("click", createPr);
    }
    var btnSavePat = $("btn-save-pat");
    if (btnSavePat) {
      btnSavePat.addEventListener("click", savePat);
    }
    var btnForgetPat = $("btn-forget-pat");
    if (btnForgetPat) {
      btnForgetPat.addEventListener("click", forgetPat);
    }
    var patField = $("inp-pat");
    if (patField) {
      patField.addEventListener("input", updateButtons);
    }
    var qdTitleIn = $("inp-qd-title");
    if (qdTitleIn) {
      qdTitleIn.addEventListener("input", function () {
        qdTitleDirty = true;
      });
    }
    var qdUserIn = $("inp-qd-user");
    if (qdUserIn) {
      qdUserIn.addEventListener("input", function () {
        try {
          root.localStorage.setItem(QD_USER_KEY, qdUserIn.value);
        } catch (e) {
          /* storage unavailable */
        }
      });
    }
    var btnQd = $("btn-qd");
    if (btnQd) {
      btnQd.addEventListener("click", submitToQuaddicted);
    }
  }

  function boot() {
    tagStats = loadTagStatsCache();
    wire();
    try {
      var qdUser = root.localStorage.getItem(QD_USER_KEY);
      if (qdUser && $("inp-qd-user")) {
        $("inp-qd-user").value = qdUser;
      }
    } catch (e) {
      /* storage unavailable */
    }
    try {
      var pat = root.localStorage.getItem(PAT_KEY);
      if (pat && $("inp-pat")) {
        $("inp-pat").value = pat;
      }
      if (root.localStorage.getItem(DRAFT_KEY)) {
        var banner = $("draft-banner");
        if (banner) {
          banner.setAttribute("data-visible", "true");
        }
      }
    } catch (e) {
      /* storage unavailable */
    }
    setupRawEditor();
    renderValidation();
    updateButtons();
    updateRaw();
    loadFromUrlHash();
    maybeRefreshTagStats();
  }

  if (typeof document !== "undefined") {
    if (typeof document.readyState === "string" && document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", boot);
    } else {
      boot();
    }
  }

  // Node test hooks
  if (typeof module === "object" && module.exports) {
    module.exports = {
      boot: boot,
      state: state,
      copyTagsFromSha: copyTagsFromSha,
      newFromFile: newFromFile,
      resolveExtractTargets: resolveExtractTargets,
      loadPackageFromText: loadPackageFromText,
      updateAll: updateAll,
      renderForm: renderForm,
      renderValidation: renderValidation,
      canonicalText: canonicalText,
      setupRawEditor: setupRawEditor,
      loadFromUrlHash: loadFromUrlHash,
      shaFromUrlHash: shaFromUrlHash,
      fetchCommonTags: fetchCommonTags,
      maybeRefreshTagStats: maybeRefreshTagStats,
      getRawEditor: function () { return rawEditor; },
      onRawInput: onRawInput,
      submitToQuaddicted: submitToQuaddicted,
      qdAutoTitle: qdAutoTitle
    };
  }

  root.QeApp = { boot: boot, state: state };
})(typeof self !== "undefined" ? self : globalThis);
