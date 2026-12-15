import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createApp } from '../server.js';
import { analyzeGlbFile } from '../glb-analyzer.js';

const REAL_GLB_DIR = 'C:\\Users\\ofk16\\Downloads\\gulle_kulesi\\gulle_kulesi';

function makeMetaHeader(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
}

function makeMinimalValidGlb() {
  const json = JSON.stringify({ asset: { version: '2.0', generator: 'test-gen' }, scenes: [{ nodes: [] }], nodes: [] });
  const padLen = (4 - (Buffer.byteLength(json) % 4)) % 4;
  const jsonBuf = Buffer.from(json + ' '.repeat(padLen), 'utf8');
  const totalLen = 12 + 8 + jsonBuf.length;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0); // glTF
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // JSON
  jsonBuf.copy(out, 20);
  return out;
}

async function startTestServer(extraOpts = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lz-studio-test-'));
  const { server } = createApp({ dataDir, ...extraOpts });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    dataDir,
    async close() {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
      await fs.rm(dataDir, { recursive: true, force: true });
    },
  };
}

test('GLB analyzer detects real Gulleci_Firlatma_Test.glb issues accurately', async (t) => {
  const filePath = path.join(REAL_GLB_DIR, 'Gulleci_Firlatma_Test.glb');
  try {
    await fs.access(filePath);
  } catch {
    t.skip('Real GLB sample not present on machine');
    return;
  }

  const { metrics, health } = await analyzeGlbFile(filePath, 'karakter');
  assert.equal(metrics.tris, 10318);
  assert.equal(metrics.verts, 10240);
  assert.equal(metrics.jointCount, 24);
  assert.equal(metrics.armatureScaleWarning, true);
  assert.equal(metrics.doubleSidedCount, 1);
  assert.equal(metrics.maxTexDim, 2048);
  assert.equal(metrics.animations.length, 1);
  assert.ok(metrics.animations[0].duration > 7.5);
  assert.equal(health.grade, 'red');
  const codes = health.issues.map((i) => i.code);
  assert.ok(codes.includes('ARMATURE_SCALE'));
  assert.ok(codes.includes('DOUBLE_SIDED'));
  assert.ok(codes.includes('NO_IDLE'));
  assert.ok(codes.includes('LONG_ANIM'));
});

test('GLB analyzer detects huge texture on low-poly Gulle_Oyun.glb', async (t) => {
  const filePath = path.join(REAL_GLB_DIR, 'Gulle_Oyun.glb');
  try {
    await fs.access(filePath);
  } catch {
    t.skip('Real GLB sample not present on machine');
    return;
  }

  const { metrics, health } = await analyzeGlbFile(filePath, 'mermi');
  assert.equal(metrics.tris, 250);
  assert.equal(metrics.maxTexDim, 2048);
  assert.equal(health.grade, 'red');
  assert.ok(health.issues.some((i) => i.code === 'HUGE_TEXTURE'));
});

test('Upload streaming, validation, versioning, comments, PIN, and disk cleanup work end-to-end', async () => {
  const srv = await startTestServer({
    teamPin: '1234',
    maxFileBytes: 1024 * 1024, // 1 MB limit for test
    maxTotalBytes: 2 * 1024 * 1024,
  });

  try {
    // 1. Health check
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);

    // 2. Reject without PIN
    const glb = makeMinimalValidGlb();
    const unauthRes = await fetch(`${srv.baseUrl}/api/upload`, {
      method: 'POST',
      headers: { 'X-Upload-Meta': makeMetaHeader({ name: 'Test', category: 'mermi', fileName: 't.glb' }) },
      body: glb,
    });
    assert.equal(unauthRes.status, 401);

    // 3. Reject non-GLB file
    const badRes = await fetch(`${srv.baseUrl}/api/upload`, {
      method: 'POST',
      headers: {
        'X-Team-Pin': '1234',
        'X-Upload-Meta': makeMetaHeader({ name: 'Fake', category: 'mermi', fileName: 'fake.glb' }),
      },
      body: Buffer.from('not a glb binary payload at all'),
    });
    assert.equal(badRes.status, 400);

    // 4. Reject oversize file (> 1 MB)
    const hugeHeader = makeMinimalValidGlb();
    const hugeBody = Buffer.concat([hugeHeader, Buffer.alloc(1024 * 1024 + 512)]);
    const oversizeRes = await fetch(`${srv.baseUrl}/api/upload`, {
      method: 'POST',
      headers: {
        'X-Team-Pin': '1234',
        'X-Upload-Meta': makeMetaHeader({ name: 'Huge', category: 'kule', fileName: 'huge.glb' }),
      },
      body: hugeBody,
    });
    assert.equal(oversizeRes.status, 413);

    // 5. Valid v1 upload
    const up1 = await fetch(`${srv.baseUrl}/api/upload`, {
      method: 'POST',
      headers: {
        'X-Team-Pin': '1234',
        'X-Upload-Meta': makeMetaHeader({ name: 'Gülle Test', category: 'mermi', author: 'Ali', note: 'İlk taslak', fileName: 'gulle.glb' }),
      },
      body: glb,
    });
    assert.equal(up1.status, 201);
    const d1 = await up1.json();
    assert.equal(d1.asset.name, 'Gülle Test');
    assert.equal(d1.version.version, 1);

    // 6. Serve uploaded GLB file with immutable cache
    const fileRes = await fetch(`${srv.baseUrl}${d1.version.url}`);
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.headers.get('content-type'), 'model/gltf-binary');
    assert.match(fileRes.headers.get('cache-control') || '', /immutable/);
    const servedBuf = Buffer.from(await fileRes.arrayBuffer());
    assert.equal(servedBuf.length, glb.length);

    // 7. Upload v2 to same asset
    const up2 = await fetch(`${srv.baseUrl}/api/upload`, {
      method: 'POST',
      headers: {
        'X-Team-Pin': '1234',
        'X-Upload-Meta': makeMetaHeader({ assetId: d1.asset.id, author: 'Ali', note: 'Optimize edildi', fileName: 'gulle_v2.glb' }),
      },
      body: glb,
    });
    assert.equal(up2.status, 201);
    const d2 = await up2.json();
    assert.equal(d2.version.version, 2);

    // 8. PATCH status & comment
    const patchRes = await fetch(`${srv.baseUrl}/api/assets/${d1.asset.id}`, {
      method: 'PATCH',
      headers: { 'X-Team-Pin': '1234', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'onaylandi' }),
    });
    assert.equal(patchRes.status, 200);

    const cmtRes = await fetch(`${srv.baseUrl}/api/assets/${d1.asset.id}/comments`, {
      method: 'POST',
      headers: { 'X-Team-Pin': '1234', 'Content-Type': 'application/json' },
      body: JSON.stringify({ author: 'Ömer', text: 'Süper olmuş!', version: 2 }),
    });
    assert.equal(cmtRes.status, 201);

    // 9. Delete asset & verify disk freed + tmp empty
    const delRes = await fetch(`${srv.baseUrl}/api/assets/${d1.asset.id}`, {
      method: 'DELETE',
      headers: { 'X-Team-Pin': '1234' },
    });
    assert.equal(delRes.status, 200);
    const delData = await delRes.json();
    assert.equal(delData.diskUsedBytes, 0);

    const tmpFiles = await fs.readdir(path.join(srv.dataDir, 'tmp'));
    assert.equal(tmpFiles.length, 0);
  } finally {
    await srv.close();
  }
});

test('Total disk quota returns 507 and leaves no partial tmp files', async () => {
  const glb = makeMinimalValidGlb();
  const srv = await startTestServer({
    maxFileBytes: 1024 * 1024,
    maxTotalBytes: glb.length + 10, // room for only 1 upload
  });
  try {
    const r1 = await fetch(`${srv.baseUrl}/api/upload`, {
      method: 'POST',
      headers: { 'X-Upload-Meta': makeMetaHeader({ name: 'One', category: 'kule', fileName: '1.glb' }) },
      body: glb,
    });
    assert.equal(r1.status, 201);

    const r2 = await fetch(`${srv.baseUrl}/api/upload`, {
      method: 'POST',
      headers: { 'X-Upload-Meta': makeMetaHeader({ name: 'Two', category: 'kule', fileName: '2.glb' }) },
      body: glb,
    });
    assert.equal(r2.status, 507);

    const tmpFiles = await fs.readdir(path.join(srv.dataDir, 'tmp'));
    assert.equal(tmpFiles.length, 0);
  } finally {
    await srv.close();
  }
});

test('Env-based login auth gates pages/API/files while keeping /api/health open', async () => {
  const srv = await startTestServer({
    authUser: 'TestUser',
    authPass: 'SecretPass123',
  });
  try {
    // Health stays open
    const h = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(h.status, 200);
    const hData = await h.json();
    assert.equal(hData.authEnabled, true);

    // Home redirects to /login when unauthenticated
    const home = await fetch(`${srv.baseUrl}/`, { redirect: 'manual' });
    assert.equal(home.status, 302);
    assert.equal(home.headers.get('location'), '/login');

    // API returns 401 when unauthenticated
    const apiUnauth = await fetch(`${srv.baseUrl}/api/assets`);
    assert.equal(apiUnauth.status, 401);

    // Wrong login returns 401
    const badLogin = await fetch(`${srv.baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'TestUser', password: 'Wrong' }),
    });
    assert.equal(badLogin.status, 401);

    // Valid login returns Set-Cookie
    const okLogin = await fetch(`${srv.baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'TestUser', password: 'SecretPass123' }),
    });
    assert.equal(okLogin.status, 200);
    const setCookie = okLogin.headers.get('set-cookie') || '';
    assert.match(setCookie, /lz_auth=/);
    const cookieVal = setCookie.split(';')[0];

    // Authenticated request succeeds
    const apiAuth = await fetch(`${srv.baseUrl}/api/assets`, { headers: { Cookie: cookieVal } });
    assert.equal(apiAuth.status, 200);
  } finally {
    await srv.close();
  }
});
