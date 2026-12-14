import fs from 'node:fs/promises';

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942;  // "BIN\0"

/**
 * Reads only the JSON chunk and small image headers from a .glb file on disk.
 * Never loads the entire 100 MB binary buffer into RAM.
 */
export async function analyzeGlbFile(filePath, category = 'kule') {
  const fh = await fs.open(filePath, 'r');
  try {
    const stat = await fh.stat();
    if (stat.size < 20) {
      throw new Error('Dosya geçerli bir GLB değil (çok küçük).');
    }

    const header = Buffer.alloc(20);
    await fh.read(header, 0, 20, 0);

    const magic = header.readUInt32LE(0);
    const version = header.readUInt32LE(4);
    const totalLen = header.readUInt32LE(8);
    const jsonChunkLen = header.readUInt32LE(12);
    const jsonChunkType = header.readUInt32LE(16);

    if (magic !== GLB_MAGIC || version !== 2 || jsonChunkType !== CHUNK_JSON) {
      throw new Error('Geçersiz GLB v2 başlığı.');
    }
    if (jsonChunkLen > 20 * 1024 * 1024 || 20 + jsonChunkLen > stat.size) {
      throw new Error('GLB JSON bloğu bozuk veya aşırı büyük.');
    }

    const jsonBuf = Buffer.alloc(jsonChunkLen);
    await fh.read(jsonBuf, 0, jsonChunkLen, 20);
    const gltf = JSON.parse(jsonBuf.toString('utf8'));

    // Locate binary chunk start if present
    const binHeaderPos = 20 + jsonChunkLen;
    let binStart = -1;
    let binLen = 0;
    if (binHeaderPos + 8 <= stat.size) {
      const binHdr = Buffer.alloc(8);
      await fh.read(binHdr, 0, 8, binHeaderPos);
      const bLen = binHdr.readUInt32LE(0);
      const bType = binHdr.readUInt32LE(4);
      if (bType === CHUNK_BIN) {
        binStart = binHeaderPos + 8;
        binLen = bLen;
      }
    }

    const accessors = gltf.accessors || [];
    const meshes = gltf.meshes || [];
    const nodes = gltf.nodes || [];
    const materials = gltf.materials || [];
    const images = gltf.images || [];
    const skins = gltf.skins || [];
    const animations = gltf.animations || [];
    const bufferViews = gltf.bufferViews || [];

    let verts = 0;
    let tris = 0;
    let drawCalls = 0;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];

    for (const mesh of meshes) {
      for (const prim of mesh.primitives || []) {
        drawCalls += 1;
        const posIdx = prim.attributes?.POSITION;
        if (posIdx !== undefined && accessors[posIdx]) {
          const acc = accessors[posIdx];
          verts += acc.count || 0;
          if (Array.isArray(acc.min) && Array.isArray(acc.max)) {
            for (let i = 0; i < 3; i++) {
              min[i] = Math.min(min[i], Number(acc.min[i]));
              max[i] = Math.max(max[i], Number(acc.max[i]));
            }
          }
        }
        const mode = prim.mode ?? 4;
        if (mode === 4) {
          if (prim.indices !== undefined && accessors[prim.indices]) {
            tris += Math.floor((accessors[prim.indices].count || 0) / 3);
          } else if (posIdx !== undefined && accessors[posIdx]) {
            tris += Math.floor((accessors[posIdx].count || 0) / 3);
          }
        }
      }
    }

    const hasBbox = Number.isFinite(min[0]);
    const bbox = hasBbox
      ? {
          min: min.map((v) => round3(v)),
          max: max.map((v) => round3(v)),
          size: [round3(max[0] - min[0]), round3(max[1] - min[1]), round3(max[2] - min[2])],
        }
      : null;

    // Inspect textures (only read small headers, never full image bytes)
    const textures = [];
    let maxTexDim = 0;
    let estVramBytes = 0;

    for (const im of images) {
      const mime = im.mimeType || 'image/unknown';
      const bvIdx = im.bufferView;
      let width = null;
      let height = null;
      let byteLength = 0;

      if (bvIdx !== undefined && bufferViews[bvIdx] && binStart >= 0) {
        const bv = bufferViews[bvIdx];
        byteLength = bv.byteLength || 0;
        const imgPos = binStart + (bv.byteOffset || 0);
        if (imgPos + 32 <= stat.size) {
          const probeLen = Math.min(byteLength, 65536);
          const probe = Buffer.alloc(probeLen);
          await fh.read(probe, 0, probeLen, imgPos);
          const dim = parseImageDimensions(probe);
          if (dim) {
            width = dim.width;
            height = dim.height;
          }
        }
      }

      if (width && height) {
        maxTexDim = Math.max(maxTexDim, width, height);
        // Uncompressed RGBA8 + mipmaps (~1.33x)
        estVramBytes += Math.round(width * height * 4 * 1.33);
      }

      textures.push({
        format: mime.includes('/') ? mime.split('/')[1] : mime,
        width,
        height,
        kb: Math.round(byteLength / 1024),
      });
    }

    // Check materials (doubleSided)
    const doubleSidedCount = materials.filter((m) => m.doubleSided === true).length;

    // Check rigs / armature scale
    const jointCount = skins.reduce((sum, s) => sum + (s.joints?.length || 0), 0);
    let minNodeScale = 1;
    let armatureScaleWarning = false;
    for (const node of nodes) {
      if (Array.isArray(node.scale) && node.scale.length === 3) {
        const s = Math.min(Math.abs(node.scale[0]), Math.abs(node.scale[1]), Math.abs(node.scale[2]));
        if (s > 0 && s < minNodeScale) {
          minNodeScale = s;
        }
        if (s > 0 && s <= 0.05 && (skins.length > 0 || /armature|root|rig/i.test(node.name || ''))) {
          armatureScaleWarning = true;
        }
      }
    }

    // Animations
    const animList = [];
    for (const anim of animations) {
      let duration = 0;
      for (const sampler of anim.samplers || []) {
        const inp = accessors[sampler.input];
        if (inp?.max && inp.max.length > 0) {
          duration = Math.max(duration, Number(inp.max[0]));
        }
      }
      animList.push({
        name: anim.name || 'unnamed',
        duration: round2(duration),
        channels: (anim.channels || []).length,
      });
    }

    const metrics = {
      fileSizeBytes: stat.size,
      fileSizeMB: round2(stat.size / (1024 * 1024)),
      generator: gltf.asset?.generator || 'Bilinmiyor',
      meshes: meshes.length,
      drawCalls,
      verts,
      tris,
      materials: materials.length,
      doubleSidedCount,
      textures,
      maxTexDim,
      estVramMB: round1(estVramBytes / (1024 * 1024)),
      skins: skins.length,
      jointCount,
      minNodeScale: round4(minNodeScale),
      armatureScaleWarning,
      animations: animList,
      bbox,
      declaredLengthMatch: totalLen <= stat.size + 4,
    };

    const health = evaluateHealth(metrics, category);
    return { metrics, health };
  } finally {
    await fh.close();
  }
}

export function evaluateHealth(m, category = 'kule') {
  const issues = [];
  const cat = String(category || 'kule').toLowerCase();

  // Polygon thresholds by category (Steam + Mobile Godot targets)
  const triLimits = {
    mermi: { warn: 600, fail: 1500 },
    platform: { warn: 2500, fail: 5000 },
    kule: { warn: 5500, fail: 12000 },
    karakter: { warn: 5500, fail: 12000 },
    dusman: { warn: 4000, fail: 8000 },
    kahraman: { warn: 8000, fail: 16000 },
    cevre: { warn: 6000, fail: 15000 },
  };
  const tLim = triLimits[cat] || triLimits.kule;

  if (m.tris > tLim.fail) {
    issues.push({
      level: 'error',
      code: 'HIGH_TRIS',
      message: `Üçgen sayısı (${m.tris.toLocaleString('tr-TR')}) "${cat}" hedefinin (${tLim.fail.toLocaleString('tr-TR')}) çok üzerinde. Mobil performansı zorlar.`,
    });
  } else if (m.tris > tLim.warn) {
    issues.push({
      level: 'warn',
      code: 'WARN_TRIS',
      message: `Üçgen sayısı (${m.tris.toLocaleString('tr-TR')}) mobil için biraz yüksek. İdeal hedef ≤ ${tLim.warn.toLocaleString('tr-TR')} üçgen.`,
    });
  }

  // Vertex split check (platform / hard edges)
  if (m.tris > 500 && m.verts > m.tris * 1.8) {
    issues.push({
      level: 'warn',
      code: 'VERTEX_SPLIT',
      message: `Vertex sayısı (${m.verts.toLocaleString('tr-TR')}) üçgen sayısının ${(m.verts / m.tris).toFixed(1)}× katı. Aşırı sert kenar (hard edge) veya parçalı UV olabilir.`,
    });
  }

  // Texture size check
  const texLimit = cat === 'mermi' ? 512 : 1024;
  if (m.maxTexDim > texLimit * 2) {
    issues.push({
      level: 'error',
      code: 'HUGE_TEXTURE',
      message: `${m.maxTexDim}px doku bulundu (tahmini VRAM ~${m.estVramMB} MB). "${cat}" için en fazla ${texLimit}px önerilir.`,
    });
  } else if (m.maxTexDim > texLimit) {
    issues.push({
      level: 'warn',
      code: 'LARGE_TEXTURE',
      message: `${m.maxTexDim}px doku mobilde ağır olabilir (~${m.estVramMB} MB VRAM). ${texLimit}px'e indirilmesi önerilir.`,
    });
  }

  // Draw calls
  if (m.drawCalls > 3) {
    issues.push({
      level: 'warn',
      code: 'MANY_DRAWCALLS',
      message: `${m.drawCalls} ayrı mesh/materyal parçası (draw call) var. Tek materyal/atlas birleştirmesi performansı artırır.`,
    });
  }

  // Double-sided material
  if (m.doubleSidedCount > 0) {
    issues.push({
      level: 'warn',
      code: 'DOUBLE_SIDED',
      message: `${m.doubleSidedCount} materyalde doubleSided açık. Kapalı modellerde kapatılması GPU yükünü azaltır.`,
    });
  }

  // Armature 0.01 scale trap
  if (m.armatureScaleWarning) {
    issues.push({
      level: 'error',
      code: 'ARMATURE_SCALE',
      message: `Armature ölçeği ${m.minNodeScale} (santimetre/FBX kalıntısı). Godot'da BoneAttachment3D ile eline nesne bağlarken 100× ölçek kayması çıkar; Blender'da Apply Scale (1.0) yapılmalı.`,
    });
  }

  // Pivot Y=0 check (except projectiles which are centered)
  if (cat !== 'mermi' && m.bbox && Math.abs(m.bbox.min[1]) > 0.08) {
    issues.push({
      level: 'warn',
      code: 'PIVOT_OFFSET',
      message: `Modelin alt noktası Y=${m.bbox.min[1]} m (0.00 değil). Zemine tam oturması için pivot alt tabana (Y=0) alınmalı.`,
    });
  }

  // Animation checks for rigged characters
  if (m.skins > 0) {
    const names = m.animations.map((a) => a.name.toLowerCase());
    if (m.animations.length === 0) {
      issues.push({ level: 'warn', code: 'NO_ANIM', message: 'İskelet (rig) var ama içinde animasyon klibi bulunamadı.' });
    } else {
      const hasIdle = names.some((n) => n.includes('idle') || n.includes('bekle'));
      if (!hasIdle) {
        issues.push({ level: 'warn', code: 'NO_IDLE', message: 'Döngüsel bir "Idle" (boşta durma) animasyonu bulunamadı.' });
      }
      const longAnim = m.animations.find((a) => a.duration > 4.5);
      if (longAnim) {
        issues.push({
          level: 'warn',
          code: 'LONG_ANIM',
          message: `"${longAnim.name}" klibi ${longAnim.duration} sn sürüyor. Oyun içi saldırı ritmi (örn. 2,8 sn) için daha kısa (1–2 sn) ayrı klipler daha sağlıklı olur.`,
        });
      }
    }
  }

  const hasError = issues.some((i) => i.level === 'error');
  const hasWarn = issues.some((i) => i.level === 'warn');
  const grade = hasError ? 'red' : hasWarn ? 'yellow' : 'green';
  const summary =
    grade === 'green'
      ? 'Oyun-hazır (Sorun yok)'
      : grade === 'yellow'
        ? `${issues.length} iyileştirme önerisi`
        : `${issues.filter((i) => i.level === 'error').length} kritik uyarı, ${issues.filter((i) => i.level === 'warn').length} öneri`;

  return { grade, summary, issues };
}

function parseImageDimensions(buf) {
  if (buf.length < 24) return null;
  // PNG
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let pos = 2;
    while (pos + 9 < buf.length) {
      if (buf[pos] !== 0xff) break;
      const marker = buf[pos + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { height: buf.readUInt16BE(pos + 5), width: buf.readUInt16BE(pos + 7) };
      }
      const segLen = buf.readUInt16BE(pos + 2);
      if (segLen < 2) break;
      pos += 2 + segLen;
    }
  }
  // WebP (RIFF....WEBP)
  if (
    buf.length >= 30 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && buf.length >= 30) {
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width: w, height: h };
    }
    if (chunk === 'VP8 ' && buf.length >= 30) {
      const w = buf.readUInt16LE(26) & 0x3fff;
      const h = buf.readUInt16LE(28) & 0x3fff;
      return { width: w, height: h };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}
function round2(n) {
  return Math.round(n * 100) / 100;
}
function round3(n) {
  return Math.round(n * 1000) / 1000;
}
function round4(n) {
  return Math.round(n * 10000) / 10000;
}
