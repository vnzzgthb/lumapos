import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import {
  buildCronLine,
  detectEnvironment,
  parseCliArgs,
  parseEnvText,
  planSqlMigrations,
  removeCronLines,
  supplementEnvText,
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

  // 1. Server kosong dengan Docker aktif -> otomatis pilih docker
  const freshDocker = detectEnvironment(base);
  assert.equal(freshDocker.mode, "docker");
  assert.equal(freshDocker.installed, false);

  // 2. Server kosong tanpa Docker -> fallback native
  const freshNative = detectEnvironment({ ...base, dockerDaemonUp: false, platform: "win32" });
  assert.equal(freshNative.mode, "native");
  assert.equal(freshNative.osLabel, "windows");

  // 3. Sudah terpasang Docker (container + @lumapos-db:)
  const existingDocker = detectEnvironment({
    ...base,
    hasEnv: true,
    envText: "DATABASE_URL=postgresql://lumapos_app:secret@lumapos-db:5432/lumapos_db",
    dockerContainers: ["lumapos-web", "lumapos-db"],
  });
  assert.equal(existingDocker.mode, "docker");
  assert.equal(existingDocker.installed, true);
  assert.equal(existingDocker.reason, "existing-docker");

  // 4. Sudah terpasang Linux Native (@127.0.0.1: + systemd)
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

  // 5. Paksa override mode manual
  const forced = detectEnvironment(existingDocker, "native");
  assert.equal(forced.mode, "native");
  assert.equal(forced.reason, "manual");
});

test("parseEnvText dan supplementEnvText menjaga nilai kustom, CRLF, dan idempoten", () => {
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

  const upToDate = planSqlMigrations(
    files,
    ["15-tenant-retirement.sql", "33-member-care.sql", "34-subscriber-email.sql", "35-future.sql"],
    true,
    true
  );
  assert.deepEqual(upToDate.pending, []);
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

test("parseCliArgs dan uninstall --dry-run aman serta skrip .sh memakai LF murni", () => {
  const opts = parseCliArgs(["uninstall", "--mode", "docker", "--dry-run", "--skip-git", "--verbose"]);
  assert.equal(opts.command, "uninstall");
  assert.equal(opts.mode, "docker");
  assert.equal(opts.dryRun, true);
  assert.equal(opts.skipGit, true);
  assert.equal(opts.verbose, true);

  const dockerfile = readFileSync(path.join(root, "Dockerfile"), "utf8");
  assert.equal(dockerfile.includes("NPM_CONFIG_UPDATE_NOTIFIER=false"), true);
  assert.equal(dockerfile.includes("--loglevel=error"), true);

  const dry = spawnSync(process.execPath, [path.join(root, "scripts/manage.mjs"), "uninstall", "--dry-run"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /DRY-RUN/);
  assert.match(dry.stdout, /TIDAK PERNAH dihapus otomatis/);

  for (const shFile of ["lumapos.sh", "install.sh", "update.sh"]) {
    const raw = readFileSync(path.join(root, shFile));
    assert.equal(raw.includes(Buffer.from("\r")), false, `${shFile} wajib memakai LF tanpa CRLF`);
  }

  // Pastikan tidak ada flock deadlock saat memanggil manage.mjs atau backup-lumapos.sh
  const lumaposSh = readFileSync(path.join(root, "lumapos.sh"), "utf8");
  const nodeExecSection = lumaposSh.slice(
    lumaposSh.indexOf("command -v node"),
    lumaposSh.indexOf("Fallback VPS Docker")
  );
  assert.equal(nodeExecSection.includes("flock"), false, "Jalur Node di lumapos.sh dilarang menahan flock sebelum exec manage.mjs");
  assert.equal(lumaposSh.includes("release_lock\n    run_step "), true, "Fallback docker_update wajib melepas lock sebelum backup");
  assert.equal(lumaposSh.includes("run_step()"), true, "lumapos.sh wajib memiliki helper run_step agar output ringkas");
  for (let i = 0; i <= 12; i += 1) {
    assert.equal(lumaposSh.includes(`[${i}]`), true, `Fallback lumapos.sh wajib memuat menu [${i}]`);
  }
});
