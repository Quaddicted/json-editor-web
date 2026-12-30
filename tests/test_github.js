var fs = require("fs");
var path = require("path");
var assert = require("assert");
var Github = require("../js/github.js");

var FIX = path.join(__dirname, "fixtures");
var failures = 0;

function ok(cond, message) {
  if (cond) {
    console.log("  ok - " + message);
  } else {
    failures++;
    console.log("  FAIL - " + message);
  }
}

console.log("repoPathFor:");
var sha = "0057e13199459fb3e0450484ada072fe2c7c64f6f75e38b8e314ac2808bd0a4d";
ok(Github.repoPathFor(sha) === "json/by-sha256/00/" + sha + ".json", "path layout");

console.log("base64:");
var info = JSON.parse(fs.readFileSync(path.join(FIX, "expected_info.json"), "utf8"));
var encoded = Github.base64EncodeUtf8(info.b64_sample);
ok(encoded === info.b64_expected, "base64 of unicode string matches Python");
var decoded = Buffer.from(encoded, "base64").toString("utf8");
ok(decoded === info.b64_sample, "base64 round-trip");

console.log("PR title/body:");
var pkg = {
  bytes: 123,
  sha256: sha,
  description: "A test map.",
  tags: ["author=Tester", "filename=test.zip", "game=quake", "title=Test Map"],
  urls: ["https://www.quaddicted.com/files/by-sha256/00/" + sha + "/test.zip"]
};
var titleNew = Github.buildPrTitle(pkg, true);
ok(titleNew === "Add package: Test Map (0057e1319945)", "title for new package uses title tag");
var pkgNoTitle = { sha256: sha, tags: ["filename=test.zip"] };
var titleUpdate = Github.buildPrTitle(pkgNoTitle, false);
ok(titleUpdate === "Update package: test.zip (0057e1319945)", "title for update falls back to filename tag");
var body = Github.buildPrBody(pkg, { errors: [], warnings: [{ path: "tags", message: "w" }] }, true);
ok(body.indexOf(sha) !== -1, "body contains sha256");
ok(body.indexOf("A test map.") !== -1, "body contains description");
ok(body.indexOf("`author=Tester`") !== -1, "body contains tags");
ok(body.indexOf("https://www.quaddicted.com/files/by-sha256/00/" + sha + "/test.zip") !== -1, "body contains urls");
ok(body.indexOf("passed, 0 errors, 1 warning(s)") !== -1, "body contains validation result");
ok(body.indexOf("Created with the quaddicted-data web editor.") !== -1, "body contains footer");
var bodyErrors = Github.buildPrBody(pkg, { errors: [{ path: "bytes", message: "m" }], warnings: [] }, false);
ok(bodyErrors.indexOf("1 error(s)") !== -1, "body with errors");
var pkgUnsorted = { bytes: 5, sha256: sha, tags: ["zeta=1", "alpha=2", "mid=3"] };
var bodyUnsorted = Github.buildPrBody(pkgUnsorted, { errors: [], warnings: [] }, true);
var tagA = bodyUnsorted.indexOf("- `alpha=2`");
var tagM = bodyUnsorted.indexOf("- `mid=3`");
var tagZ = bodyUnsorted.indexOf("- `zeta=1`");
ok(tagA !== -1 && tagA < tagM && tagM < tagZ, "PR body lists tags sorted alphabetically");
