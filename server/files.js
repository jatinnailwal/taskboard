// Card attachments on disk. Each file is stored once, named by its SHA-256, under FILES_DIR/ab/abcdef…
// The database (files table) records which card it belongs to; the same content attached twice is stored once.
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync, renameSync, unlinkSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { tmpdir } from 'node:os';

export const filesDir = (dbFile) => process.env.FILES_DIR || (dbFile === ':memory:' ? join(tmpdir(), `taskboard-files-${process.pid}`) : join(dirname(dbFile), 'files'));
export const maxFileMb = () => Math.max(1, Number(process.env.MAX_FILE_MB || 25));
export const storageLimitMb = () => Math.max(0, Number(process.env.STORAGE_LIMIT_MB || 0));
export const blobPath = (dir, sha) => join(dir, sha.slice(0, 2), sha);

// Program and script files are refused: they are the usual way malware travels.
const BLOCKED = new Set(['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'ps1', 'psm1', 'jar', 'reg', 'lnk', 'hta', 'dll', 'sys', 'app', 'dmg', 'pkg', 'deb', 'rpm', 'sh', 'apk', 'iso', 'msp', 'appx', 'msix']);
export const blockedName = (name) => BLOCKED.has(extname(name).slice(1).toLowerCase());

// Only pictures and PDFs open in the browser. Everything else downloads, so an uploaded web page can't run in the app.
const INLINE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };
export function serveType(name) {
  const t = INLINE[extname(name).slice(1).toLowerCase()];
  return t ? { type: t, inline: true } : { type: 'application/octet-stream', inline: false };
}
export const isImage = (name) => /\.(png|jpe?g|gif|webp)$/i.test(name);

export function cleanName(raw) {
  let n = '';
  try { n = decodeURIComponent(String(raw || '')); } catch { n = String(raw || ''); }
  n = n.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '').replace(/^\.+/, '').replace(/\s+/g, ' ').trim();
  if (n.length > 180) { const e = extname(n).slice(0, 12); n = n.slice(0, 180 - e.length) + e; }
  return n || 'file';
}

// Write the request body to a temporary file while hashing it, then move it into place.
export async function receive(req, dir, limitBytes) {
  mkdirSync(join(dir, 'tmp'), { recursive: true });
  const tmp = join(dir, 'tmp', randomBytes(12).toString('hex'));
  const hash = createHash('sha256');
  const out = createWriteStream(tmp);
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limitBytes) throw Object.assign(new Error('too large'), { status: 413 });
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    }
    await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
  } catch (e) {
    out.destroy();
    try { unlinkSync(tmp); } catch {}
    throw e;
  }
  const sha = hash.digest('hex');
  const final = blobPath(dir, sha);
  mkdirSync(dirname(final), { recursive: true });
  if (existsSync(final)) unlinkSync(tmp);
  else renameSync(tmp, final);
  return { sha, size };
}

export function removeBlob(dir, sha) {
  try { unlinkSync(blobPath(dir, sha)); } catch {}
}

// Remove files from the backup folder that are not in `keep` (a set of SHA-256 names). Returns how many went.
export function pruneBlobs(target, keep) {
  if (!existsSync(target)) return 0;
  let n = 0;
  for (const sub of readdirSync(target)) {
    if (!/^[0-9a-f]{2}$/.test(sub)) continue;
    for (const f of readdirSync(join(target, sub))) if (!keep.has(f)) { try { unlinkSync(join(target, sub, f)); n++; } catch {} }
  }
  return n;
}

// Copy any files the backup folder doesn't have yet. Files never change, so this only adds new ones.
export function backupBlobs(dir, target) {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const sub of readdirSync(dir)) {
    if (!/^[0-9a-f]{2}$/.test(sub)) continue;
    for (const f of readdirSync(join(dir, sub))) {
      const to = join(target, sub, f);
      if (existsSync(to)) continue;
      mkdirSync(join(target, sub), { recursive: true });
      copyFileSync(join(dir, sub, f), to);
      n++;
    }
  }
  return n;
}
