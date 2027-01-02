import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import {
  buildCronLine,
  deleteBackupStamps,
  detectEnvironment,
  detectNextPublicDiff,
  formatBytes,
  parseBackupRetentionConfig,
  parseCliArgs,
  parseEnvText,
  parseSelectionIndices,
  planSqlMigrations,
  pruneBackups,
  readBackupRetentionConfig,
  removeCronLines,
  rotateEnvSecret,
  scanBackupDirectory,
  serializeBackupRetentionConfig,
  supplementEnvText,
  validateEnvForApply,
  writeBackupRetentionConfig,
} from "./manage.mjs";

const root = path.resolve(import.meta.dirname, "..");

test("detectEnvironment mendeteksi Docker, Linux Native, Windows Native, dan override mode secara akurat", () => {
  const base = {
    platform: "linux",
    hasEnv: false,
    envText: "",
    dockerInstalled: true,
    dockerComposeOk: true,
    dockerDaemonUp: true,
    dockerContainers: [],
    hasNode: true,
    nodeMajor: 24,
    hasPsql: true,
    hasPgDump: true,
    hasSystemd: true,
    hasLumaposService: false,
    hasRclone: false,
    rcloneRemotes: [],
    hasCloudflared: false,
    hasNextBuild: false,
  };

  const freshDocker = detectEnvironment(base);
  assert.equal(freshDocker.mode, "docker");
  assert.equal(freshDocker.installed, false);

  const freshNative = detectEnvironment({ ...base, dockerDaemonUp: false, platform: "win32" });
  assert.equal(freshNative.mode, "native");
  assert.equal(freshNative.osLabel, "windows");

  const existingDocker = detectEnvironment({
    ...base,
    hasEnv: true,
    envText: "DATABASE_URL=postgresql://lumapos_app:secret@lumapos-db:5432/lumapos_db",
    dockerContainers: ["lumapos-web", "lumapos-db"],
  });
  assert.equal(existingDocker.mode, "docker");
  assert.equal(existingDocker.installed, true);
  assert.equal(existingDocker.reason, "existing-docker");

  const existingLinux = detectEnvironment({
    ...base,
    dockerDaemonUp: false,
    hasEnv: true,
    hasLumaposService: true,
    envText: "DATABASE_URL=postgresql://lumapos_app:secret@127.0.0.1:5432/lumapos_db",
  });
  assert.equal(existingLinux.mode, "native");
  assert.equal(existingLinux.installed, true);
  assert.equal(existingLinux.reason, "existing-native");

  const forced = detectEnvironment(existingDocker, "native");
  assert.equal(forced.mode, "native");
  assert.equal(forced.reason, "manual");
});

test("parseEnvText, supplementEnvText, dan rotateEnvSecret menjaga nilai kustom, CRLF, dan idempoten", () => {
  const parsed = parseEnvText(
    "export AUTH_SECRET='abc#123'\r\n# NEXT_PUBLIC_SUPPORT_EMAIL=\r\nADMIN_WHATSAPP=628123456789 # catatan\r\n"
  );
  assert.equal(parsed.AUTH_SECRET, "abc#123");
  assert.equal(parsed.ADMIN_WHATSAPP, "628123456789");
  assert.equal("NEXT_PUBLIC_SUPPORT_EMAIL" in parsed, false);

  const template = readFileSync(path.join(root, ".env.example"), "utf8");
  const full = supplementEnvText(Buffer.from(template, "utf8"), template);
  assert.equal(full.added.length, 0);

  const orig = Buffer.from("AUTH_SECRET='rahasia'\r\n  # GEMINI_API_KEY=\r\nCUSTOM=ok\r\n", "utf8");
  const { buffer: nextBuf, added } = supplementEnvText(orig, template);
  assert.ok(nextBuf.subarray(0, orig.length).equals(orig));
  assert.equal(added.includes("GEMINI_API_KEY"), false);
  assert.equal(added.includes("AUTH_SECRET"), false);
  assert.equal(nextBuf.toString("utf8").includes("GANTI_"), false);
  assert.equal(supplementEnvText(nextBuf, template).added.length, 0);

  const rotated = rotateEnvSecret("AUTH_SECRET=lama\r\nPLATFORM_ADMIN_PASSWORD=tetap\r\n", "AUTH_SECRET", "baru123");
  assert.equal(rotated, "AUTH_SECRET=baru123\r\nPLATFORM_ADMIN_PASSWORD=tetap\r\n");

  const validCheck = validateEnvForApply(
    "DATABASE_URL=postgresql://lumapos_app:secret@lumapos-db:5432/lumapos_db\nAUTH_SECRET=0123456789abcdef0123456789abcdef\nLUMAPOS_REQUIRE_RLS=true\n"
  );
  assert.equal(validCheck.ok, true);
  assert.equal(validCheck.errors.length, 0);

  const badCheck = validateEnvForApply(
    "DATABASE_URL=postgresql://lumapos_app:GANTI_APP@lumapos-db:5432/lumapos_db\nAUTH_SECRET=pendek\nNEXT_PUBLIC_ENABLE_DEMO_PREVIEW=true\n"
  );
  assert.equal(badCheck.ok, false);
  assert.equal(badCheck.errors.some((e) => e.includes("DATABASE_URL")), true);
  assert.equal(badCheck.errors.some((e) => e.includes("AUTH_SECRET")), true);
  assert.equal(badCheck.errors.join("\n").includes("GANTI_APP"), false);
  assert.equal(badCheck.warnings.length, 2);

  assert.deepEqual(
    detectNextPublicDiff(
      "NEXT_PUBLIC_SITE_URL=http://localhost:3200\nADMIN_WHATSAPP=628111\n",
      "NEXT_PUBLIC_SITE_URL=https://pos.example.com\nADMIN_WHATSAPP=628222\n"
    ),
    ["NEXT_PUBLIC_SITE_URL"]
  );
  assert.deepEqual(
    detectNextPublicDiff("ADMIN_WHATSAPP=628111\n", "ADMIN_WHATSAPP=628222\n"),
    []
  );
});

test("planSqlMigrations menangani bootstrap instalasi baru dan migrasi incremental berurutan", () => {
  const files = [
    "01-lumapos-schema.sql",
    "14-profit-and-qris.sql",
    "15-tenant-retirement.sql",
    "33-member-care.sql",
    "34-subscriber-email.sql",
    "35-future.sql",
  ];

  const freshBootstrap = planSqlMigrations(files, [], false, true);
  assert.equal(freshBootstrap.needsBootstrapRecord, true);
  assert.deepEqual(freshBootstrap.pending, []);
  assert.deepEqual(freshBootstrap.toSeed, [
    "15-tenant-retirement.sql",
    "33-member-care.sql",
    "34-subscriber-email.sql",
    "35-future.sql",
  ]);

  const partial = planSqlMigrations(
    files,
    ["15-tenant-retirement.sql", "33-member-care.sql"],
    true,
    true
  );
  assert.equal(partial.needsBootstrapRecord, false);
  assert.deepEqual(partial.pending, ["34-subscriber-email.sql", "35-future.sql"]);
});

test("buildCronLine dan removeCronLines menjaga cron aplikasi lain tetap utuh", () => {
  const line = buildCronLine({
    repoDir: "/root/lumapos",
    rcloneRemote: "lumapos:lumapos-backups",
    hour: 2,
    minute: 30,
  });
  assert.equal(
    line,
    '30 2 * * * umask 077 && RCLONE_REMOTE="lumapos:lumapos-backups" /bin/bash "/root/lumapos/scripts/backup-lumapos.sh" >> /var/log/lumapos-backup.log 2>&1 # lumapos-auto-backup'
  );

  const existing = `0 3 * * * /root/otomasi-gform/backup-vps.sh\n${line}\n`;
  const cleaned = removeCronLines(existing);
  assert.equal(cleaned, "0 3 * * * /root/otomasi-gform/backup-vps.sh");
});

test("formatBytes, parseSelectionIndices, dan konfigurasi retensi backup valid", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");

  assert.deepEqual(parseSelectionIndices("3", 5), [3]);
  assert.deepEqual(parseSelectionIndices("1, 3, 2-4", 5), [1, 2, 3, 4]);
  assert.throws(() => parseSelectionIndices("0", 5));
  assert.throws(() => parseSelectionIndices("4-2", 5));
  assert.throws(() => parseSelectionIndices("abc", 5));

  const defCfg = parseBackupRetentionConfig("");
  assert.equal(defCfg.retentionDays, 14);
  assert.equal(defCfg.keepMin, 3);
  assert.equal(defCfg.pruneSnapshots, false);
  assert.equal(defCfg.configured, false);

  const serialized = serializeBackupRetentionConfig({ retentionDays: 7, keepMin: 2, pruneSnapshots: true });
  const parsed = parseBackupRetentionConfig(serialized);
  assert.equal(parsed.retentionDays, 7);
  assert.equal(parsed.keepMin, 2);
  assert.equal(parsed.pruneSnapshots, true);
  assert.equal(parsed.configured, true);
  assert.throws(() => serializeBackupRetentionConfig({ retentionDays: 0, keepMin: 1, pruneSnapshots: false }));
});

test("scanBackupDirectory, deleteBackupStamps, dan pruneBackups aman dan akurat", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "lumapos-backup-test-"));
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const oldSec = nowSec - 30 * 86400;
    const midSec = nowSec - 10 * 86400;

    const createSet = (stamp, mtimeSec, includeSha = true, includeUploads = true) => {
      const db = path.join(tmpDir, `lumapos-db-${stamp}.sql.gz`);
      writeFileSync(db, "db-content");
      utimesSync(db, mtimeSec, mtimeSec);
      if (includeUploads) {
        const up = path.join(tmpDir, `lumapos-uploads-${stamp}.tar.gz`);
        writeFileSync(up, "up-content");
        utimesSync(up, mtimeSec, mtimeSec);
      }
      if (includeSha) {
        const sha = path.join(tmpDir, `lumapos-${stamp}.sha256`);
        writeFileSync(sha, "abc  file\n");
        utimesSync(sha, mtimeSec, mtimeSec);
      }
    };

    createSet("2027-01-02_0200", nowSec);
    createSet("2026-12-23_0200", midSec);
    createSet("2026-12-01_0200", oldSec);
    createSet("2026-11-15_0200", oldSec, false, false); // incomplete partial set

    mkdirSync(path.join(tmpDir, "riwayat-rilis"));
    writeFileSync(path.join(tmpDir, "unrelated.txt"), "keep");
    for (let i = 1; i <= 4; i += 1) {
      const snap = path.join(tmpDir, `main-2026120${i}-020000-abcd`);
      mkdirSync(snap);
      writeFileSync(path.join(snap, "meta.json"), "snap");
      utimesSync(snap, oldSec + i, oldSec + i);
    }

    writeBackupRetentionConfig(tmpDir, { retentionDays: 14, keepMin: 2, pruneSnapshots: true });
    assert.equal(readBackupRetentionConfig(tmpDir).retentionDays, 14);

    const scan = scanBackupDirectory(tmpDir, { nowMs: nowSec * 1000 });
    assert.equal(scan.daily.length, 4);
    assert.equal(scan.daily[0].stamp, "2027-01-02_0200");
    assert.equal(scan.daily[3].complete, false);
    assert.equal(scan.updateSnapshots.length, 4);

    // Dry-run tidak menghapus apa pun
    const dry = pruneBackups(tmpDir, {
      retentionDays: 14,
      keepMin: 2,
      pruneSnapshots: true,
      dryRun: true,
      nowMs: nowSec * 1000,
    });
    assert.deepEqual(dry.deletedSets, ["2026-12-01_0200"]);
    assert.equal(dry.deletedSnapshots.length, 1); // 4 total, keep max(3,2)=3
    assert.equal(existsSync(path.join(tmpDir, "lumapos-db-2026-12-01_0200.sql.gz")), true);

    // Prune nyata: hapus set lama >14 hari (selain 2 terbaru), biarkan partial & riwayat-rilis & unrelated
    const res = pruneBackups(tmpDir, {
      retentionDays: 14,
      keepMin: 2,
      pruneSnapshots: true,
      dryRun: false,
      nowMs: nowSec * 1000,
    });
    assert.deepEqual(res.deletedSets, ["2026-12-01_0200"]);
    assert.equal(res.deletedSnapshots.length, 1);
    assert.equal(existsSync(path.join(tmpDir, "lumapos-db-2026-12-01_0200.sql.gz")), false);
    assert.equal(existsSync(path.join(tmpDir, "lumapos-db-2026-11-15_0200.sql.gz")), true);
    assert.equal(existsSync(path.join(tmpDir, "riwayat-rilis")), true);
    assert.equal(existsSync(path.join(tmpDir, "unrelated.txt")), true);

    // Delete stamp manual & tolak traversal
    assert.throws(() => deleteBackupStamps(tmpDir, ["../evil"]));
    const del = deleteBackupStamps(tmpDir, ["2026-12-23_0200"]);
    assert.deepEqual(del.deletedStamps, ["2026-12-23_0200"]);
    assert.equal(existsSync(path.join(tmpDir, "lumapos-db-2026-12-23_0200.sql.gz")), false);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("parseCliArgs, CLI dry-run, dan skrip .sh memakai LF murni serta menu [0-14]", () => {
  const opts = parseCliArgs([
    "update",
    "env",
    "--mode",
    "docker",
    "--rebuild",
    "--days",
    "7",
    "--keep-min",
    "2",
    "--include-snapshots",
    "--dry-run",
    "--skip-backup",
    "--verbose",
  ]);
  assert.equal(opts.command, "update");
  assert.deepEqual(opts.subArgs, ["env"]);
  assert.equal(opts.mode, "docker");
  assert.equal(opts.rebuild, true);
  assert.equal(opts.days, 7);
  assert.equal(opts.keepMin, 2);
  assert.equal(opts.includeSnapshots, true);
  assert.equal(opts.dryRun, true);
  assert.equal(opts.skipBackup, true);
  assert.equal(opts.verbose, true);

  const tmpBackups = mkdtempSync(path.join(os.tmpdir(), "lumapos-cli-bdir-"));
  try {
    const bList = spawnSync(process.execPath, [path.join(root, "scripts/manage.mjs"), "backups", "--non-interactive"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, BACKUP_DIR: tmpBackups },
    });
    assert.equal(bList.status, 0, bList.stderr);
    assert.match(bList.stdout, /KELOLA DATA BACKUP/);

    const bPrune = spawnSync(
      process.execPath,
      [path.join(root, "scripts/manage.mjs"), "backups", "prune", "--dry-run"],
      {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, BACKUP_DIR: tmpBackups },
      }
    );
    assert.equal(bPrune.status, 0, bPrune.stderr);
  } finally {
    rmSync(tmpBackups, { recursive: true, force: true });
  }

  const resetDry = spawnSync(process.execPath, [path.join(root, "scripts/manage.mjs"), "reset", "--dry-run"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(resetDry.status, 0, resetDry.stderr);
  assert.match(resetDry.stdout, /DRY-RUN/);
  assert.match(resetDry.stdout, /TIDAK PERNAH dihapus/);

  const dry = spawnSync(process.execPath, [path.join(root, "scripts/manage.mjs"), "uninstall", "--dry-run"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /DRY-RUN/);

  for (const shFile of ["lumapos.sh", "install.sh", "update.sh", "scripts/backup-lumapos.sh"]) {
    const raw = readFileSync(path.join(root, shFile));
    assert.equal(raw.includes(Buffer.from("\r")), false, `${shFile} wajib memakai LF tanpa CRLF`);
  }

  const lumaposSh = readFileSync(path.join(root, "lumapos.sh"), "utf8");
  const nodeExecSection = lumaposSh.slice(
    lumaposSh.indexOf("command -v node"),
    lumaposSh.indexOf("Fallback VPS Docker")
  );
  assert.equal(nodeExecSection.includes("flock"), false, "Jalur Node di lumapos.sh dilarang menahan flock sebelum exec manage.mjs");
  assert.equal(lumaposSh.includes("release_lock\n    run_step "), true, "Fallback docker_update wajib melepas lock sebelum backup");
  assert.equal(lumaposSh.includes("run_step()"), true, "lumapos.sh wajib memiliki helper run_step agar output ringkas");
  assert.equal(lumaposSh.includes("docker_update_menu()"), true, "lumapos.sh wajib memuat sub-menu update");
  assert.equal(lumaposSh.includes("docker_apply_env()"), true, "lumapos.sh wajib memuat docker_apply_env");
  assert.equal(lumaposSh.includes("env-build|rebuild)"), true, "lumapos.sh wajib memuat sub-perintah update env");
  for (let i = 0; i <= 14; i += 1) {
    assert.equal(lumaposSh.includes(`[${i}]`), true, `Fallback lumapos.sh wajib memuat menu [${i}]`);
  }

  const dailyBackupPy = readFileSync(path.join(root, "scripts/daily_backup.py"), "utf8");
  assert.equal(
    dailyBackupPy.includes("follow_symlinks"),
    false,
    "daily_backup.py tidak boleh memakai follow_symlinks (hanya Python 3.13+) agar kompatibel di VPS Python 3.10-3.12"
  );

  const lumapos10bPy = readFileSync(path.join(root, "scripts/lumapos_10b.py"), "utf8");
  assert.equal(
    lumapos10bPy.includes("lumapos.digitune.my.id"),
    false,
    "lumapos_10b.py tidak boleh mengunci domain lama lumapos.digitune.my.id"
  );
  assert.equal(lumapos10bPy.includes("def valid_site("), true);
  assert.equal(lumapos10bPy.includes("def site_url("), true);
});
