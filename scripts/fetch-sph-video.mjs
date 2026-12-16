#!/usr/bin/env node
// 从微信 4.x 本地缓存中导出视频号明文 MP4
//
// 原理：视频号播放器会把视频以未加密 MP4 落在 Chromium 的 HTTP 缓存目录：
//   %APPDATA%\Tencent\xwechat\radium\web\profiles\multitab_<uid>\Cache\Cache_Data\f_xxxxxx
// 同一 profile 下 liteapp\...\finder\finder_videoCache_* 是加密的，不可用。
//
// 用法：
//   node scripts/fetch-sph-video.mjs --list            只列出可导出的视频
//   node scripts/fetch-sph-video.mjs                   导出全部
//   node scripts/fetch-sph-video.mjs --since 30        只导出最近 30 分钟内播放过的
//   node scripts/fetch-sph-video.mjs --out D:\videos   指定导出目录
//   node scripts/fetch-sph-video.mjs --ffprobe <path>  指定 ffprobe 路径

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'downloads', 'sph');

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (name) => argv.includes(name);

if (flag('--help') || flag('-h')) {
  console.log(fs.readFileSync(import.meta.filename, 'utf8').split('\n').slice(2, 14).join('\n'));
  process.exit(0);
}

const OUT_DIR = path.resolve(arg('--out') || DEFAULT_OUT);
const SINCE_MIN = arg('--since') ? Number(arg('--since')) : 0;
const LIST_ONLY = flag('--list');
const INDEX_FILE = path.join(OUT_DIR, '.index.json');

// ---------- 定位微信缓存目录 ----------
function findCandidateDirs() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const profilesRoot = path.join(appData, 'Tencent', 'xwechat', 'radium', 'web', 'profiles');
  const dirs = [];
  if (!fs.existsSync(profilesRoot)) return dirs;
  for (const name of fs.readdirSync(profilesRoot)) {
    if (!name.startsWith('multitab')) continue;
    const cacheDir = path.join(profilesRoot, name, 'Cache', 'Cache_Data');
    if (fs.existsSync(cacheDir)) dirs.push(cacheDir);
  }
  return dirs;
}

// ---------- 校验是否为完整、未加密的 MP4 ----------
function probeMp4(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    if (size < 1024) return null;
    const head = Buffer.alloc(64);
    fs.readSync(fd, head, 0, 64, 0);
    // 明文 MP4：偏移 4 处为 box 类型 "ftyp"
    if (head.toString('latin1', 4, 8) !== 'ftyp') return null;

    const types = [];
    let off = 0;
    let guard = 0;
    while (off + 8 <= size && guard++ < 128) {
      const buf = Buffer.alloc(16);
      fs.readSync(fd, buf, 0, Math.min(16, size - off), off);
      let boxSize = buf.readUInt32BE(0);
      const type = buf.toString('latin1', 4, 8);
      let hdr = 8;
      if (boxSize === 1) {
        boxSize = Number(buf.readBigUInt64BE(8));
        hdr = 16;
      } else if (boxSize === 0) {
        boxSize = size - off;
      }
      if (boxSize < hdr) return null;
      types.push(type);
      off += boxSize;
    }
    if (!types.includes('ftyp') || !types.includes('moov') || !types.includes('mdat')) return null;
    // 顶层 box 必须刚好铺满整个文件，否则是截断的分片
    if (off !== size) return { truncated: true, boxes: types };
    return { truncated: false, boxes: types };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// ---------- 找 ffprobe ----------
function findFfprobe() {
  const explicit = arg('--ffprobe');
  if (explicit && fs.existsSync(explicit)) return explicit;
  const onPath = spawnSync('ffprobe', ['-version'], { encoding: 'utf8' });
  if (onPath.status === 0) return 'ffprobe';

  const searchRoots = ['D:\\App\\FFmpeg', 'C:\\ffmpeg', 'C:\\Program Files\\ffmpeg', path.join(os.homedir(), 'ffmpeg')];
  const walk = (dir, depth) => {
    if (depth > 3 || !fs.existsSync(dir)) return null;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const e of entries) {
      if (e.isFile() && e.name.toLowerCase() === 'ffprobe.exe') return path.join(dir, e.name);
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        const hit = walk(path.join(dir, e.name), depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  };
  for (const root of searchRoots) {
    const hit = walk(root, 0);
    if (hit) return hit;
  }
  return null;
}

function ffprobeInfo(ffprobe, file) {
  const r = spawnSync(
    ffprobe,
    [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height',
      '-show_entries', 'format=duration',
      '-of', 'json',
      file,
    ],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) return null;
  try {
    const data = JSON.parse(r.stdout);
    const stream = data.streams?.[0] || {};
    const duration = Number(data.format?.duration || 0);
    return {
      width: Number(stream.width) || 0,
      height: Number(stream.height) || 0,
      duration,
    };
  } catch {
    return null;
  }
}

function sha1(file) {
  return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
}

const pad = (n) => String(n).padStart(2, '0');
function stamp(date) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

// ---------- 主流程 ----------
function main() {
  const dirs = findCandidateDirs();
  if (!dirs.length) {
    console.error('未找到微信 4.x 缓存目录，请确认微信已安装并登录过（%APPDATA%\\Tencent\\xwechat）。');
    process.exit(1);
  }

  const cutoff = SINCE_MIN > 0 ? Date.now() - SINCE_MIN * 60_000 : 0;
  const candidates = [];
  for (const dir of dirs) {
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith('f_')) continue;
      const full = path.join(dir, name);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (stat.size < 200 * 1024) continue;
      if (cutoff && stat.mtimeMs < cutoff) continue;
      const probe = probeMp4(full);
      if (!probe || probe.truncated) continue;
      candidates.push({ file: full, size: stat.size, mtime: stat.mtime });
    }
  }

  candidates.sort((a, b) => b.mtime - a.mtime);
  if (!candidates.length) {
    console.log(`未发现可导出的 MP4（扫描 ${dirs.length} 个缓存目录）。请先在微信里播放目标视频。`);
    return;
  }

  const ffprobe = findFfprobe();
  if (!ffprobe) console.warn('未找到 ffprobe，将跳过时长/分辨率信息（不影响导出）。\n');

  const rows = candidates.map((c) => {
    const info = ffprobe ? ffprobeInfo(ffprobe, c.file) : null;
    return { ...c, info };
  });

  console.log(`扫描到 ${rows.length} 个候选视频：\n`);
  for (const r of rows) {
    const info = r.info
      ? `${r.info.duration.toFixed(1)}s  ${r.info.width}x${r.info.height}`
      : '时长未知';
    console.log(`  ${r.mtime.toLocaleString('zh-CN')}  ${(r.size / 1024 / 1024).toFixed(2)}MB  ${info}  ${path.basename(r.file)}`);
  }
  console.log();

  if (LIST_ONLY) return;

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const index = fs.existsSync(INDEX_FILE) ? JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')) : {};
  let exported = 0;
  let skipped = 0;

  for (const r of rows) {
    let hash;
    try {
      hash = sha1(r.file);
    } catch {
      console.warn(`  跳过（文件被占用）：${path.basename(r.file)}`);
      skipped++;
      continue;
    }
    if (index[hash]) {
      console.log(`  已存在，跳过：${index[hash]}`);
      skipped++;
      continue;
    }
    const dur = r.info ? `${r.info.duration.toFixed(1)}s` : 'unknown';
    const dim = r.info && r.info.width ? `${r.info.width}x${r.info.height}` : 'unknown';
    const outName = `sph_${stamp(r.mtime)}_${dur}_${dim}.mp4`;
    const outPath = path.join(OUT_DIR, outName);
    try {
      fs.copyFileSync(r.file, outPath);
      index[hash] = outName;
      exported++;
      console.log(`  已导出：${outName}`);
    } catch (err) {
      console.warn(`  导出失败（文件被占用）：${path.basename(r.file)} -> ${err.message}`);
      skipped++;
    }
  }

  fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2));
  console.log(`\n完成：导出 ${exported} 个，跳过 ${skipped} 个。目录：${OUT_DIR}`);
}

main();
