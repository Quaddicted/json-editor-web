/*!
 * Known tag keys for Quaddicted/quaddicted-data packages.
 * Ref: https://github.com/Quaddicted/quaddicted-data/wiki/Tags
 * UMD: window.Tagdata or module.exports.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Tagdata = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // cardinality: "once" (should appear at most once), "multiple" (may repeat)
  var KNOWN_TAGS = [
    { key: "author", hint: "Author of the release, may appear multiple times.", example: "author=Foo 'Bar' Baz", cardinality: "multiple" },
    { key: "title", hint: "Title of the release.", example: "title=Foo Bar Baz", cardinality: "once" },
    { key: "alternative_title", hint: "Alternative title.", example: "alternative_title=Baz Bar Foo", cardinality: "multiple" },
    { key: "filename", hint: "Filename of the archived file.", example: "filename=foo.zip", cardinality: "multiple" },
    { key: "game", hint: "Game this is for.", example: "game=quake", cardinality: "multiple" },
    { key: "game_mode", hint: "Game mode.", example: "game_mode=singleplayer", cardinality: "multiple" },
    { key: "type", hint: "Type of the release.", example: "type=map", cardinality: "multiple" },
    { key: "theme", hint: "Theme(s) of the release, may appear multiple times.", example: "theme=base", cardinality: "multiple" },
    { key: "startmap", hint: "Map to start the release with.", example: "startmap=foo", cardinality: "multiple" },
    { key: "release_date", hint: "Release date: YYYY, YYYY-MM or YYYY-MM-DD.", example: "release_date=1996-12-24", cardinality: "once" },
    { key: "version", hint: "Version of the release.", example: "version=1.0", cardinality: "once" },
    { key: "commandline", hint: "Command line to run the release.", example: "commandline=-game foo", cardinality: "once" },
    { key: "link", hint: "Plain URL or markdown link [title](url).", example: "link=[Homepage](https://www.example.com/foo)", cardinality: "multiple" }
  ];

  var KNOWN_KEYS = KNOWN_TAGS.map(function (t) { return t.key; });

  var SINGLE_KEYS = ["title", "release_date", "version"];

  // Open-vocabulary keys with common values, for autocompletion in interactive
  // UIs. From the corpus (1950 packages): free text stays possible, the list
  // only offers the most common existing values.
  var TAG_SUGGESTIONS = {
    theme: ["base", "medieval", "wizard", "metal", "traps", "castle",
      "realism", "runic", "mixtex", "bricks", "lava", "temple", "quoth",
      "industrial", "arcane_dimensions", "exploration", "blue", "secrets",
      "space", "remix"]
  };


  // Closed value vocabularies, collected from the existing quaddicted-data
  // corpus (all 1950 packages via the API, 2026-01). Keys with a small,
  // stable set of observed values are listed here; anything else stays free
  // text. Used by the guided entry wizard for dropdowns/checkboxes and
  // available for future UIs.
  var KNOWN_VALUES = {
    game: ["quake"],
    game_mode: ["singleplayer", "deathmatch", "cooperative", "multiplayer",
      "capture-the-flag"],
    type: ["map", "mod", "speedmap", "episode", "mapjam", "contest", "demo",
      "art", "chainmap", "wad", "engine", "tool", "compilation", "standalone",
      "game", "total-conversion", "partial-conversion"],
    map_size: ["tiny", "small", "medium", "large", "huge"],
    map_layout: ["non-linear", "arena", "maze", "vertical"],
    mod: ["quoth", "arcanedimensions", "copper", "rubicon", "ad", "alkaline", "snack3"],
    playstyle: ["horde", "tricks", "hordes", "speedrunning", "nomonsters",
      "stealth", "jumping", "slaughtermap"],
    source: ["included"],
    bsp_format: ["bsp2"],
    music: ["custom"],
    exceeds_quake_limits: ["yes"]
  };

  // Which wizard fields are usually relevant per type. Derived from the
  // corpus: a field is listed when a large share of the packages of that
  // type carries the key (see the guided entry plan). Field keys are
  // interpreted by the wizard's field renderers.
  var TYPE_PROFILES = {
    map: ["startmap", "map_size", "map_layout", "theme", "commandline",
      "exceeds_quake_limits", "mod", "playstyle"],
    speedmap: ["startmap", "map_size", "map_layout", "theme", "exceeds_quake_limits"],
    episode: ["startmap", "commandline", "theme", "exceeds_quake_limits"],
    mapjam: ["startmap", "commandline", "map_size", "map_layout", "exceeds_quake_limits"],
    mod: ["commandline", "startmap", "theme"],
    demo: ["startmap", "commandline"],
    contest: ["startmap", "commandline"],
    chainmap: ["startmap", "commandline", "map_size"],
    compilation: ["startmap", "commandline", "map_size", "theme"],
    standalone: ["commandline", "startmap", "theme"],
    game: ["commandline", "startmap", "theme"],
    "total-conversion": ["commandline", "startmap", "theme"],
    "partial-conversion": ["commandline", "startmap", "theme", "mod"],
    engine: [],
    tool: [],
    art: [],
    wad: []
  };

  function mainKeyOf(tagString) {
    var s = String(tagString);
    var eq = s.indexOf("=");
    var key = eq >= 0 ? s.slice(0, eq) : s;
    var colon = key.indexOf(":");
    return colon >= 0 ? key.slice(0, colon) : key;
  }

  function infoFor(key) {
    for (var i = 0; i < KNOWN_TAGS.length; i++) {
      if (KNOWN_TAGS[i].key === key) {
        return KNOWN_TAGS[i];
      }
    }
    return null;
  }

  return {
    KNOWN_TAGS: KNOWN_TAGS,
    KNOWN_KEYS: KNOWN_KEYS,
    SINGLE_KEYS: SINGLE_KEYS,
    KNOWN_VALUES: KNOWN_VALUES,
    TAG_SUGGESTIONS: TAG_SUGGESTIONS,
    TYPE_PROFILES: TYPE_PROFILES,
    mainKeyOf: mainKeyOf,
    infoFor: infoFor
  };
});
