#!/usr/bin/env node
/**
 * Import the newest YNAB4 `.y4backup` into `budget.db`.
 *
 * Finds the newest backup in a YNAB4 package directory (or accepts a direct
 * `.y4backup` file), refuses to run while the dev server is listening, makes a
 * WAL-safe safety copy of the current database, copies the backup to
 * `backup.y4backup`, then runs the normal `@ynab/server db:import` path.
 *
 * Source resolution order:
 *   1. --source <file-or-package-dir>
 *   2. YNAB4_BACKUP       (direct .y4backup file)
 *   3. YNAB4_PACKAGE_DIR  (YNAB4 package directory)
 *   4. .ynab4-source      (one path per line, first non-empty line wins)
 *
 * Usage:
 *   yarn db:import:latest [--source <path>] [--dry-run]
 *                          [--replay] [--replay-apply]
 *
 *   --replay        after import, run the personal replay script in --check mode
 *   --replay-apply  after import, run the personal replay script with --apply
 *   --dry-run       print what would be imported and exit without writing
 */

import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_PORT = 3000;

function usage() {
  const rel = path.relative(process.cwd(), fileURLToPath(import.meta.url));
  console.log(`Usage: node ${rel} [options]

Options:
  --source <path>   YNAB4 package directory or direct .y4backup file
                    (default: YNAB4_BACKUP, YNAB4_PACKAGE_DIR, or .ynab4-source)
  --db <path>       SQLite database to import into (default: DATABASE_URL or budget.db)
  --port <n>        Port to check before importing (default: ${DEFAULT_PORT})
  --dry-run         Resolve and print the plan; write nothing
  --replay          After import, run the replay script in --check mode
  --replay-apply    After import, run the replay script with --apply
  -h, --help        Show this help`);
}

function parseArgs(argv) {
  const opts = {
    source: undefined,
    db: undefined,
    port: DEFAULT_PORT,
    dryRun: false,
    replay: false,
    replayApply: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const [flag, inline] = arg.includes("=") ? arg.split(/=(.*)/s, 2) : [arg, undefined];
    const value = () => {
      if (inline !== undefined) return inline;
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new Error(`${flag} requires a value`);
      return next;
    };
    switch (flag) {
      case "--source":
        opts.source = value();
        break;
      case "--db":
        opts.db = value();
        break;
      case "--port": {
        const n = Number(value());
        if (!Number.isInteger(n) || n <= 0 || n > 65535) throw new Error(`invalid port: ${inline}`);
        opts.port = n;
        break;
      }
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--replay":
        opts.replay = true;
        break;
      case "--replay-apply":
        opts.replay = true;
        opts.replayApply = true;
        break;
      case "-h":
      case "--help":
        usage();
        process.exit(0);
        break;
      default:
        throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

function expandHome(p) {
  return p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;
}

function sourceFromFile() {
  const p = path.join(ROOT, ".ynab4-source");
  if (!fs.existsSync(p)) return undefined;
  const line = fs
    .readFileSync(p, "utf8")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((line) => line.length > 0 && !line.startsWith("#"));
  return line ? expandHome(line) : undefined;
}

function backupOrder(file) {
  // Cloud sync can rewrite mtime, but YNAB4 puts the timestamp in the name:
  // Backup_2026-12-04T04-24-28_N_....y4backup
  const match = path.basename(file).match(/(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/);
  if (match) return Number(match.slice(1).join(""));
  return fs.statSync(file).mtimeMs;
}

function newestBackupIn(dir) {
  const found = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(".y4backup")) found.push(p);
    }
  };
  walk(dir);
  found.sort((a, b) => backupOrder(b) - backupOrder(a));
  return found[0];
}

function resolveSource(opts) {
  const raw =
    opts.source ??
    process.env.YNAB4_BACKUP ??
    process.env.YNAB4_PACKAGE_DIR ??
    sourceFromFile();
  if (!raw) {
    throw new Error(
      "no YNAB4 source. Pass --source <path>, set YNAB4_BACKUP/YNAB4_PACKAGE_DIR, " +
        "or put the package directory in .ynab4-source"
    );
  }
  const source = path.resolve(expandHome(raw));
  if (!fs.existsSync(source)) throw new Error(`source does not exist: ${source}`);

  const stat = fs.statSync(source);
  if (stat.isFile()) {
    if (!source.toLowerCase().endsWith(".y4backup")) {
      throw new Error(
        `source is a file but not a .y4backup: ${source}. ` +
          "Point at the YNAB4 package directory or an exported .y4backup zip."
      );
    }
    return { source, latest: source };
  }
  if (!stat.isDirectory()) throw new Error(`source is neither a file nor directory: ${source}`);

  const latest = newestBackupIn(source);
  if (!latest) throw new Error(`no .y4backup files found under ${source}`);
  return { source, latest };
}

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(600);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").replace("T", "-").slice(0, 19);
}

function shortHash(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 12);
}

function run(command, args, env) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { source, latest } = resolveSource(opts);
  const dbPath = path.resolve(ROOT, expandHome(opts.db ?? process.env.DATABASE_URL ?? "budget.db"));
  const when = stamp();
  const dbBackup = path.join(path.dirname(dbPath), `budget.pre-import-${when}.db`);
  const oldBackup = path.join(ROOT, `backup.pre-import-${when}.y4backup`);
  const backupDest = path.join(ROOT, "backup.y4backup");
  const latestStat = fs.statSync(latest);

  console.log(`Source:       ${source}`);
  console.log(
    `Latest:       ${latest}\n` +
      `              ${latestStat.size.toLocaleString()} bytes, ` +
      `${latestStat.mtime.toISOString()}, sha256 ${shortHash(latest)}`
  );
  console.log(`Database:     ${dbPath}`);
  console.log(`Safety DB:    ${fs.existsSync(dbPath) ? dbBackup : "(no existing database)"}`);

  if (await portInUse(opts.port)) {
    throw new Error(
      `port ${opts.port} is accepting connections (the app is running). ` +
        "Stop the dev server first, then re-run this command."
    );
  }
  if (opts.dryRun) {
    console.log("\nDry run: no files changed.");
    return;
  }

  if (fs.existsSync(dbPath)) {
    const db = new Database(dbPath);
    try {
      db.pragma("wal_checkpoint(TRUNCATE)");
      await db.backup(dbBackup);
    } finally {
      db.close();
    }
    console.log(`\nSafety database backup written: ${dbBackup}`);
  } else {
    console.log("\nNo existing database to back up; import will create one.");
  }

  if (path.resolve(latest) === path.resolve(backupDest)) {
    console.log(`Source is already ${backupDest}; not copying.`);
  } else {
    if (fs.existsSync(backupDest)) {
      fs.renameSync(backupDest, oldBackup);
      console.log(`Previous backup preserved: ${oldBackup}`);
    }
    fs.copyFileSync(latest, backupDest);
    console.log(`Copied backup to: ${backupDest}`);
  }

  console.log("\nRunning @ynab/server db:import...\n");
  const yarn = process.platform === "win32" ? "yarn.cmd" : "yarn";
  run(yarn, ["workspace", "@ynab/server", "db:import"], {
    ...process.env,
    DATABASE_URL: dbPath,
  });

  if (opts.replay) {
    const replayScript = path.join(ROOT, "apps/web/scripts/replay-housing-restructure.ts");
    if (!fs.existsSync(replayScript)) {
      console.warn(`\nNo replay script at ${replayScript}; skipping replay.`);
      return;
    }
    const tsx = path.join(ROOT, "node_modules/.bin/tsx");
    const replayArgs = [replayScript, opts.replayApply ? "--apply" : "--check", dbPath];
    console.log(
      `\nRunning replay ${opts.replayApply ? "with --apply" : "in --check mode"}...\n`
    );
    if (fs.existsSync(tsx)) run(tsx, replayArgs, process.env);
    else run("npx", ["--no-install", "tsx", ...replayArgs], process.env);
    if (!opts.replayApply) {
      console.log("\nReplay check complete. Re-run with --replay-apply to write it.");
    }
  }

  console.log("\nDone.");
}

main().catch((error) => {
  console.error(`\nimport-latest failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
