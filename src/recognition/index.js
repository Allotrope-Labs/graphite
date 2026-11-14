const PROVIDER_ID = "windows-ink";
const HELPER_RELATIVE_PATH = "native/windows-ink-helper/WindowsInkHelper.exe";
const DEFAULT_TIMEOUT_MS = 15000;

function getHelperPath(pluginDir) {
  return require("path").join(pluginDir, HELPER_RELATIVE_PATH);
}

function isAvailable(pluginDir) {
  if (typeof process === "undefined" || process.platform !== "win32") {
    return false;
  }
  try {
    return require("fs").existsSync(getHelperPath(pluginDir));
  } catch (error) {
    return false;
  }
}

function strokesForLine(node, line) {
  const byId = new Map();
  for (const stroke of node.strokes || []) {
    byId.set(stroke.id, stroke);
  }
  const ids = Array.isArray(line.strokeIds) ? line.strokeIds : [];
  const strokes = [];
  for (const id of ids) {
    const stroke = byId.get(id);
    if (stroke) {
      strokes.push(stroke);
    }
  }
  return strokes;
}

function buildLineInputs(node) {
  const lines = Array.isArray(node.lines) && node.lines.length > 0
    ? node.lines
    : [
        {
          id: `${node.id || "node"}:line`,
          strokeIds: (node.strokes || []).map((stroke) => stroke.id),
          bbox: node.bbox
        }
      ];

  const output = [];
  for (const line of lines) {
    const strokes = strokesForLine(node, line);
    if (strokes.length === 0) {
      continue;
    }
    output.push({
      id: typeof line.id === "string" ? line.id : `${node.id || "node"}:line`,
      bbox: line.bbox || node.bbox,
      strokes: strokes.map((stroke) => ({
        points: (stroke.points || []).map((point) => [
          Number(point.x),
          Number(point.y),
          Number.isFinite(point.t) ? Number(point.t) : 0
        ])
      }))
    });
  }

  if (output.length === 0 && Array.isArray(node.strokes) && node.strokes.length > 0) {
    output.push({
      id: `${node.id || "node"}:line`,
      bbox: node.bbox,
      strokes: node.strokes.map((stroke) => ({
        points: (stroke.points || []).map((point) => [
          Number(point.x),
          Number(point.y),
          Number.isFinite(point.t) ? Number(point.t) : 0
        ])
      }))
    });
  }
  return output;
}

function countScript(text, pattern) {
  return (text.match(pattern) || []).length;
}

function scoreText(text, language) {
  if (!text) {
    return -1000;
  }
  const cyrillic = countScript(text, /[\u0400-\u04FF]/g);
  const latin = countScript(text, /[A-Za-z]/g);
  const letters = cyrillic + latin;
  if (letters === 0) {
    return -100;
  }
  const preferred = language === "ru" ? cyrillic : latin;
  const foreign = language === "ru" ? latin : cyrillic;
  return preferred * 2 - foreign + Math.min(letters, 40) * 0.01;
}

function chooseCandidate(results) {
  let best = null;
  for (const result of results) {
    const candidates = Array.isArray(result.candidates) ? result.candidates : [];
    if (candidates.length === 0) {
      continue;
    }
    const text = candidates[0];
    const score = scoreText(text, result.language);
    if (!best || score > best.score) {
      best = { text, score, language: result.language, candidates };
    }
  }
  return best;
}

function runHelper(pluginDir, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const helperPath = getHelperPath(pluginDir);
    const { spawn } = require("child_process");
    const child = spawn(helperPath, [], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      child.kill();
      reject(new Error("Windows Ink helper timed out"));
    }, Number.isFinite(timeoutMs) ? timeoutMs : DEFAULT_TIMEOUT_MS);

    const finish = (error, value) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    };

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => finish(error));
    child.on("close", (code) => {
      if (code !== 0) {
        finish(
          new Error(
            stderr.trim() ||
              stdout.trim() ||
              `Windows Ink helper exited with code ${String(code)}`
          )
        );
        return;
      }
      try {
        const parsed = JSON.parse(stdout);
        if (!parsed || parsed.ok !== true) {
          finish(
            new Error(
              (parsed && (parsed.message || parsed.error)) ||
                "Windows Ink helper returned an invalid response"
            )
          );
          return;
        }
        finish(null, parsed);
      } catch (error) {
        finish(new Error(`Windows Ink helper returned invalid JSON: ${error.message}`));
      }
    });

    child.stdin.write(JSON.stringify(payload), "utf8");
    child.stdin.end();
  });
}

async function recognizeNode(node, options = {}) {
  const pluginDir = options.pluginDir;
  if (!pluginDir || !isAvailable(pluginDir)) {
    return {
      ok: false,
      provider: PROVIDER_ID,
      error: "provider_unavailable",
      message: "Windows Ink helper is not installed."
    };
  }

  const lines = buildLineInputs(node);
  if (lines.length === 0) {
    return {
      ok: false,
      provider: PROVIDER_ID,
      error: "no_strokes",
      message: "The node has no handwriting strokes."
    };
  }

  const languageMode =
    options.language === "ru" || options.language === "en"
      ? options.language
      : "auto";
  const languages = languageMode === "auto" ? ["ru", "en"] : [languageMode];
  const requestLines = [];
  for (const line of lines) {
    for (const language of languages) {
      requestLines.push({
        id: `${line.id}::${language}`,
        language,
        strokes: line.strokes
      });
    }
  }

  let response;
  try {
    response = await runHelper(
      pluginDir,
      { language: languages[0], lines: requestLines },
      options.timeoutMs
    );
  } catch (error) {
    return {
      ok: false,
      provider: PROVIDER_ID,
      error: "helper_failed",
      message: error.message
    };
  }

  const byLine = new Map();
  for (const result of response.lines || []) {
    const separator = result.id.lastIndexOf("::");
    const lineId = separator >= 0 ? result.id.slice(0, separator) : result.id;
    if (!byLine.has(lineId)) {
      byLine.set(lineId, []);
    }
    byLine.get(lineId).push(result);
  }

  const output = [];
  for (const line of lines) {
    const results = byLine.get(line.id) || [];
    const best = chooseCandidate(results);
    if (!best) {
      output.push({
        id: line.id,
        text: "",
        candidates: [],
        language: languages[0],
        error: "no_candidate"
      });
      continue;
    }
    output.push({
      id: line.id,
      text: best.text,
      candidates: best.candidates,
      language: best.language,
      bbox: line.bbox
    });
  }

  return {
    ok: true,
    provider: PROVIDER_ID,
    lines: output,
    text: output.map((line) => line.text).join("\n").trim(),
    availableRecognizers: response.availableRecognizers || []
  };
}

module.exports = {
  PROVIDER_ID,
  buildLineInputs,
  getHelperPath,
  isAvailable,
  recognizeNode
};
