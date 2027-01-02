// LumaPOS Manajer 1-Pintu (Adaptif untuk Windows, Linux, macOS & Docker).
import { createHash, randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statfsSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const OFFICIAL_REPO_RE =
  /^(https:\/\/github\.com\/vnzzgthb\/lumapos(\.git)?|git@github\.com:vnzzgthb\/lumapos\.git|ssh:\/\/git@github\.com\/vnzzgthb\/lumapos\.git)$/;
const ENV_ASSIGN_RE = /^\s*(?:#\s*)?(?:export\s+)?([A-Z][A-Z_0-9]*)\s*=/;
const ACTIVE_ENV_RE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;
const AUDIT_SUBCOMMANDS = new Set(["ready", "launch", "check", "verify", "rollback", "cleanup"]);
const STAMP_RE = /^\d{4}-\d{2}-\d{2}_\d{4}$/;
const BACKUP_DATA_FILE_RE = /^lumapos-(db|uploads)-(\d{4}-\d{2}-\d{2}_\d{4})\.(sql\.gz|dump|tar\.gz|zip)$/;
const BACKUP_SHA_FILE_RE = /^lumapos-(\d{4}-\d{2}-\d{2}_\d{4})\.sha256$/;
const BACKUP_CONF_NAME = ".lumapos-backup.conf";

export function parseCliArgs(argv) {
  const opts = {
    command: "",
    subArgs: [],
    mode: "auto",
    nonInteractive: false,
    dryRun: false,
    systemd: null,
    skipGit: false,
    skipBackup: false,
    verbose: false,
    rebuild: false,
    days: null,
    keepMin: null,
    includeSnapshots: null,
  };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--mode" && i + 1 < argv.length) {
      const m = argv[++i];
      if (!["auto", "docker", "native"].includes(m)) {
        throw new Error(`Mode tidak valid: ${m}. Gunakan auto, docker, atau native.`);
      }
      opts.mode = m;
    } else if (arg.startsWith("--mode=")) {
      const m = arg.slice(7);
      if (!["auto", "docker", "native"].includes(m)) {
        throw new Error(`Mode tidak valid: ${m}. Gunakan auto, docker, atau native.`);
      }
      opts.mode = m;
    } else if (arg === "--days" && i + 1 < argv.length) {
      const d = Number(argv[++i]);
      if (!Number.isInteger(d) || d < 1 || d > 999999) {
        throw new Error("Nilai --days harus bilangan bulat 1..999999.");
      }
      opts.days = d;
    } else if (arg.startsWith("--days=")) {
      const d = Number(arg.slice(7));
      if (!Number.isInteger(d) || d < 1 || d > 999999) {
        throw new Error("Nilai --days harus bilangan bulat 1..999999.");
      }
      opts.days = d;
    } else if (arg === "--keep-min" && i + 1 < argv.length) {
      const k = Number(argv[++i]);
      if (!Number.isInteger(k) || k < 1 || k > 999) {
        throw new Error("Nilai --keep-min harus bilangan bulat 1..999.");
      }
      opts.keepMin = k;
    } else if (arg.startsWith("--keep-min=")) {
      const k = Number(arg.slice(11));
      if (!Number.isInteger(k) || k < 1 || k > 999) {
        throw new Error("Nilai --keep-min harus bilangan bulat 1..999.");
      }
      opts.keepMin = k;
    } else if (arg === "--include-snapshots") {
      opts.includeSnapshots = true;
    } else if (arg === "--no-snapshots") {
      opts.includeSnapshots = false;
    } else if (arg === "--non-interactive" || arg === "-y" || arg === "--yes") {
      opts.nonInteractive = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--systemd") {
      opts.systemd = true;
    } else if (arg === "--no-systemd") {
      opts.systemd = false;
    } else if (arg === "--skip-git") {
      opts.skipGit = true;
    } else if (arg === "--skip-backup") {
      opts.skipBackup = true;
    } else if (arg === "--rebuild") {
      opts.rebuild = true;
    } else if (arg === "--verbose" || arg === "-v") {
      opts.verbose = true;
    } else {
      rest.push(arg);
    }
  }
  if (rest.length > 0) {
    opts.command = rest[0].toLowerCase();
    opts.subArgs = rest.slice(1);
  }
  return opts;
}

export function parseEnvText(text) {
  const out = {};
  if (!text) return out;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = ACTIVE_ENV_RE.exec(line);
    if (!match) continue;
    const key = match[1];
    let val = match[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    } else {
      const hashIdx = val.indexOf(" #");
      if (hashIdx !== -1) val = val.slice(0, hashIdx).trimEnd();
    }
    out[key] = val;
  }
  return out;
}

export function validateEnvForApply(envText) {
  const env = typeof envText === "string" ? parseEnvText(envText) : { ...(envText || {}) };
  const errors = [];
  const warnings = [];
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === "string" && v.includes("GANTI_")) {
      errors.push(`Variabel ${k} masih berisi placeholder (GANTI_*).`);
    }
  }
  if (!env.DATABASE_URL && !env.APP_DATABASE_URL) {
    errors.push("DATABASE_URL atau APP_DATABASE_URL wajib diisi.");
  }
  if ((env.AUTH_SECRET || "").length < 32) {
    errors.push("AUTH_SECRET wajib minimal 32 karakter.");
  }
  if (env.LUMAPOS_REQUIRE_RLS !== "true") {
    warnings.push("LUMAPOS_REQUIRE_RLS disarankan 'true' untuk isolasi data produksi.");
  }
  if (env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true") {
    warnings.push("NEXT_PUBLIC_ENABLE_DEMO_PREVIEW masih 'true' (mode demo aktif).");
  }
  return { ok: errors.length === 0, errors, warnings, env };
}

export function detectNextPublicDiff(beforeEnv, afterEnv) {
  const before = typeof beforeEnv === "string" ? parseEnvText(beforeEnv) : (beforeEnv || {});
  const after = typeof afterEnv === "string" ? parseEnvText(afterEnv) : (afterEnv || {});
  const keys = ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_ENABLE_DEMO_PREVIEW", "NEXT_PUBLIC_SUPPORT_EMAIL"];
  return keys.filter((k) => (before[k] ?? "") !== (after[k] ?? ""));
}

export function templateKeysFromText(templateText) {
  const items = [];
  let group = "";
  for (const line of templateText.split(/\r?\n/)) {
    if (line.startsWith("# [")) group = line;
    const match = ENV_ASSIGN_RE.exec(line);
    if (match) items.push([group, match[1]]);
  }
  return items;
}

export function supplementEnvText(originalBuf, templateText) {
  const buf = Buffer.isBuffer(originalBuf) ? originalBuf : Buffer.from(originalBuf, "utf8");
  const decoded = buf.toString("utf8").replace(/^\uFEFF/, "");
  const present = new Set();
  for (const line of decoded.split(/\r?\n/)) {
    const m = ENV_ASSIGN_RE.exec(line);
    if (m) present.add(m[1]);
  }
  const lines = [];
  const added = [];
  let heading = null;
  for (const [group, name] of templateKeysFromText(templateText)) {
    if (present.has(name)) continue;
    if (heading !== group) {
      lines.push("", group);
      heading = group;
    }
    lines.push(`# ${name}=`);
    added.push(name);
  }
  if (added.length === 0) return { buffer: buf, added: [] };
  const newline = buf.includes(Buffer.from("\r\n")) ? "\r\n" : "\n";
  const note = "# Opsi tambahan dari .env.example. Isi lalu hapus # hanya untuk fitur yang digunakan.";
  const extra = ["", note, ...lines, ""].join(newline);
  return {
    buffer: Buffer.concat([buf, Buffer.from(extra, "utf8")]),
    added,
  };
}

export function rotateEnvSecret(envText, key, newValue) {
  const newline = envText.includes("\r\n") ? "\r\n" : "\n";
  const lines = envText.split(/\r?\n/);
  const re = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
  let replaced = false;
  const nextLines = lines.map((line) => {
    if (!replaced && !line.trim().startsWith("#") && re.test(line)) {
      replaced = true;
      return `${key}=${newValue}`;
    }
    return line;
  });
  if (!replaced) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1] !== "") {
      nextLines.push(`${key}=${newValue}`);
    } else {
      nextLines.splice(Math.max(0, nextLines.length - 1), 0, `${key}=${newValue}`);
    }
  }
  return nextLines.join(newline);
}

export function formatBytes(bytes) {
  const b = Math.max(0, Number(bytes) || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function parseSelectionIndices(input, max) {
  const raw = String(input || "").trim();
  if (!raw) return [];
  const chosen = new Set();
  for (const token of raw.split(",")) {
    const part = token.trim();
    if (!part) throw new Error("Format pilihan kosong di antara koma.");
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (a < 1 || b < 1 || a > max || b > max || a > b) {
        throw new Error(`Rentang ${part} di luar batas 1-${max}.`);
      }
      for (let i = a; i <= b; i += 1) chosen.add(i);
    } else if (/^\d+$/.test(part)) {
      const idx = Number(part);
      if (idx < 1 || idx > max) {
        throw new Error(`Nomor ${idx} di luar batas 1-${max}.`);
      }
      chosen.add(idx);
    } else {
      throw new Error(`Pilihan '${part}' tidak valid. Gunakan angka atau rentang seperti 1,3,5-7.`);
    }
  }
  return [...chosen].sort((a, b) => a - b);
}

function parseBoolFlag(val, fallback = false) {
  if (typeof val === "boolean") return val;
  const s = String(val ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "y", "ya", "on"].includes(s)) return true;
  if (["0", "false", "no", "n", "tidak", "off"].includes(s)) return false;
  return fallback;
}

export function parseBackupRetentionConfig(text) {
  const cfg = {
    retentionDays: 14,
    keepMin: 3,
    pruneSnapshots: false,
    configured: false,
  };
  if (!text) return cfg;
  cfg.configured = true;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const eq = line.indexOf("=");
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (key === "RETENTION_DAYS") {
      const n = Number(val);
      if (Number.isInteger(n) && n >= 1 && n <= 999999) cfg.retentionDays = n;
    } else if (key === "KEEP_MIN_BACKUPS") {
      const n = Number(val);
      if (Number.isInteger(n) && n >= 1 && n <= 999) cfg.keepMin = n;
    } else if (key === "PRUNE_UPDATE_SNAPSHOTS") {
      cfg.pruneSnapshots = parseBoolFlag(val, false);
    }
  }
  return cfg;
}

export function serializeBackupRetentionConfig({ retentionDays, keepMin, pruneSnapshots }) {
  const days = Number(retentionDays);
  const kmin = Number(keepMin);
  if (!Number.isInteger(days) || days < 1 || days > 999999) {
    throw new Error("RETENTION_DAYS harus bilangan bulat antara 1 sampai 999999.");
  }
  if (!Number.isInteger(kmin) || kmin < 1 || kmin > 999) {
    throw new Error("KEEP_MIN_BACKUPS harus bilangan bulat antara 1 sampai 999.");
  }
  return [
    "# Kebijakan retensi backup otomatis LumaPOS",
    `RETENTION_DAYS=${days}`,
    `KEEP_MIN_BACKUPS=${kmin}`,
    `PRUNE_UPDATE_SNAPSHOTS=${parseBoolFlag(pruneSnapshots) ? "true" : "false"}`,
    "",
  ].join("\n");
}

export function readBackupRetentionConfig(dir) {
  const confPath = path.join(dir, BACKUP_CONF_NAME);
  if (!existsSync(confPath)) return parseBackupRetentionConfig("");
  const st = lstatSync(confPath);
  if (st.isSymbolicLink() || !st.isFile()) return parseBackupRetentionConfig("");
  return parseBackupRetentionConfig(readFileSync(confPath, "utf8"));
}

export function writeBackupRetentionConfig(dir, cfg) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const confPath = path.join(dir, BACKUP_CONF_NAME);
  if (existsSync(confPath) && lstatSync(confPath).isSymbolicLink()) {
    throw new Error("File konfigurasi retensi tidak boleh berupa symlink.");
  }
  const content = serializeBackupRetentionConfig(cfg);
  writeAtomic(confPath, Buffer.from(content, "utf8"), 0o600);
  return readBackupRetentionConfig(dir);
}

function getDirSize(dirPath) {
  let total = 0;
  try {
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) continue;
      if (st.isFile()) total += st.size;
      else if (st.isDirectory()) total += getDirSize(full);
    }
  } catch {
    /* ignore */
  }
  return total;
}

function getProtectedSnapshotDirs(dir, repoRoot = ROOT) {
  const protectedSet = new Set();
  const rbPath = path.join(dir, "rollback-main.json");
  if (existsSync(rbPath)) {
    try {
      const st = lstatSync(rbPath);
      if (st.isFile() && !st.isSymbolicLink()) {
        const parsed = JSON.parse(readFileSync(rbPath, "utf8"));
        for (const key of ["folder", "dir", "path", "backup", "name", "snapshot"]) {
          if (typeof parsed?.[key] === "string" && parsed[key]) {
            protectedSet.add(path.basename(parsed[key]));
          }
        }
      }
    } catch {
      /* ignore */
    }
  }
  const pendingPath = path.join(repoRoot, ".git", "lumapos-restore.pending");
  if (existsSync(pendingPath)) {
    try {
      const st = lstatSync(pendingPath);
      if (st.isFile() && !st.isSymbolicLink()) {
        const val = readFileSync(pendingPath, "utf8").trim();
        if (val) protectedSet.add(val);
      }
    } catch {
      /* ignore */
    }
  }
  return protectedSet;
}

export function scanBackupDirectory(dir, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const repoRoot = opts.repoRoot ?? ROOT;
  const config = readBackupRetentionConfig(dir);
  if (!existsSync(dir)) {
    return {
      exists: false,
      daily: [],
      updateSnapshots: [],
      restoreSnapshots: [],
      envSnapshots: [],
      totalBytes: 0,
      freeBytes: null,
      config,
    };
  }
  const dirStat = lstatSync(dir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error(`Folder backup tidak valid atau berupa symlink: ${dir}`);
  }

  const protectedDirs = getProtectedSnapshotDirs(dir, repoRoot);
  if (opts.protectedDirs) {
    for (const d of opts.protectedDirs) protectedDirs.add(d);
  }

  const groups = new Map();
  const updateSnapshots = [];
  const restoreSnapshots = [];
  const envSnapshots = [];
  let totalBytes = 0;

  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) continue;
    if (st.isFile()) {
      const mData = BACKUP_DATA_FILE_RE.exec(name);
      const mSha = BACKUP_SHA_FILE_RE.exec(name);
      if (mData) {
        const [, kind, stamp] = mData;
        if (!groups.has(stamp)) {
          groups.set(stamp, { db: null, uploads: null, sha: null, mtimeMs: 0, files: [] });
        }
        const g = groups.get(stamp);
        g[kind] = { name, size: st.size, mtimeMs: st.mtimeMs };
        g.mtimeMs = Math.max(g.mtimeMs, st.mtimeMs);
        g.files.push(name);
        totalBytes += st.size;
      } else if (mSha) {
        const [, stamp] = mSha;
        if (!groups.has(stamp)) {
          groups.set(stamp, { db: null, uploads: null, sha: null, mtimeMs: 0, files: [] });
        }
        const g = groups.get(stamp);
        g.sha = { name, size: st.size, mtimeMs: st.mtimeMs };
        g.mtimeMs = Math.max(g.mtimeMs, st.mtimeMs);
        g.files.push(name);
        totalBytes += st.size;
      }
    } else if (st.isDirectory()) {
      if (name.startsWith("main-")) {
        const sz = getDirSize(full);
        totalBytes += sz;
        updateSnapshots.push({
          name,
          mtimeMs: st.mtimeMs,
          ageDays: Math.max(0, (nowMs - st.mtimeMs) / 86400000),
          size: sz,
          protected: protectedDirs.has(name),
        });
      } else if (name.startsWith("before-restore-")) {
        const sz = getDirSize(full);
        totalBytes += sz;
        restoreSnapshots.push({
          name,
          mtimeMs: st.mtimeMs,
          ageDays: Math.max(0, (nowMs - st.mtimeMs) / 86400000),
          size: sz,
          protected: protectedDirs.has(name),
        });
      } else if (name === "env-snapshots") {
        for (const subName of readdirSync(full)) {
          const subFull = path.join(full, subName);
          const subStat = lstatSync(subFull);
          if (subStat.isSymbolicLink() || !subStat.isFile() || !subName.startsWith("env-")) continue;
          totalBytes += subStat.size;
          envSnapshots.push({
            name: subName,
            mtimeMs: subStat.mtimeMs,
            ageDays: Math.max(0, (nowMs - subStat.mtimeMs) / 86400000),
            size: subStat.size,
          });
        }
      }
    }
  }

  const daily = [...groups.keys()]
    .sort()
    .reverse()
    .map((stamp) => {
      const g = groups.get(stamp);
      const dbSize = g.db ? g.db.size : 0;
      const uploadsSize = g.uploads ? g.uploads.size : 0;
      const shaSize = g.sha ? g.sha.size : 0;
      return {
        stamp,
        mtimeMs: g.mtimeMs,
        ageDays: Math.max(0, (nowMs - g.mtimeMs) / 86400000),
        dbFile: g.db ? g.db.name : null,
        uploadsFile: g.uploads ? g.uploads.name : null,
        shaFile: g.sha ? g.sha.name : null,
        dbSize,
        uploadsSize,
        totalSize: dbSize + uploadsSize + shaSize,
        hasSha: Boolean(g.sha),
        complete: Boolean(g.db && g.uploads),
        files: g.files.sort(),
      };
    });

  updateSnapshots.sort((a, b) => b.mtimeMs - a.mtimeMs);
  restoreSnapshots.sort((a, b) => b.mtimeMs - a.mtimeMs);
  envSnapshots.sort((a, b) => b.mtimeMs - a.mtimeMs);

  let freeBytes = null;
  try {
    const fsInfo = statfsSync(dir);
    freeBytes = Number(fsInfo.bavail) * Number(fsInfo.bsize);
  } catch {
    freeBytes = null;
  }

  return {
    exists: true,
    daily,
    updateSnapshots,
    restoreSnapshots,
    envSnapshots,
    totalBytes,
    freeBytes,
    config,
  };
}

export function deleteBackupStamps(dir, stamps) {
  if (!existsSync(dir)) throw new Error("Folder backup tidak ditemukan.");
  const dirStat = lstatSync(dir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error("Folder backup tidak valid atau berupa symlink.");
  }
  const deletedStamps = [];
  const deletedFiles = [];
  let freedBytes = 0;

  for (const stamp of stamps) {
    if (!STAMP_RE.test(stamp)) {
      throw new Error(`Format waktu backup tidak valid: ${stamp}`);
    }
    const matching = [];
    for (const fileName of readdirSync(dir)) {
      const full = path.join(dir, fileName);
      const st = lstatSync(full);
      if (st.isSymbolicLink() || !st.isFile()) continue;
      const mData = BACKUP_DATA_FILE_RE.exec(fileName);
      const mSha = BACKUP_SHA_FILE_RE.exec(fileName);
      if ((mData && mData[2] === stamp) || (mSha && mSha[1] === stamp)) {
        matching.push({ full, name: fileName, size: st.size });
      }
    }
    if (matching.length === 0) {
      throw new Error(`Berkas backup untuk waktu ${stamp} tidak ditemukan.`);
    }
    for (const item of matching) {
      unlinkSync(item.full);
      freedBytes += item.size;
      deletedFiles.push(item.name);
    }
    deletedStamps.push(stamp);
  }

  return { deletedStamps, deletedFiles, freedBytes };
}

export function pruneBackups(dir, options = {}) {
  const retentionDays = Number(options.retentionDays ?? 14);
  const keepMin = Number(options.keepMin ?? 3);
  const pruneSnapshots = Boolean(options.pruneSnapshots ?? false);
  const dryRun = Boolean(options.dryRun ?? false);
  const nowMs = options.nowMs ?? Date.now();
  const protectStamps = new Set(options.protectStamps || []);

  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new Error("Retensi hari tidak valid.");
  }
  if (!Number.isInteger(keepMin) || keepMin < 1) {
    throw new Error("Jumlah minimum backup harus >= 1.");
  }

  const scan = scanBackupDirectory(dir, {
    nowMs,
    repoRoot: options.repoRoot,
    protectedDirs: options.protectedDirs,
  });
  if (!scan.exists) {
    return { deletedSets: [], deletedSnapshots: [], deletedEnvSnaps: [], freedBytes: 0, candidates: [] };
  }

  const cutoffMs = nowMs - retentionDays * 86400000;
  const completeSets = scan.daily.filter((item) => item.complete);
  const deletedSets = [];
  const candidates = [];
  let freedBytes = 0;

  for (let i = 0; i < completeSets.length; i += 1) {
    const item = completeSets[i];
    if (i < keepMin || protectStamps.has(item.stamp)) continue;
    const allOlder = item.files.every((f) => {
      const full = path.join(dir, f);
      const st = lstatSync(full);
      return !st.isSymbolicLink() && st.isFile() && st.size > 0 && st.mtimeMs < cutoffMs;
    });
    if (!allOlder) continue;
    if (!dryRun) {
      for (const f of item.files) unlinkSync(path.join(dir, f));
    }
    deletedSets.push(item.stamp);
    candidates.push({ kind: "daily", name: item.stamp, size: item.totalSize });
    freedBytes += item.totalSize;
  }

  const deletedSnapshots = [];
  const deletedEnvSnaps = [];
  if (pruneSnapshots) {
    const keepSnaps = Math.max(3, keepMin);
    for (let i = 0; i < scan.updateSnapshots.length; i += 1) {
      const snap = scan.updateSnapshots[i];
      if (i < keepSnaps || snap.protected) continue;
      if (snap.mtimeMs < cutoffMs) {
        if (!dryRun) rmSync(path.join(dir, snap.name), { recursive: true, force: true });
        deletedSnapshots.push(snap.name);
        candidates.push({ kind: "snapshot", name: snap.name, size: snap.size });
        freedBytes += snap.size;
      }
    }

    const keepEnvs = Math.max(5, keepMin);
    for (let i = 0; i < scan.envSnapshots.length; i += 1) {
      const envSnap = scan.envSnapshots[i];
      if (i < keepEnvs) continue;
      if (envSnap.mtimeMs < cutoffMs) {
        if (!dryRun) unlinkSync(path.join(dir, "env-snapshots", envSnap.name));
        deletedEnvSnaps.push(envSnap.name);
        candidates.push({ kind: "env", name: envSnap.name, size: envSnap.size });
        freedBytes += envSnap.size;
      }
    }
  }

  return { deletedSets, deletedSnapshots, deletedEnvSnaps, freedBytes, candidates };
}

export function detectEnvironment(probe, forcedMode = "auto") {
  const env = parseEnvText(probe.envText || "");
  const containers = probe.dockerContainers || [];
  const hasLumaposContainer =
    containers.includes("lumapos-web") || containers.includes("lumapos-db");
  const dbUrl = env.DATABASE_URL || env.APP_DATABASE_URL || "";
  const installed = Boolean(probe.hasEnv || hasLumaposContainer || probe.hasLumaposService);

  const canDocker = Boolean(probe.dockerInstalled && probe.dockerComposeOk && probe.dockerDaemonUp);
  const canNative = Boolean(probe.hasNode && probe.nodeMajor >= 20 && probe.hasPsql);

  let mode = "native";
  let reason = "fallback-native";

  if (forcedMode === "docker" || forcedMode === "native") {
    mode = forcedMode;
    reason = "manual";
  } else if (installed) {
    if (hasLumaposContainer || dbUrl.includes("@lumapos-db:")) {
      mode = "docker";
      reason = "existing-docker";
    } else if (
      dbUrl.includes("@127.0.0.1:") ||
      dbUrl.includes("@localhost:") ||
      probe.hasLumaposService ||
      probe.hasNextBuild
    ) {
      mode = "native";
      reason = "existing-native";
    } else if (canDocker) {
      mode = "docker";
      reason = "docker-daemon";
    }
  } else if (canDocker) {
    mode = "docker";
    reason = "docker-daemon";
  } else {
    mode = "native";
    reason = "native-default";
  }

  const osLabel =
    probe.platform === "win32" ? "windows" : probe.platform === "darwin" ? "macos" : "linux";

  return {
    ...probe,
    env,
    osLabel,
    installed,
    mode,
    reason,
    canDocker,
    canNative,
  };
}

export function planSqlMigrations(
  allFiles,
  appliedFilenames,
  hasDeploymentsTable,
  hasLatestMarkerTable
) {
  const post14 = [...allFiles]
    .filter((f) => {
      const n = Number(f.split("-")[0]);
      return Number.isInteger(n) && n >= 15 && f.endsWith(".sql");
    })
    .sort((a, b) => Number(a.split("-")[0]) - Number(b.split("-")[0]));

  if (!hasDeploymentsTable) {
    if (hasLatestMarkerTable) {
      return {
        needsBootstrapRecord: true,
        toSeed: post14,
        pending: [],
      };
    }
    return {
      needsBootstrapRecord: true,
      toSeed: [],
      pending: post14,
    };
  }

  const appliedSet = new Set(appliedFilenames);
  const pending = post14.filter((f) => !appliedSet.has(f));
  return {
    needsBootstrapRecord: false,
    toSeed: [],
    pending,
  };
}

export function buildCronLine({ repoDir, rcloneRemote = "", hour = 2, minute = 0 }) {
  const h = Number(hour);
  const m = Number(minute);
  if (!Number.isInteger(h) || h < 0 || h > 23) throw new Error("Jam cron harus 0-23.");
  if (!Number.isInteger(m) || m < 0 || m > 59) throw new Error("Menit cron harus 0-59.");
  const remotePart = rcloneRemote ? `RCLONE_REMOTE="${rcloneRemote}" ` : "";
  return `${m} ${h} * * * umask 077 && ${remotePart}/bin/bash "${repoDir}/scripts/backup-lumapos.sh" >> /var/log/lumapos-backup.log 2>&1 # lumapos-auto-backup`;
}

export function removeCronLines(crontabText) {
  return (crontabText || "")
    .split(/\r?\n/)
    .filter((line) => !line.includes("lumapos-auto-backup") && !line.includes("/scripts/backup-lumapos.sh"))
    .join("\n")
    .trimEnd();
}

function commandExists(cmd) {
  const probe = process.platform === "win32" ? "where.exe" : "which";
  const r = spawnSync(probe, [cmd], { encoding: "utf8", stdio: "pipe" });
  return r.status === 0;
}

function runSync(cmd, args, opts = {}) {
  return spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT,
    encoding: "utf8",
    input: opts.input,
    env: opts.env || process.env,
    stdio: opts.inherit ? "inherit" : "pipe",
  });
}

function runChecked(cmd, args, opts = {}) {
  const r = runSync(cmd, args, { ...opts, inherit: opts.inherit ?? true });
  if (r.error || r.status !== 0) {
    const detail = r.stderr ? ` (${r.stderr.trim().split(/\r?\n/).pop()})` : "";
    throw new Error(`Perintah ${cmd} ${args[0] || ""} gagal${detail}.`);
  }
  return r;
}

function npmBin() {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

const useColor = Boolean(process.stdout.isTTY && !process.env.NO_COLOR);
const C = {
  accent: useColor ? "\x1b[38;5;141m" : "",
  info: useColor ? "\x1b[38;5;111m" : "",
  ok: useColor ? "\x1b[38;5;78m" : "",
  warn: useColor ? "\x1b[38;5;215m" : "",
  err: useColor ? "\x1b[38;5;203m" : "",
  dim: useColor ? "\x1b[38;5;245m" : "",
  bold: useColor ? "\x1b[1m" : "",
  reset: useColor ? "\x1b[0m" : "",
};

const ANSI_RE = /\x1b\[[0-9;]*m/g;
const visibleLen = (str) => String(str).replace(ANSI_RE, "").length;
const padVisible = (str, width, align = "left") => {
  const s = String(str);
  const diff = width - visibleLen(s);
  if (diff <= 0) return s;
  return align === "right" ? " ".repeat(diff) + s : s + " ".repeat(diff);
};

function drawBox(title, lines, color = C.accent, width = 64) {
  console.log(`${color}╭${"─".repeat(width)}╮${C.reset}`);
  if (title) {
    console.log(`${color}│${C.reset} ${padVisible(`${C.bold}${title}${C.reset}`, width - 2)} ${color}│${C.reset}`);
    console.log(`${color}├${"─".repeat(width)}┤${C.reset}`);
  }
  for (const line of lines) {
    console.log(`${color}│${C.reset} ${padVisible(line, width - 2)} ${color}│${C.reset}`);
  }
  console.log(`${color}╰${"─".repeat(width)}╯${C.reset}`);
}

function drawTable(headers, rows, aligns = []) {
  const widths = headers.map((h, col) =>
    Math.max(visibleLen(h), ...rows.map((r) => visibleLen(r[col] ?? "")))
  );
  const headerLine = headers.map((h, i) => padVisible(`${C.bold}${h}${C.reset}`, widths[i], aligns[i])).join("  ");
  const sepLine = widths.map((w) => "─".repeat(w)).join("  ");
  console.log(`  ${headerLine}`);
  console.log(`  ${C.dim}${sepLine}${C.reset}`);
  for (const row of rows) {
    const line = row.map((cell, i) => padVisible(cell ?? "", widths[i], aligns[i])).join("  ");
    console.log(`  ${line}`);
  }
}

function clearScreen() {
  if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[H");
}

async function runStep(label, cmd, args, opts = {}) {
  if (opts.verbose) {
    console.log(`${C.accent}-->${C.reset} ${label}`);
    runChecked(cmd, args, opts);
    return;
  }

  const startedAt = Date.now();
  const frames = ["|", "/", "-", "\\"];
  let idx = 0;
  let output = "";

  await new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd || ROOT,
      env: opts.env || process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (d) => {
      output += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      output += d.toString("utf8");
    });

    let timer = null;
    if (process.stdout.isTTY) {
      timer = setInterval(() => {
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        process.stdout.write(
          `\r  ${C.accent}[${frames[idx++ % 4]}]${C.reset} ${label} ${C.dim}(${sec}s)${C.reset}\x1b[K`
        );
      }, 250);
    } else {
      console.log(`  [..] ${label}...`);
    }

    const finish = (code, errMsg) => {
      if (timer) clearInterval(timer);
      const sec = Math.floor((Date.now() - startedAt) / 1000);
      if (code === 0) {
        if (process.stdout.isTTY) {
          process.stdout.write(`\r  ${C.ok}[✓]${C.reset} ${label} ${C.dim}(${sec}s)${C.reset}\x1b[K\n`);
        } else {
          console.log(`  [OK] ${label} (${sec}s)`);
        }
        resolve();
        return;
      }
      if (process.stdout.isTTY) {
        process.stdout.write(`\r  ${C.err}[✗]${C.reset} ${label} ${C.dim}(${sec}s)${C.reset}\x1b[K\n`);
      } else {
        console.log(`  [GAGAL] ${label} (${sec}s)`);
      }
      const errLog = path.join(os.tmpdir(), "lumapos-last-error.log");
      try {
        writeFileSync(errLog, output || errMsg || "", { mode: 0o600 });
      } catch {
        /* ignore */
      }
      const tail = (output || errMsg || "").trim().split(/\r?\n/).slice(-25);
      if (tail.length > 0 && tail[0] !== "") {
        console.error(`${C.err}  25 baris terakhir log error (${errLog}):${C.reset}`);
        for (const line of tail) console.error(`    ${line}`);
      }
      reject(new Error(`${label} gagal.`));
    };

    child.on("error", (err) => finish(1, err.message));
    child.on("exit", (code) => finish(code ?? 1));
  });
}

function psqlBin() {
  return process.platform === "win32" ? "psql.exe" : "psql";
}

function pgDumpBin() {
  return process.platform === "win32" ? "pg_dump.exe" : "pg_dump";
}

function backupDir() {
  return process.env.BACKUP_DIR
    ? path.resolve(process.env.BACKUP_DIR)
    : path.join(os.homedir(), "lumapos-backups");
}

function formatStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(
    date.getHours()
  )}${pad(date.getMinutes())}`;
}

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

function isScheduleConfigured() {
  if (process.platform === "win32") {
    const r = runSync("schtasks.exe", ["/Query", "/TN", "LumaPOS-AutoBackup"]);
    return r.status === 0;
  }
  const r = runSync("crontab", ["-l"]);
  if (r.status !== 0 || !r.stdout) return false;
  return r.stdout.split(/\r?\n/).some((l) => l.includes("lumapos-auto-backup") || l.includes("/scripts/backup-lumapos.sh"));
}

function probeSystem() {
  const envPath = path.join(ROOT, ".env.local");
  const hasEnv = existsSync(envPath);
  const envText = hasEnv ? readFileSync(envPath, "utf8") : "";
  const dockerInstalled = commandExists("docker");
  let dockerComposeOk = false;
  let dockerDaemonUp = false;
  let dockerContainers = [];

  if (dockerInstalled) {
    const comp = runSync("docker", ["compose", "version"]);
    dockerComposeOk = comp.status === 0;
    const info = runSync("docker", ["info", "--format", "{{.ServerVersion}}"]);
    dockerDaemonUp = info.status === 0;
    if (dockerDaemonUp) {
      const ps = runSync("docker", ["ps", "-a", "--format", "{{.Names}}"]);
      if (ps.status === 0 && ps.stdout) {
        dockerContainers = ps.stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
    }
  }

  let hasLumaposService = false;
  const hasSystemd =
    process.platform === "linux" &&
    commandExists("systemctl") &&
    existsSync("/run/systemd/system");
  if (hasSystemd) {
    hasLumaposService = existsSync("/etc/systemd/system/lumapos.service");
  }

  const hasRclone = commandExists("rclone");
  let rcloneRemotes = [];
  if (hasRclone) {
    const rem = runSync("rclone", ["listremotes"]);
    if (rem.status === 0 && rem.stdout) {
      rcloneRemotes = rem.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }

  return {
    platform: process.platform,
    hasEnv,
    envText,
    dockerInstalled,
    dockerComposeOk,
    dockerDaemonUp,
    dockerContainers,
    hasNode: true,
    nodeMajor: Number(process.versions.node.split(".")[0]),
    hasPsql: commandExists(psqlBin()),
    hasPgDump: commandExists(pgDumpBin()),
    hasSystemd,
    hasLumaposService,
    hasRclone,
    rcloneRemotes,
    hasCloudflared: commandExists("cloudflared"),
    hasNextBuild: existsSync(path.join(ROOT, ".next", "BUILD_ID")),
  };
}

async function checkWebHealth(url = "http://127.0.0.1:3200/api/health", timeoutMs = 2500) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { ok: false, status: res.status };
    const data = await res.json();
    return {
      ok: data?.status === "ok" && data?.database === "connected",
      data,
    };
  } catch {
    return { ok: false };
  }
}

async function waitForHealth(maxSeconds = 25) {
  for (let i = 0; i < maxSeconds; i += 1) {
    const health = await checkWebHealth();
    if (health.ok) return true;
    await wait(1000);
  }
  return false;
}

function writeAtomic(targetPath, buffer, mode = 0o600) {
  const dir = path.dirname(targetPath);
  const tmp = path.join(dir, `.tmp.${path.basename(targetPath)}.${process.pid}`);
  writeFileSync(tmp, buffer, { mode });
  renameSync(tmp, targetPath);
  if (process.platform !== "win32") {
    try {
      chmodSync(targetPath, mode);
    } catch {
      /* ignore */
    }
  }
}

async function ask(rl, promptText, defaultAnswer = "") {
  if (!rl) return defaultAnswer;
  const answer = await rl.question(promptText);
  const trimmed = answer.trim();
  return trimmed === "" ? defaultAnswer : trimmed;
}

async function askHiddenPassword(promptText) {
  if (process.platform === "win32") {
    const ps = runSync("powershell.exe", [
      "-NoProfile",
      "-Command",
      `$p = Read-Host '${promptText.replace(/'/g, "''")}' -AsSecureString; [System.Net.NetworkCredential]::new('', $p).Password`,
    ]);
    if (ps.status === 0) return ps.stdout.replace(/\r?\n$/, "");
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(`${promptText}: `);
  } finally {
    rl.close();
  }
}

function runAsRoot(args) {
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    return runSync(args[0], args.slice(1), { inherit: true });
  }
  if (commandExists("sudo")) {
    return runSync("sudo", args, { inherit: true });
  }
  throw new Error("Membutuhkan hak root/sudo untuk mengelola layanan systemd.");
}

function setupSystemdService() {
  if (process.platform !== "linux" || !existsSync("/run/systemd/system")) {
    console.log("[INFO] systemd tidak tersedia di lingkungan ini.");
    return;
  }
  const nodePath = process.execPath;
  const currentUser = process.env.SUDO_USER || os.userInfo().username || "root";
  const unit = `[Unit]
Description=LumaPOS POS & Akuntansi
After=network.target postgresql.service

[Service]
Type=simple
User=${currentUser}
WorkingDirectory=${ROOT}
Environment=NODE_ENV=production
ExecStart=${nodePath} node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3200
Restart=on-failure
RestartSec=5
UMask=0077

[Install]
WantedBy=multi-user.target
`;
  const tmpUnit = path.join(os.tmpdir(), `lumapos-${process.pid}.service`);
  writeFileSync(tmpUnit, unit, "utf8");
  try {
    runAsRoot(["cp", tmpUnit, "/etc/systemd/system/lumapos.service"]);
    runAsRoot(["systemctl", "daemon-reload"]);
    runAsRoot(["systemctl", "enable", "--now", "lumapos.service"]);
    console.log(`${C.ok}[✓]${C.reset} Layanan auto-start systemd (lumapos.service) aktif.`);
  } finally {
    rmSync(tmpUnit, { force: true });
  }
}

async function cmdInstall(opts, envInfo, rl) {
  const targetMode = opts.mode !== "auto" ? opts.mode : envInfo.mode;
  const installArgs = [path.join(ROOT, "scripts", "install.mjs")];

  if (opts.mode === "docker") {
    runChecked(process.execPath, [...installArgs, "docker", ...(opts.verbose ? ["--verbose"] : [])]);
    return;
  }

  if (existsSync(path.join(ROOT, ".env.local"))) {
    throw new Error("Konfigurasi .env.local sudah ada. Gunakan menu [2] Update atau [13] Reset Data.");
  }

  if (targetMode === "docker") {
    if (!envInfo.canDocker) {
      console.log(`${C.err}[ERROR] Docker Compose v2 atau Docker daemon belum aktif.${C.reset}`);
      console.log("        Pasang/nyalakan Docker terlebih dahulu, atau jalankan dengan --mode native.");
      process.exitCode = 1;
      return;
    }
    runChecked(process.execPath, [...installArgs, "docker", ...(opts.verbose ? ["--verbose"] : [])]);
    return;
  }

  if (!envInfo.hasPsql) {
    console.log(`${C.err}[ERROR] PostgreSQL 16 (psql) tidak ditemukan di PATH.${C.reset}`);
    if (process.platform === "win32") {
      console.log("        Pasang PostgreSQL 16 untuk Windows dan tambahkan folder bin ke PATH.");
    } else {
      console.log("        Pasang Node.js 24 & PostgreSQL 16 terlebih dahulu (lihat README.md).");
    }
    process.exitCode = 1;
    return;
  }
  if (envInfo.nodeMajor < 24) {
    throw new Error(`Dibutuhkan Node.js 24+ untuk instalasi native (terdeteksi v${envInfo.nodeMajor}).`);
  }

  drawBox("LUMAPOS · INSTALASI NATIVE (TANPA DOCKER)", [
    `OS        : ${envInfo.osLabel}`,
    `Direktori : ${ROOT}`,
  ]);

  await runStep("Memasang dependensi npm (npm ci)", npmBin(), ["ci", "--no-audit", "--no-fund", "--loglevel=error"], {
    verbose: opts.verbose,
  });

  let setupPassword = process.env.LUMAPOS_SETUP_PASSWORD || "";
  if (!setupPassword) {
    if (opts.nonInteractive) {
      throw new Error("Setel LUMAPOS_SETUP_PASSWORD untuk instalasi native non-interaktif.");
    }
    setupPassword = await askHiddenPassword("Sandi administrator PostgreSQL lokal (postgres)");
  }

  const childEnv = { ...process.env, LUMAPOS_SETUP_PASSWORD: setupPassword };
  const installRes = runSync(
    process.execPath,
    [...installArgs, "native", ...(opts.verbose ? ["--verbose"] : [])],
    { env: childEnv, inherit: true }
  );
  setupPassword = "";
  if (installRes.status !== 0) throw new Error("Inisialisasi database gagal.");

  await runStep("Membangun aplikasi produksi (npm run build)", npmBin(), ["run", "build"], {
    verbose: opts.verbose,
  });

  if (process.platform === "linux" && envInfo.hasSystemd && opts.systemd !== false) {
    let wantSystemd = opts.systemd === true;
    if (!wantSystemd && !opts.nonInteractive) {
      const ans = await ask(rl, "Pasang layanan auto-start systemd (lumapos.service)? [Y/n]: ", "y");
      wantSystemd = /^y(a|es)?$/i.test(ans);
    }
    if (wantSystemd) {
      setupSystemdService();
    }
  }

  drawBox(
    "INSTALASI LUMAPOS SELESAI",
    [
      `Jalankan Manual : ${npmBin()} start -- --hostname 127.0.0.1`,
      `Alamat Web      : ${C.info}http://localhost:3200/login${C.reset}`,
      "Super Admin     : superadmin (sandi ada di .env.local)",
    ],
    C.ok
  );
}

function listBackupSets(dir) {
  const scan = scanBackupDirectory(dir);
  return scan.daily.map((d) => ({
    stamp: d.stamp,
    hasSha: d.hasSha,
    items: d.files,
  }));
}

async function cmdBackup(opts, envInfo, rl) {
  const dir = backupDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  let remote = process.env.RCLONE_REMOTE || "";
  if (!remote && !opts.nonInteractive && envInfo.rcloneRemotes.length > 0) {
    console.log("Remote rclone terdeteksi:", envInfo.rcloneRemotes.join(", "));
    const ans = await ask(
      rl,
      `Unggah juga ke rclone? Ketik nama tujuan (mis. ${envInfo.rcloneRemotes[0]}lumapos-backups) atau Enter untuk lokal saja: `,
      ""
    );
    remote = ans;
  }

  if (envInfo.mode === "docker" && process.platform !== "win32") {
    const childEnv = { ...process.env, BACKUP_DIR: dir };
    if (remote) childEnv.RCLONE_REMOTE = remote;
    await runStep(
      remote ? `Backup data + unggah ke ${remote}` : "Backup data lokal (DB + uploads + SHA-256)",
      "bash",
      [path.join(ROOT, "scripts", "backup-lumapos.sh")],
      { env: childEnv, verbose: opts.verbose }
    );
    return;
  }

  const stamp = formatStamp();
  const shaLines = [];
  const produced = [];

  if (envInfo.mode === "docker") {
    const dbUser = envInfo.env.POSTGRES_USER || "lumapos";
    const dbName = envInfo.env.POSTGRES_DB || "lumapos_db";
    const dbOut = path.join(dir, `lumapos-db-${stamp}.sql.gz`);
    const upOut = path.join(dir, `lumapos-uploads-${stamp}.tar.gz`);

    console.log(`${C.accent}[1/3]${C.reset} Mengambil dump PostgreSQL container lumapos-db...`);
    const dumpRes = spawnSync(
      "docker",
      ["exec", "lumapos-db", "pg_dump", "-U", dbUser, "-d", dbName, "--no-owner", "--no-acl"],
      { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 }
    );
    if (dumpRes.status !== 0) throw new Error("Dump PostgreSQL dari container gagal.");
    writeFileSync(dbOut, gzipSync(dumpRes.stdout, { level: 9 }), { mode: 0o600 });
    produced.push(dbOut);

    console.log(`${C.accent}[2/3]${C.reset} Mengarsipkan folder /app/uploads dari lumapos-web...`);
    const tarRes = spawnSync("docker", ["exec", "lumapos-web", "tar", "-czf", "-", "-C", "/app", "uploads"], {
      cwd: ROOT,
      maxBuffer: 256 * 1024 * 1024,
    });
    if (tarRes.status !== 0) throw new Error("Arsip unggahan dari container gagal.");
    writeFileSync(upOut, tarRes.stdout, { mode: 0o600 });
    produced.push(upOut);
  } else {
    if (!envInfo.hasPgDump) throw new Error("pg_dump tidak ditemukan di PATH.");
    const dbOut = path.join(dir, `lumapos-db-${stamp}.dump`);
    let pgPass = process.env.PGPASSWORD || "";
    if (!pgPass && !opts.nonInteractive) {
      pgPass = await askHiddenPassword("Sandi administrator PostgreSQL (postgres) untuk pg_dump");
    }
    console.log(`${C.accent}[1/3]${C.reset} Mengambil dump PostgreSQL lokal (lumapos_db)...`);
    const dumpRes = runSync(
      pgDumpBin(),
      ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", "lumapos_db", "-Fc", "-f", dbOut],
      { env: { ...process.env, PGPASSWORD: pgPass }, inherit: true }
    );
    pgPass = "";
    if (dumpRes.status !== 0) throw new Error("pg_dump database gagal.");
    produced.push(dbOut);

    const uploadDir = path.resolve(ROOT, envInfo.env.UPLOAD_DIR || "./uploads");
    if (existsSync(uploadDir)) {
      if (process.platform === "win32") {
        const zipOut = path.join(dir, `lumapos-uploads-${stamp}.zip`);
        console.log(`${C.accent}[2/3]${C.reset} Mengarsipkan folder unggahan (${uploadDir})...`);
        runChecked("powershell.exe", [
          "-NoProfile",
          "-Command",
          `Compress-Archive -Path '${uploadDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipOut.replace(/'/g, "''")}' -Force`,
        ]);
        produced.push(zipOut);
      } else {
        const tarOut = path.join(dir, `lumapos-uploads-${stamp}.tar.gz`);
        console.log(`${C.accent}[2/3]${C.reset} Mengarsipkan folder unggahan (${uploadDir})...`);
        runChecked("tar", ["-czf", tarOut, "-C", path.dirname(uploadDir), path.basename(uploadDir)]);
        produced.push(tarOut);
      }
    }
  }

  for (const f of produced) {
    shaLines.push(`${sha256File(f)}  ${path.basename(f)}`);
  }
  const shaPath = path.join(dir, `lumapos-${stamp}.sha256`);
  writeFileSync(shaPath, shaLines.join("\n") + "\n", { mode: 0o600 });
  produced.push(shaPath);
  console.log(`${C.ok}[✓]${C.reset} Backup tersimpan di ${dir} (${stamp}).`);

  if (remote) {
    if (!envInfo.hasRclone) throw new Error("rclone tidak ditemukan di PATH.");
    for (const f of produced) {
      runChecked("rclone", ["copy", f, remote, "--immutable"]);
    }
    console.log(`${C.ok}[✓]${C.reset} Seluruh berkas backup terkirim ke ${remote}.`);
  }

  // Jalankan auto-prune retensi HANYA setelah backup & rclone sukses
  const cfg = readBackupRetentionConfig(dir);
  const pruned = pruneBackups(dir, {
    retentionDays: opts.days ?? cfg.retentionDays,
    keepMin: opts.keepMin ?? cfg.keepMin,
    pruneSnapshots: opts.includeSnapshots ?? cfg.pruneSnapshots,
    protectStamps: [stamp],
  });
  if (pruned.deletedSets.length > 0 || pruned.deletedSnapshots.length > 0 || pruned.deletedEnvSnaps.length > 0) {
    console.log(
      `${C.dim}  [Retensi] Dihapus ${pruned.deletedSets.length} set lama, ${pruned.deletedSnapshots.length} snapshot update, ${pruned.deletedEnvSnaps.length} salinan env (bebas ${formatBytes(pruned.freedBytes)}).${C.reset}`
    );
  }
}

function renderBackupOverview(dir) {
  const scan = scanBackupDirectory(dir);
  const cfg = scan.config;
  const retText = cfg.configured
    ? `${C.ok}Aktif${C.reset}: hapus > ${cfg.retentionDays} hari (min ${cfg.keepMin} set${cfg.pruneSnapshots ? ", + snapshot" : ""})`
    : `${C.dim}Bawaan: ${cfg.retentionDays} hari, min ${cfg.keepMin} set (belum disimpan)${C.reset}`;
  const freeText = scan.freeBytes !== null ? formatBytes(scan.freeBytes) : "-";

  drawBox("LUMAPOS · KELOLA DATA BACKUP", [
    `Folder Backup : ${dir}`,
    `Retensi Auto  : ${retText}`,
    `Total Terpakai: ${formatBytes(scan.totalBytes)}  |  Sisa Disk: ${freeText}`,
  ]);

  console.log("");
  if (!scan.exists || scan.daily.length === 0) {
    console.log(`  ${C.dim}(Belum ada arsip backup harian di folder ini)${C.reset}`);
  } else {
    const rows = scan.daily.map((d, i) => {
      const age = d.ageDays >= 1 ? `${Math.floor(d.ageDays)}h` : "hari ini";
      const integrity = !d.complete
        ? `${C.err}TIDAK LENGKAP${C.reset}`
        : d.hasSha
        ? `${C.ok}SHA-256 ada${C.reset}`
        : `${C.warn}tanpa SHA-256${C.reset}`;
      return [
        String(i + 1),
        d.stamp,
        age,
        formatBytes(d.dbSize),
        formatBytes(d.uploadsSize),
        formatBytes(d.totalSize),
        integrity,
      ];
    });
    drawTable(
      ["No", "Waktu Backup", "Umur", "DB", "Uploads", "Total", "Integritas"],
      rows,
      ["right", "left", "right", "right", "right", "right", "left"]
    );
  }
  console.log("");
  console.log(
    `  ${C.dim}Snapshot lain : ${scan.updateSnapshots.length} pra-update (main-*) · ${scan.restoreSnapshots.length} pra-restore · ${scan.envSnapshots.length} salinan .env${C.reset}`
  );
  return scan;
}

function verifyBackupStamps(dir, items) {
  let failures = 0;
  for (const item of items) {
    if (!item.complete) {
      console.log(`  ${C.err}[✗]${C.reset} ${item.stamp} — pasangan DB/uploads tidak lengkap.`);
      failures += 1;
      continue;
    }
    if (!item.hasSha) {
      console.log(`  ${C.warn}[!]${C.reset} ${item.stamp} — tanpa berkas .sha256 (integritas tidak dapat diverifikasi).`);
      continue;
    }
    const shaLines = readFileSync(path.join(dir, item.shaFile), "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    const valid = shaLines.every((line) => {
      const [expected, file] = line.trim().split(/\s+/);
      const target = path.join(dir, file);
      return existsSync(target) && sha256File(target) === expected;
    });
    if (valid) {
      console.log(`  ${C.ok}[✓]${C.reset} ${item.stamp} — SHA-256 valid.`);
    } else {
      console.log(`  ${C.err}[✗]${C.reset} ${item.stamp} — SHA-256 TIDAK COCOK!`);
      failures += 1;
    }
  }
  if (failures > 0) throw new Error(`${failures} backup gagal verifikasi.`);
}

async function configureRetentionPrompt(dir, rl) {
  const cur = readBackupRetentionConfig(dir);
  console.log(`${C.bold}Pengaturan Hapus Backup Otomatis:${C.reset}`);
  const daysRaw = await ask(rl, `  Hapus backup lebih lama dari berapa hari? (1-3650, default ${cur.retentionDays}): `, String(cur.retentionDays));
  const keepRaw = await ask(rl, `  Minimal berapa backup terbaru selalu disimpan? (1-100, default ${cur.keepMin}): `, String(cur.keepMin));
  const snapRaw = await ask(
    rl,
    `  Ikut bersihkan snapshot pra-update (main-*) & env lama? [y/N] (saat ini: ${cur.pruneSnapshots ? "Ya" : "Tidak"}): `,
    cur.pruneSnapshots ? "y" : "n"
  );
  const days = Number(daysRaw);
  const keepMin = Number(keepRaw);
  if (!Number.isInteger(days) || days < 1 || days > 999999) throw new Error("Jumlah hari tidak valid.");
  if (!Number.isInteger(keepMin) || keepMin < 1 || keepMin > 999) throw new Error("Jumlah minimum backup tidak valid.");
  const saved = writeBackupRetentionConfig(dir, {
    retentionDays: days,
    keepMin,
    pruneSnapshots: /^y(a|es)?$/i.test(snapRaw),
  });
  console.log(
    `${C.ok}[✓]${C.reset} Kebijakan retensi disimpan: hapus > ${saved.retentionDays} hari, simpan min ${saved.keepMin} set${
      saved.pruneSnapshots ? ", ikut bersihkan snapshot update" : ""
    }.`
  );
  return saved;
}

async function runManualPruneFlow(dir, opts, rl) {
  const cur = readBackupRetentionConfig(dir);
  const retentionDays = opts.days ?? cur.retentionDays;
  const keepMin = opts.keepMin ?? cur.keepMin;
  const pruneSnapshots = opts.includeSnapshots ?? cur.pruneSnapshots;

  const preview = pruneBackups(dir, {
    retentionDays,
    keepMin,
    pruneSnapshots,
    dryRun: true,
  });

  if (preview.candidates.length === 0) {
    console.log(
      `${C.info}[INFO]${C.reset} Tidak ada backup lama yang memenuhi syarat hapus (> ${retentionDays} hari, menjaga min ${keepMin} set terbaru).`
    );
    return;
  }

  console.log(
    `${C.warn}Kandidat yang akan dihapus (> ${retentionDays} hari, menjaga min ${keepMin} set terbaru):${C.reset}`
  );
  for (const c of preview.candidates) {
    console.log(`  - [${c.kind}] ${c.name} (${formatBytes(c.size)})`);
  }
  console.log(`  Total ruang yang akan dibebaskan: ${C.bold}${formatBytes(preview.freedBytes)}${C.reset}`);

  if (opts.dryRun) {
    console.log(`${C.info}[DRY-RUN]${C.reset} Simulasi saja — tidak ada berkas yang dihapus.`);
    return;
  }

  let confirmed = opts.nonInteractive;
  if (!confirmed) {
    const ans = await ask(rl, "Lanjutkan hapus permanen kandidat di atas? [y/N]: ", "n");
    confirmed = /^y(a|es)?$/i.test(ans);
  }
  if (!confirmed) {
    console.log("Pembersihan backup lama dibatalkan.");
    return;
  }

  const res = pruneBackups(dir, { retentionDays, keepMin, pruneSnapshots, dryRun: false });
  console.log(
    `${C.ok}[✓]${C.reset} Selesai: ${res.deletedSets.length} set backup, ${res.deletedSnapshots.length} snapshot update, ${res.deletedEnvSnaps.length} salinan env dihapus (bebas ${formatBytes(res.freedBytes)}).`
  );
}

async function cmdBackups(opts, envInfo, rl) {
  const dir = backupDir();
  const action = (opts.subArgs[0] || "").toLowerCase();

  if (action === "list" || opts.nonInteractive) {
    if (action === "delete") {
      const stamps = opts.subArgs.slice(1);
      if (stamps.length === 0) throw new Error("Berikan waktu backup (stamp) untuk dihapus.");
      const res = deleteBackupStamps(dir, stamps);
      console.log(`${C.ok}[✓]${C.reset} ${res.deletedStamps.length} set backup dihapus (bebas ${formatBytes(res.freedBytes)}).`);
      return;
    }
    if (action === "prune") {
      await runManualPruneFlow(dir, opts, rl);
      return;
    }
    if (action === "verify") {
      const scan = scanBackupDirectory(dir);
      const stamp = opts.subArgs[1];
      const targets = stamp ? scan.daily.filter((d) => d.stamp === stamp) : scan.daily;
      if (targets.length === 0) throw new Error("Tidak ada backup yang cocok untuk diverifikasi.");
      verifyBackupStamps(dir, targets);
      return;
    }
    if (action === "retention") {
      const cfg = readBackupRetentionConfig(dir);
      console.log(
        `Retensi otomatis (${path.join(dir, BACKUP_CONF_NAME)}): > ${cfg.retentionDays} hari, simpan min ${cfg.keepMin} set, snapshot update: ${cfg.pruneSnapshots ? "Ya" : "Tidak"}`
      );
      return;
    }
    renderBackupOverview(dir);
    return;
  }

  if (action === "delete") {
    const stamps = opts.subArgs.slice(1);
    if (stamps.length > 0) {
      if (!opts.nonInteractive) {
        const ans = await ask(rl, `Hapus permanen backup (${stamps.join(", ")})? [y/N]: `, "n");
        if (!/^y(a|es)?$/i.test(ans)) {
          console.log("Penghapusan dibatalkan.");
          return;
        }
      }
      const res = deleteBackupStamps(dir, stamps);
      console.log(`${C.ok}[✓]${C.reset} ${res.deletedStamps.length} set backup dihapus (bebas ${formatBytes(res.freedBytes)}).`);
      return;
    }
  } else if (action === "prune") {
    await runManualPruneFlow(dir, opts, rl);
    return;
  } else if (action === "verify") {
    const scan = scanBackupDirectory(dir);
    const stamp = opts.subArgs[1];
    const targets = stamp ? scan.daily.filter((d) => d.stamp === stamp) : scan.daily;
    if (targets.length === 0) throw new Error("Tidak ada backup yang cocok untuk diverifikasi.");
    verifyBackupStamps(dir, targets);
    return;
  } else if (action === "retention") {
    await configureRetentionPrompt(dir, rl);
    return;
  }

  while (true) {
    const scan = renderBackupOverview(dir);
    console.log("");
    console.log("  [1] Verifikasi Integritas (SHA-256)    [4] Atur Hapus Backup Otomatis");
    console.log("  [2] Hapus Backup Tertentu              [5] Buat Backup Baru Sekarang");
    console.log("  [3] Bersihkan Backup Lama Sekarang     [0] Kembali ke Menu Utama");
    const sub = await ask(rl, "\nPilihan [0-5]: ", "0");
    if (sub === "0" || sub.toLowerCase() === "q") break;
    console.log("");
    if (sub === "1") {
      if (scan.daily.length === 0) {
        console.log(`${C.dim}Belum ada backup untuk diverifikasi.${C.reset}`);
      } else {
        const sel = await ask(rl, "Nomor backup yang dicek (atau 'all' untuk semua, Enter batal): ", "");
        if (sel) {
          const targets =
            sel.toLowerCase() === "all"
              ? scan.daily
              : parseSelectionIndices(sel, scan.daily.length).map((i) => scan.daily[i - 1]);
          verifyBackupStamps(dir, targets);
        }
      }
    } else if (sub === "2") {
      if (scan.daily.length === 0) {
        console.log(`${C.dim}Belum ada backup untuk dihapus.${C.reset}`);
      } else {
        const sel = await ask(
          rl,
          `Masukkan nomor backup yang ingin dihapus (mis. 3 atau 2,4 atau 5-${scan.daily.length}, Enter batal): `,
          ""
        );
        if (sel) {
          const idxs = parseSelectionIndices(sel, scan.daily.length);
          const targets = idxs.map((i) => scan.daily[i - 1]);
          const totalFreed = targets.reduce((acc, x) => acc + x.totalSize, 0);
          console.log(`${C.warn}Backup yang akan dihapus permanen:${C.reset}`);
          for (const t of targets) {
            console.log(`  - ${t.stamp} (${formatBytes(t.totalSize)}: ${t.files.join(", ")})`);
          }
          console.log(`  Total ruang yang akan dibebaskan: ${C.bold}${formatBytes(totalFreed)}${C.reset}`);
          const confirm = await ask(rl, "Yakin hapus permanen? [y/N]: ", "n");
          if (/^y(a|es)?$/i.test(confirm)) {
            const res = deleteBackupStamps(
              dir,
              targets.map((t) => t.stamp)
            );
            console.log(
              `${C.ok}[✓]${C.reset} ${res.deletedStamps.length} set backup dihapus (bebas ${formatBytes(res.freedBytes)}).`
            );
          } else {
            console.log("Penghapusan dibatalkan.");
          }
        }
      }
    } else if (sub === "3") {
      await runManualPruneFlow(dir, opts, rl);
    } else if (sub === "4") {
      await configureRetentionPrompt(dir, rl);
    } else if (sub === "5") {
      await cmdBackup(opts, envInfo, rl);
    } else {
      console.log(`${C.warn}Pilihan tidak dikenal.${C.reset}`);
    }
    if (process.stdout.isTTY) {
      await ask(rl, `\n${C.dim}Tekan Enter untuk lanjut...${C.reset}`, "");
    }
  }
}

async function cmdRestore(opts, envInfo) {
  if (envInfo.mode === "docker" && process.platform !== "win32") {
    runChecked("bash", [path.join(ROOT, "restore.sh"), ...opts.subArgs]);
    return;
  }
  const dir = backupDir();
  const sets = listBackupSets(dir);
  console.log(`Daftar backup di ${dir}:`);
  if (sets.length === 0) {
    console.log("  (Belum ada arsip backup)");
    return;
  }
  for (const s of sets.slice(0, 10)) {
    let shaStatus = "tanpa .sha256";
    if (s.hasSha) {
      const lines = readFileSync(path.join(dir, `lumapos-${s.stamp}.sha256`), "utf8")
        .split(/\r?\n/)
        .filter(Boolean);
      const valid = lines.every((line) => {
        const [expected, file] = line.trim().split(/\s+/);
        const target = path.join(dir, file);
        return existsSync(target) && sha256File(target) === expected;
      });
      shaStatus = valid ? "SHA-256 VALID" : "SHA-256 TIDAK COCOK";
    }
    console.log(`  - ${s.stamp} | ${shaStatus} | ${s.items.join(", ")}`);
  }
  console.log("");
  console.log("Panduan pemulihan:");
  if (envInfo.mode === "docker") {
    console.log("  1) Hentikan web: docker compose --env-file .env.local stop lumapos-web");
    console.log("  2) Pulihkan DB : gzip -dc <file.sql.gz> | docker exec -i lumapos-db psql -U lumapos -d lumapos_db");
  } else {
    console.log("  1) Hentikan web LumaPOS.");
    console.log("  2) Pulihkan DB : pg_restore -h 127.0.0.1 -U postgres -d lumapos_db --clean --if-exists <file.dump>");
    console.log("  3) Terapkan ulang izin role dari db/admin/auth-role.sql, runtime-roles.sql, restore-access.sql.");
  }
}

function runDbSql(envInfo, sqlText, adminPassword = "") {
  if (envInfo.mode === "docker") {
    const dbUser = envInfo.env.POSTGRES_USER || "lumapos";
    const dbName = envInfo.env.POSTGRES_DB || "lumapos_db";
    const r = runSync(
      "docker",
      ["exec", "-i", "lumapos-db", "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", dbUser, "-d", dbName],
      { input: sqlText }
    );
    if (r.status !== 0) throw new Error(`Eksekusi SQL container gagal: ${r.stderr}`);
    return (r.stdout || "").trim();
  }
  const r = runSync(
    psqlBin(),
    ["-w", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-d", "lumapos_db"],
    {
      input: sqlText,
      env: { ...process.env, PGPASSWORD: adminPassword },
    }
  );
  if (r.status !== 0) throw new Error(`Eksekusi SQL lokal gagal: ${r.stderr}`);
  return (r.stdout || "").trim();
}

async function cmdUpdate(opts, envInfo) {
  if (!envInfo.hasEnv) {
    throw new Error(".env.local tidak ditemukan. Jalankan Install terlebih dahulu.");
  }
  if (existsSync(path.join(ROOT, ".git", "lumapos-restore.pending"))) {
    throw new Error("Restore sebelumnya belum selesai. Periksa bash restore.sh rollback terlebih dahulu.");
  }
  if (!opts.skipGit) {
    const remote = runSync("git", ["remote", "get-url", "origin"]).stdout.trim();
    if (!OFFICIAL_REPO_RE.test(remote)) {
      throw new Error(`Remote origin tidak sesuai (${remote}). Hanya repo resmi vnzzgthb/lumapos yang diizinkan.`);
    }
    const branch = runSync("git", ["branch", "--show-current"]).stdout.trim();
    if (branch !== "main") {
      throw new Error(`Saat ini berada di branch '${branch}'. Pindah ke branch 'main' terlebih dahulu.`);
    }
    const dirty = runSync("git", ["-c", "core.fileMode=false", "diff", "--quiet", "HEAD", "--"]);
    if (dirty.status !== 0) {
      throw new Error("Ada perubahan lokal yang belum di-commit. Update dibatalkan agar tidak menimpa file Anda.");
    }
    console.log(`${C.bold}Update LumaPOS (${envInfo.mode})${C.reset}`);
    await runStep("Mengambil pembaruan kode dari GitHub (main)", "git", ["fetch", "-q", "--no-tags", "origin", "refs/heads/main"], {
      verbose: opts.verbose,
    });
    await runStep(
      "Menerapkan perubahan kode (fast-forward)",
      "git",
      ["-c", "core.fileMode=false", "merge", "--ff-only", "--no-overwrite-ignore", "FETCH_HEAD"],
      { verbose: opts.verbose }
    );
  } else {
    console.log(`${C.bold}Update LumaPOS (${envInfo.mode})${C.reset}`);
  }

  await cmdBackup({ ...opts, nonInteractive: true }, envInfo, null);
  const envSnapDir = path.join(backupDir(), "env-snapshots");
  mkdirSync(envSnapDir, { recursive: true, mode: 0o700 });
  copyFileSync(path.join(ROOT, ".env.local"), path.join(envSnapDir, `env-${formatStamp()}.local`));

  const tplPath = path.join(ROOT, ".env.example");
  if (existsSync(tplPath)) {
    const origBuf = readFileSync(path.join(ROOT, ".env.local"));
    const { buffer: nextBuf, added } = supplementEnvText(origBuf, readFileSync(tplPath, "utf8"));
    if (added.length > 0) {
      writeAtomic(path.join(ROOT, ".env.local"), nextBuf, 0o600);
      console.log(`      Opsi baru ditambahkan sebagai komentar di .env.local: ${added.join(", ")}`);
    }
  }

  console.log("[3/5] Memeriksa migrasi SQL baru...");
  let pgPass = process.env.PGPASSWORD || "";
  if (envInfo.mode === "native" && !pgPass && !opts.nonInteractive) {
    pgPass = await askHiddenPassword("Sandi PostgreSQL (postgres) untuk cek/terapkan migrasi SQL");
  }

  const allInitSql = readdirSync(path.join(ROOT, "db", "init")).filter((f) => f.endsWith(".sql"));
  const hasDepTable =
    runDbSql(envInfo, "SELECT to_regclass('public.lumapos_deployments') IS NOT NULL;", pgPass) === "t";
  const hasLatestMarker =
    runDbSql(envInfo, "SELECT to_regclass('public.platform_email_jobs') IS NOT NULL;", pgPass) === "t";
  const applied = hasDepTable
    ? runDbSql(envInfo, "SELECT filename FROM public.lumapos_deployments ORDER BY version;", pgPass)
        .split(/\r?\n/)
        .filter(Boolean)
    : [];
  const plan = planSqlMigrations(allInitSql, applied, hasDepTable, hasLatestMarker);

  if (plan.needsBootstrapRecord) {
    const seedValues = plan.toSeed
      .map((f) => `(${Number(f.split("-")[0])}, '${f.replace(/'/g, "''")}')`)
      .join(", ");
    const bootstrapSql = `BEGIN;
CREATE TABLE IF NOT EXISTS public.lumapos_deployments (
  version INTEGER PRIMARY KEY,
  filename TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
REVOKE ALL ON public.lumapos_deployments FROM PUBLIC;
${seedValues ? `INSERT INTO public.lumapos_deployments(version, filename) VALUES ${seedValues} ON CONFLICT (version) DO NOTHING;` : ""}
COMMIT;`;
    runDbSql(envInfo, bootstrapSql, pgPass);
  }

  if (plan.pending.length > 0) {
    console.log(`      Menerapkan ${plan.pending.length} migrasi baru: ${plan.pending.join(", ")}`);
    for (const file of plan.pending) {
      const ver = Number(file.split("-")[0]);
      const body = readFileSync(path.join(ROOT, "db", "init", file), "utf8");
      const tx = `BEGIN;\n${body}\nINSERT INTO public.lumapos_deployments(version, filename) VALUES (${ver}, '${file.replace(/'/g, "''")}') ON CONFLICT (version) DO NOTHING;\nCOMMIT;`;
      runDbSql(envInfo, tx, pgPass);
    }
    for (const adminFile of ["auth-role.sql", "runtime-roles.sql", "restore-access.sql"]) {
      const p = path.join(ROOT, "db", "admin", adminFile);
      if (existsSync(p)) runDbSql(envInfo, readFileSync(p, "utf8"), pgPass);
    }
  } else {
    console.log("      Skema database sudah mutakhir.");
  }
  pgPass = "";

  if (envInfo.mode === "docker") {
    const sha = runSync("git", ["rev-parse", "HEAD"]).stdout.trim() || "local";
    await runStep(
      "Membangun ulang & menyalakan lumapos-web",
      "docker",
      ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "up", "-d", "--build", "--no-deps", "lumapos-web"],
      { env: { ...process.env, LUMAPOS_WEB_IMAGE: `lumapos-main:${sha}` }, verbose: opts.verbose }
    );
  } else {
    const wasServiceActive =
      envInfo.hasLumaposService &&
      runSync("systemctl", ["is-active", "--quiet", "lumapos.service"]).status === 0;
    if (wasServiceActive) runAsRoot(["systemctl", "stop", "lumapos.service"]);
    await runStep("Memasang dependensi npm (npm ci)", npmBin(), ["ci", "--no-audit", "--no-fund", "--loglevel=error"], {
      verbose: opts.verbose,
    });
    await runStep("Membangun aplikasi produksi (npm run build)", npmBin(), ["run", "build"], {
      verbose: opts.verbose,
    });
    if (wasServiceActive) {
      runAsRoot(["systemctl", "start", "lumapos.service"]);
    }
  }

  if (envInfo.mode === "docker" || envInfo.hasLumaposService) {
    const ok = await waitForHealth(25);
    if (!ok) {
      throw new Error("Aplikasi belum merespons /api/health dalam 25 detik. Cek log dengan menu [11].");
    }
    console.log(`  ${C.ok}[✓]${C.reset} Pemeriksaan kesehatan (/api/health) lulus`);
    console.log(`${C.ok}Update LumaPOS selesai!${C.reset}`);
  } else {
    console.log(`${C.ok}Build selesai.${C.reset} Jalankan ulang server dengan menu [3] Start / Restart.`);
  }
}

function getDockerLiveEnvMap(containerName = "lumapos-web") {
  const r = runSync("docker", ["inspect", "-f", "{{range .Config.Env}}{{println .}}{{end}}", containerName]);
  if (r.status !== 0 || !r.stdout) return null;
  return parseEnvText(r.stdout);
}

function getDockerLiveImage(containerName = "lumapos-web") {
  const r = runSync("docker", ["inspect", "-f", "{{.Config.Image}}", containerName]);
  if (r.status !== 0) return "";
  return (r.stdout || "").trim();
}

async function cmdApplyEnv(opts, envInfo, rl, { rebuild = false } = {}) {
  const envPath = path.join(ROOT, ".env.local");
  if (!existsSync(envPath)) {
    throw new Error(".env.local tidak ditemukan. Jalankan Install terlebih dahulu.");
  }

  const rawEnvText = readFileSync(envPath, "utf8");
  const validation = validateEnvForApply(rawEnvText);
  if (validation.warnings.length > 0) {
    for (const w of validation.warnings) console.log(`  ${C.warn}[!]${C.reset} ${w}`);
  }
  if (!validation.ok) {
    for (const e of validation.errors) console.error(`  ${C.err}[✗]${C.reset} ${e}`);
    throw new Error("Validasi .env.local gagal. Perbaiki pesan di atas sebelum menerapkan.");
  }

  let doRebuild = Boolean(rebuild);
  let changedPublic = [];
  if (envInfo.mode === "docker") {
    const liveEnv = getDockerLiveEnvMap();
    if (liveEnv) {
      changedPublic = detectNextPublicDiff(liveEnv, validation.env);
      if (!doRebuild && changedPublic.length > 0) {
        console.log(
          `${C.warn}[PERINGATAN]${C.reset} Variabel ${changedPublic.join(", ")} berubah dan butuh build ulang web agar tampil di browser.`
        );
        if (!opts.nonInteractive && rl) {
          const ans = await ask(rl, "Lanjut dengan Build Ulang Web agar perubahan NEXT_PUBLIC_* aktif? [Y/n]: ", "y");
          if (/^y(a|es)?$/i.test(ans)) doRebuild = true;
        }
      }
    }
  }

  if (opts.dryRun) {
    console.log(`${C.info}[DRY-RUN] Simulasi Terapkan .env.local (tanpa pull GitHub):${C.reset}`);
    console.log(`  Mode       : ${envInfo.mode}`);
    console.log(`  Aksi       : ${doRebuild ? "Build ulang & recreate web" : "Terapkan cepat (recreate/restart tanpa build)"}`);
    console.log(`  Validasi   : Lulus (${validation.warnings.length} peringatan)`);
    if (changedPublic.length > 0) console.log(`  NEXT_PUBLIC: ${changedPublic.join(", ")}`);
    return;
  }

  const envSnapDir = path.join(backupDir(), "env-snapshots");
  mkdirSync(envSnapDir, { recursive: true, mode: 0o700 });
  copyFileSync(envPath, path.join(envSnapDir, `env-${formatStamp()}.local`));
  if (process.platform !== "win32") {
    try {
      chmodSync(envPath, 0o600);
    } catch {
      /* ignore */
    }
  }

  if (envInfo.mode === "docker") {
    const sha = runSync("git", ["rev-parse", "HEAD"]).stdout.trim() || "local";
    const imageTag = getDockerLiveImage() || `lumapos-main:${sha}`;
    const composeArgs = ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "up", "-d"];
    if (doRebuild) {
      composeArgs.push("--build", "--no-deps", "--force-recreate", "lumapos-web");
      await runStep("Membangun ulang & menerapkan .env.local pada lumapos-web", "docker", composeArgs, {
        env: { ...process.env, LUMAPOS_WEB_IMAGE: imageTag },
        verbose: opts.verbose,
      });
    } else {
      composeArgs.push("--no-deps", "--no-build", "--force-recreate", "lumapos-web");
      await runStep("Menerapkan .env.local baru (recreate lumapos-web)", "docker", composeArgs, {
        env: { ...process.env, LUMAPOS_WEB_IMAGE: imageTag },
        verbose: opts.verbose,
      });
    }
    const ok = await waitForHealth(25);
    if (!ok) throw new Error("Aplikasi belum merespons /api/health dalam 25 detik. Cek menu [11] Log.");
    drawBox(
      "PERUBAHAN .ENV.LOCAL DITERAPKAN",
      [
        `Mode : Docker (${doRebuild ? "Build ulang + Recreate" : "Cepat tanpa build"})`,
        "Web  : Aktif & lulus /api/health (:3200)",
        "Git  : Tidak diubah (tanpa pull GitHub)",
      ],
      C.ok
    );
    return;
  }

  if (doRebuild) {
    const wasServiceActive =
      envInfo.hasLumaposService &&
      runSync("systemctl", ["is-active", "--quiet", "lumapos.service"]).status === 0;
    if (wasServiceActive) runAsRoot(["systemctl", "stop", "lumapos.service"]);
    await runStep("Membangun ulang aplikasi (npm run build)", npmBin(), ["run", "build"], {
      verbose: opts.verbose,
    });
    if (wasServiceActive) {
      runAsRoot(["systemctl", "start", "lumapos.service"]);
      const ok = await waitForHealth(25);
      if (!ok) throw new Error("Layanan systemd belum merespons /api/health.");
    }
  } else if (envInfo.hasLumaposService) {
    runAsRoot(["systemctl", "restart", "lumapos.service"]);
    const ok = await waitForHealth(20);
    if (!ok) throw new Error("Layanan systemd belum merespons /api/health.");
  }

  drawBox(
    "PERUBAHAN .ENV.LOCAL DITERAPKAN",
    [
      `Mode : Native (${doRebuild ? "Build ulang" : envInfo.hasLumaposService ? "Restart systemd" : "Validasi tersimpan"})`,
      envInfo.hasLumaposService
        ? "Web  : Aktif & lulus /api/health (:3200)"
        : "Info : Jalankan ulang server lewat menu [3] bila berjalan di terminal.",
      "Git  : Tidak diubah (tanpa pull GitHub)",
    ],
    C.ok
  );
}

async function cmdEditAndApplyEnv(opts, envInfo, rl) {
  const envPath = path.join(ROOT, ".env.local");
  if (!existsSync(envPath)) {
    throw new Error(".env.local tidak ditemukan. Jalankan Install terlebih dahulu.");
  }
  const beforeText = readFileSync(envPath, "utf8");
  const beforeHash = createHash("sha256").update(beforeText).digest("hex");

  const envSnapDir = path.join(backupDir(), "env-snapshots");
  mkdirSync(envSnapDir, { recursive: true, mode: 0o700 });
  copyFileSync(envPath, path.join(envSnapDir, `env-${formatStamp()}.local`));

  if (process.platform === "win32") {
    console.log(`${C.info}[INFO]${C.reset} Membuka .env.local di Notepad. Simpan lalu tutup Notepad untuk melanjutkan...`);
    runSync("notepad.exe", [envPath], { inherit: true });
  } else {
    const editor = process.env.VISUAL || process.env.EDITOR || (commandExists("nano") ? "nano" : "vi");
    runSync(editor, [envPath], { inherit: true });
    try {
      chmodSync(envPath, 0o600);
    } catch {
      /* ignore */
    }
  }

  const afterText = readFileSync(envPath, "utf8");
  const afterHash = createHash("sha256").update(afterText).digest("hex");
  if (beforeHash === afterHash) {
    console.log(`${C.info}[INFO]${C.reset} Tidak ada perubahan pada .env.local.`);
    return;
  }

  const changedPublic = detectNextPublicDiff(beforeText, afterText);
  if (changedPublic.length > 0) {
    console.log(
      `${C.warn}[INFO]${C.reset} Terdeteksi perubahan ${changedPublic.join(", ")} -> disarankan Build Ulang Web.`
    );
  } else {
    console.log(`${C.ok}[✓]${C.reset} Perubahan .env.local terdeteksi (cukup terapkan cepat tanpa build).`);
  }

  const ans = await ask(
    rl,
    changedPublic.length > 0
      ? "Terapkan + Build Ulang Web sekarang? [Y/n]: "
      : "Terapkan perubahan .env.local sekarang? [Y/n]: ",
    "y"
  );
  if (!/^y(a|es)?$/i.test(ans)) {
    console.log("Perubahan disimpan di .env.local tanpa restart web.");
    return;
  }
  await cmdApplyEnv(opts, envInfo, rl, { rebuild: changedPublic.length > 0 });
}

async function cmdUpdateMenu(opts, envInfo, rl) {
  drawBox("LUMAPOS · MENU UPDATE APLIKASI & ENV", [
    `Mode : ${envInfo.mode}  |  Konfigurasi : ${envInfo.hasEnv ? ".env.local siap" : "Belum ada"}`,
  ]);
  console.log("");
  console.log("  [1] Update Lengkap dari GitHub (Pull + Auto-Backup + Migrasi SQL + Build)");
  console.log("  [2] Terapkan Perubahan .env.local Saja — Cepat (Tanpa Pull GitHub)");
  console.log("  [3] Terapkan Perubahan .env.local + Build Ulang Web (Untuk NEXT_PUBLIC_*)");
  console.log("  [4] Edit .env.local lalu Terapkan Perubahan (Tanpa Pull GitHub)");
  console.log("  [0] Kembali ke Menu Utama");

  const choice = await ask(rl, "\nPilihan [0-4]: ", "0");
  if (choice === "0" || choice.toLowerCase() === "q") return;
  console.log("");
  if (choice === "1") {
    await cmdUpdate(opts, envInfo);
  } else if (choice === "2") {
    await cmdApplyEnv(opts, envInfo, rl, { rebuild: false });
  } else if (choice === "3") {
    await cmdApplyEnv(opts, envInfo, rl, { rebuild: true });
  } else if (choice === "4") {
    await cmdEditAndApplyEnv(opts, envInfo, rl);
  } else {
    console.log(`${C.warn}Pilihan tidak dikenal. Masukkan angka 0 sampai 4.${C.reset}`);
  }
}

async function cmdStartOrRestart(envInfo, opts = {}) {
  if (envInfo.mode === "docker") {
    if (!envInfo.hasEnv) throw new Error(".env.local tidak ditemukan. Jalankan Install terlebih dahulu.");
    await runStep("Menyalakan container Docker LumaPOS", "docker", ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "up", "-d"], { verbose: opts.verbose });
    await runStep("Memulai ulang lumapos-web", "docker", ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "restart", "lumapos-web"], { verbose: opts.verbose });
    const ok = await waitForHealth(20);
    console.log(ok ? `${C.ok}[✓] Layanan Docker aktif & sehat (:3200).${C.reset}` : `${C.warn}[PERINGATAN] Container berjalan, cek /api/health via menu [11] Log.${C.reset}`);
    return;
  }
  if (envInfo.hasLumaposService) {
    runAsRoot(["systemctl", "restart", "lumapos.service"]);
    const ok = await waitForHealth(20);
    console.log(ok ? `${C.ok}[✓] Layanan systemd lumapos.service aktif & sehat (:3200).${C.reset}` : `${C.warn}[PERINGATAN] Cek log via menu [11].${C.reset}`);
    return;
  }
  console.log("[INFO] Menjalankan LumaPOS di port 3200 (tekan Ctrl+C untuk berhenti)...");
  runChecked(npmBin(), ["start", "--", "--hostname", "127.0.0.1"]);
}

async function cmdStop(envInfo, opts = {}) {
  if (envInfo.mode === "docker") {
    await runStep("Menghentikan container LumaPOS", "docker", ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "stop"], { verbose: opts.verbose });
    return;
  }
  if (envInfo.hasLumaposService) {
    runAsRoot(["systemctl", "stop", "lumapos.service"]);
    console.log(`${C.ok}[✓] Layanan lumapos.service dihentikan.${C.reset}`);
    return;
  }
  console.log("[INFO] Untuk mode terminal foreground, tekan Ctrl+C di jendela terminal yang menjalankan LumaPOS.");
}

async function cmdDoctor(envInfo) {
  const health = await checkWebHealth();
  const gitRev = runSync("git", ["rev-parse", "--short", "HEAD"]).stdout.trim() || "-";
  const gitBranch = runSync("git", ["branch", "--show-current"]).stdout.trim() || "-";
  const dir = backupDir();
  const scan = scanBackupDirectory(dir);
  const siteUrl = envInfo.env.NEXT_PUBLIC_SITE_URL || "(belum disetel)";
  const demoMode = envInfo.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW || "false";
  const scheduled = isScheduleConfigured();

  drawBox("DIAGNOSTIK & STATUS SERVER LUMAPOS", [
    `OS / Platform     : ${envInfo.osLabel} (${process.arch})`,
    `Mode Terdeteksi   : ${envInfo.mode} (${envInfo.reason})`,
    `Folder Proyek     : ${ROOT}`,
    `Git Branch/Commit : ${gitBranch} @ ${gitRev}`,
    `Konfigurasi       : ${envInfo.hasEnv ? `${C.ok}.env.local tersedia${C.reset}` : `${C.err}BELUM ADA (.env.local)${C.reset}`}`,
    `Origin Situs      : ${siteUrl} (Demo mode: ${demoMode})`,
    `Node.js           : v${process.versions.node}`,
    `Docker Compose    : ${envInfo.canDocker ? "Aktif & siap" : envInfo.dockerInstalled ? "Terpasang (daemon mati/izin)" : "Tidak terpasang"}`,
    `PostgreSQL CLI    : ${envInfo.hasPsql ? "psql tersedia" : "Tidak ada di PATH"}`,
    `Systemd Service   : ${envInfo.hasLumaposService ? "lumapos.service terpasang" : "Tidak dipakai"}`,
    `Status Web (:3200): ${health.ok ? `${C.ok}SEHAT (DB connected)${C.reset}` : `${C.warn}Mati / Belum merespons${C.reset}`}`,
    `Backup Lokal      : ${scan.daily.length} set (${formatBytes(scan.totalBytes)})${scan.daily[0] ? `, terbaru ${scan.daily[0].stamp}` : ""}`,
    `Retensi Otomatis  : Hapus > ${scan.config.retentionDays} hari (min ${scan.config.keepMin} set)`,
    `Jadwal Auto-Backup: ${scheduled ? `${C.ok}Aktif${C.reset}` : `${C.dim}Belum dipasang${C.reset}`}`,
    `Rclone            : ${envInfo.hasRclone ? `Siap (${envInfo.rcloneRemotes.join(", ") || "belum ada remote"})` : "Tidak terpasang"}`,
    `Cloudflared       : ${envInfo.hasCloudflared ? "Siap" : "Tidak terpasang"}`,
  ]);
}

async function cmdAudit(opts, envInfo, rl) {
  let sub = AUDIT_SUBCOMMANDS.has(opts.command) ? opts.command : (opts.subArgs[0] || "");
  if (!sub && !opts.nonInteractive) {
    console.log("Pilih jenis audit/operasi:");
    console.log("  [1] ready   - Pemeriksaan kesiapan produksi lengkap");
    console.log("  [2] launch  - Audit peluncuran komersial & langganan");
    console.log("  [3] verify  - Cocokkan image/volume/domain web aktif");
    console.log("  [4] check   - Cek prasyarat update tanpa ubah layanan");
    const c = await ask(rl, "Pilihan [1-4]: ", "1");
    sub = { "1": "ready", "2": "launch", "3": "verify", "4": "check" }[c] || "ready";
  }
  sub = sub || "ready";

  if (envInfo.mode === "docker" && process.platform !== "win32" && commandExists("python3")) {
    runChecked("python3", ["-B", path.join(ROOT, "update.py"), sub]);
    return;
  }

  console.log(`[Audit Lintas-Platform (${envInfo.mode}) · ${sub}]`);
  const issues = [];
  if (!envInfo.hasEnv) issues.push(".env.local tidak ditemukan.");
  if (envInfo.env.LUMAPOS_REQUIRE_RLS !== "true") issues.push("LUMAPOS_REQUIRE_RLS harus true di produksi.");
  if (envInfo.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true") issues.push("Matikan NEXT_PUBLIC_ENABLE_DEMO_PREVIEW=false.");
  if ((envInfo.env.AUTH_SECRET || "").length < 32 || (envInfo.env.AUTH_SECRET || "").startsWith("GANTI_")) {
    issues.push("AUTH_SECRET minimal 32 karakter dan bukan placeholder.");
  }
  if ((envInfo.env.PLATFORM_ADMIN_PASSWORD || "").length < 16) {
    issues.push("PLATFORM_ADMIN_PASSWORD disarankan minimal 16 karakter.");
  }
  const health = await checkWebHealth();
  if (!health.ok) issues.push("Web (:3200/api/health) belum merespons sehat.");
  const sets = listBackupSets(backupDir());
  if (sets.length === 0) issues.push("Belum ada backup lokal di " + backupDir());

  if (issues.length === 0) {
    console.log(`${C.ok}[✓] Pemeriksaan dasar lulus.${C.reset}`);
  } else {
    for (const msg of issues) console.log(`  ${C.warn}[PERIKSA]${C.reset}`, msg);
    process.exitCode = 1;
  }
}

function cmdLogs(envInfo) {
  if (envInfo.mode === "docker") {
    console.log("--- Log terakhir lumapos-web ---");
    runSync("docker", ["logs", "--tail", "60", "lumapos-web"], { inherit: true });
  } else if (envInfo.hasLumaposService) {
    console.log("--- Log systemd lumapos.service ---");
    runSync("journalctl", ["-u", "lumapos.service", "-n", "60", "--no-pager"], { inherit: true });
  } else {
    console.log("[INFO] Mode terminal aktif: log aplikasi tampil langsung di terminal tempat Anda menjalankan npm start.");
  }
  const backupLog = "/var/log/lumapos-backup.log";
  if (process.platform !== "win32" && existsSync(backupLog)) {
    console.log("\n--- Log terakhir backup (/var/log/lumapos-backup.log) ---");
    const lines = readFileSync(backupLog, "utf8").split(/\r?\n/).slice(-25).join("\n");
    console.log(lines);
  }
}

async function cmdTunnel(envInfo) {
  if (!envInfo.hasCloudflared) {
    console.log(`${C.err}[ERROR] cloudflared belum terpasang di sistem ini.${C.reset}`);
    if (process.platform === "win32") {
      console.log("        Pasang di Windows: winget install Cloudflare.cloudflared");
    } else if (process.platform === "darwin") {
      console.log("        Pasang di macOS: brew install cloudflared");
    } else {
      console.log("        Pasang di Ubuntu/Debian: lihat https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/");
    }
    process.exitCode = 1;
    return;
  }

  const health = await checkWebHealth();
  if (!health.ok) {
    console.log(`${C.warn}[PERINGATAN] Web LumaPOS di http://127.0.0.1:3200 belum aktif. Jalankan menu [3] terlebih dahulu agar tunnel bisa melayani halaman.${C.reset}`);
  }

  const token = process.env.CLOUDFLARE_TUNNEL_TOKEN || envInfo.env.CLOUDFLARE_TUNNEL_TOKEN || "";
  const args = token
    ? ["tunnel", "--no-autoupdate", "run"]
    : ["tunnel", "--url", "http://127.0.0.1:3200"];
  console.log(
    token
      ? "[INFO] Menjalankan Cloudflare Tunnel permanen (token dari env)..."
      : "[INFO] Menjalankan Cloudflare Quick Tunnel sementara ke http://127.0.0.1:3200 (Tekan Ctrl+C untuk berhenti)..."
  );

  await new Promise((resolve) => {
    const child = spawn("cloudflared", args, {
      cwd: ROOT,
      stdio: "inherit",
      env: token ? { ...process.env, TUNNEL_TOKEN: token } : process.env,
    });
    child.on("exit", () => resolve());
    child.on("error", (err) => {
      console.error("[ERROR] Gagal menjalankan cloudflared:", err.message);
      resolve();
    });
  });
}

async function cmdSchedule(opts, envInfo, rl) {
  const dir = backupDir();
  const cfg = readBackupRetentionConfig(dir);

  if (process.platform === "win32") {
    const taskName = "LumaPOS-AutoBackup";
    const existing = runSync("schtasks.exe", ["/Query", "/TN", taskName]);
    drawBox("JADWAL & AUTO-HAPUS BACKUP LAMA", [
      `Task Scheduler    : ${existing.status === 0 ? `${C.ok}AKTIF (${taskName})${C.reset}` : `${C.dim}Belum dipasang${C.reset}`}`,
      `Retensi Otomatis  : Hapus > ${cfg.retentionDays} hari, simpan min ${cfg.keepMin} set${cfg.pruneSnapshots ? ", + snapshot" : ""}`,
    ]);
    if (opts.nonInteractive) return;
    console.log("  [1] Pasang / Ubah jadwal backup harian + retensi otomatis");
    console.log("  [2] Atur kebijakan hapus backup otomatis saja");
    console.log("  [3] Bersihkan backup lama sekarang");
    console.log("  [4] Hapus jadwal Task Scheduler");
    console.log("  [0] Kembali");
    const choice = await ask(rl, "Pilihan [0-4]: ", "0");
    if (choice === "1") {
      const timeStr = await ask(rl, "Jam backup harian format HH:MM (default 02:00): ", "02:00");
      await configureRetentionPrompt(dir, rl);
      const psScript = path.join(ROOT, "lumapos.ps1");
      const action = `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${psScript}" backup -NonInteractive`;
      runChecked("schtasks.exe", ["/Create", "/F", "/SC", "DAILY", "/ST", timeStr, "/TN", taskName, "/TR", action]);
      console.log(`${C.ok}[✓] Task Scheduler '${taskName}' dipasang setiap hari pukul ${timeStr}.${C.reset}`);
    } else if (choice === "2") {
      await configureRetentionPrompt(dir, rl);
    } else if (choice === "3") {
      await runManualPruneFlow(dir, opts, rl);
    } else if (choice === "4") {
      runSync("schtasks.exe", ["/Delete", "/F", "/TN", taskName], { inherit: true });
      console.log(`${C.ok}[✓] Task Scheduler '${taskName}' dihapus.${C.reset}`);
    }
    return;
  }

  const currentCron = runSync("crontab", ["-l"]);
  const cronText = currentCron.status === 0 ? currentCron.stdout : "";
  const activeLines = cronText
    .split(/\r?\n/)
    .filter((l) => l.includes("lumapos-auto-backup") || l.includes("/scripts/backup-lumapos.sh"));

  drawBox("JADWAL & AUTO-HAPUS BACKUP LAMA", [
    `Jadwal Cron       : ${activeLines.length ? `${C.ok}AKTIF${C.reset}` : `${C.dim}Belum terpasang${C.reset}`}`,
    `Retensi Otomatis  : Hapus > ${cfg.retentionDays} hari, simpan min ${cfg.keepMin} set${cfg.pruneSnapshots ? ", + snapshot" : ""}`,
  ]);
  if (activeLines.length) {
    for (const l of activeLines) console.log(`  ${C.dim}${l}${C.reset}`);
  }
  if (opts.nonInteractive) return;

  console.log("  [1] Pasang / Ubah jadwal backup harian + retensi otomatis");
  console.log("  [2] Atur kebijakan hapus backup otomatis saja");
  console.log("  [3] Bersihkan backup lama sekarang");
  console.log("  [4] Nonaktifkan jadwal backup LumaPOS");
  console.log("  [0] Kembali");
  const choice = await ask(rl, "Pilihan [0-4]: ", "0");
  if (choice === "1") {
    const hourStr = await ask(rl, "Jam backup (0-23, default 2 untuk 02:00): ", "2");
    const minStr = await ask(rl, "Menit (0-59, default 0): ", "0");
    await configureRetentionPrompt(dir, rl);
    let remote = "";
    if (envInfo.rcloneRemotes.length > 0) {
      console.log("Remote rclone terdeteksi:", envInfo.rcloneRemotes.join(", "));
      remote = await ask(
        rl,
        `Tujuan rclone (mis. ${envInfo.rcloneRemotes[0]}lumapos-backups, Enter untuk lokal saja): `,
        ""
      );
    } else {
      remote = await ask(rl, "Tujuan rclone (opsional, Enter untuk lokal saja): ", "");
    }
    const newLine = buildCronLine({
      repoDir: ROOT,
      rcloneRemote: remote,
      hour: Number(hourStr),
      minute: Number(minStr),
    });
    const cleaned = removeCronLines(cronText);
    const updated = (cleaned ? cleaned + "\n" : "") + newLine + "\n";
    const res = runSync("crontab", ["-"], { input: updated });
    if (res.status !== 0) throw new Error(`Gagal memperbarui crontab: ${res.stderr}`);
    console.log(`${C.ok}[✓] Jadwal cron backup otomatis dipasang:${C.reset}`);
    console.log("    " + newLine);
  } else if (choice === "2") {
    await configureRetentionPrompt(dir, rl);
  } else if (choice === "3") {
    await runManualPruneFlow(dir, opts, rl);
  } else if (choice === "4") {
    const cleaned = removeCronLines(cronText);
    const updated = cleaned ? cleaned + "\n" : "";
    const res = runSync("crontab", ["-"], { input: updated });
    if (res.status !== 0) throw new Error(`Gagal memperbarui crontab: ${res.stderr}`);
    console.log(`${C.ok}[✓] Jadwal backup otomatis LumaPOS dihapus dari crontab.${C.reset}`);
  }
}

function queryLiveDataSummary(envInfo, pgPass = "") {
  const sqlSummary = `SELECT json_build_object(
    'pengguna', (SELECT count(*) FROM public.app_users),
    'usaha', (SELECT count(*) FROM public.businesses),
    'cabang', (SELECT count(*) FROM public.outlets),
    'produk', (SELECT count(*) FROM public.products),
    'nota', (SELECT count(*) FROM public.orders),
    'jurnal', (SELECT count(*) FROM public.journal_entries)
  );`;
  try {
    const raw = runDbSql(envInfo, sqlSummary, pgPass);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function cmdReset(opts, envInfo, rl) {
  const dir = backupDir();
  const sub = (opts.subArgs[0] || "").toLowerCase();

  drawBox(
    "PERINGATAN · RESET DATA LUMAPOS",
    [
      "Operasi ini mengosongkan seluruh toko, pengguna, produk, stok,",
      "transaksi, jurnal akuntansi, dan unggahan foto toko.",
      `Arsip cadangan (${dir}) TIDAK PERNAH dihapus.`,
    ],
    C.warn
  );

  if (opts.dryRun) {
    console.log("");
    console.log(`${C.info}[DRY-RUN] Simulasi Reset Data LumaPOS:${C.reset}`);
    console.log("  Mode [1] Reset Data Aplikasi : Backup opsional -> stop web -> DROP/CREATE schema public ->");
    console.log("                                 replay db/init/01..34 + role RLS -> kosongkan uploads ->");
    console.log("                                 rotasi AUTH_SECRET (.env.local & Super Admin tetap) -> start web.");
    console.log("  Mode [2] Reset Pabrik Total  : Backup opsional -> hapus DB/volume, uploads, .env.local, .next.");
    console.log("  Folder backup                : TIDAK PERNAH dihapus.");
    return;
  }

  let pgPass = process.env.PGPASSWORD || "";
  if (envInfo.mode === "native" && envInfo.hasEnv && !pgPass && !opts.nonInteractive) {
    pgPass = await askHiddenPassword("Sandi PostgreSQL (postgres) untuk memeriksa/mereset database");
  }

  if (envInfo.hasEnv) {
    const summary = queryLiveDataSummary(envInfo, pgPass);
    if (summary) {
      console.log(
        `  Data aktif saat ini: ${summary.pengguna} pengguna · ${summary.usaha} usaha · ${summary.cabang} cabang · ${summary.produk} produk · ${summary.nota} nota · ${summary.jurnal} jurnal`
      );
    }
  }

  let choice = "";
  if (sub === "data" || sub === "1") choice = "1";
  else if (sub === "factory" || sub === "pabrik" || sub === "2") choice = "2";
  else if (sub === "safe" || sub === "3") choice = "3";
  else if (opts.nonInteractive) {
    throw new Error("Untuk --non-interactive, sebutkan mode: `reset data` atau `reset factory`.");
  } else {
    console.log("");
    console.log("  [1] Reset Data Aplikasi (Rekomendasi — Kosongkan semua data, .env.local & Super Admin tetap)");
    console.log("  [2] Reset Pabrik Total  (Hapus database/volume, uploads & .env.local -> kembali sebelum install)");
    if (envInfo.mode === "docker" && process.platform !== "win32" && existsSync(path.join(ROOT, "reset.sh"))) {
      console.log("  [3] Reset Aman Bertahap (Gunakan reset.sh bervolume paralel)");
    }
    console.log("  [0] Batal");
    choice = await ask(rl, "\nPilihan: ", "0");
  }

  if (choice === "0" || choice.toLowerCase() === "q") {
    console.log("Reset dibatalkan.");
    return;
  }

  if (choice === "3") {
    runChecked("bash", [path.join(ROOT, "reset.sh"), "check"]);
    const ans = await ask(rl, "Lanjutkan `bash reset.sh apply` sekarang? [y/N]: ", "n");
    if (/^y(a|es)?$/i.test(ans)) {
      runChecked("bash", [path.join(ROOT, "reset.sh"), "apply"]);
    }
    return;
  }

  if (choice === "1") {
    if (!envInfo.hasEnv) {
      throw new Error(".env.local tidak ditemukan. Gunakan mode [2] Reset Pabrik atau [1] Install.");
    }
    if (existsSync(path.join(ROOT, ".git", "lumapos-restore.pending"))) {
      throw new Error("Restore sebelumnya belum selesai. Periksa bash restore.sh rollback terlebih dahulu.");
    }
    if (!opts.nonInteractive) {
      const phrase = await ask(rl, "Ketik persis 'RESET DATA' untuk mengosongkan semua data aplikasi: ", "");
      if (phrase !== "RESET DATA") {
        console.log("Konfirmasi tidak cocok. Reset dibatalkan.");
        return;
      }
    }

    if (!opts.skipBackup) {
      let wantBackup = true;
      if (!opts.nonInteractive) {
        const bAns = await ask(rl, "Buat backup pengaman sebelum reset? [Y/n]: ", "y");
        wantBackup = /^y(a|es)?$/i.test(bAns);
      }
      if (wantBackup) {
        await cmdBackup({ ...opts, nonInteractive: true }, envInfo, null);
      }
    }

    console.log(`${C.accent}[1/5]${C.reset} Menghentikan layanan web...`);
    if (envInfo.mode === "docker") {
      await runStep("Menghentikan lumapos-web", "docker", ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "stop", "lumapos-web"], { verbose: opts.verbose });
      runSync("docker", ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "up", "-d", "--wait", "lumapos-db"]);
    } else if (envInfo.hasLumaposService) {
      runAsRoot(["systemctl", "stop", "lumapos.service"]);
    }

    console.log(`${C.accent}[2/5]${C.reset} Mengosongkan skema database & membangun ulang tabel kosong...`);
    const dbName = envInfo.mode === "docker" ? (envInfo.env.POSTGRES_DB || "lumapos_db") : "lumapos_db";
    runDbSql(
      envInfo,
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='${dbName.replace(/'/g, "''")}' AND pid <> pg_backend_pid();`,
      pgPass
    );
    runDbSql(
      envInfo,
      `DROP SCHEMA public CASCADE;
CREATE SCHEMA public;
GRANT ALL ON SCHEMA public TO CURRENT_USER;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER DATABASE "${dbName.replace(/"/g, '""')}" SET timezone TO 'Asia/Jakarta';`,
      pgPass
    );

    const initFiles = readdirSync(path.join(ROOT, "db", "init"))
      .filter((f) => f.endsWith(".sql"))
      .sort((a, b) => Number(a.split("-")[0]) - Number(b.split("-")[0]));
    for (let i = 0; i < initFiles.length; i += 1) {
      const f = initFiles[i];
      if (process.stdout.isTTY) {
        process.stdout.write(`\r  ${C.accent}[..]${C.reset} Memasang skema (${i + 1}/${initFiles.length}): ${f}\x1b[K`);
      }
      runDbSql(envInfo, readFileSync(path.join(ROOT, "db", "init", f), "utf8"), pgPass);
    }
    if (process.stdout.isTTY) {
      process.stdout.write(`\r  ${C.ok}[✓]${C.reset} ${initFiles.length} berkas skema SQL berhasil dipasang ulang\x1b[K\n`);
    }

    console.log(`${C.accent}[3/5]${C.reset} Memulihkan hak akses 3 role RLS & memeriksa kekosongan data...`);
    for (const adminFile of ["auth-role.sql", "runtime-roles.sql"]) {
      runDbSql(envInfo, readFileSync(path.join(ROOT, "db", "admin", adminFile), "utf8"), pgPass);
    }
    const post14 = initFiles.filter((f) => Number(f.split("-")[0]) >= 15);
    if (post14.length > 0) {
      const rows = post14.map((f) => `(${Number(f.split("-")[0])}, '${f.replace(/'/g, "''")}')`).join(", ");
      runDbSql(
        envInfo,
        `BEGIN;
CREATE TABLE IF NOT EXISTS public.lumapos_deployments (version integer PRIMARY KEY, filename text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON public.lumapos_deployments FROM PUBLIC;
INSERT INTO public.lumapos_deployments(version, filename) VALUES ${rows} ON CONFLICT (version) DO NOTHING;
COMMIT;`,
        pgPass
      );
    }

    const readyCheck = runDbSql(envInfo, readFileSync(path.join(ROOT, "db", "admin", "readiness.sql"), "utf8"), pgPass);
    if (readyCheck !== "t") throw new Error("Verifikasi isolasi 3 role database (readiness.sql) gagal.");
    const ledgerCheck = runDbSql(envInfo, readFileSync(path.join(ROOT, "db", "admin", "ledger-review.sql"), "utf8"), pgPass);
    if (ledgerCheck !== "0|0|0|0|0") throw new Error(`Verifikasi rekonsiliasi awal gagal: ${ledgerCheck}`);
    const afterSummary = queryLiveDataSummary(envInfo, pgPass);
    if (!afterSummary || Object.values(afterSummary).some((v) => Number(v) !== 0)) {
      throw new Error("Tabel operasional belum sepenuhnya kosong setelah reset.");
    }
    pgPass = "";

    console.log(`${C.accent}[4/5]${C.reset} Mengosongkan folder unggahan & merotasi kunci sesi...`);
    if (envInfo.mode === "docker") {
      const volName = runSync("docker", [
        "inspect",
        "-f",
        '{{range .Mounts}}{{if eq .Destination "/app/uploads"}}{{.Name}}{{end}}{{end}}',
        "lumapos-web",
      ]).stdout.trim();
      const dbImage = runSync("docker", ["inspect", "-f", "{{.Image}}", "lumapos-db"]).stdout.trim() || "postgres:16-alpine";
      if (volName) {
        runChecked("docker", [
          "run",
          "--rm",
          "--network",
          "none",
          "--pull",
          "never",
          "--entrypoint",
          "sh",
          "-v",
          `${volName}:/files`,
          dbImage,
          "-ec",
          "find /files -mindepth 1 -delete; chown 1001:1001 /files; chmod 700 /files",
        ], { inherit: false });
      }
    } else {
      const uploadDir = path.resolve(ROOT, envInfo.env.UPLOAD_DIR || "./uploads");
      if (existsSync(uploadDir)) {
        for (const item of readdirSync(uploadDir)) {
          rmSync(path.join(uploadDir, item), { recursive: true, force: true });
        }
      }
    }

    const envPath = path.join(ROOT, ".env.local");
    const nextEnv = rotateEnvSecret(readFileSync(envPath, "utf8"), "AUTH_SECRET", randomBytes(32).toString("hex"));
    writeAtomic(envPath, Buffer.from(nextEnv, "utf8"), 0o600);

    console.log(`${C.accent}[5/5]${C.reset} Menyalakan ulang layanan web...`);
    if (envInfo.mode === "docker") {
      await runStep(
        "Menyalakan ulang lumapos-web",
        "docker",
        ["compose", "--env-file", ".env.local", "-f", "docker-compose.yml", "up", "-d", "--no-deps", "--force-recreate", "lumapos-web"],
        { verbose: opts.verbose }
      );
      const ok = await waitForHealth(25);
      if (!ok) throw new Error("Web belum merespons sehat setelah reset. Cek menu [11] Log.");
    } else if (envInfo.hasLumaposService) {
      runAsRoot(["systemctl", "start", "lumapos.service"]);
      await waitForHealth(25);
    }

    drawBox(
      "RESET DATA APLIKASI SELESAI",
      [
        "Seluruh data toko, produk, stok, transaksi & unggahan dikosongkan.",
        "Konfigurasi .env.local & akun Super Admin tetap dipertahankan.",
        "Semua sesi login lama otomatis dihentikan.",
      ],
      C.ok
    );
    return;
  }

  if (choice === "2") {
    if (!opts.nonInteractive) {
      const phrase = await ask(rl, "Ketik persis 'RESET PABRIK' untuk menghapus total instalasi: ", "");
      if (phrase !== "RESET PABRIK") {
        console.log("Konfirmasi tidak cocok. Reset pabrik dibatalkan.");
        return;
      }
    }

    if (!opts.skipBackup && envInfo.hasEnv) {
      let wantBackup = true;
      if (!opts.nonInteractive) {
        const bAns = await ask(rl, "Buat backup pengaman sebelum reset pabrik? [Y/n]: ", "y");
        wantBackup = /^y(a|es)?$/i.test(bAns);
      }
      if (wantBackup) {
        await cmdBackup({ ...opts, nonInteractive: true }, envInfo, null);
      }
    }

    if (envInfo.mode === "docker" && envInfo.dockerInstalled) {
      const args = ["compose"];
      if (envInfo.hasEnv) args.push("--env-file", ".env.local");
      args.push("-f", "docker-compose.yml", "down", "-v", "--rmi", "local");
      await runStep("Menghapus container & volume Docker LumaPOS", "docker", args, { verbose: opts.verbose });
    } else {
      if (process.platform === "linux" && envInfo.hasLumaposService) {
        try {
          runAsRoot(["systemctl", "disable", "--now", "lumapos.service"]);
          runAsRoot(["rm", "-f", "/etc/systemd/system/lumapos.service"]);
          runAsRoot(["systemctl", "daemon-reload"]);
        } catch {
          /* ignore */
        }
      }
      if (envInfo.hasPsql) {
        const dropSql = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='lumapos_db' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS lumapos_db;
DROP ROLE IF EXISTS lumapos_app, lumapos_auth, lumapos_platform;`;
        runSync(psqlBin(), ["-w", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-c", dropSql], {
          env: { ...process.env, PGPASSWORD: pgPass },
          inherit: true,
        });
      }
    }
    pgPass = "";

    rmSync(path.join(ROOT, ".env.local"), { force: true });
    rmSync(path.join(ROOT, ".next"), { recursive: true, force: true });
    rmSync(path.join(ROOT, "uploads"), { recursive: true, force: true });

    drawBox(
      "RESET PABRIK SELESAI",
      [
        "Database, volume, unggahan & .env.local telah dibersihkan.",
        `Folder backup (${dir}) tetap aman.`,
      ],
      C.ok
    );

    if (!opts.nonInteractive) {
      const installNow = await ask(rl, "Jalankan Install Baru sekarang? [Y/n]: ", "y");
      if (/^y(a|es)?$/i.test(installNow)) {
        const freshEnv = detectEnvironment(probeSystem(), opts.mode);
        await cmdInstall(opts, freshEnv, rl);
      }
    }
    return;
  }

  console.log(`${C.warn}Pilihan tidak dikenal.${C.reset}`);
}

async function cmdUninstall(opts, envInfo, rl) {
  const dir = backupDir();
  drawBox(
    "UNINSTALL LUMAPOS (AMAN & BERTAHAP)",
    [
      `Mode: ${envInfo.mode} | OS: ${envInfo.osLabel}`,
      `Catatan: Folder backup (${dir}) TIDAK PERNAH dihapus otomatis.`,
    ],
    C.warn
  );

  if (opts.dryRun) {
    console.log("[DRY-RUN] Langkah yang akan dijalankan tanpa --dry-run:");
    if (envInfo.mode === "docker") {
      console.log("  1. Hentikan & hapus container via `docker compose --env-file .env.local -f docker-compose.yml down` (tanpa menghapus volume).");
    } else {
      console.log("  1. Hentikan & hapus lumapos.service (bila ada di Linux systemd).");
    }
    console.log("  2. Konfirmasi terpisah hapus artefak build (.next / image lokal).");
    console.log("  3. Konfirmasi terpisah (default: Tidak) hapus data persisten (volume/DB, uploads, .env.local).");
    return;
  }

  let proceed = opts.nonInteractive;
  if (!proceed) {
    const ans = await ask(rl, "Lanjutkan menghentikan layanan & menghapus instalasi aplikasi? [y/N]: ", "n");
    proceed = /^y(a|es)?$/i.test(ans);
  }
  if (!proceed) {
    console.log("Uninstall dibatalkan.");
    return;
  }

  console.log("[1/3] Menghentikan layanan & container...");
  if (envInfo.mode === "docker" && envInfo.dockerInstalled) {
    const args = ["compose"];
    if (envInfo.hasEnv) args.push("--env-file", ".env.local");
    args.push("-f", "docker-compose.yml", "down");
    runSync("docker", args, { inherit: true });
  }
  if (process.platform === "linux" && envInfo.hasLumaposService) {
    runSync("systemctl", ["disable", "--now", "lumapos.service"]);
    try {
      runAsRoot(["systemctl", "disable", "--now", "lumapos.service"]);
      runAsRoot(["rm", "-f", "/etc/systemd/system/lumapos.service"]);
      runAsRoot(["systemctl", "daemon-reload"]);
    } catch {
      /* ignore if no root */
    }
  }

  console.log("[2/3] Membersihkan artefak build (.next)...");
  rmSync(path.join(ROOT, ".next"), { recursive: true, force: true });

  let purgeData = false;
  if (!opts.nonInteractive) {
    const ans = await ask(
      rl,
      "[3/3] Hapus JUGA data persisten (database/volume, uploads, dan .env.local)? [y/N]: ",
      "n"
    );
    if (/^y(a|es)?$/i.test(ans)) {
      const phrase = await ask(rl, "Ketik persis 'HAPUS DATA' untuk konfirmasi penghapusan database & .env.local: ", "");
      purgeData = phrase === "HAPUS DATA";
    }
  }

  if (purgeData) {
    if (envInfo.mode === "docker" && envInfo.dockerInstalled) {
      const args = ["compose"];
      if (envInfo.hasEnv) args.push("--env-file", ".env.local");
      args.push("-f", "docker-compose.yml", "down", "-v", "--rmi", "local");
      runSync("docker", args, { inherit: true });
    } else if (envInfo.hasPsql) {
      const pgPass = await askHiddenPassword("Sandi postgres lokal untuk menghapus database lumapos_db");
      const dropSql = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='lumapos_db' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS lumapos_db;
DROP ROLE IF EXISTS lumapos_app, lumapos_auth, lumapos_platform;`;
      runSync(
        psqlBin(),
        ["-w", "-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-c", dropSql],
        { env: { ...process.env, PGPASSWORD: pgPass }, inherit: true }
      );
    }
    rmSync(path.join(ROOT, ".env.local"), { force: true });
    rmSync(path.join(ROOT, "uploads"), { recursive: true, force: true });
    console.log("[OK] Data persisten aplikasi dan .env.local telah dihapus.");
  } else {
    console.log("[OK] Data persisten (.env.local, database/volume, uploads) tetap dipertahankan.");
  }
  console.log(`Selesai. Arsip cadangan di ${dir} tetap aman.`);
}

async function showMenu(opts) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      clearScreen();
      const envInfo = detectEnvironment(probeSystem(), opts.mode);
      const health = await checkWebHealth();
      const rev = runSync("git", ["rev-parse", "--short", "HEAD"]).stdout.trim() || "-";
      const dir = backupDir();
      const scan = scanBackupDirectory(dir);
      const scheduled = isScheduleConfigured();
      const statusText = health.ok
        ? `${C.ok}● Aktif (:3200)${C.reset}`
        : envInfo.installed
        ? `${C.warn}○ Siaga / Terpasang${C.reset}`
        : `${C.dim}○ Belum Terpasang${C.reset}`;
      const cronText = scheduled ? `${C.ok}● Terjadwal${C.reset}` : `${C.dim}○ Belum diatur${C.reset}`;

      drawBox(`LUMAPOS · MANAJER 1-PINTU (${rev})`, [
        `Sistem : ${envInfo.osLabel} (${envInfo.mode})   |  Web   : ${statusText}`,
        `Backup : ${scan.daily.length} set (auto-hapus >${scan.config.retentionDays}h) |  Cron  : ${cronText}`,
      ]);
      console.log("");
      console.log(`  ${C.bold}${padVisible("OPERASI UTAMA", 35)}${C.reset}${C.bold}BACKUP & PEMELIHARAAN${C.reset}`);
      console.log(`  ${padVisible("[1] Install / Pasang Baru", 35)}[6]  Kelola Backup (Lihat/Hapus)`);
      console.log(`  ${padVisible("[2] Update Aplikasi / Env", 35)}[7]  Restore Backup`);
      console.log(`  ${padVisible("[3] Start / Restart Web", 35)}[8]  Jadwal & Auto-Hapus Backup`);
      console.log(`  ${padVisible("[4] Stop Aplikasi", 35)}[9]  Diagnostik Server (doctor)`);
      console.log(`  ${padVisible("[5] Backup Sekarang", 35)}[10] Audit Produksi (ready)`);
      console.log("");
      console.log(`  ${C.bold}${padVisible("LANJUTAN & DARURAT", 35)}${C.reset}`);
      console.log(`  ${padVisible("[11] Lihat Log", 35)}[13] Reset Data (Seperti Awal)`);
      console.log(`  ${padVisible("[12] Cloudflare Tunnel", 35)}[14] Uninstall Aman`);
      console.log(`  ${C.dim}[0]  Keluar${C.reset}`);
      console.log(`${C.accent}${"─".repeat(66)}${C.reset}`);

      const choice = await ask(rl, "Pilih menu [0-14]: ", "0");
      if (choice === "0" || choice.toLowerCase() === "q") break;

      const map = {
        "1": "install",
        "2": "update-menu",
        "3": "restart",
        "4": "stop",
        "5": "backup",
        "6": "backups",
        "7": "restore",
        "8": "schedule",
        "9": "doctor",
        "10": "audit",
        "11": "logs",
        "12": "tunnel",
        "13": "reset",
        "14": "uninstall",
      };
      const cmd = map[choice];
      if (!cmd) {
        console.log(`${C.warn}Pilihan tidak dikenal. Masukkan angka 0 sampai 14.${C.reset}`);
        continue;
      }
      console.log("");
      try {
        await runCommand({ ...opts, command: cmd, subArgs: [] }, envInfo, rl);
      } catch (err) {
        console.error(`${C.err}[ERROR] ${err.message}${C.reset}`);
      }
      if (process.stdout.isTTY) {
        await ask(rl, `\n${C.dim}Tekan Enter untuk kembali ke menu...${C.reset}`, "");
      }
    }
  } finally {
    rl.close();
  }
}

async function runCommand(opts, envInfo, rl) {
  switch (opts.command) {
    case "install":
      await cmdInstall(opts, envInfo, rl);
      break;
    case "update-menu":
      await cmdUpdateMenu(opts, envInfo, rl);
      break;
    case "apply-env":
      await cmdApplyEnv(opts, envInfo, rl, { rebuild: opts.rebuild });
      break;
    case "update": {
      const sub = (opts.subArgs[0] || "").toLowerCase();
      if (sub === "menu") {
        await cmdUpdateMenu(opts, envInfo, rl);
      } else if (sub === "env") {
        await cmdApplyEnv(opts, envInfo, rl, { rebuild: opts.rebuild });
      } else if (sub === "env-build" || sub === "rebuild") {
        await cmdApplyEnv(opts, envInfo, rl, { rebuild: true });
      } else if (sub === "" || sub === "full") {
        await cmdUpdate(opts, envInfo);
      } else {
        throw new Error(`Sub-perintah update tidak dikenal: '${sub}'. Gunakan full, env, env-build, atau menu.`);
      }
      break;
    }
    case "start":
    case "restart":
      await cmdStartOrRestart(envInfo, opts);
      break;
    case "stop":
      await cmdStop(envInfo, opts);
      break;
    case "backup":
      await cmdBackup(opts, envInfo, rl);
      break;
    case "backups":
      await cmdBackups(opts, envInfo, rl);
      break;
    case "restore":
      await cmdRestore(opts, envInfo);
      break;
    case "doctor":
    case "status":
      await cmdDoctor(envInfo);
      break;
    case "audit":
    case "ready":
    case "launch":
    case "check":
    case "verify":
    case "rollback":
    case "cleanup":
      await cmdAudit(opts, envInfo, rl);
      break;
    case "logs":
      cmdLogs(envInfo);
      break;
    case "tunnel":
      await cmdTunnel(envInfo);
      break;
    case "schedule":
      await cmdSchedule(opts, envInfo, rl);
      break;
    case "reset":
      await cmdReset(opts, envInfo, rl);
      break;
    case "uninstall":
      await cmdUninstall(opts, envInfo, rl);
      break;
    case "help":
      console.log(
        "Penggunaan: lumapos.sh|lumapos.ps1 [install|update [full|env|env-build|menu]|apply-env|start|stop|backup|backups|restore|doctor|audit|logs|tunnel|schedule|reset|uninstall] [--mode auto|docker|native] [--rebuild] [--dry-run] [--non-interactive] [--verbose]"
      );
      break;
    default:
      throw new Error(`Perintah tidak dikenal: ${opts.command}`);
  }
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.command) {
    if (opts.nonInteractive) {
      await cmdDoctor(detectEnvironment(probeSystem(), opts.mode));
      return;
    }
    await showMenu(opts);
    return;
  }

  const envInfo = detectEnvironment(probeSystem(), opts.mode);
  const rl = opts.nonInteractive
    ? null
    : readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    await runCommand(opts, envInfo, rl);
  } finally {
    rl?.close();
  }
}

const isEntry = (() => {
  try {
    return process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();

if (isEntry) {
  main().catch((err) => {
    console.error(`[ERROR] ${err.message}`);
    process.exitCode = 1;
  });
}
