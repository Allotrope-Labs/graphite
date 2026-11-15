// Development-only fixtures are stored compressed; never imported by runtime.
const fs = require("fs");
const path = require("path");
const { gzipSync, gunzipSync } = require("zlib");

function readFixture(name) {
  return JSON.parse(gunzipSync(fs.readFileSync(path.join(__dirname, `${name}.json.gz`))).toString("utf8"));
}

function writeFixture(name, data) {
  fs.writeFileSync(path.join(__dirname, `${name}.json.gz`), gzipSync(JSON.stringify(data), { level: 9 }));
}

module.exports = { readFixture, writeFixture };
