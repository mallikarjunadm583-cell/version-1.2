#!/usr/bin/env node
/**
 * GitHub Repository Plugin – local backend.
 *
 * - Runs REAL `git` commands (clone / pull) on the machine running the app.
 * - Stores repositories in ./repositories/<name> and the registry in
 *   ./repositories/.registry.json (survives restarts).
 * - Zero dependencies: only Node built-ins.
 * - Also serves the built frontend (./dist) so `node server/index.mjs` runs the whole app.
 *
 * Security notes
 * - Binds to 127.0.0.1 only; only localhost origins/hosts are accepted.
 * - Only https://github.com/<owner>/<repo> URLs are accepted; URLs with embedded
 *   credentials are rejected. git is spawned with an argument array (no shell).
 * - Credentials are never stored. Private repos use whatever sign-in git already has
 *   on this machine (credential manager / `gh auth login`), or a GITHUB_TOKEN /
 *   GH_TOKEN environment variable, which is passed to git via its environment (not
 *   argv) and scrubbed from every message returned to the UI.
 */
import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPOS_DIR = path.resolve(process.env.REPOS_DIR || path.join(ROOT, "repositories"));
const REGISTRY_FILE = path.join(REPOS_DIR, ".registry.json");
const DIST = path.join(ROOT, "dist");
const PORT = Number(process.env.PORT || 4177);
const HOST = process.env.HOST || "127.0.0.1";
const GIT_TIMEOUT_MS = 15 * 60 * 1000;
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";

/* ------------------------------------------------------------------ helpers */

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Remove anything that could be a credential from text shown to the user or logged. */
function scrub(text) {
  let out = String(text ?? "");
  out = out.replace(/(https?:\/\/)[^@\s/]+@/gi, "$1");
  if (TOKEN) {
    out = out.split(TOKEN).join("***");
    out = out.split(Buffer.from(`x-access-token:${TOKEN}`).toString("base64")).join("***");
  }
  out = out.replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "***");
  return out;
}

function log(...a) {
  console.log(new Date().toISOString(), ...a.map((x) => scrub(typeof x === "string" ? x : JSON.stringify(x))));
}

const GH_RE = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i;

function parseGithubUrl(input) {
  const raw = String(input ?? "").trim();
  if (!raw) throw new HttpError(400, "Paste a GitHub repository URL first.");
  if (/[\s]/.test(raw)) throw new HttpError(400, "That doesn't look like a single GitHub URL.");
  if (/^https?:\/\/[^/]*@/i.test(raw)) throw new HttpError(400, "Remove the username/token from the URL. Credentials must never be pasted into links.");
  const m = GH_RE.exec(raw.replace(/[?#].*$/, ""));
  if (!m) throw new HttpError(400, "Invalid GitHub URL. Use the form https://github.com/username/repository");
  const [, owner, name] = m;
  if (name === "." || name === ".." || /^\.+$/.test(name)) throw new HttpError(400, "Invalid repository name in that URL.");
  return { owner, name, url: `https://github.com/${owner}/${name}`, cloneUrl: `https://github.com/${owner}/${name}.git` };
}

function gitEnv() {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C" };
  if (TOKEN) {
    env.GIT_CONFIG_COUNT = "1";
    env.GIT_CONFIG_KEY_0 = "http.https://github.com/.extraheader";
    env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${TOKEN}`).toString("base64")}`;
  }
  return env;
}

function runGit(args, cwd) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let child;
    const done = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    try {
      child = spawn("git", args, { cwd, env: gitEnv(), windowsHide: true, shell: false });
    } catch (e) {
      return done({ code: -1, stdout, stderr: String(e.message), spawnError: e });
    }
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done({ code: -1, stdout, stderr: stderr + "\noperation timed out", timedOut: true });
    }, GIT_TIMEOUT_MS);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => done({ code: -1, stdout, stderr: String(e.message), spawnError: e }));
    child.on("close", (code) => done({ code: code ?? -1, stdout, stderr }));
  });
}

function friendlyGitError(r, action) {
  const text = scrub(`${r.stderr}\n${r.stdout}`).trim();
  if (r.spawnError?.code === "ENOENT") return "Git is not installed (or not on PATH) on the machine running the server.";
  if (r.timedOut) return `Git took too long to ${action}. Check your connection and try again.`;
  if (/could not resolve host|unable to access|failed to connect|connection (timed out|refused|reset)|network is unreachable|tls|ssl/i.test(text) && !/not found|403|401/i.test(text))
    return "Network problem: couldn't reach GitHub. Check your internet connection and try again.";
  if (/repository .* not found|not found|authentication failed|could not read username|terminal prompts disabled|invalid username or password|403|401|permission denied/i.test(text))
    return "Repository not found, or it is private. For private repositories sign in to Git on this machine (credential manager or `gh auth login`), or start the server with GITHUB_TOKEN set.";
  if (/not possible to fast-forward|diverging|divergent|have diverged/i.test(text))
    return "The local copy has diverged from GitHub and can't be fast-forwarded. Remove it and add it again.";
  if (/no tracking information|no such ref|couldn't find remote ref/i.test(text)) return "This repository has no upstream branch to update from.";
  if (/no space left/i.test(text)) return "Not enough disk space to store this repository.";
  const last = text.split("\n").map((l) => l.trim()).filter(Boolean).slice(-2).join(" ");
  return `Git failed to ${action}${last ? `: ${last.slice(0, 240)}` : "."}`;
}

const exists = (p) => fs.existsSync(p);
const isGitRepo = (dir) => exists(path.join(dir, ".git"));

function insideRepos(p) {
  const rel = path.relative(REPOS_DIR, path.resolve(p));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function displayPath(dir) {
  const rel = path.relative(ROOT, dir).split(path.sep).join("/");
  return rel.startsWith("..") ? dir : `./${rel}`;
}

/* ----------------------------------------------------------------- registry */

let registry = { version: 1, active: null, repos: [] };
let writeChain = Promise.resolve();
const busy = new Map(); // id -> "cloning" | "updating" | "removing"
const pending = new Map(); // id -> partial entry for brand-new clones in progress

function loadRegistry() {
  fs.mkdirSync(REPOS_DIR, { recursive: true });
  for (const f of fs.readdirSync(REPOS_DIR)) {
    if (f.startsWith(".tmp-")) fs.rmSync(path.join(REPOS_DIR, f), { recursive: true, force: true });
  }
  if (!exists(REGISTRY_FILE)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, "utf8"));
    if (!parsed || !Array.isArray(parsed.repos)) throw new Error("bad shape");
    registry = { version: 1, active: parsed.active ?? null, repos: parsed.repos };
  } catch {
    const bad = REGISTRY_FILE.replace(/\.json$/, `.corrupt-${Date.now()}.json`);
    try {
      fs.renameSync(REGISTRY_FILE, bad);
    } catch {
      /* ignore */
    }
    log("registry was unreadable; moved aside to", path.basename(bad));
  }
}

function saveRegistry() {
  const data = JSON.stringify(registry, null, 2);
  writeChain = writeChain
    .then(async () => {
      const tmp = `${REGISTRY_FILE}.${process.pid}.tmp`;
      await fsp.mkdir(REPOS_DIR, { recursive: true });
      await fsp.writeFile(tmp, data, "utf8");
      await fsp.rename(tmp, REGISTRY_FILE);
    })
    .catch((e) => log("could not write registry:", e.message));
  return writeChain;
}

function publicRepo(r, settled = false) {
  const dir = path.join(REPOS_DIR, r.dir);
  const op = settled ? undefined : busy.get(r.id);
  let status = r.status;
  if (op === "cloning") status = "cloning";
  else if (op === "updating") status = "updating";
  else if (!isGitRepo(dir)) status = "missing";
  return {
    id: r.id,
    name: r.name,
    owner: r.owner,
    url: r.url,
    dir: r.dir,
    localPath: displayPath(dir),
    absolutePath: dir,
    addedAt: r.addedAt,
    updatedAt: r.updatedAt,
    lastCommitAt: r.lastCommitAt ?? null,
    branch: r.branch ?? null,
    commit: r.commit ?? null,
    status,
    error: status === "error" || status === "missing" ? r.error ?? null : null,
  };
}

function listPublic() {
  const items = registry.repos.map(publicRepo);
  for (const [id, p] of pending) {
    if (!registry.repos.some((r) => r.id === id))
      items.push({ ...p, localPath: displayPath(path.join(REPOS_DIR, p.dir)), absolutePath: path.join(REPOS_DIR, p.dir), status: "cloning", error: null, lastCommitAt: null, branch: null, commit: null, updatedAt: p.addedAt });
  }
  items.sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
  return { repos: items, active: registry.active, reposDir: displayPath(REPOS_DIR) };
}

function findById(id) {
  const key = String(id ?? "").toLowerCase();
  return registry.repos.find((r) => r.id === key);
}

function chooseDir(owner, name) {
  const taken = new Set([...registry.repos.map((r) => r.dir.toLowerCase()), ...[...pending.values()].map((p) => p.dir.toLowerCase())]);
  const free = (d) => !taken.has(d.toLowerCase()) && !exists(path.join(REPOS_DIR, d));
  if (free(name)) return name;
  const alt = `${owner}-${name}`;
  if (free(alt)) return alt;
  for (let i = 2; i < 100; i++) if (free(`${alt}-${i}`)) return `${alt}-${i}`;
  throw new HttpError(500, "Could not find a free folder name for this repository.");
}

async function gitInfo(dir) {
  const [b, c, d] = await Promise.all([runGit(["rev-parse", "--abbrev-ref", "HEAD"], dir), runGit(["rev-parse", "--short", "HEAD"], dir), runGit(["log", "-1", "--format=%cI"], dir)]);
  return {
    branch: b.code === 0 ? b.stdout.trim() : null,
    commit: c.code === 0 ? c.stdout.trim() : null,
    lastCommitAt: d.code === 0 && d.stdout.trim() ? Date.parse(d.stdout.trim()) || null : null,
  };
}

/* --------------------------------------------------------------- operations */

async function cloneInto(parsed, finalDir) {
  const tmp = path.join(REPOS_DIR, `.tmp-${crypto.randomBytes(6).toString("hex")}`);
  try {
    await fsp.mkdir(REPOS_DIR, { recursive: true });
    log("git clone", parsed.url);
    const r = await runGit(["clone", "--depth", "1", "--quiet", "--", parsed.cloneUrl, tmp], REPOS_DIR);
    if (r.code !== 0) throw new HttpError(r.timedOut ? 504 : 502, friendlyGitError(r, "clone this repository"));
    if (!isGitRepo(tmp)) throw new HttpError(500, "Clone finished but no repository was created.");
    if (exists(finalDir)) await fsp.rm(finalDir, { recursive: true, force: true });
    await fsp.rename(tmp, finalDir);
    return await gitInfo(finalDir);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

async function addRepo(urlInput) {
  const parsed = parseGithubUrl(urlInput);
  const id = `${parsed.owner}/${parsed.name}`.toLowerCase();
  if (busy.has(id) || pending.has(id)) throw new HttpError(409, `${parsed.name} is already being processed. Please wait.`);

  const existing = findById(id);
  if (existing && isGitRepo(path.join(REPOS_DIR, existing.dir))) {
    return { repo: publicRepo(existing), existed: true, message: `${existing.name} is already stored locally. Nothing was cloned.` };
  }

  busy.set(id, "cloning");
  try {
    if (existing) {
      // registry entry survived but the folder vanished: restore it in place
      const dir = path.join(REPOS_DIR, existing.dir);
      const info = await cloneInto(parsed, dir);
      Object.assign(existing, info, { status: "ready", error: null, updatedAt: Date.now() });
      await saveRegistry();
      return { repo: publicRepo(existing, true), existed: false, restored: true, message: `${existing.name} was missing on disk and has been cloned again.` };
    }
    const dirName = chooseDir(parsed.owner, parsed.name);
    pending.set(id, { id, name: parsed.name, owner: parsed.owner, url: parsed.url, dir: dirName, addedAt: Date.now() });
    const dir = path.join(REPOS_DIR, dirName);
    const info = await cloneInto(parsed, dir);
    const entry = { id, name: parsed.name, owner: parsed.owner, url: parsed.url, dir: dirName, addedAt: Date.now(), updatedAt: Date.now(), status: "ready", error: null, ...info };
    registry.repos.push(entry);
    await saveRegistry();
    return { repo: publicRepo(entry, true), existed: false, message: `${parsed.name} was cloned to ${displayPath(dir)}.` };
  } finally {
    pending.delete(id);
    busy.delete(id);
  }
}

async function updateRepo(id) {
  const entry = findById(id);
  if (!entry) throw new HttpError(404, "Repository not found in the library.");
  if (busy.has(entry.id)) throw new HttpError(409, `${entry.name} is busy. Please wait.`);
  const dir = path.join(REPOS_DIR, entry.dir);
  if (!isGitRepo(dir)) {
    entry.status = "missing";
    entry.error = "The local folder is missing. Add the repository again to restore it.";
    await saveRegistry();
    throw new HttpError(410, `The local folder for ${entry.name} is missing. Add its URL again to restore it.`);
  }
  busy.set(entry.id, "updating");
  try {
    log("git pull", entry.id);
    const before = (await runGit(["rev-parse", "HEAD"], dir)).stdout.trim();
    const r = await runGit(["pull", "--ff-only", "--quiet"], dir);
    if (r.code !== 0) {
      const msg = friendlyGitError(r, "update this repository");
      entry.status = "error";
      entry.error = msg;
      await saveRegistry();
      throw new HttpError(502, msg);
    }
    const info = await gitInfo(dir);
    const changed = !!before && before !== (await runGit(["rev-parse", "HEAD"], dir)).stdout.trim();
    Object.assign(entry, info, { status: "ready", error: null, updatedAt: Date.now() });
    await saveRegistry();
    return { repo: publicRepo(entry, true), changed, message: changed ? `${entry.name} updated to ${info.commit}.` : `${entry.name} is already up to date.` };
  } finally {
    busy.delete(entry.id);
  }
}

async function removeRepo(id) {
  const entry = findById(id);
  if (!entry) throw new HttpError(404, "Repository not found in the library.");
  if (busy.has(entry.id)) throw new HttpError(409, `${entry.name} is busy. Please wait.`);
  const dir = path.join(REPOS_DIR, entry.dir);
  if (!insideRepos(dir) || path.resolve(dir) === REPOS_DIR) throw new HttpError(500, "Refusing to delete a folder outside the repositories directory.");
  busy.set(entry.id, "removing");
  try {
    log("remove", entry.id);
    try {
      await fsp.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    } catch (e) {
      throw new HttpError(500, `Could not delete ${displayPath(dir)}: ${scrub(e.message)}`);
    }
    registry.repos = registry.repos.filter((r) => r.id !== entry.id);
    if (registry.active === entry.id) registry.active = null;
    await saveRegistry();
    return { message: `${entry.name} was removed from the library and deleted from disk.` };
  } finally {
    busy.delete(entry.id);
  }
}

async function setActive(id) {
  if (id === null || id === undefined || id === "") {
    registry.active = null;
    await saveRegistry();
    return { active: null, message: "No active repository." };
  }
  const entry = findById(id);
  if (!entry) throw new HttpError(404, "Repository not found. Add it through the GitHub Repository Library.");
  if (!isGitRepo(path.join(REPOS_DIR, entry.dir))) throw new HttpError(410, `The local folder for ${entry.name} is missing. Add its URL again to restore it.`);
  registry.active = entry.id;
  await saveRegistry();
  return { active: entry.id, repo: publicRepo(entry), message: `Active repository: ${entry.name}` };
}

/* ------------------------------------------------------------------ server */

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2" };

function send(res, status, body, headers = {}) {
  const isObj = typeof body === "object" && !Buffer.isBuffer(body);
  res.writeHead(status, { "Content-Type": isObj ? "application/json; charset=utf-8" : "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 20_000) {
        reject(new HttpError(413, "Request too large."));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

async function handleApi(req, res, pathname) {
  if (req.method === "GET" && pathname === "/api/health") return send(res, 200, { ok: true, git: (await runGit(["--version"], ROOT)).code === 0, tokenConfigured: !!TOKEN });
  if (req.method === "GET" && pathname === "/api/repos") return send(res, 200, listPublic());
  if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
  if (!/^application\/json/i.test(req.headers["content-type"] || "")) throw new HttpError(415, "Content-Type must be application/json.");
  const body = await readBody(req);
  if (pathname === "/api/repos") return send(res, 200, await addRepo(body.url));
  if (pathname === "/api/repos/update") return send(res, 200, await updateRepo(body.id));
  if (pathname === "/api/repos/remove") return send(res, 200, await removeRepo(body.id));
  if (pathname === "/api/repos/active") return send(res, 200, await setActive(body.id ?? null));
  throw new HttpError(404, "Unknown endpoint.");
}

function serveStatic(req, res, pathname) {
  if (!exists(DIST)) return send(res, 200, "Frontend not built yet. Run `npm run build`, then reload.");
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith("/")) rel += "index.html";
  let file = path.join(DIST, rel);
  if (!file.startsWith(DIST) || !exists(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, "index.html");
  res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-cache" });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || "";
    if (HOST === "127.0.0.1" || HOST === "localhost" || HOST === "::1") {
      if (!LOCAL_HOST.test(host)) return send(res, 403, { error: "Forbidden host." });
    }
    const origin = req.headers.origin;
    const cors = {};
    if (origin) {
      if (!LOCAL_ORIGIN.test(origin)) return send(res, 403, { error: "Forbidden origin." });
      cors["Access-Control-Allow-Origin"] = origin;
      cors["Vary"] = "Origin";
      cors["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
      cors["Access-Control-Allow-Headers"] = "Content-Type";
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      return res.end();
    }
    const url = new URL(req.url || "/", "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
      return await handleApi(req, res, url.pathname);
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
    return serveStatic(req, res, url.pathname);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...e.extra });
    log("unexpected error:", e?.stack || e);
    return send(res, 500, { error: "Unexpected server error." });
  }
});

loadRegistry();
server.listen(PORT, HOST, () => {
  log(`GitHub Repository Plugin backend ready on http://${HOST}:${PORT}`);
  log(`repositories directory: ${REPOS_DIR}`);
  if (TOKEN) log("GITHUB_TOKEN detected (used only for github.com, never stored or shown).");
});
server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is already in use. Set PORT=<other> to change it.` : e.message);
  process.exit(1);
});
