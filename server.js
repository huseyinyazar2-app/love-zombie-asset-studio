import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { analyzeGlbFile, evaluateHealth } from './glb-analyzer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_CATEGORIES = new Set(['kule', 'karakter', 'platform', 'mermi', 'dusman', 'kahraman', 'cevre']);
const VALID_STATUSES = new Set(['taslak', 'incelemede', 'revize', 'onaylandi']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
};

export function createApp(opts = {}) {
  const dataDir = path.resolve(opts.dataDir || process.env.DATA_DIR || path.join(__dirname, 'data'));
  const filesDir = path.join(dataDir, 'files');
  const tmpDir = path.join(dataDir, 'tmp');
  const dbPath = path.join(dataDir, 'db.json');
  const publicDir = path.resolve(opts.publicDir || path.join(__dirname, 'public'));

  const maxFileBytes = Number(opts.maxFileBytes ?? process.env.MAX_FILE_BYTES ?? 100 * 1024 * 1024); // 100 MB
  const maxTotalBytes = Number(opts.maxTotalBytes ?? process.env.MAX_TOTAL_BYTES ?? 5 * 1024 * 1024 * 1024); // 5 GB
  const teamPin = String(opts.teamPin ?? process.env.TEAM_PIN ?? '').trim();

  fs.mkdirSync(filesDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  // Simple serialized write queue to prevent concurrent db.json corruption
  let db = loadDbSync(dbPath);
  let writeChain = Promise.resolve();

  function saveDb() {
    const payload = JSON.stringify(db, null, 2);
    writeChain = writeChain.then(async () => {
      const tmpDb = `${dbPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fsp.writeFile(tmpDb, payload, 'utf8');
      await fsp.rename(tmpDb, dbPath);
    });
    return writeChain;
  }

  async function computeDiskUsedBytes() {
    let total = 0;
    try {
      const entries = await fsp.readdir(filesDir, { withFileTypes: true });
      for (const e of entries) {
        if (e.isFile()) {
          const st = await fsp.stat(path.join(filesDir, e.name));
          total += st.size;
        }
      }
    } catch {
      // ignore if empty
    }
    return total;
  }

  function checkPin(req) {
    if (!teamPin) return true;
    const provided = String(req.headers['x-team-pin'] || '').trim();
    if (provided.length !== teamPin.length) return false;
    return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(teamPin));
  }

  function sendJson(res, status, data, extraHeaders = {}) {
    if (res.writableEnded) return;
    const body = JSON.stringify(data);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(body);
  }

  async function readJsonBody(req, limit = 64 * 1024) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw Object.assign(new Error('İstek gövdesi çok büyük.'), { status: 413 });
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw.trim()) return {};
    try {
      return JSON.parse(raw);
    } catch {
      throw Object.assign(new Error('Geçersiz JSON gövdesi.'), { status: 400 });
    }
  }

  async function handleUpload(req, res) {
    if (!checkPin(req)) {
      return sendJson(res, 401, { error: 'Yetkisiz işlem. Geçerli ekip PIN kodu gerekli.' });
    }

    const metaHeader = req.headers['x-upload-meta'];
    if (!metaHeader || typeof metaHeader !== 'string') {
      return sendJson(res, 400, { error: 'X-Upload-Meta başlığı eksik.' });
    }

    let meta;
    try {
      meta = JSON.parse(Buffer.from(metaHeader, 'base64').toString('utf8'));
    } catch {
      return sendJson(res, 400, { error: 'X-Upload-Meta geçerli base64 JSON değil.' });
    }

    const existingAsset = meta.assetId ? db.assets.find((a) => a.id === meta.assetId) : null;
    if (meta.assetId && !existingAsset) {
      return sendJson(res, 404, { error: 'Hedef asset bulunamadı.' });
    }

    const category = existingAsset
      ? existingAsset.category
      : VALID_CATEGORIES.has(String(meta.category || '').toLowerCase())
        ? String(meta.category).toLowerCase()
        : 'kule';

    const cleanName = String(meta.name || meta.fileName || 'Adsız Model')
      .replace(/\.glb$/i, '')
      .trim()
      .slice(0, 80);
    const author = String(meta.author || 'Sanatçı').trim().slice(0, 40) || 'Sanatçı';
    const note = String(meta.note || '').trim().slice(0, 500);
    const origFileName = String(meta.fileName || `${cleanName}.glb`).slice(0, 120);

    const diskUsedBefore = await computeDiskUsedBytes();
    const contentLength = Number(req.headers['content-length'] || 0);
    if (contentLength > maxFileBytes) {
      req.resume();
      return sendJson(res, 413, {
        error: `Dosya boyutu limiti (${Math.round(maxFileBytes / 1024 / 1024)} MB) aşıyor.`,
      });
    }
    if (contentLength > 0 && diskUsedBefore + contentLength > maxTotalBytes) {
      req.resume();
      return sendJson(res, 507, {
        error: `Toplam disk kotası (${(maxTotalBytes / 1024 / 1024 / 1024).toFixed(1)} GB) dolmak üzere. Eski versiyonları silin.`,
      });
    }

    const tmpName = `up_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.glb.part`;
    const tmpPath = path.join(tmpDir, tmpName);
    const ws = fs.createWriteStream(tmpPath);

    let written = 0;
    let aborted = false;
    let firstBytes = Buffer.alloc(0);
    let magicChecked = false;

    const cleanupTmp = async () => {
      try {
        await fsp.unlink(tmpPath);
      } catch {
        // already removed
      }
    };

    try {
      await new Promise((resolve, reject) => {
        ws.on('error', reject);
        req.on('error', reject);
        req.on('aborted', () => reject(Object.assign(new Error('Yükleme istemci tarafından iptal edildi.'), { status: 499 })));

        req.on('data', (chunk) => {
          if (aborted) return;

          if (!magicChecked) {
            firstBytes = Buffer.concat([firstBytes, chunk]);
            if (firstBytes.length >= 12) {
              magicChecked = true;
              const magic = firstBytes.readUInt32LE(0);
              const ver = firstBytes.readUInt32LE(4);
              if (magic !== 0x46546c67 || ver !== 2) {
                aborted = true;
                req.pause();
                ws.destroy();
                reject(Object.assign(new Error('Yalnızca geçerli GLB (glTF 2.0 binary) dosyaları yüklenebilir.'), { status: 400 }));
                return;
              }
            }
          }

          written += chunk.length;
          if (written > maxFileBytes) {
            aborted = true;
            req.pause();
            ws.destroy();
            reject(
              Object.assign(
                new Error(`Dosya boyutu maksimum sınırı (${Math.round(maxFileBytes / 1024 / 1024)} MB) aşıyor.`),
                { status: 413 }
              )
            );
            return;
          }
          if (diskUsedBefore + written > maxTotalBytes) {
            aborted = true;
            req.pause();
            ws.destroy();
            reject(
              Object.assign(
                new Error(`Toplam disk kotası (${(maxTotalBytes / 1024 / 1024 / 1024).toFixed(1)} GB) aşıldı.`),
                { status: 507 }
              )
            );
            return;
          }

          if (!ws.write(chunk)) {
            req.pause();
            ws.once('drain', () => {
              if (!aborted) req.resume();
            });
          }
        });

        req.on('end', () => {
          if (aborted) return;
          if (!magicChecked) {
            aborted = true;
            ws.destroy();
            reject(Object.assign(new Error('Dosya boş veya geçerli bir GLB değil.'), { status: 400 }));
            return;
          }
          ws.end(resolve);
        });
      });

      // Analyze GLB from disk without loading binary payload into RAM
      let analysis;
      try {
        analysis = await analyzeGlbFile(tmpPath, category);
      } catch (err) {
        await cleanupTmp();
        return sendJson(res, 400, { error: `GLB dosyası analiz edilemedi: ${err.message}` });
      }

      const assetId = existingAsset ? existingAsset.id : generateAssetId(cleanName);
      const nextVersion = existingAsset
        ? Math.max(0, ...existingAsset.versions.map((v) => v.version)) + 1
        : 1;
      const storedFile = `${assetId}_v${nextVersion}.glb`;
      const finalPath = path.join(filesDir, storedFile);

      await fsp.rename(tmpPath, finalPath);

      const versionEntry = {
        version: nextVersion,
        fileName: storedFile,
        originalFileName: origFileName,
        url: `/files/${storedFile}`,
        uploadedBy: author,
        note,
        uploadedAt: new Date().toISOString(),
        metrics: analysis.metrics,
        health: analysis.health,
      };

      let targetAsset;
      if (existingAsset) {
        existingAsset.versions.push(versionEntry);
        existingAsset.updatedAt = versionEntry.uploadedAt;
        if (existingAsset.status === 'revize') {
          existingAsset.status = 'incelemede';
        }
        targetAsset = existingAsset;
      } else {
        targetAsset = {
          id: assetId,
          name: cleanName || assetId,
          category,
          status: 'incelemede',
          description: note,
          createdAt: versionEntry.uploadedAt,
          updatedAt: versionEntry.uploadedAt,
          versions: [versionEntry],
          comments: [],
        };
        db.assets.unshift(targetAsset);
      }

      await saveDb();
      const diskUsedBytes = await computeDiskUsedBytes();
      return sendJson(res, 201, { asset: targetAsset, version: versionEntry, diskUsedBytes });
    } catch (err) {
      await cleanupTmp();
      const status = err.status || 500;
      return sendJson(res, status, { error: err.message || 'Yükleme hatası.' }, status >= 400 ? { Connection: 'close' } : {});
    }
  }

  async function handleFileServe(req, res, fileName) {
    if (!/^[a-zA-Z0-9_-]+\.glb$/.test(fileName)) {
      res.writeHead(400);
      return res.end('Bad filename');
    }
    const fullPath = path.join(filesDir, fileName);
    let st;
    try {
      st = await fsp.stat(fullPath);
    } catch {
      res.writeHead(404);
      return res.end('Not found');
    }

    const commonHeaders = {
      'Content-Type': 'model/gltf-binary',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable',
    };

    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
        if (start <= end && start < st.size) {
          res.writeHead(206, {
            ...commonHeaders,
            'Content-Range': `bytes ${start}-${end}/${st.size}`,
            'Content-Length': end - start + 1,
          });
          if (req.method === 'HEAD') return res.end();
          return fs.createReadStream(fullPath, { start, end }).pipe(res);
        }
      }
    }

    res.writeHead(200, { ...commonHeaders, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(fullPath).pipe(res);
  }

  async function handleStatic(req, res, pathname) {
    const relPath = pathname === '/' ? '/index.html' : pathname;
    const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(publicDir, safePath);
    if (!fullPath.startsWith(publicDir)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    try {
      const st = await fsp.stat(fullPath);
      if (!st.isFile()) {
        res.writeHead(404);
        return res.end('Not found');
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(fullPath).pipe(res);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(u.pathname);

      // Health
      if (req.method === 'GET' && pathname === '/api/health') {
        const mem = process.memoryUsage();
        const diskUsedBytes = await computeDiskUsedBytes();
        return sendJson(res, 200, {
          ok: true,
          rssMB: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
          heapUsedMB: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
          diskUsedBytes,
          diskLimitBytes: maxTotalBytes,
          maxFileBytes,
          assetCount: db.assets.length,
        });
      }

      // Config
      if (req.method === 'GET' && pathname === '/api/config') {
        const diskUsedBytes = await computeDiskUsedBytes();
        return sendJson(res, 200, {
          maxFileBytes,
          diskLimitBytes: maxTotalBytes,
          diskUsedBytes,
          pinRequired: Boolean(teamPin),
          categories: [...VALID_CATEGORIES],
          statuses: [...VALID_STATUSES],
        });
      }

      // PIN verify
      if (req.method === 'POST' && pathname === '/api/verify-pin') {
        return sendJson(res, 200, { valid: checkPin(req), pinRequired: Boolean(teamPin) });
      }

      // List assets
      if (req.method === 'GET' && pathname === '/api/assets') {
        const diskUsedBytes = await computeDiskUsedBytes();
        return sendJson(res, 200, {
          assets: db.assets,
          diskUsedBytes,
          diskLimitBytes: maxTotalBytes,
        });
      }

      // Upload GLB stream
      if (req.method === 'POST' && pathname === '/api/upload') {
        return await handleUpload(req, res);
      }

      // Asset PATCH / DELETE / comments
      const assetMatch = /^\/api\/assets\/([a-zA-Z0-9_-]+)$/.exec(pathname);
      if (assetMatch) {
        const id = assetMatch[1];
        const idx = db.assets.findIndex((a) => a.id === id);
        if (idx === -1) return sendJson(res, 404, { error: 'Asset bulunamadı.' });
        const asset = db.assets[idx];

        if (req.method === 'PATCH') {
          if (!checkPin(req)) return sendJson(res, 401, { error: 'Geçerli ekip PIN kodu gerekli.' });
          const body = await readJsonBody(req);
          if (body.name !== undefined) asset.name = String(body.name).trim().slice(0, 80) || asset.name;
          if (body.description !== undefined) asset.description = String(body.description).trim().slice(0, 600);
          if (body.status !== undefined && VALID_STATUSES.has(body.status)) {
            asset.status = body.status;
          }
          if (body.category !== undefined && VALID_CATEGORIES.has(body.category) && body.category !== asset.category) {
            asset.category = body.category;
            for (const v of asset.versions) {
              if (v.metrics) {
                v.health = evaluateHealth(v.metrics, asset.category);
              }
            }
          }
          asset.updatedAt = new Date().toISOString();
          await saveDb();
          return sendJson(res, 200, { asset });
        }

        if (req.method === 'DELETE') {
          if (!checkPin(req)) return sendJson(res, 401, { error: 'Geçerli ekip PIN kodu gerekli.' });
          for (const v of asset.versions) {
            try {
              await fsp.unlink(path.join(filesDir, v.fileName));
            } catch {
              // ignore missing file
            }
          }
          db.assets.splice(idx, 1);
          await saveDb();
          const diskUsedBytes = await computeDiskUsedBytes();
          return sendJson(res, 200, { deleted: id, diskUsedBytes });
        }
      }

      // Delete single version
      const verMatch = /^\/api\/assets\/([a-zA-Z0-9_-]+)\/versions\/(\d+)$/.exec(pathname);
      if (verMatch && req.method === 'DELETE') {
        if (!checkPin(req)) return sendJson(res, 401, { error: 'Geçerli ekip PIN kodu gerekli.' });
        const [, id, verStr] = verMatch;
        const verNum = Number(verStr);
        const idx = db.assets.findIndex((a) => a.id === id);
        if (idx === -1) return sendJson(res, 404, { error: 'Asset bulunamadı.' });
        const asset = db.assets[idx];
        const vIdx = asset.versions.findIndex((v) => v.version === verNum);
        if (vIdx === -1) return sendJson(res, 404, { error: 'Versiyon bulunamadı.' });

        const [removed] = asset.versions.splice(vIdx, 1);
        try {
          await fsp.unlink(path.join(filesDir, removed.fileName));
        } catch {
          // ignore
        }
        if (asset.versions.length === 0) {
          db.assets.splice(idx, 1);
        } else {
          asset.updatedAt = new Date().toISOString();
        }
        await saveDb();
        const diskUsedBytes = await computeDiskUsedBytes();
        return sendJson(res, 200, { deletedVersion: verNum, assetRemoved: asset.versions.length === 0, diskUsedBytes });
      }

      // Add comment
      const commentMatch = /^\/api\/assets\/([a-zA-Z0-9_-]+)\/comments$/.exec(pathname);
      if (commentMatch && req.method === 'POST') {
        if (!checkPin(req)) return sendJson(res, 401, { error: 'Geçerli ekip PIN kodu gerekli.' });
        const asset = db.assets.find((a) => a.id === commentMatch[1]);
        if (!asset) return sendJson(res, 404, { error: 'Asset bulunamadı.' });
        const body = await readJsonBody(req);
        const text = String(body.text || '').trim().slice(0, 1000);
        if (!text) return sendJson(res, 400, { error: 'Yorum boş olamaz.' });
        const comment = {
          id: crypto.randomBytes(4).toString('hex'),
          author: String(body.author || 'Ekip').trim().slice(0, 40) || 'Ekip',
          version: Number(body.version || asset.versions[asset.versions.length - 1]?.version || 1),
          text,
          createdAt: new Date().toISOString(),
        };
        asset.comments.push(comment);
        asset.updatedAt = comment.createdAt;
        await saveDb();
        return sendJson(res, 201, { comment });
      }

      // Serve GLB files
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/files/')) {
        return await handleFileServe(req, res, pathname.slice('/files/'.length));
      }

      // Serve static UI
      if (req.method === 'GET' || req.method === 'HEAD') {
        return await handleStatic(req, res, pathname);
      }

      sendJson(res, 404, { error: 'Bulunamadı.' });
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.message || 'Sunucu hatası.' });
    }
  });

  // Allow slow large uploads (up to 100 MB on slow internet) without killing socket early
  server.requestTimeout = 10 * 60 * 1000;
  server.headersTimeout = 60 * 1000;

  return { server, dataDir };
}

function loadDbSync(dbPath) {
  try {
    const raw = fs.readFileSync(dbPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.assets)) return parsed;
  } catch {
    // initialize fresh
  }
  return { version: 1, assets: [] };
}

function generateAssetId(name) {
  const trMap = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', İ: 'i', Ö: 'o', Ş: 's', Ü: 'u' };
  const slug = String(name || 'asset')
    .replace(/[çğıöşüÇĞİÖŞÜ]/g, (c) => trMap[c] || c)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  return `${slug || 'asset'}_${crypto.randomBytes(3).toString('hex')}`;
}

// Run standalone if executed directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const { server } = createApp();
  server.listen(port, '0.0.0.0', () => {
    console.log(`Love Zombie Asset Studio running on http://0.0.0.0:${port}`);
  });
}
