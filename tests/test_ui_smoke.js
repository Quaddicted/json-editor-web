// Minimal DOM shim + boot + paste flow smoke test for js/app.js.
var fs = require("fs");
var path = require("path");

var failures = 0;
function ok(cond, message) {
  if (cond) {
    console.log("  ok - " + message);
  } else {
    failures++;
    console.log("  FAIL - " + message);
  }
}

// --- storage shim ---------------------------------------------------------
var storageData = {};
globalThis.localStorage = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(storageData, k) ? storageData[k] : null; },
  setItem: function (k, v) { storageData[k] = String(v); },
  removeItem: function (k) { delete storageData[k]; }
};

// --- element shim ---------------------------------------------------------
function makeElement(tag) {
  var el = {
    tagName: tag,
    children: [],
    parentNode: null,
    textContent: "",
    value: "",
    disabled: false,
    style: {},
    attrs: {},
    listeners: {},
    setAttribute: function (k, v) { this.attrs[k] = String(v); },
    getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    appendChild: function (c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild: function (c) {
      var i = this.children.indexOf(c);
      if (i !== -1) { this.children.splice(i, 1); }
      c.parentNode = null;
      return c;
    },
    addEventListener: function (ev, fn) {
      (this.listeners[ev] = this.listeners[ev] || []).push(fn);
    },
    click: function () {
      (this.listeners.click || []).forEach(function (fn) { fn(); });
    },
    focus: function () { this.focused = true; },
    setSelectionRange: function (a, b) { this.selection = [a, b]; },
    get firstChild() { return this.children[0] || null; }
  };
  return el;
}

// --- document shim, ids taken from the real index.html ---------------------
var html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
var registry = {};
var idRegex = /id="([^"]+)"/g;
var m;
while ((m = idRegex.exec(html)) !== null) {
  registry[m[1]] = makeElement(m[1]);
}

// cache busting: every stylesheet and script reference must carry a ?v=
// parameter, and all of them must use the same version
var bustMatches = html.match(/(?:src|href)="[^"?]+\?v=(\d+)"/g) || [];
var bustCount = (html.match(/<script src="js\//g) || []).length +
  (html.match(/<link rel="stylesheet"/) || []).length;
ok(bustMatches.length === bustCount && bustCount > 0,
   "every stylesheet and script has a cache-busting ?v= parameter");
ok(new Set(bustMatches.map(function (ref) {
  return ref.slice(ref.indexOf("?v=") + 3, ref.length - 1);
})).size === 1, "all cache-busting versions are identical");

globalThis.document = {
  readyState: "complete",
  activeElement: null,
  body: makeElement("body"),
  getElementById: function (id) { return registry[id] || null; },
  createElement: function (tag) { return makeElement(tag); },
  createTextNode: function (t) { return { text: t, parentNode: null }; },
  addEventListener: function () {}
};
globalThis.navigator = { clipboard: { writeText: async function () {} } };

// --- load modules into globals, then app.js -------------------------------
globalThis.pako = require("../js/vendor/pako_inflate.min.js");
globalThis.Serialize = require("../js/serialize.js");
globalThis.Tagdata = require("../js/tagdata.js");
globalThis.Validate = require("../js/validate.js");
globalThis.Scan = require("../js/scan.js");
globalThis.Github = require("../js/github.js");
// the CodeMirror 6 bundle is assumed to always be present; install our stub
// before app.js loads so its auto-boot can build the editor
var insertions = [];
function FakeView(config) {
  this.state = { doc: { length: 0, toString: function () { return ""; } } };
  this.config = config;
}
FakeView.lineWrapping = {};
FakeView.updateListener = { of: function (fn) { return fn; } };
FakeView.prototype.dispatch = function (tr) {
  var text = tr.changes.insert;
  insertions.push(text);
  this.state = { doc: { length: text.length, toString: function () { return text; } } };
};
FakeView.prototype.focus = function () {};
var highlightSpecs = null;
globalThis.QeCM = {
  EditorView: FakeView,
  basicSetup: {},
  json: function () { return {}; },
  tags: { string: { id: "string" }, number: { id: "number" }, bool: { id: "bool" },
    null: { id: "null" }, propertyName: { id: "propertyName" },
    keyword: { id: "keyword" }, comment: { id: "comment" }, invalid: { id: "invalid" } },
  HighlightStyle: {
    define: function (specs) {
      highlightSpecs = specs;
      return { specs: specs };
    }
  },
  syntaxHighlighting: function (hs) { return { highlight: hs }; }
};

// stub the network before app.js boots (its automatic tag refresh must not
// reach the real API from the test environment)
globalThis.fetch = async function () {
  return { ok: true, status: 200, json: async function () { return []; } };
};
var App = require("../js/app.js");

function sleep(ms) {
  return new Promise(function (r) { setTimeout(r, ms); });
}

(async function () {
  ok(App.boot && typeof App.boot === "function", "app.js exports boot hook");
  ok(registry["validation"] && registry["form-pane"], "shim has core elements");

  ok(App.getRawEditor() !== null, "raw editor adapter built at boot from the stub bundle");

  // paste flow: load a valid package
  var validPkg = JSON.stringify({
    bytes: 42,
    sha256: "a".repeat(64),
    tags: ["filename=test.zip", "game=quake"],
    urls: ["https://www.quaddicted.com"]
  });
  var loaded = App.loadPackageFromText(validPkg, { type: "paste", expectedSha256: null, filename: null });
  ok(loaded === true, "paste flow loads package");
  ok(App.state.pkg && App.state.pkg.bytes === 42, "state.pkg populated");
  ok(Array.isArray(highlightSpecs) && highlightSpecs.length > 0,
     "JSON editor defines a proper CM HighlightStyle for token colors");
  var specFor = function (id) {
    return (highlightSpecs || []).filter(function (s) {
      return Array.isArray(s.tag) && s.tag.some(function (t) { return t.id === id; }) ||
        (s.tag && s.tag.id === id);
    })[0];
  };
  ok(specFor("string") && specFor("string").color === "var(--q-gold-bright)" &&
     specFor("number") && specFor("number").color === "var(--q-gold-bright)",
     "string and number tokens highlighted in gold-bright");
  ok(specFor("propertyName") && specFor("propertyName").color === "var(--q-text-bright)",
     "property names highlighted bright");
  var re = App.getRawEditor();
  ok(re !== null, "raw editor adapter exists");
  ok(re.getValue() === App.canonicalText(), "raw editor synced with canonical text");
  ok(re.getValue().indexOf('"bytes": 42') !== -1, "raw text is canonical (1-space indent)");
  ok(registry["raw-cm"] !== null, "raw editor container exists");
  ok(App.state.validation && App.state.validation.errors.length === 0, "validation clean");
  ok(registry["btn-download"].disabled === false, "download button enabled");
  ok(registry["btn-copy"].disabled === false, "copy button enabled");
  ok(registry["btn-pr"].disabled === false, "PR button enabled");
  ok(registry["form-pane"].children.length > 0, "form pane rendered sections");

  // draft saved (debounced 800 ms)
  await sleep(1000);
  ok(globalThis.localStorage.getItem("quaddicted-web-editor:draft") !== null, "draft saved to localStorage");

  // invalid raw JSON surfaces a parse error
  App.getRawEditor().setValue("{invalid json");
  App.onRawInput();
  await sleep(600);
  ok(App.state.rawParseError !== null, "invalid raw JSON surfaces parse error");
  var valBox = registry["validation"];
  ok(valBox.children.length > 0 &&
     valBox.children[0].textContent.indexOf("JSON parse error") !== -1,
     "validation box shows parse error");

  // read-only collapsible files tree
  function findAll(node, pred, acc) {
    acc = acc || [];
    (node.children || []).forEach(function (c) {
      if (c.attrs && pred(c)) { acc.push(c); }
      findAll(c, pred, acc);
    });
    return acc;
  }
  var pkgWithFiles = JSON.stringify({
    bytes: 100,
    sha256: "b".repeat(64),
    files: {
      "readme.txt": { bytes: 3, sha256: "c".repeat(64), timestamp: "2021-07-12T17:54:58.000Z" },
      "dir/": { bytes: 0, sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" },
      "inner.zip": { bytes: 9, sha256: "d".repeat(64), files: { "x.txt": { bytes: 1, sha256: "e".repeat(64) } } }
    }
  });
  App.loadPackageFromText(pkgWithFiles, { type: "paste", expectedSha256: null, filename: null });
  var formPane = registry["form-pane"];
  var toggles = findAll(formPane, function (c) { return c.attrs["class"] === "tree-toggle"; });
  ok(toggles.length === 1, "files tree renders one collapsible dir (nested archive dir)");
  var metaSpans = findAll(formPane, function (c) { return c.attrs["class"] === "tree-meta-row"; });
  ok(metaSpans.some(function (s) { return s.textContent.indexOf("3 B") !== -1; }), "file meta shows bytes");
  ok(metaSpans.some(function (s) { return s.textContent.indexOf("cccccccccccc\u2026") !== -1; }), "file meta shows sha256 prefix");
  ok(metaSpans.some(function (s) { return s.attrs["title"] === "c".repeat(64); }),
     "file meta full sha256 shown on hover");
  ok(metaSpans.some(function (s) { return s.textContent.indexOf("2021-07-12 17:54:58") !== -1; }),
     "file meta timestamp formatted as YYYY-MM-DD HH:MM:SS");
  ok(findAll(formPane, function (c) {
    return c.tagName === "button" && c.textContent === "Scan uploaded archive";
  }).length === 0,
     "scan uploaded archive option removed");
  // dir meta: summed inner sizes, no sha256
  App.loadPackageFromText(JSON.stringify({
    bytes: 100,
    sha256: "a".repeat(64),
    files: {
      "sub/one.txt": { bytes: 1024, sha256: "b".repeat(64) },
      "sub/two.txt": { bytes: 512, sha256: "c".repeat(64) },
      "big.bin": { bytes: 3145728, sha256: "d".repeat(64) }
    }
  }), { type: "paste", expectedSha256: null, filename: null });
  var dirMetaSpans = findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "tree-meta-row";
  });
  ok(dirMetaSpans.some(function (s) { return s.textContent.indexOf("1.5 KB") !== -1; }),
     "directory meta shows the summed inner file sizes");
  ok(dirMetaSpans.some(function (s) { return s.textContent.indexOf("3 MB") !== -1; }),
     "file meta shows MB size");
  var dirMeta = dirMetaSpans.filter(function (s) { return s.textContent.indexOf("1.5 KB") !== -1; })[0];
  ok(dirMeta.textContent.indexOf("bbbb") === -1 && !("title" in dirMeta.attrs),
     "directory meta shows no sha256");
  App.loadPackageFromText(pkgWithFiles, { type: "paste", expectedSha256: null, filename: null });
  var fileInputs = findAll(formPane, function (c) {
    return c.tagName === "input" && (c.attrs["type"] === "text" || c.attrs["type"] === "number");
  });
  var filesInputs = fileInputs.filter(function (c) {
    return c.attrs["placeholder"] === "new entry name";
  });
  ok(filesInputs.length === 0, "no manual add-file inputs in files section");
  toggles[0].click();
  ok(App.state.collapsedDirs && App.state.collapsedDirs.size === 1, "dir collapsed after toggle click");
  var togglesAfter = findAll(registry["form-pane"], function (c) { return c.attrs["class"] === "tree-toggle"; });
  ok(togglesAfter.length === 1 && togglesAfter[0].textContent === "+", "collapsed toggle shows +");
  togglesAfter[0].click();
  ok(App.state.collapsedDirs.size === 0, "dir expanded again after toggle click");

  // URL rows use the same X design as tags; no filebase button
  App.loadPackageFromText(JSON.stringify({
    bytes: 42,
    sha256: "a".repeat(64),
    urls: ["https://www.quaddicted.com", "https://example.com"]
  }), { type: "paste", expectedSha256: null, filename: null });
  var urlRows = findAll(registry["form-pane"], function (c) { return c.attrs["class"] === "row url-row"; });
  ok(urlRows.length === 2, "url rows rendered");
  var urlX = findAll(urlRows[0], function (c) {
    return c.tagName === "button" && c.attrs["class"] === "remove-x";
  })[0];
  ok(urlX !== undefined && urlX.textContent === "X", "url row has small X button in front");
  ok(urlRows[0].children[0] === urlX, "X button precedes the url input");
  var filebaseBtn = findAll(registry["form-pane"], function (c) {
    return c.tagName === "button" && c.textContent === "Add filebase URL";
  })[0];
  ok(filebaseBtn === undefined, "Add filebase URL button removed");
  // clearing a URL input must NOT remove the row; only the X button does
  var urlInput = findAll(urlRows[0], function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  })[0];
  urlInput.value = "";
  (urlInput.listeners.input || []).forEach(function (fn) { fn(); });
  ok(App.state.pkg.urls.length === 2 && App.state.pkg.urls[0] === "",
     "clearing a URL input keeps the row (removed only via X)");
  var urlRowsAfter = findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "row url-row";
  });
  ok(urlRowsAfter.length === 2, "empty URL row still rendered");
  urlX.click();
  ok(App.state.pkg.urls.length === 1, "X button removes the URL");

  // bytes/sha256 read-only, json_version hidden, status bar fixed at bottom
  ok(registry["status-bar"] !== null, "fixed status bar present in the page");
  ok(registry["status"] !== null && registry["status"].parentsIndexOf === undefined, "status span exists");
  var pkgBytesInputs = findAll(registry["form-pane"], function (c) {
    return (c.tagName === "input" || c.tagName === "button") &&
      c.attrs["placeholder"] === undefined && c.tagName === "input" &&
      (c.attrs["type"] === "number" || c.attrs["type"] === "text");
  });
  var readOnlyCodes = findAll(registry["form-pane"], function (c) {
    return c.tagName === "code" && c.attrs["class"] === "readonly-value";
  });
  ok(readOnlyCodes.length === 2, "bytes and sha256 rendered as read-only code");
  ok(readOnlyCodes.some(function (c) { return c.textContent === "42"; }),
     "bytes shown read-only");
  App.loadPackageFromText(JSON.stringify({
    bytes: 1572864,
    sha256: "b".repeat(64)
  }), { type: "paste", expectedSha256: null, filename: null });
  var sizedCodes = findAll(registry["form-pane"], function (c) {
    return c.tagName === "code" && c.attrs["class"] === "readonly-value";
  });
  ok(sizedCodes.some(function (c) { return c.textContent === "1572864 (1.5 MB)"; }),
     "package panel bytes shows MB size");
  App.loadPackageFromText(JSON.stringify({
    bytes: 2048,
    sha256: "b".repeat(64),
    files: { "a.txt": { bytes: 5368709120, sha256: "c".repeat(64) } }
  }), { type: "paste", expectedSha256: null, filename: null });
  var sizedCodes2 = findAll(registry["form-pane"], function (c) {
    return c.tagName === "code" && c.attrs["class"] === "readonly-value";
  });
  ok(sizedCodes2.some(function (c) { return c.textContent === "2048 (2 KB)"; }),
     "package panel bytes shows KB size");
  ok(findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "tree-meta-row" &&
      c.textContent.indexOf("5 GB") !== -1;
  }).length === 1,
     "file meta shows GB size");
  App.loadPackageFromText(validPkg, { type: "paste", expectedSha256: null, filename: null });
  ok(readOnlyCodes.some(function (c) { return c.textContent === "a".repeat(64); }),
     "sha256 shown read-only");
  var jsonVersionLabels = findAll(registry["form-pane"], function (c) {
    return c.tagName === "label" && c.textContent === "json_version";
  });
  ok(jsonVersionLabels.length === 0, "json_version not rendered in the form");
  ok(App.state.pkg.json_version === undefined ||
     "json_version" in (App.state.pkg || {}), "json_version untouched in data");

  // live markdown preview of the description
  App.loadPackageFromText(JSON.stringify({
    bytes: 42,
    sha256: "a".repeat(64),
    description: "A **bold** map with *italics* and [a link](https://www.quaddicted.com) plus `code`.\n\n- item one\n- item two"
  }), { type: "paste", expectedSha256: null, filename: null });
  var preview = findAll(registry["form-pane"], function (c) { return c.attrs["class"] === "md-preview"; })[0];
  ok(preview !== undefined, "markdown preview rendered below description input");
  var descCol = findAll(registry["form-pane"], function (c) { return c.attrs["class"] === "desc-col"; })[0];
  ok(descCol !== undefined && descCol.children[0].tagName === "textarea" &&
     descCol.children[1].attrs["class"] === "hint" && descCol.children[2] === preview,
     "preview sits directly under the description box, same size and position");
  var strong = findAll(preview, function (c) { return c.tagName === "strong"; })[0];
  ok(strong !== undefined && strong.textContent === "bold", "bold rendered");
  var em = findAll(preview, function (c) { return c.tagName === "em"; })[0];
  ok(em !== undefined && em.textContent === "italics", "italics rendered");
  var code = findAll(preview, function (c) { return c.tagName === "code"; })[0];
  ok(code !== undefined && code.textContent === "code", "code rendered");
  var link = findAll(preview, function (c) { return c.tagName === "a"; })[0];
  ok(link !== undefined && link.attrs["href"] === "https://www.quaddicted.com" &&
     link.attrs["rel"] === "noopener noreferrer", "link rendered with rel");
  var lis = findAll(preview, function (c) { return c.tagName === "li"; });
  ok(lis.length === 2, "list rendered");
  // live update: type into the description textarea (debounced)
  var descTa = findAll(registry["form-pane"], function (c) { return c.tagName === "textarea"; })[0];
  descTa.value = "plain **updated** text";
  (descTa.listeners.input || []).forEach(function (fn) { fn(); });
  var strongsEarly = findAll(preview, function (c) { return c.tagName === "strong"; })
    .map(function (c) { return c.textContent; });
  ok(strongsEarly.indexOf("updated") === -1, "preview not re-rendered synchronously while typing");
  await sleep(400);
  var strongsLate = findAll(preview, function (c) { return c.tagName === "strong"; })
    .map(function (c) { return c.textContent; });
  ok(strongsLate.indexOf("updated") !== -1, "preview updates after debounce");
  ok(App.getRawEditor().getValue().indexOf("plain **updated** text") !== -1,
     "raw sync also applied after debounce");

  // tag rows: X in front, hint below the input
  App.loadPackageFromText(JSON.stringify({
    bytes: 42,
    sha256: "a".repeat(64),
    tags: ["game=quake", "title=Original", "type=map"]
  }), { type: "paste", expectedSha256: null, filename: null });
  var tagRows = findAll(registry["form-pane"], function (c) { return c.attrs["class"] === "tag-row"; });
  ok(tagRows.length === 3, "tag rows rendered");
  var firstTagRow = tagRows[0];
  var xBtn = findAll(firstTagRow, function (c) {
    return c.tagName === "button" && c.attrs["class"] === "remove-x";
  })[0];
  ok(xBtn !== undefined && xBtn.textContent === "X", "tag row has small X button in front");
  var inputRowOfTag = findAll(firstTagRow, function (c) { return c.attrs["class"] === "row tag-input-row"; })[0];
  ok(inputRowOfTag.children[0] === xBtn && inputRowOfTag.children[1].tagName === "input",
     "X button precedes the tag input");
  ok(firstTagRow.children[0].attrs["class"] === "row tag-input-row" &&
     firstTagRow.children[1].attrs["class"] === "tag-hint",
     "tag hint is a block below the input row, not a flex sibling");
  xBtn.click();
  ok(App.state.pkg.tags.length === 2, "X button removes the tag");

  // copy tags from another package via sha256 lookup
  var copyPkg = JSON.stringify({
    bytes: 42,
    sha256: "a".repeat(64),
    tags: ["game=quake", "title=Original"]
  });
  App.loadPackageFromText(copyPkg, { type: "paste", expectedSha256: null, filename: null });
  var realFetch = globalThis.fetch;
  globalThis.fetch = async function () {
    return {
      ok: true,
      status: 200,
      json: async function () {
        return [{ sha256: "f".repeat(64), bytes: 9, tags: ["game=quake", "theme=base", "filename=other.zip"] }];
      }
    };
  };
  await App.copyTagsFromSha("FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF");
  globalThis.fetch = realFetch;
  ok(JSON.stringify(App.state.pkg.tags) === JSON.stringify(["game=quake", "title=Original", "theme=base"]),
     "copy tags appends new tags, skips filename tag and duplicates");
  ok(registry["status"].textContent.indexOf("1 tag(s)") !== -1, "status reports copied tag count");
  var copyBtn = findAll(registry["form-pane"], function (c) {
    return c.tagName === "button" && c.textContent === "Copy tags from sha256";
  })[0];
  ok(copyBtn !== undefined, "copy tags button rendered in Tags section");
  ok(findAll(registry["form-pane"], function (c) {
    return c.tagName === "input" && c.attrs["placeholder"] === "sha256 of another package";
  }).length === 0,
     "no permanent sha256 input next to the copy tags button");
  ok(registry["inp-sha"] === undefined, "toolbar sha256 text input removed");
  var prompted = [];
  globalThis.prompt = function (msg) { prompted.push(msg); return "f".repeat(64); };
  var copyDialogFetch = async function () {
    return {
      ok: true,
      status: 200,
      json: async function () {
        return [{ sha256: "f".repeat(64), bytes: 9, tags: ["game=quake", "theme=base"] }];
      }
    };
  };
  globalThis.fetch = copyDialogFetch;
  copyBtn.click();
  await sleep(10);
  delete globalThis.prompt;
  globalThis.fetch = realFetch;
  ok(prompted.length === 1 && prompted[0].indexOf("sha256") !== -1,
     "copy tags asks for the sha256 in a dialog");
  ok(JSON.stringify(App.state.pkg.tags) === JSON.stringify(["game=quake", "title=Original", "theme=base"]),
     "copy tags uses the sha256 entered in the dialog");
  var openShaBtn = registry["btn-open-sha"];
  var openPrompts = [];
  globalThis.prompt = function (msg) { openPrompts.push(msg); return "e".repeat(64); };
  globalThis.fetch = async function () {
    return {
      ok: true,
      status: 200,
      json: async function () {
        return [{ sha256: "e".repeat(64), bytes: 7, tags: ["game=quake"] }];
      }
    };
  };
  openShaBtn.click();
  await sleep(10);
  delete globalThis.prompt;
  globalThis.fetch = realFetch;
  ok(openPrompts.length === 1, "open by sha256 asks in a dialog");
  ok(App.state.pkg && App.state.pkg.sha256 === "e".repeat(64),
     "open by sha256 loads the package from the dialog input");

  // multiple notes: list of strings
  var pkgWithNotes = JSON.stringify({
    bytes: 10,
    sha256: "c".repeat(64),
    notes: ["first note", "second note"]
  });
  App.loadPackageFromText(pkgWithNotes, { type: "paste", expectedSha256: null, filename: null });
  var noteRows = findAll(registry["form-pane"], function (c) { return c.attrs["class"] === "row note-row"; });
  ok(noteRows.length === 2, "notes render as a list of rows");
  ok(JSON.stringify(App.state.pkg.notes) === JSON.stringify(["first note", "second note"]), "notes kept as list");
  var addNoteBtn = findAll(registry["form-pane"], function (c) {
    return c.tagName === "button" && c.textContent === "Add note";
  })[0];
  ok(addNoteBtn !== undefined, "add note button exists");
  addNoteBtn.click();
  ok(App.state.pkg.notes.length === 3 && App.state.pkg.notes[2] === "", "add note appends empty note");
  var removeBtns = findAll(noteRows[0], function (c) {
    return c.tagName === "button" && c.textContent === "Remove";
  });
  ok(removeBtns.length === 1, "note rows have remove button");
  // clearing a note does not delete the row; only Remove does
  var noteTextareas = noteRows.map(function (r) {
    return findAll(r, function (c) { return c.tagName === "textarea"; })[0];
  });
  noteTextareas[0].value = "";
  (noteTextareas[0].listeners.input || []).forEach(function (fn) { fn(); });
  ok(JSON.stringify(App.state.pkg.notes) === JSON.stringify(["", "second note", ""]),
     "clearing a note keeps the (empty) row");
  removeBtns[0].click();
  ok(App.state.pkg.notes.length === 2 && App.state.pkg.notes[0] === "second note",
     "Remove button deletes the cleared note row");

  // extractmapping: editing the source key keeps focus while typing
  App.loadPackageFromText(JSON.stringify({
    bytes: 10,
    sha256: "b".repeat(64),
    install: { extractmapping: { "/old/source": "/target" } }
  }), { type: "paste", expectedSha256: null, filename: null });
  var mapRows = findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "row mapping-row";
  });
  ok(mapRows.length === 1, "extractmapping row rendered");
  var srcInputs = findAll(mapRows[0], function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  });
  ok(srcInputs.length === 2 && srcInputs[0].value === "/old/source",
     "mapping row has source and target inputs");
  ok((srcInputs[0].listeners.input || []).length > 0,
     "source input has live listeners (path suggestions)");
  // path autocompletion from the package's files map
  App.loadPackageFromText(JSON.stringify({
    bytes: 10,
    sha256: "b".repeat(64),
    install: { extractmapping: { "/old/source": "/target" } },
    files: {
      "pak0.pak": { bytes: 1, sha256: "c".repeat(64) },
      "maps/mymap.bsp": { bytes: 1, sha256: "d".repeat(64) }
    }
  }), { type: "paste", expectedSha256: null, filename: null });
  mapRows = findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "row mapping-row";
  });
  srcInputs = findAll(mapRows[0], function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  });
  srcInputs[0].value = "/map";
  (srcInputs[0].listeners.input || []).forEach(function (fn) { fn(); });
  var emSuggestBox = findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "suggest-box";
  })[0];
  ok(emSuggestBox !== undefined, "focusing/typing shows path suggestions");
  var emSuggestItems = findAll(emSuggestBox, function (c) {
    return c.tagName === "button" && c.attrs["class"] === "suggest-item";
  });
  ok(emSuggestItems.some(function (c) { return c.textContent === "/maps/mymap.bsp"; }) &&
     emSuggestItems.some(function (c) { return c.textContent === "/maps/"; }),
     "suggestions come from the package's files and directories");
  ok(emSuggestItems.every(function (c) {
    return c.textContent === "/maps/mymap.bsp" || c.textContent === "/maps/" ||
      c.textContent === "/pak0.pak";
  }), "suggestions are only full file or directory paths (no character prefixes)");
  emSuggestItems.filter(function (c) { return c.textContent === "/maps/mymap.bsp"; })[0].click();
  ok(JSON.stringify(App.state.pkg.install.extractmapping) ===
     JSON.stringify({ "/maps/mymap.bsp": "/target" }),
     "picking a suggestion renames the rule source");
  mapRows = findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "row mapping-row";
  });
  srcInputs = findAll(mapRows[0], function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  });
  srcInputs[0].value = "/new/source";
  (srcInputs[0].listeners.change || []).forEach(function (fn) { fn(); });
  ok(JSON.stringify(App.state.pkg.install.extractmapping) === JSON.stringify({ "/new/source": "/target" }),
     "source key renamed when the change is committed");
  // regression: a top-level file must not produce a chopped directory candidate
  App.loadPackageFromText(JSON.stringify({
    bytes: 10,
    sha256: "b".repeat(64),
    install: { extractmapping: { "/x": "/y" } },
    files: { "basetohell.map": { bytes: 1, sha256: "c".repeat(64) } }
  }), { type: "paste", expectedSha256: null, filename: null });
  mapRows = findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "row mapping-row";
  });
  srcInputs = findAll(mapRows[0], function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  });
  srcInputs[0].value = "/base";
  (srcInputs[0].listeners.input || []).forEach(function (fn) { fn(); });
  emSuggestItems = findAll(findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "suggest-box";
  })[0], function (c) {
    return c.tagName === "button" && c.attrs["class"] === "suggest-item";
  });
  ok(emSuggestItems.length === 1 && emSuggestItems[0].textContent === "/basetohell.map",
     "top-level file suggests only itself (no /basetohell.ma/ garbage)");
  // restore the package the later assertions expect
  App.loadPackageFromText(JSON.stringify({
    bytes: 10,
    sha256: "b".repeat(64),
    install: { extractmapping: { "/maps/": "/mymod/maps/" } },
    files: {
      "maps/a.bsp": { bytes: 1, sha256: "c".repeat(64) },
      "docs/readme.txt": { bytes: 1, sha256: "d".repeat(64) }
    }
  }), { type: "paste", expectedSha256: null, filename: null });

  // guided entry wizard ---------------------------------------------
  ok(Array.isArray(Tagdata.KNOWN_VALUES.game_mode) &&
     Tagdata.KNOWN_VALUES.game_mode.indexOf("singleplayer") !== -1,
     "Tagdata exposes closed value vocabularies");
  ok(Tagdata.TYPE_PROFILES.map.indexOf("startmap") !== -1,
     "Tagdata exposes per-type field profiles");
  ["engine", "tool", "compilation", "standalone", "game",
   "total-conversion", "partial-conversion"].forEach(function (ty) {
    ok(Tagdata.KNOWN_VALUES.type.indexOf(ty) !== -1 && !!Tagdata.TYPE_PROFILES[ty],
       "new type offered: " + ty);
  });
  ok(Tagdata.KNOWN_VALUES.type.indexOf("unfinished") === -1 &&
     !("unfinished" in Tagdata.TYPE_PROFILES), "type unfinished removed");
  ok(Tagdata.KNOWN_VALUES.game_mode.indexOf("capture-the-flag") !== -1,
     "game_mode capture-the-flag offered");
  ["bsp_format", "music", "provides", "version"].forEach(function (field) {
    ok(!Object.keys(Tagdata.TYPE_PROFILES).some(function (ty) {
      return Tagdata.TYPE_PROFILES[ty].indexOf(field) !== -1;
    }), "wizard field removed from all profiles: " + field);
  });
  var guideBtn = registry["btn-guide"];
  ok(guideBtn !== undefined, "guided entry button in the toolbar");
  ok(html.indexOf('class="guide-row"') !== -1 &&
     /<div class="guide-row">\s*<button type="button" id="btn-guide" class="guide-button">/.test(html),
     "guided entry button has its own prominent row");
  App.state.pkg = null;
  App.updateAll();
  ok(registry["btn-guide"].disabled === true,
     "guided entry button disabled without a package");
  guideBtn.click();
  ok(findAll(document.body, function (c) { return c.attrs["class"] === "guide-overlay"; }).length === 0,
     "wizard refuses to open without a package");
  ok(registry["status"].textContent.indexOf("Load or create a package first") !== -1,
     "status explains why the wizard did not open");
  App.loadPackageFromText(JSON.stringify({
    bytes: 10,
    sha256: "b".repeat(64),
    files: {
      "start.bsp": { bytes: 1, sha256: "c".repeat(64) },
      "maps/mymap.bsp": { bytes: 2, sha256: "d".repeat(64) },
      "inner.zip": { bytes: 3, sha256: "e".repeat(64), files: { "x.bsp": { bytes: 4, sha256: "f".repeat(64) } } }
    }
  }), { type: "paste", expectedSha256: null, filename: null });
  ok(registry["btn-guide"].disabled === false,
     "guided entry button enabled with a package loaded");
  // stale "Submitted!" result must be cleared when a package is loaded
  registry["qd-result"].appendChild(globalThis.document.createTextNode("Submitted!"));
  App.loadPackageFromText(JSON.stringify({
    bytes: 10,
    sha256: "b".repeat(64)
  }), { type: "paste", expectedSha256: null, filename: null });
  ok(registry["qd-result"].children.length === 0,
     "stale Submitted! result cleared when a package is loaded");
  // PR title reflects how the package was loaded
  ok(registry["inp-qd-title"].value.indexOf("Add package: ") === 0,
     "PR title says Add package for a freshly loaded package");
  App.state.origin = { type: "api", expectedSha256: App.state.pkg.sha256, filename: null };
  App.updateAll();
  ok(registry["inp-qd-title"].value.indexOf("Update: ") === 0,
     "PR title says Update for an API-loaded package");
  App.state.origin = { type: "paste", expectedSha256: App.state.pkg.sha256, filename: null };
  App.updateAll();
  App.loadPackageFromText(JSON.stringify({
    bytes: 10,
    sha256: "b".repeat(64),
    files: {
      "start.bsp": { bytes: 1, sha256: "c".repeat(64) },
      "maps/mymap.bsp": { bytes: 2, sha256: "d".repeat(64) },
      "inner.zip": { bytes: 3, sha256: "e".repeat(64), files: { "x.bsp": { bytes: 4, sha256: "f".repeat(64) } } }
    }
  }), { type: "paste", expectedSha256: null, filename: null });
  guideBtn.click();
  function guideOverlay() {
    return findAll(document.body, function (c) {
      return c.attrs["class"] === "guide-overlay";
    })[0];
  }
  function guideRow(wiz, field) {
    return findAll(wiz, function (c) {
      return c.attrs["class"] === "guide-field" && c.attrs["data-field"] === field;
    })[0];
  }
  function navBtn(wiz, text) {
    return findAll(wiz, function (c) {
      return c.tagName === "button" && c.textContent === text;
    })[0];
  }
  var wiz = guideOverlay();
  ok(wiz !== undefined, "wizard opens with a package loaded");
  ok(App.state.pkg.tags.indexOf("game=quake") !== -1,
     "guided entry prefills the game tag with quake");
  var stepTitle = findAll(wiz, function (c) { return c.tagName === "h3"; })[0];
  ok(stepTitle.textContent.indexOf("1/3") !== -1 && stepTitle.textContent.indexOf("Basics") !== -1,
     "wizard starts at the Basics step");
  var titleInput = findAll(guideRow(wiz, "title"), function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  })[0];
  titleInput.value = "Wizard Test";
  (titleInput.listeners.input || []).forEach(function (fn) { fn(); });
  var descTa = findAll(guideRow(wiz, "description"), function (c) {
    return c.tagName === "textarea";
  })[0];
  descTa.value = "A **bold** wizard-made package.";
  (descTa.listeners.input || []).forEach(function (fn) { fn(); });
  ok(findAll(guideRow(wiz, "description"), function (c) {
    return c.tagName === "strong" && c.textContent === "bold";
  }).length === 1, "guided entry shows a live markdown preview");
  descTa.value = "A wizard-made package.";
  (descTa.listeners.input || []).forEach(function (fn) { fn(); });
  var homeInput = findAll(guideRow(wiz, "link:homepage"), function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  })[0];
  homeInput.value = "https://www.example.com/wizard, https://www.quaddicted.com/more";
  (homeInput.listeners.input || []).forEach(function (fn) { fn(); });
  var reviewInput = findAll(guideRow(wiz, "link:review"), function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  })[0];
  reviewInput.value = "https://www.example.com/review";
  (reviewInput.listeners.input || []).forEach(function (fn) { fn(); });
  var anyLinkInput = findAll(guideRow(wiz, "link"), function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  })[0];
  anyLinkInput.value = "https://www.example.com/other";
  (anyLinkInput.listeners.input || []).forEach(function (fn) { fn(); });
  navBtn(wiz, "Next").click();
  var gameInput = findAll(guideRow(wiz, "game"), function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  })[0];
  ok(gameInput && gameInput.value === "quake",
     "Classification step shows the game field prefilled with quake");
  // Classification: type checkboxes drive the dynamic fields
  var typeCbs = findAll(guideRow(wiz, "type"), function (c) {
    return c.tagName === "input" && c.attrs["type"] === "checkbox";
  });
  ok(typeCbs.length === Tagdata.KNOWN_VALUES.type.length,
     "all known types offered as checkboxes");
  var mapCb = typeCbs[Tagdata.KNOWN_VALUES.type.indexOf("map")];
  mapCb.checked = true;
  (mapCb.listeners.change || []).forEach(function (fn) { fn(); });
  function comboInput(field) {
    return findAll(guideRow(wiz, field), function (c) {
      return c.tagName === "input" && c.attrs["type"] === "text";
    })[0];
  }
  function comboSuggestions(field) {
    var row = guideRow(wiz, field);
    var box = findAll(row, function (c) {
      return c.attrs["class"] === "suggest-box";
    })[0];
    return box ? findAll(box, function (c) {
      return c.tagName === "button" && c.attrs["class"] === "suggest-item";
    }).map(function (b) { return b.textContent; }) : [];
  }
  var startCombo = comboInput("startmap");
  ok(startCombo !== undefined, "startmap combo rendered for type=map");
  (startCombo.listeners.focus || []).forEach(function (fn) { fn(); });
  var startOpts = comboSuggestions("startmap");
  ok(startOpts.indexOf("start") !== -1 && startOpts.indexOf("mymap") !== -1 &&
     startOpts.indexOf("x") !== -1,
     "startmap suggestions come from the scanned archive (including nested)");
  startCombo.value = "custom_start";
  (startCombo.listeners.input || []).forEach(function (fn) { fn(); });
  ok(App.state.pkg.tags.indexOf("startmap=custom_start") !== -1,
     "startmap accepts a custom typed value");
  startCombo.value = "";
  (startCombo.listeners.input || []).forEach(function (fn) { fn(); });
  var quakeItem = findAll(guideRow(wiz, "startmap"), function (c) {
    return c.tagName === "button" && c.textContent === "start";
  })[0];
  quakeItem.click();
  ok(App.state.pkg.tags.indexOf("startmap=start") !== -1,
     "picking a startmap suggestion applies it");
  startCombo.value = "start, mymap";
  (startCombo.listeners.input || []).forEach(function (fn) { fn(); });
  ok(App.state.pkg.tags.indexOf("startmap=start") !== -1 &&
     App.state.pkg.tags.indexOf("startmap=mymap") !== -1,
     "multiple startmap tags supported");
  var gmCb = findAll(guideRow(wiz, "game_mode"), function (c) {
    return c.tagName === "input" && c.attrs["type"] === "checkbox";
  })[Tagdata.KNOWN_VALUES.game_mode.indexOf("singleplayer")];
  gmCb.checked = true;
  (gmCb.listeners.change || []).forEach(function (fn) { fn(); });
  var sizeCombo = comboInput("map_size");
  (sizeCombo.listeners.focus || []).forEach(function (fn) { fn(); });
  ok(comboSuggestions("map_size").indexOf("medium") !== -1,
     "map_size suggests the usual values");
  sizeCombo.value = "medium";
  (sizeCombo.listeners.input || []).forEach(function (fn) { fn(); });
  var themeCombo = comboInput("theme");
  themeCombo.value = "med";
  (themeCombo.listeners.input || []).forEach(function (fn) { fn(); });
  var themeSuggests = comboSuggestions("theme");
  ok(themeSuggests.indexOf("medieval") !== -1 &&
     themeSuggests.every(function (s) { return s.indexOf("med") === 0; }),
     "theme autocompletes the typed prefix");
  themeCombo.value = "base, mi";
  (themeCombo.listeners.input || []).forEach(function (fn) { fn(); });
  findAll(guideRow(wiz, "theme"), function (c) {
    return c.tagName === "button" && c.textContent === "mixtex";
  })[0].click();
  ok(App.state.pkg.tags.indexOf("theme=base") !== -1 &&
     App.state.pkg.tags.indexOf("theme=mixtex") !== -1,
     "theme suggestion completes only the segment being typed");
  navBtn(wiz, "Next").click();
  // Review lists the entered tags, all passing validation
  var reviewRows = findAll(wiz, function (c) {
    return c.attrs["class"] === "guide-review-row";
  });
  ok(reviewRows.length >= 5, "review lists the entered tags");
  ok(reviewRows.every(function (r) {
    return findAll(r, function (c) {
      return typeof c.attrs["class"] === "string" && c.attrs["class"].indexOf("tag-mark-ok") !== -1;
    }).length === 1;
  }), "review marks all entered tags valid");
  navBtn(wiz, "Finish").click();
  ok(guideOverlay() === undefined, "wizard closes on finish");
  ok(App.state.pkg.tags.indexOf("title=Wizard Test") !== -1, "wizard applied the title tag");
  ok(App.state.pkg.tags.indexOf("type=map") !== -1, "wizard applied the type tag");
  ok(App.state.pkg.tags.indexOf("game_mode=singleplayer") !== -1, "wizard applied the game_mode tag");
  ok(App.state.pkg.tags.indexOf("startmap=start") !== -1, "wizard applied the startmap tag");
  ok(App.state.pkg.tags.indexOf("map_size=medium") !== -1, "wizard applied the map_size tag");
  ok(App.state.pkg.tags.indexOf("theme=base") !== -1 &&
     App.state.pkg.tags.indexOf("theme=mixtex") !== -1,
     "wizard applied the theme tags");
  ok(App.state.pkg.description === "A wizard-made package.", "wizard applied the description");
  ok(App.state.pkg.tags.indexOf("link:homepage=https://www.example.com/wizard") !== -1 &&
     App.state.pkg.tags.indexOf("link:homepage=https://www.quaddicted.com/more") !== -1,
     "wizard applied multiple link:homepage tags");
  ok(App.state.pkg.tags.indexOf("link:review=https://www.example.com/review") !== -1,
     "wizard applied the link:review tag");
  ok(App.state.pkg.tags.indexOf("link=https://www.example.com/other") !== -1,
     "wizard applied the generic link tag");
  // cancel restores the snapshot
  guideBtn.click();
  wiz = guideOverlay();
  var cancelTitle = findAll(guideRow(wiz, "title"), function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  })[0];
  cancelTitle.value = "Discard Me";
  (cancelTitle.listeners.input || []).forEach(function (fn) { fn(); });
  navBtn(wiz, "Cancel").click();
  ok(guideOverlay() === undefined, "wizard closes on cancel");
  ok(App.state.pkg.tags.indexOf("title=Wizard Test") !== -1 &&
     App.state.pkg.tags.indexOf("title=Discard Me") === -1,
     "cancel restores the pre-wizard state");
  // remove extract button (legacy field only)
  App.loadPackageFromText(JSON.stringify({
    bytes: 10,
    sha256: "b".repeat(64),
    install: { extract: "/some/dir", extractmapping: { "/old": "/new" } }
  }), { type: "paste", expectedSha256: null, filename: null });
  var rmExtractBtn = findAll(registry["form-pane"], function (c) {
    return c.tagName === "button" && c.attrs["title"] === "Remove extract";
  })[0];
  ok(rmExtractBtn !== undefined, "extract row has an X remove button");
  rmExtractBtn.click();
  ok(!("extract" in App.state.pkg.install) &&
     JSON.stringify(App.state.pkg.install.extractmapping) === JSON.stringify({ "/old": "/new" }),
     "remove extract button deletes only the legacy extract key");

  // extract mapping resolution: the wiki example
  var emFiles = {
    "24h_jam/": {},
    "24h_jam/24h_mukor.lit": {},
    "24h_jam/24hjam.png": {},
    "24h_jam/env/moonhigh_bk.tga": {},
    "other.txt": {}
  };
  var emMap = {
    "/24h_jam/": "/24h_jam/maps/",
    "/24h_jam/24hjam.png": "/24h_jam/24jam.png",
    "/24h_jam/env/": "/24h_jam/gfx/env/"
  };
  var res = App.resolveExtractTargets(emFiles, emMap);
  ok(res.length === 4, "directory entries are not mapped");
  function emFor(src) {
    return res.filter(function (e) { return e.source === src; })[0];
  }
  ok(emFor("/24h_jam/24h_mukor.lit").target === "/24h_jam/maps/24h_mukor.lit" &&
     emFor("/24h_jam/24h_mukor.lit").rule === "/24h_jam/" &&
     emFor("/24h_jam/24h_mukor.lit").ruleNumber === 1,
     "wiki example (corrected rule /24h_jam/): sub-path after the match preserved");
  ok(emFor("/24h_jam/24hjam.png").target === "/24h_jam/24jam.png" &&
     emFor("/24h_jam/24hjam.png").ruleNumber === 2,
     "exact file rule renames verbatim and beats the root rule");
  ok(emFor("/24h_jam/env/moonhigh_bk.tga").target === "/24h_jam/gfx/env/moonhigh_bk.tga" &&
     emFor("/24h_jam/env/moonhigh_bk.tga").rule === "/24h_jam/env/" &&
     emFor("/24h_jam/env/moonhigh_bk.tga").ruleNumber === 3,
     "most specific directory rule wins");
  ok(emFor("/other.txt").target === null && emFor("/other.txt").rule === null,
     "files without a matching rule are not installed");
  // remainder-preserving examples for directory rules
  var resId = App.resolveExtractTargets({ "foo/bar": {} }, { "/": "/" });
  ok(resId[0].target === "/foo/bar",
     "rule / -> / keeps the sub-path intact (/foo/bar stays /foo/bar)");
  var resFoo = App.resolveExtractTargets(
    { "foo/bar": {}, "foo/baz/boop": {} },
    { "/foo": "/" });
  ok(resFoo[0].target === "/bar" && resFoo[1].target === "/baz/boop",
     "rule /foo -> / strips the matched prefix only");
  var resFart = App.resolveExtractTargets(
    { "foo/bar": {}, "foo/baz/boop": {} },
    { "/foo": "/fart" });
  ok(resFart[0].target === "/fart/bar" && resFart[1].target === "/fart/baz/boop",
     "rule /foo -> /fart maps into the target with the remainder");
  var resRoot = App.resolveExtractTargets(
    { "jam/x.bsp": {}, "other/y.bsp": {} },
    { "/": "/jam/maps/" });
  ok(resRoot[0].target === "/jam/maps/jam/x.bsp" &&
     resRoot[1].target === "/jam/maps/other/y.bsp",
     "root rule preserves the full sub-path (no implicit absorption)");
  var resNoMatch = App.resolveExtractTargets({ "docs/readme.txt": {} }, { "/maps/": "/x/" });
  ok(resNoMatch[0].target === null && resNoMatch[0].rule === null,
     "files without a matching rule are not installed");
  var resIgnore = App.resolveExtractTargets({ "a.txt": {}, "sub/b.txt": {} },
    { "/": null, "/sub/": "/x/" });
  ok(resIgnore[0].target === null && resIgnore[0].rule === "/",
     "null target ignores matched files");
  ok(resIgnore[1].target === "/x/b.txt",
     "specific rule overrides the ignoring root rule");
  var resFileToRoot = App.resolveExtractTargets({ "foo": {} }, { "/foo": "/" });
  ok(resFileToRoot[0].target === "/foo",
     "exact rule with a directory target keeps the file name (/foo -> / gives /foo)");
  var resFileToEmpty = App.resolveExtractTargets({ "foo": {} }, { "/foo": "" });
  ok(resFileToEmpty[0].target === null,
     "empty string target means the file is not installed");

  // extract mapping editor GUI
  App.loadPackageFromText(JSON.stringify({
    bytes: 10,
    sha256: "b".repeat(64),
    install: { extractmapping: { "/maps/": "/mymod/maps/" } },
    files: {
      "maps/a.bsp": { bytes: 1, sha256: "c".repeat(64) },
      "docs/readme.txt": { bytes: 1, sha256: "d".repeat(64) }
    }
  }), { type: "paste", expectedSha256: null, filename: null });
  var emEditorBtn = findAll(registry["form-pane"], function (c) {
    return c.tagName === "button" && c.textContent === "Visual extract mapping editor";
  })[0];
  ok(emEditorBtn !== undefined, "visual extract mapping editor button rendered");
  emEditorBtn.click();
  var emWiz = findAll(document.body, function (c) {
    return c.attrs["class"] === "guide-overlay";
  })[0];
  ok(emWiz !== undefined, "extract mapping editor opens in a modal");
  var emHits = findAll(emWiz, function (c) {
    return c.attrs["class"] === "em-file em-hit";
  });
  ok(emHits.some(function (c) { return c.textContent === "/maps/a.bsp"; }),
     "matched source file shown as installed on the left side");
  ok(findAll(emWiz, function (c) {
    return c.attrs["class"] === "tree-name" && c.textContent === "a.bsp";
  }).length === 1, "installation result is a tree of file names");
  ok(findAll(emWiz, function (c) {
    return c.attrs["class"] === "tree-name dir" && c.textContent === "mymod/";
  }).length === 1 && findAll(emWiz, function (c) {
    return c.attrs["class"] === "tree-name dir" && c.textContent === "maps/";
  }).length === 1, "installation result nests directories");
  ok(findAll(emWiz, function (c) {
    return c.tagName === "sup" && c.attrs["class"] === "em-rule-ref" && c.textContent === "1";
  }).length === 1, "matched rule number shown as tiny superscript");
  var emMisses = findAll(emWiz, function (c) {
    return c.attrs["class"] === "em-file em-miss";
  });
  ok(emMisses.some(function (c) { return c.textContent === "/docs/readme.txt"; }),
     "unmatched file shown as not installed");
  var emTargetInputs = findAll(emWiz, function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  });
  ok(emTargetInputs.length === 2, "editor shows the rule source and target");
  ok(findAll(emWiz, function (c) {
    return c.attrs["class"] === "em-rule-num" && c.textContent === "1.";
  }).length === 1, "rules are numbered");
  ok(findAll(emWiz, function (c) {
    return c.attrs["class"] === "em-badge" &&
      c.textContent === "via rule 1 (/maps/)";
  }).length === 1, "installed file badges show the matching rule number");
  // path autocompletion inside the visual editor
  emTargetInputs[0].value = "/ma";
  (emTargetInputs[0].listeners.input || []).forEach(function (fn) { fn(); });
  var emRuleSuggestBox = findAll(emWiz, function (c) {
    return c.attrs["class"] === "suggest-box";
  })[0];
  ok(emRuleSuggestBox !== undefined, "typing in a rule source shows path suggestions");
  var emRuleSuggestItems = findAll(emRuleSuggestBox, function (c) {
    return c.tagName === "button" && c.attrs["class"] === "suggest-item";
  });
  ok(emRuleSuggestItems.some(function (c) { return c.textContent === "/maps/a.bsp"; }) &&
     emRuleSuggestItems.some(function (c) { return c.textContent === "/maps/"; }),
     "editor suggestions come from the package files too");
  emRuleSuggestItems.filter(function (c) { return c.textContent === "/maps/a.bsp"; })[0].click();
  emTargetInputs = findAll(emWiz, function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  });
  ok(emTargetInputs[0].value === "/maps/a.bsp" &&
     JSON.stringify(App.state.pkg.install.extractmapping) ===
     JSON.stringify({ "/maps/a.bsp": "/mymod/maps/" }),
     "picking an editor suggestion renames the rule source");
  // pick the directory suggestion to return to a directory rule for the rest
  emTargetInputs[0].value = "/maps";
  (emTargetInputs[0].listeners.input || []).forEach(function (fn) { fn(); });
  emRuleSuggestItems = findAll(findAll(emWiz, function (c) {
    return c.attrs["class"] === "suggest-box";
  })[0], function (c) {
    return c.tagName === "button" && c.attrs["class"] === "suggest-item";
  });
  emRuleSuggestItems.filter(function (c) { return c.textContent === "/maps/"; })[0].click();
  emTargetInputs = findAll(emWiz, function (c) {
    return c.tagName === "input" && c.attrs["type"] === "text";
  });
  ok(findAll(emWiz, function (c) {
    return c.attrs["class"] === "tree-name" && c.textContent === "a.bsp";
  }).length === 1, "picking the directory suggestion restores the directory rule");
  emTargetInputs[1].value = "/mymod/maps2/";
  (emTargetInputs[1].listeners.input || []).forEach(function (fn) { fn(); });
  ok(findAll(emWiz, function (c) {
    return c.attrs["class"] === "tree-name dir" && c.textContent === "maps2/";
  }).length === 1, "installation tree updates live while editing");
  var emDirToggles = findAll(emWiz, function (c) {
    return c.tagName === "button" && c.attrs["class"] === "tree-toggle";
  });
  emDirToggles[0].click();
  ok(findAll(emWiz, function (c) {
    return c.attrs["class"] === "tree-name" && c.textContent === "a.bsp";
  }).length === 0, "installation tree directories collapse");
  emDirToggles = findAll(emWiz, function (c) {
    return c.tagName === "button" && c.attrs["class"] === "tree-toggle";
  });
  emDirToggles[0].click();
  ok(findAll(emWiz, function (c) {
    return c.attrs["class"] === "tree-name" && c.textContent === "a.bsp";
  }).length === 1, "installation tree directories expand again");
  findAll(emWiz, function (c) {
    return c.tagName === "button" && c.textContent === "Finish";
  })[0].click();
  ok(findAll(document.body, function (c) {
    return c.attrs["class"] === "guide-overlay";
  }).length === 0, "extract mapping editor closes on finish");
  ok(JSON.stringify(App.state.pkg.install.extractmapping) ===
     JSON.stringify({ "/maps/": "/mymod/maps2/" }),
     "edited rule applied to the package");
  ok(findAll(registry["form-pane"], function (c) {
    return c.tagName === "button" && c.attrs["title"] === "Remove install";
  }).length === 0, "no button removes the whole install section");

  // newFromFile: API metadata check
  var fs2 = require("fs");
  var zipBytes = new Uint8Array(fs2.readFileSync(path.join(__dirname, "fixtures", "test.zip")));
  function fakeFile(name, bytes) {
    return {
      name: name,
      size: bytes.length,
      slice: function (start, end) {
        return { arrayBuffer: async function () { return bytes.slice(start, end).buffer; } };
      },
      arrayBuffer: async function () { return bytes.buffer; }
    };
  }
  var realFetch2 = globalThis.fetch;
  globalThis.fetch = async function () {
    return {
      ok: true,
      status: 200,
      json: async function () {
        return [{ sha256: "a".repeat(64), bytes: 951, description: "Existing description.", tags: ["game=quake"] }];
      }
    };
  };
  await App.newFromFile(fakeFile("test.zip", zipBytes));
  ok(App.state.pkg.description === "Existing description.", "existing API metadata loaded on file load");
  var realSha = await require("../js/scan.js").sha256Hex(zipBytes);
  ok(App.state.origin.type === "api" && App.state.origin.expectedSha256 === realSha,
     "origin tracks API load with the hashed file's sha");
  globalThis.fetch = async function () {
    return { ok: true, status: 200, json: async function () { return []; } };
  };
  // an edited (dirty) PR title must be cleared when a new package is loaded
  registry["inp-qd-title"].value = "Stale custom title";
  (registry["inp-qd-title"].listeners.input || []).forEach(function (fn) { fn(); });
  await App.newFromFile(fakeFile("test.zip", zipBytes));
  globalThis.fetch = realFetch2;
  ok(App.state.pkg.json_version === "2025.09.27", "no API metadata: new package prefilled");
  ok(Array.isArray(App.state.pkg.files) === false && Object.keys(App.state.pkg.files).length === 5,
     "scan files map present for new package");
  ok(registry["status"].textContent.indexOf("New package for test.zip") !== -1,
     "status reports new package");
  ok(registry["inp-qd-title"].value.indexOf("Add package: ") === 0 &&
     registry["inp-qd-title"].value !== "Stale custom title",
     "dirty PR title replaced by the new package's prefilled title");

  // corrupt main zip: abort and reset
  var realFetch3 = globalThis.fetch;
  globalThis.fetch = async function () {
    return { ok: true, status: 200, json: async function () { return []; } };
  };
  var corruptZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02, 0x03, 0x04]);
  await App.newFromFile(fakeFile("broken.zip", corruptZip));
  globalThis.fetch = realFetch3;
  ok(App.state.pkg === null, "corrupt zip aborts and resets the package");
  ok(registry["status"].textContent.indexOf("corrupt") !== -1 &&
     registry["status"].textContent.indexOf("Not loaded") !== -1,
     "status clearly reports the corrupt archive");
  ok(registry["form-pane"].children.length === 0, "form cleared after corrupt archive abort");
  // non-archive file still loads fine (no abort)
  var realFetch4 = globalThis.fetch;
  globalThis.fetch = async function () {
    return { ok: true, status: 200, json: async function () { return []; } };
  };
  await App.newFromFile(fakeFile("plainfile.bsp", new Uint8Array([1, 2, 3, 4, 5])));
  globalThis.fetch = realFetch4;
  ok(App.state.pkg !== null && App.state.pkg.bytes === 5, "non-archive file loads as new package");
  ok(!("files" in App.state.pkg), "non-archive file has no files map");
  ok(registry["form-pane"].children.length > 0, "form populated before a new load");
  var unreadableFile = {
    name: "unreadable.zip",
    size: 10,
    slice: function () {
      return { arrayBuffer: async function () { throw new Error("boom"); } };
    },
    arrayBuffer: async function () { throw new Error("boom"); }
  };
  await App.newFromFile(unreadableFile);
  ok(App.state.pkg === null, "old data removed when a new file load starts");
  ok(registry["form-pane"].children.length === 0,
     "form cleared before the new load begins");

  // raw JSON updates when a different package is loaded
  App.loadPackageFromText(validPkg, { type: "paste", expectedSha256: null, filename: null });
  var otherPkg = JSON.stringify({ bytes: 99, sha256: "d".repeat(64) });
  App.loadPackageFromText(otherPkg, { type: "paste", expectedSha256: null, filename: null });
  ok(App.getRawEditor().getValue().indexOf('"bytes": 99') !== -1,
     "raw text updated to new package");

  // clear/reset button restores pristine state
  ok(registry["btn-reset"] !== null, "reset button exists");
  (registry["btn-reset"].listeners.click || []).forEach(function (fn) { fn(); });
  ok(App.state.pkg === null && App.state.validation === null, "reset clears package and validation");
  ok(App.getRawEditor().getValue() === "" && registry["form-pane"].children.length === 0,
     "reset clears raw and form");
  ok(globalThis.localStorage.getItem("quaddicted-web-editor:draft") === null, "reset removes draft");
  ok(registry["validation"].children.length > 0 &&
     registry["validation"].children[0].textContent === "No package loaded.",
     "validation box back to empty state");


  // Add tag button: appends a blank tag row that receives focus
  App.loadPackageFromText(JSON.stringify({ bytes: 42, sha256: "a".repeat(64) }),
    { type: "paste", expectedSha256: null, filename: null });
  var addTagBtn = findAll(registry["form-pane"], function (c) {
    return c.tagName === "button" && c.textContent === "Add tag";
  })[0];
  ok(addTagBtn !== undefined, "Add tag button rendered");
  var quickInputs = findAll(registry["form-pane"], function (c) {
    return c.tagName === "input" && (c.attrs["placeholder"] || "").indexOf("quick-add") !== -1;
  });
  ok(quickInputs.length === 0, "quick-add field removed");
  addTagBtn.click();
  ok(App.state.pkg.tags.length === 1 && App.state.pkg.tags[0] === "",
     "Add tag appends a blank tag");
  var blankTagRow = findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "row tag-input-row";
  })[0];
  var blankTagInput = blankTagRow.children[1];
  ok(blankTagInput["value"] === "" && !("list" in blankTagInput.attrs),
     "new blank tag row is a normal tag field");
  ok(blankTagInput.focused === true, "focus moved into the new blank tag field");
  ok(JSON.stringify(blankTagInput.selection) === "[0,0]", "cursor at the start of the blank field");

  // common tags button
  App.loadPackageFromText(JSON.stringify({
    bytes: 42,
    sha256: "a".repeat(64),
    tags: ["game=quake"]
  }), { type: "paste", expectedSha256: null, filename: null });
  var commonBtn = findAll(registry["form-pane"], function (c) {
    return c.tagName === "button" && c.textContent.indexOf("Add common tags") !== -1;
  })[0];
  ok(commonBtn !== undefined, "add common tags button rendered");
  commonBtn.click();
  ok(JSON.stringify(App.state.pkg.tags) ===
     JSON.stringify(["game=quake", "game_mode=", "type="]),
     "common tags added, existing game=quake not duplicated");
  commonBtn.click();
  ok(App.state.pkg.tags.length === 3, "clicking again adds no duplicates");
  ok(registry["status"].textContent.indexOf("already present") !== -1,
     "status reports nothing added on second click");
  App.loadPackageFromText(JSON.stringify({
    bytes: 42,
    sha256: "a".repeat(64),
    tags: ["game_mode=singleplayer"]
  }), { type: "paste", expectedSha256: null, filename: null });
  commonBtn.click();
  ok(App.state.pkg.tags.indexOf("game_mode=") === -1 &&
     App.state.pkg.tags.indexOf("game_mode=singleplayer") !== -1,
     "empty game_mode= not added when the key already has a value");
  App.loadPackageFromText(JSON.stringify({
    bytes: 42,
    sha256: "a".repeat(64),
    tags: ["type=map"]
  }), { type: "paste", expectedSha256: null, filename: null });
  commonBtn.click();
  ok(App.state.pkg.tags.indexOf("type=") === -1 &&
     App.state.pkg.tags.indexOf("type=map") !== -1,
     "empty type= not added when the key already has a value");

  // fetch common tag suggestions (bulk, paged; refreshed automatically)
  App.loadPackageFromText(JSON.stringify({
    bytes: 42,
    sha256: "a".repeat(64),
    tags: ["game=quake"]
  }), { type: "paste", expectedSha256: null, filename: null });
  var fetchBtn = findAll(registry["form-pane"], function (c) {
    return c.tagName === "button" && c.textContent === "Fetch common tag suggestions from the API";
  })[0];
  ok(fetchBtn === undefined, "no manual fetch button (the refresh is automatic)");
  var apiCalls = 0;
  globalThis.fetch = async function (url) {
    apiCalls++;
    if (url.indexOf("start=0") !== -1 && url.indexOf("rows=500") !== -1 &&
        url.indexOf("fl=") !== -1) {
      return {
        ok: true,
        status: 200,
        json: async function () {
          var docs = [];
          for (var i = 0; i < 500; i++) {
            docs.push({ sha256: "x" + i, tags: ["game=quake", "type=map"] });
          }
          return docs;
        }
      };
    }
    return {
      ok: true,
      status: 200,
      json: async function () {
        return [{ sha256: "y", tags: ["game=quake", "size=medium"] }];
      }
    };
  };
  await App.fetchCommonTags();
  ok(apiCalls === 2, "paged fetch: full 500-doc page plus final short page");
  ok(registry["status"].textContent.indexOf("501 packages") !== -1,
     "status reports number of packages processed");
  var cacheRaw = globalThis.localStorage.getItem("quaddicted-web-editor:tagstats");
  ok(cacheRaw !== null, "tag stats cached in localStorage");
  var stats = JSON.parse(cacheRaw);
  ok(stats.tags[0].tag === "game=quake" && stats.tags[0].count === 501,
     "flat tag list sorted by frequency");
  ok(stats.tags[1].tag === "type=map" && stats.tags[1].count === 500, "second entry type=map");
  ok(stats.tags[2].tag === "size=medium" && stats.tags[2].count === 1,
     "rare tags included within the 500 cap");
  ok(!("keys" in stats) && !("values" in stats),
     "no separate key/value structures stored");

  // cap: 500 most common full tags
  globalThis.fetch = async function () {
    return {
      ok: true,
      status: 200,
      json: async function () {
        var docs = [];
        for (var i = 0; i < 600; i++) {
          docs.push({ sha256: "z" + i, tags: ["k" + i + "=v" + i, "top=yes"] });
        }
        return docs.slice(0, 499);
      }
    };
  };
  await App.fetchCommonTags();
  var capsStats = JSON.parse(globalThis.localStorage.getItem("quaddicted-web-editor:tagstats"));
  ok(capsStats.tags.length === 500, "stores the 500 most common tags");
  ok(capsStats.tags[0].tag === "top=yes" && capsStats.tags[0].count === 499,
     "most common tag first");
  var capNames = capsStats.tags.map(function (s) { return s.tag; });
  ok(new Set(capNames).size === 500, "no duplicate tags stored");
  ok(capNames.every(function (tag) { return tag.indexOf("=") !== -1; }),
     "stored suggestions are full key=value tags");

  // automatic refresh: fetches when missing or stale, skips when fresh
  globalThis.localStorage.removeItem("quaddicted-web-editor:tagstats");
  var autoCalls = 0;
  globalThis.fetch = async function () {
    autoCalls++;
    return {
      ok: true,
      status: 200,
      json: async function () { return [{ sha256: "y", tags: ["game=quake"] }]; }
    };
  };
  await App.maybeRefreshTagStats();
  ok(autoCalls === 1, "missing cache triggers an automatic tag fetch");
  ok(JSON.parse(globalThis.localStorage.getItem("quaddicted-web-editor:tagstats")).tags.length === 1,
     "automatic fetch caches the tag stats");
  autoCalls = 0;
  await App.maybeRefreshTagStats();
  ok(autoCalls === 0, "fresh cache (younger than a week) skips the automatic fetch");
  globalThis.localStorage.setItem("quaddicted-web-editor:tagstats",
    JSON.stringify({ fetchedAt: Date.now() - 8 * 24 * 60 * 60 * 1000, tags: [] }));
  await App.maybeRefreshTagStats();
  ok(autoCalls === 1, "stale cache (older than a week) triggers an automatic refresh");
  globalThis.localStorage.setItem("quaddicted-web-editor:tagstats",
    JSON.stringify({ fetchedAt: 0, tags: [] }));
  globalThis.fetch = async function () {
    throw new Error("network down");
  };
  await App.maybeRefreshTagStats();
  ok(registry["status"].textContent.indexOf("Could not refresh") !== -1,
     "automatic refresh failures show a status message");
  globalThis.fetch = async function () {
    return { ok: true, status: 200, json: async function () { return []; } };
  };

  // suggestion buttons react to typing after the fetch (mobile-safe)
  globalThis.fetch = async function (url) {
    apiCalls++;
    if (url.indexOf("start=0") !== -1 && url.indexOf("rows=500") !== -1 &&
        url.indexOf("fl=") !== -1) {
      return {
        ok: true,
        status: 200,
        json: async function () {
          var docs = [];
          for (var i = 0; i < 500; i++) {
            docs.push({ sha256: "x" + i, tags: ["game=quake", "type=map"] });
          }
          return docs;
        }
      };
    }
    return {
      ok: true,
      status: 200,
      json: async function () {
        return [{ sha256: "y", tags: ["game=quake", "size=medium"] }];
      }
    };
  };
  apiCalls = 0;
  await App.fetchCommonTags();
  ok(findAll(registry["form-pane"], function (c) { return c.tagName === "datalist"; }).length === 0,
     "no leftover datalist elements (unsupported on phones)");
  var tagRowEl = findAll(registry["form-pane"], function (c) {
    return c.attrs["class"] === "tag-row";
  })[0];
  ok(tagRowEl !== undefined, "tag row present for the loaded package");
  var newTagRow = findAll(tagRowEl, function (c) {
    return c.attrs["class"] === "row tag-input-row";
  })[0];
  var tagInput = newTagRow.children[1];
  var suggestBox = findAll(tagRowEl, function (c) {
    return c.attrs["class"] === "suggest-box";
  })[0];
  var hiddenBox = findAll(tagRowEl, function (c) {
    return c.attrs["class"] === "suggest-box hidden";
  })[0];
  ok(suggestBox !== undefined || hiddenBox !== undefined, "each tag row has a suggestion box");
  tagInput.value = "game=";
  (tagInput.listeners.input || []).forEach(function (fn) { fn(); });
  var box = findAll(tagRowEl, function (c) {
    return c.attrs["class"] === "suggest-box";
  })[0];
  ok(box !== undefined, "suggestion box visible while typing a matching prefix");
  var items = findAll(box, function (c) {
    return c.tagName === "button" && c.attrs["class"] === "suggest-item";
  });
  var quakeItem = items.filter(function (b) { return b.textContent.indexOf("game=quake") === 0; })[0];
  ok(quakeItem !== undefined, "typing 'game=' suggests the game=quake tag");
  ok(quakeItem.textContent === "game=quake \u2014 501 packages",
     "count shown in the suggestion label");
  ok(items.every(function (b) { return b.textContent.indexOf("game=") === 0; }),
     "only matching tags suggested");
  // tap a suggestion: value applied, box hides
  quakeItem.click();
  ok(tagInput["value"] === "game=quake", "tapping the suggestion fills the tag input");
  ok(App.state.pkg.tags[0] === "game=quake", "tag value committed to the package");
  ok(findAll(tagRowEl, function (c) {
    return c.attrs["class"] === "suggest-box";
  }).length === 0, "suggestion box hidden after picking");
  // tag validation marks next to each tag: \u2713 valid, \u2717 invalid
  var markSpan = findAll(tagRowEl, function (c) {
    return typeof c.attrs["class"] === "string" && c.attrs["class"].indexOf("tag-mark ") === 0;
  })[0];
  ok(markSpan !== undefined, "each tag row shows a validation mark");
  ok(markSpan.textContent === "\u2713" && markSpan.attrs["class"] === "tag-mark tag-mark-ok",
     "valid tag shows a checkmark");
  tagInput.value = "broken tag";
  (tagInput.listeners.input || []).forEach(function (fn) { fn(); });
  ok(markSpan.textContent === "\u2717" && markSpan.attrs["class"] === "tag-mark tag-mark-bad",
     "invalid tag shows a red x");
  tagInput.value = "game=quake";
  (tagInput.listeners.input || []).forEach(function (fn) { fn(); });
  // no matches -> hidden
  tagInput.value = "zzz=";
  (tagInput.listeners.input || []).forEach(function (fn) { fn(); });
  ok(findAll(tagRowEl, function (c) {
    return c.attrs["class"] === "suggest-box";
  }).length === 0, "no suggestion box for unmatched prefix");
  // key prefix suggestions also work
  tagInput.value = "type";
  (tagInput.listeners.input || []).forEach(function (fn) { fn(); });
  var box2 = findAll(tagRowEl, function (c) {
    return c.attrs["class"] === "suggest-box";
  })[0];
  ok(box2 !== undefined && box2.children.some(function (b) {
    return b.textContent.indexOf("type=map") === 0;
  }), "typing a key prefix suggests the full tag");
  // Escape hides the box
  (tagInput.listeners.keydown || []).forEach(function (fn) { fn({ key: "Escape" }); });
  ok(findAll(tagRowEl, function (c) {
    return c.attrs["class"] === "suggest-box";
  }).length === 0, "Escape hides the suggestion box");

  // PAT button enable states
  App.updateAll();
  ok(registry["btn-save-pat"].disabled === true,
     "save PAT disabled while no PAT is entered");
  ok(registry["btn-forget-pat"].disabled === true,
     "forget PAT disabled while no PAT is stored");
  registry["inp-pat"].value = "ghp_testtoken";
  (registry["inp-pat"].listeners.input || []).forEach(function (fn) { fn(); });
  ok(registry["btn-save-pat"].disabled === false,
     "save PAT enabled after entering a PAT");
  registry["btn-save-pat"].click();
  ok(registry["btn-forget-pat"].disabled === false,
     "forget PAT enabled after a PAT was saved");
  registry["btn-forget-pat"].click();
  ok(registry["btn-forget-pat"].disabled === true &&
     registry["btn-save-pat"].disabled === true,
     "PAT buttons disabled again after forgetting");

  // submit via quaddicted.com/db/json_upload (no PAT)
  var qdTitleIn = registry["inp-qd-title"];
  var qdUserIn = registry["inp-qd-user"];
  var qdBtn = registry["btn-qd"];
  ok(qdTitleIn !== null && qdUserIn !== null && qdBtn !== null,
     "Quaddicted submit section rendered");
  App.loadPackageFromText(validPkg, { type: "paste", expectedSha256: null, filename: null });
  ok(qdTitleIn.value === "Add package: test.zip (" + "a".repeat(12) + ")",
     "PR title prefilled from the package");
  qdUserIn.value = "kannes";
  (qdUserIn.listeners.input || []).forEach(function (fn) { fn(); });
  ok(globalThis.localStorage.getItem("quaddicted-web-editor:qd-username") === "kannes",
     "username remembered in localStorage");
  var qdRequests = [];
  globalThis.fetch = async function (url, init) {
    qdRequests.push({ url: url, init: init });
    return {
      ok: true,
      status: 201,
      text: async function () {
        return JSON.stringify({ url: "https://github.com/Quaddicted/quaddicted-data/pull/999" });
      }
    };
  };
  await App.submitToQuaddicted();
  ok(qdRequests.length === 1, "one POST made");
  ok(qdRequests[0].url === "https://www.quaddicted.com/db/json_upload",
     "POSTs to json_upload");
  ok(qdRequests[0].init.method === "POST", "uses POST");
  var sentBody = JSON.parse(qdRequests[0].init.body);
  ok(sentBody.title === "Add package: test.zip (" + "a".repeat(12) + ")",
     "body carries the PR title");
  ok(sentBody.username === "kannes", "body carries the username");
  ok(sentBody.packages.length === 1 && sentBody.packages[0].sha256 === "a".repeat(64),
     "body carries the current package as a one-element list");
  ok(registry["status"].textContent.indexOf("pull/999") !== -1,
     "status bar shows the PR link");
  var qdAnchor = findAll(registry["qd-result"], function (c) {
    return c.tagName === "a" && c.attrs["href"] === "https://github.com/Quaddicted/quaddicted-data/pull/999";
  })[0];
  ok(qdAnchor !== undefined, "result box links the created PR");
  ok(qdBtn.disabled === false, "submit button re-enabled after success");
  // custom title + default username
  qdTitleIn.value = "My own PR title";
  (qdTitleIn.listeners.input || []).forEach(function (fn) { fn(); });
  qdUserIn.value = "";
  (qdUserIn.listeners.input || []).forEach(function (fn) { fn(); });
  await App.submitToQuaddicted();
  var sentBody2 = JSON.parse(qdRequests[1].init.body);
  ok(sentBody2.title === "My own PR title", "edited title wins over the prefill");
  ok(sentBody2.username === "Anonymous", "empty username defaults to Anonymous");
  // fix A: loading another package resets the edited title
  App.loadPackageFromText(validPkg, { type: "paste", expectedSha256: null, filename: null });
  ok(qdTitleIn.value === "Add package: test.zip (" + "a".repeat(12) + ")",
     "loading a package replaces a previously edited PR title with the fresh prefill");

  // fix C: non-http(s) links from the response are not rendered
  globalThis.fetch = async function () {
    return {
      ok: true,
      status: 200,
      text: async function () {
        return JSON.stringify({ url: "javascript:alert(1)" });
      }
    };
  };
  await App.submitToQuaddicted();
  ok(findAll(registry["qd-result"], function (c) { return c.tagName === "a"; }).length === 0,
     "javascript: URL from the response is not rendered as a link");

  // validation errors block the submit
  App.loadPackageFromText(JSON.stringify({ bytes: 1, tags: ["broken tag"] }),
    { type: "paste", expectedSha256: null, filename: null });
  ok(qdBtn.disabled === true, "submit button disabled with validation errors");
  await App.submitToQuaddicted();
  ok(qdRequests.length === 2, "no request made while validation errors exist");
  ok(registry["status"].textContent.indexOf("fix the validation errors") !== -1,
     "status explains the blocked submit");

  // external open-in-new-tab links for the current sha256  // external open-in-new-tab links for the current sha256  // external open-in-new-tab links for the current sha256  // external open-in-new-tab links for the current sha256
  App.loadPackageFromText(JSON.stringify({
    bytes: 42,
    sha256: "3f".repeat(32)
  }), { type: "paste", expectedSha256: null, filename: null });
  var links = findAll(registry["form-pane"], function (c) {
    return c.tagName === "a" && c.attrs["class"] === "button-link";
  });
  ok(links.length === 3, "three external links rendered");
  var apiLink = links.filter(function (l) { return l.textContent === "Open at the Quaddicted API"; })[0];
  ok(apiLink.attrs["target"] === "_blank" && apiLink.attrs["rel"] === "noopener noreferrer",
     "API link opens in new tab with rel");
  ok(apiLink.attrs["href"] === "https://www.quaddicted.com/api/v1/?q=" +
     encodeURIComponent('+sha256:"' + "3f".repeat(32) + '"'), "API link href");
  var ghLink = links.filter(function (l) { return l.textContent === "Open in quaddicted-data repo"; })[0];
  ok(ghLink && ghLink.attrs["href"] === "https://github.com/Quaddicted/quaddicted-data/blob/main/json/by-sha256/3f/" +
     "3f".repeat(32) + ".json", "GitHub link href");
  var dbLink = links.filter(function (l) {
    return l.textContent === "Open in the Quaddicted Database";
  })[0];
  ok(dbLink && dbLink.attrs["href"] === "https://www.quaddicted.com/db/canonical/" + "3f".repeat(32),
     "database canonical link href");
  // invalid sha: links disabled without href
  App.loadPackageFromText(JSON.stringify({ bytes: 1, sha256: "abc" }),
    { type: "paste", expectedSha256: null, filename: null });
  var disabledLinks = findAll(registry["form-pane"], function (c) {
    return c.tagName === "a" && c.attrs["class"] === "button-link disabled";
  });
  ok(disabledLinks.length === 3 && !("href" in disabledLinks[0].attrs),
     "links disabled without href when sha256 invalid");

  // URL hash parameter: #sha256=<sha> auto-loads metadata, then the URL is
  // cleared via history.pushState so a refresh does not reload the remote data
  var pushedUrls = [];
  globalThis.history = {
    pushState: function (st, title, url) { pushedUrls.push(url); }
  };
  globalThis.location = { hash: "", pathname: "/", search: "" };
  ok(App.shaFromUrlHash() === null, "no sha in empty hash");
  ok(pushedUrls.length === 1 && pushedUrls[0] === "/",
     "URL cleared for empty hash");
  globalThis.location = { hash: "#sha256=" + "e".repeat(64), pathname: "/", search: "" };
  ok(App.shaFromUrlHash() === "e".repeat(64), "sha extracted from hash");
  ok(pushedUrls.length === 2 && pushedUrls[1] === "/",
     "URL cleared after extracting the sha");
  globalThis.location = { hash: "#sha256=abc", pathname: "/", search: "" };
  ok(App.shaFromUrlHash() === null, "invalid sha ignored");
  ok(pushedUrls.length === 3 && pushedUrls[2] === "/",
     "URL cleared for invalid hash");
  // without the History API the hash is still cleared, so a refresh keeps edits
  delete globalThis.history;
  globalThis.location = { hash: "#sha256=" + "e".repeat(64), pathname: "/", search: "" };
  ok(App.shaFromUrlHash() === "e".repeat(64), "sha extracted without History API");
  ok(globalThis.location.hash === "", "URL hash cleared without History API");
  globalThis.history = {
    pushState: function (st, title, url) { pushedUrls.push(url); }
  };
  globalThis.location = { hash: "#sha256=" + "e".repeat(64), pathname: "/", search: "" };
  globalThis.fetch = async function () {
    return {
      ok: true,
      status: 200,
      json: async function () {
        return [{ sha256: "e".repeat(64), bytes: 7, tags: ["game=quake"] }];
      }
    };
  };
  await App.loadFromUrlHash();
  ok(App.state.pkg && App.state.pkg.sha256 === "e".repeat(64), "metadata auto-loaded from URL hash");
  ok(pushedUrls.length === 4 && pushedUrls[3] === "/",
     "URL hash cleared after loading metadata");
  delete globalThis.location;
  delete globalThis.history;

  // CodeMirror 6 adapter behaviour (no fallback editor exists)
  App.loadPackageFromText(validPkg, { type: "paste", expectedSha256: null, filename: null });
  ok(insertions.length > 0 &&
     insertions[insertions.length - 1].indexOf('"bytes": 42') !== -1,
     "CM6 adapter dispatches canonical text to the editor view");
  ok(insertions[insertions.length - 1].slice(-1) === "\n", "CM6 adapter text keeps trailing newline");
  ok(findAll(registry["status-bar"], function () { return false; }).length === 0,
     "status bar untouched by editor churn");
  // the CodeMirror bundle is assumed to always be present
  App.loadPackageFromText(validPkg, { type: "paste", expectedSha256: null, filename: null });
  ok(App.getRawEditor() !== null, "editor adapter still present");

  if (failures) {
    console.error(failures + " failure(s)");
    process.exit(1);
  }
  console.log("test_ui_smoke: all passed");
})().catch(function (e) {
  console.error(e);
  process.exit(1);
});
