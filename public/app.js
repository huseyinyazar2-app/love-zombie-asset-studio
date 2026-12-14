import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const STATUS_LABELS = {
  taslak: 'Taslak',
  incelemede: 'İncelemede',
  revize: 'Revize',
  onaylandi: 'Onaylandı',
};
const CAT_LABELS = {
  kule: 'Kule',
  karakter: 'Karakter',
  platform: 'Platform',
  mermi: 'Mermi',
  dusman: 'Düşman',
  kahraman: 'Kahraman',
  cevre: 'Çevre',
};

const state = {
  config: { maxFileBytes: 104857600, diskLimitBytes: 5368709120, diskUsedBytes: 0, pinRequired: false },
  assets: [],
  selectedAssetId: null,
  selectedVersion: null,
  mode: 'single', // single | compose | compare
  camMode: 'persp', // persp | iso | far
  lightMode: 'studio',
  wireframe: false,
  showBox: false,
  autoSpin: false,
  animSpeed: 1,
  animPlaying: true,
  composeAnimSpeed: 1,
  composeAnimPlaying: true,
  selectedComposeUid: null,
  gizmoMode: 'translate',
  gizmoSnap: false,
  pin: localStorage.getItem('lz_team_pin') || '',
  author: localStorage.getItem('lz_author') || '',
  composeItems: [], // { uid, assetId, version, category, name, group, mixer, clips, activeClipIdx, activeAction, x, y, z, rotY, height }
};

// DOM references
const el = {
  quotaText: document.getElementById('quotaText'),
  quotaFill: document.getElementById('quotaFill'),
  helpBtn: document.getElementById('helpBtn'),
  helpModal: document.getElementById('helpModal'),
  closeHelpModal: document.getElementById('closeHelpModal'),
  okHelpBtn: document.getElementById('okHelpBtn'),
  pinBtn: document.getElementById('pinBtn'),
  openUploadBtn: document.getElementById('openUploadBtn'),
  searchInput: document.getElementById('searchInput'),
  catFilter: document.getElementById('catFilter'),
  statusFilter: document.getElementById('statusFilter'),
  assetList: document.getElementById('assetList'),
  viewport: document.getElementById('viewport'),
  viewportEmpty: document.getElementById('viewportEmpty'),
  viewportLoading: document.getElementById('viewportLoading'),
  loadingText: document.getElementById('loadingText'),
  hudBadge: document.getElementById('hudBadge'),
  dropOverlay: document.getElementById('dropOverlay'),
  animBar: document.getElementById('animBar'),
  animPlayBtn: document.getElementById('animPlayBtn'),
  animSelect: document.getElementById('animSelect'),
  animScrub: document.getElementById('animScrub'),
  animTime: document.getElementById('animTime'),
  composePanel: document.getElementById('composePanel'),
  composeAddSelect: document.getElementById('composeAddSelect'),
  composeAddBtn: document.getElementById('composeAddBtn'),
  composeQuickTowerBtn: document.getElementById('composeQuickTowerBtn'),
  composeStackBtn: document.getElementById('composeStackBtn'),
  composeSaveBtn: document.getElementById('composeSaveBtn'),
  composeLoadBtn: document.getElementById('composeLoadBtn'),
  composeClearBtn: document.getElementById('composeClearBtn'),
  composeAnimBar: document.getElementById('composeAnimBar'),
  composeAnimPlayBtn: document.getElementById('composeAnimPlayBtn'),
  composeSelectInfo: document.getElementById('composeSelectInfo'),
  gizmoSnapBtn: document.getElementById('gizmoSnapBtn'),
  gizmoDeselectBtn: document.getElementById('gizmoDeselectBtn'),
  composeItems: document.getElementById('composeItems'),
  comparePanel: document.getElementById('comparePanel'),
  cmpA: document.getElementById('cmpA'),
  cmpB: document.getElementById('cmpB'),
  cmpShowA: document.getElementById('cmpShowA'),
  cmpShowB: document.getElementById('cmpShowB'),
  compareTableWrap: document.getElementById('compareTableWrap'),
  inspector: document.getElementById('inspector'),
  uploadModal: document.getElementById('uploadModal'),
  uploadModalTitle: document.getElementById('uploadModalTitle'),
  closeUploadModal: document.getElementById('closeUploadModal'),
  cancelUploadBtn: document.getElementById('cancelUploadBtn'),
  uploadForm: document.getElementById('uploadForm'),
  upAssetId: document.getElementById('upAssetId'),
  upFile: document.getElementById('upFile'),
  fileDropZone: document.getElementById('fileDropZone'),
  fileDropLabel: document.getElementById('fileDropLabel'),
  newAssetFields: document.getElementById('newAssetFields'),
  upName: document.getElementById('upName'),
  upCategory: document.getElementById('upCategory'),
  upAuthor: document.getElementById('upAuthor'),
  upNote: document.getElementById('upNote'),
  uploadProgressWrap: document.getElementById('uploadProgressWrap'),
  uploadProgressFill: document.getElementById('uploadProgressFill'),
  uploadProgressText: document.getElementById('uploadProgressText'),
  uploadError: document.getElementById('uploadError'),
  submitUploadBtn: document.getElementById('submitUploadBtn'),
  pinModal: document.getElementById('pinModal'),
  closePinModal: document.getElementById('closePinModal'),
  cancelPinBtn: document.getElementById('cancelPinBtn'),
  pinForm: document.getElementById('pinForm'),
  pinInput: document.getElementById('pinInput'),
  pinError: document.getElementById('pinError'),
  toast: document.getElementById('toast'),
};

// ---------------- THREE.JS SCENE ----------------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x161a16);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
el.viewport.appendChild(renderer.domElement);

const perspCamera = new THREE.PerspectiveCamera(42, 1, 0.05, 300);
perspCamera.position.set(3.2, 2.5, 4.0);

const orthoCamera = new THREE.OrthographicCamera(-4, 4, 4, -4, -100, 300);
orthoCamera.position.set(10, 12, 10);

let activeCamera = perspCamera;
const controls = new OrbitControls(activeCamera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;

// Lights
const hemiLight = new THREE.HemisphereLight(0xf3f7ef, 0x2d3528, 1.15);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff8eb, 1.85);
keyLight.position.set(6, 10, 7);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0xaad0ff, 0.65);
rimLight.position.set(-7, 5, -6);
scene.add(rimLight);

// Ground grid (1m cells) + subtle ground shadow receiver
const gridHelper = new THREE.GridHelper(20, 20, 0x5c7a49, 0x2a322a);
scene.add(gridHelper);

const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 30),
  new THREE.ShadowMaterial({ opacity: 0.28 })
);
shadowPlane.rotation.x = -Math.PI / 2;
shadowPlane.receiveShadow = true;
scene.add(shadowPlane);

// Model roots
const singleRoot = new THREE.Group();
scene.add(singleRoot);
const composeRoot = new THREE.Group();
composeRoot.visible = false;
scene.add(composeRoot);

// 3D Gizmo (TransformControls) for moving/rotating models in Compose mode
const transformControls = new TransformControls(activeCamera, renderer.domElement);
transformControls.setMode('translate');
transformControls.setSize(0.85);
const gizmoHelper = typeof transformControls.getHelper === 'function' ? transformControls.getHelper() : transformControls;
gizmoHelper.visible = false;
scene.add(gizmoHelper);

transformControls.addEventListener('dragging-changed', (ev) => {
  controls.enabled = !ev.value;
});
transformControls.addEventListener('objectChange', () => {
  const item = state.composeItems.find((i) => i.uid === state.selectedComposeUid);
  if (!item) return;
  item.x = Math.round(item.group.position.x * 100) / 100;
  item.y = Math.round(item.group.position.y * 100) / 100;
  item.z = Math.round(item.group.position.z * 100) / 100;
  item.rotY = Math.round(THREE.MathUtils.radToDeg(item.group.rotation.y));
  syncComposeRowInputs(item);
  updateBBoxHelper();
});

const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
let pointerDownPos = null;

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button === 0) pointerDownPos = { x: e.clientX, y: e.clientY };
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (e.button !== 0 || !pointerDownPos) return;
  const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  pointerDownPos = null;
  if (dist > 5 || state.mode !== 'compose' || transformControls.dragging) return;

  const rect = renderer.domElement.getBoundingClientRect();
  pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, activeCamera);

  const targets = state.composeItems.map((i) => i.group);
  const hits = raycaster.intersectObjects(targets, true);
  if (hits.length > 0) {
    let obj = hits[0].object;
    while (obj && obj.parent !== composeRoot) obj = obj.parent;
    const hitItem = state.composeItems.find((i) => i.group === obj);
    if (hitItem) {
      selectComposeItem(hitItem.uid);
      return;
    }
  }
  selectComposeItem(null);
});

let bboxHelper = null;
let mixer = null;
let animClips = [];
let activeAction = null;
const loader = new GLTFLoader();
const clock = new THREE.Clock();

function resizeViewport() {
  const w = Math.max(1, el.viewport.clientWidth);
  const h = Math.max(1, el.viewport.clientHeight);
  renderer.setSize(w, h, false);
  const aspect = w / h;
  perspCamera.aspect = aspect;
  perspCamera.updateProjectionMatrix();
  const frustum = state.camMode === 'far' ? 14 : 5.2;
  orthoCamera.left = (-frustum * aspect) / 2;
  orthoCamera.right = (frustum * aspect) / 2;
  orthoCamera.top = frustum / 2;
  orthoCamera.bottom = -frustum / 2;
  orthoCamera.updateProjectionMatrix();
}
new ResizeObserver(resizeViewport).observe(el.viewport);
resizeViewport();

function applyLightPreset(mode) {
  state.lightMode = mode;
  document.querySelectorAll('[data-light]').forEach((b) => b.classList.toggle('active', b.dataset.light === mode));
  if (mode === 'studio') {
    scene.background.setHex(0x161a16);
    hemiLight.color.setHex(0xf3f7ef); hemiLight.groundColor.setHex(0x2d3528); hemiLight.intensity = 1.15;
    keyLight.color.setHex(0xfff8eb); keyLight.intensity = 1.85; keyLight.position.set(6, 10, 7);
    rimLight.color.setHex(0xaad0ff); rimLight.intensity = 0.65;
  } else if (mode === 'farm') {
    scene.background.setHex(0x2b3b34);
    hemiLight.color.setHex(0xdff2ff); hemiLight.groundColor.setHex(0x4a5534); hemiLight.intensity = 1.35;
    keyLight.color.setHex(0xfff2cc); keyLight.intensity = 2.3; keyLight.position.set(8, 13, 5);
    rimLight.color.setHex(0x95d47a); rimLight.intensity = 0.45;
  } else {
    scene.background.setHex(0x221b1a);
    hemiLight.color.setHex(0xffc99e); hemiLight.groundColor.setHex(0x2d2433); hemiLight.intensity = 1.0;
    keyLight.color.setHex(0xff8c42); keyLight.intensity = 2.4; keyLight.position.set(-9, 5, 7);
    rimLight.color.setHex(0x7088ff); rimLight.intensity = 0.85;
  }
}

function setCameraMode(mode) {
  state.camMode = mode;
  document.querySelectorAll('[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === mode));
  const target = controls.target.clone();
  if (mode === 'persp') {
    activeCamera = perspCamera;
    controls.object = activeCamera;
    transformControls.camera = activeCamera;
    frameCurrentRoot();
  } else {
    activeCamera = orthoCamera;
    controls.object = activeCamera;
    transformControls.camera = activeCamera;
    resizeViewport();
    const box = getActiveBoundingBox();
    const center = box ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 1, 0);
    // High isometric game camera angle (~45 deg pitch)
    orthoCamera.position.set(center.x + 12, center.y + 15, center.z + 12);
    orthoCamera.zoom = 1;
    orthoCamera.updateProjectionMatrix();
    controls.target.copy(center);
  }
  controls.update();
}

function getActiveBoundingBox() {
  const root = state.mode === 'compose' ? composeRoot : singleRoot;
  if (root.children.length === 0) return null;
  const box = new THREE.Box3().setFromObject(root);
  return box.isEmpty() ? null : box;
}

function frameCurrentRoot() {
  const box = getActiveBoundingBox();
  if (!box) {
    controls.target.set(0, 0.8, 0);
    perspCamera.position.set(3.2, 2.5, 4.0);
    controls.update();
    return;
  }
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.5);

  if (state.camMode === 'persp') {
    const dist = maxDim * 1.9;
    perspCamera.position.set(center.x + dist * 0.72, center.y + dist * 0.52, center.z + dist * 0.85);
    controls.target.copy(center);
  } else {
    resizeViewport();
    orthoCamera.position.set(center.x + 12, center.y + 15, center.z + 12);
    orthoCamera.zoom = state.camMode === 'far' ? 0.65 : Math.min(1.6, 3.6 / maxDim);
    orthoCamera.updateProjectionMatrix();
    controls.target.copy(center);
  }
  controls.update();
  updateBBoxHelper();
}

function updateBBoxHelper() {
  if (bboxHelper) {
    scene.remove(bboxHelper);
    bboxHelper = null;
  }
  if (!state.showBox) return;
  const box = getActiveBoundingBox();
  if (!box) return;
  bboxHelper = new THREE.Box3Helper(box, 0xe2a43b);
  scene.add(bboxHelper);
}

function applyWireframeTo(root, enabled) {
  root.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) m.wireframe = enabled;
    }
  });
}

function disposeObject(obj) {
  obj.traverse((child) => {
    if (child.isMesh) {
      child.geometry?.dispose();
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!m) continue;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
          m[k]?.dispose?.();
        }
        m.dispose?.();
      }
    }
  });
}

function clearSingleModel() {
  if (mixer) {
    mixer.stopAllAction();
    mixer = null;
  }
  animClips = [];
  activeAction = null;
  el.animBar.classList.add('hidden');
  while (singleRoot.children.length) {
    const c = singleRoot.children[0];
    singleRoot.remove(c);
    disposeObject(c);
  }
  updateBBoxHelper();
}

async function loadSingleVersion(asset, versionEntry) {
  clearSingleModel();
  el.viewportEmpty.classList.add('hidden');
  el.viewportLoading.classList.remove('hidden');
  el.loadingText.textContent = `${asset.name} (v${versionEntry.version}) yükleniyor...`;

  try {
    const gltf = await loader.loadAsync(versionEntry.url);
    const model = gltf.scene;
    model.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    applyWireframeTo(model, state.wireframe);
    singleRoot.add(model);

    if (gltf.animations && gltf.animations.length > 0) {
      mixer = new THREE.AnimationMixer(model);
      animClips = gltf.animations;
      el.animSelect.innerHTML = animClips
        .map((c, i) => `<option value="${i}">${escapeHtml(c.name || `Klip ${i + 1}`)} (${c.duration.toFixed(2)}s)</option>`)
        .join('');
      playClip(0);
      el.animBar.classList.remove('hidden');
    }

    const m = versionEntry.metrics;
    el.hudBadge.textContent = `${asset.name} v${versionEntry.version} · ${m.tris.toLocaleString('tr-TR')} üçgen · ~${m.estVramMB} MB VRAM · ${m.bbox ? m.bbox.size.join(' × ') + ' m' : ''}`;
    el.hudBadge.classList.remove('hidden');
    frameCurrentRoot();
  } catch (err) {
    showToast(`Model yüklenemedi: ${err.message}`);
  } finally {
    el.viewportLoading.classList.add('hidden');
  }
}

function playClip(idx) {
  if (!mixer || !animClips[idx]) return;
  mixer.stopAllAction();
  activeAction = mixer.clipAction(animClips[idx]);
  activeAction.reset();
  activeAction.timeScale = state.animPlaying ? state.animSpeed : 0;
  activeAction.play();
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  if (state.mode !== 'compose' && mixer && activeAction) {
    mixer.update(dt);
    const dur = activeAction.getClip().duration || 1;
    const t = activeAction.time % dur;
    el.animScrub.value = String(Math.round((t / dur) * 1000));
    el.animTime.textContent = `${t.toFixed(2)}s / ${dur.toFixed(2)}s`;
  }
  if (state.mode === 'compose') {
    for (const it of state.composeItems) {
      if (it.mixer) it.mixer.update(dt);
    }
  }
  if (state.autoSpin) {
    const targetRoot = state.mode === 'compose' ? composeRoot : singleRoot;
    targetRoot.rotation.y += dt * 0.55;
  }
  controls.update();
  renderer.render(scene, activeCamera);
}
animate();

// ---------------- API & DATA ----------------
function authHeaders(extra = {}) {
  const h = { ...extra };
  if (state.pin) h['X-Team-Pin'] = state.pin;
  return h;
}

async function fetchConfigAndAssets(keepSelection = true) {
  const [cfgRes, listRes] = await Promise.all([fetch('/api/config'), fetch('/api/assets')]);
  state.config = await cfgRes.json();
  const data = await listRes.json();
  state.assets = data.assets || [];
  updateQuotaUI(data.diskUsedBytes, data.diskLimitBytes);

  if (state.config.pinRequired) {
    el.pinBtn.classList.remove('hidden');
    el.pinBtn.textContent = state.pin ? '🔓 PIN Kayıtlı' : '🔑 PIN Gir';
  }

  renderAssetList();
  renderComposeSelect();

  if (keepSelection && state.selectedAssetId) {
    const found = state.assets.find((a) => a.id === state.selectedAssetId);
    if (found) {
      const ver = found.versions.find((v) => v.version === state.selectedVersion) || found.versions[found.versions.length - 1];
      selectAsset(found.id, ver?.version, false);
      return;
    }
  }
  if (state.assets.length > 0) {
    const first = state.assets[0];
    const lastVer = first.versions[first.versions.length - 1];
    selectAsset(first.id, lastVer.version, true);
  } else {
    state.selectedAssetId = null;
    state.selectedVersion = null;
    clearSingleModel();
    el.viewportEmpty.classList.remove('hidden');
    el.hudBadge.classList.add('hidden');
    el.inspector.innerHTML = '<div class="empty-hint">Henüz yüklü model yok. Sağ üstten <b>+ .GLB Yükle</b> ile başlayın.</div>';
  }
}

function updateQuotaUI(used, limit) {
  const usedMB = used / (1024 * 1024);
  const limitGB = limit / (1024 * 1024 * 1024);
  const pct = Math.min(100, (used / limit) * 100);
  el.quotaText.textContent = `${usedMB >= 1024 ? (usedMB / 1024).toFixed(2) + ' GB' : usedMB.toFixed(1) + ' MB'} / ${limitGB.toFixed(1)} GB`;
  el.quotaFill.style.width = `${pct.toFixed(1)}%`;
  el.quotaFill.className = 'quota-fill' + (pct > 85 ? ' danger' : pct > 65 ? ' warn' : '');
}

function renderAssetList() {
  const q = el.searchInput.value.trim().toLowerCase();
  const cf = el.catFilter.value;
  const sf = el.statusFilter.value;

  const filtered = state.assets.filter((a) => {
    if (cf !== 'all' && a.category !== cf) return false;
    if (sf !== 'all' && a.status !== sf) return false;
    if (q && !a.name.toLowerCase().includes(q) && !(a.description || '').toLowerCase().includes(q)) return false;
    return true;
  });

  if (filtered.length === 0) {
    el.assetList.innerHTML = '<div class="empty-hint">Filtreye uyan model yok.</div>';
    return;
  }

  el.assetList.innerHTML = filtered
    .map((a) => {
      const latest = a.versions[a.versions.length - 1];
      const grade = latest?.health?.grade || 'green';
      const tris = latest?.metrics?.tris?.toLocaleString('tr-TR') || '0';
      const vram = latest?.metrics?.estVramMB ?? 0;
      const activeCls = a.id === state.selectedAssetId ? ' active' : '';
      return `
        <div class="asset-card${activeCls}" data-id="${a.id}">
          <div class="asset-card-top">
            <span class="asset-name">${escapeHtml(a.name)}</span>
            <span class="dot ${grade}" title="${escapeHtml(latest?.health?.summary || '')}"></span>
          </div>
          <div class="badges">
            <span class="pill cat">${CAT_LABELS[a.category] || a.category}</span>
            <span class="pill ${a.status}">${STATUS_LABELS[a.status] || a.status}</span>
            <span class="pill cat">v${latest?.version || 1}</span>
          </div>
          <div class="asset-meta">
            <span>${tris} üçgen · ~${vram} MB VRAM</span>
            <span>💬 ${a.comments.length}</span>
          </div>
        </div>
      `;
    })
    .join('');

  el.assetList.querySelectorAll('.asset-card').forEach((card) => {
    card.addEventListener('click', () => {
      const a = state.assets.find((x) => x.id === card.dataset.id);
      if (!a) return;
      const latest = a.versions[a.versions.length - 1];
      selectAsset(a.id, latest.version, true);
    });
  });
}

function selectAsset(assetId, versionNum, reloadModel = true) {
  const asset = state.assets.find((a) => a.id === assetId);
  if (!asset) return;
  const ver = asset.versions.find((v) => v.version === versionNum) || asset.versions[asset.versions.length - 1];
  state.selectedAssetId = asset.id;
  state.selectedVersion = ver.version;
  renderAssetList();
  renderInspector(asset, ver);
  renderCompareControls(asset);
  if (reloadModel && state.mode !== 'compose') {
    loadSingleVersion(asset, ver);
  }
}

function renderInspector(asset, ver) {
  const m = ver.metrics;
  const h = ver.health;

  const texHtml = m.textures.length
    ? m.textures.map((t, i) => `<div>Doku #${i + 1}: <b>${t.width || '?'}×${t.height || '?'}</b> (${t.format}, ${t.kb} KB)</div>`).join('')
    : '<div>Doku yok</div>';

  const animHtml = m.animations.length
    ? m.animations.map((a) => `<div><b>${escapeHtml(a.name)}</b> — ${a.duration} sn (${a.channels} kanal)</div>`).join('')
    : '<div>Animasyon yok</div>';

  const issuesHtml = h.issues.length
    ? `<ul class="issue-list">${h.issues.map((i) => `<li class="${i.level}">${escapeHtml(i.message)}</li>`).join('')}</ul>`
    : `<div class="muted-small" style="color:#b7f08c">Tüm poligon, doku, ölçek ve pivot kontrolleri geçti.</div>`;

  const commentsHtml = asset.comments.length
    ? asset.comments
        .slice()
        .reverse()
        .map(
          (c) => `
          <div class="comment-item">
            <div class="comment-meta"><b>${escapeHtml(c.author)} · v${c.version}</b><span>${formatDate(c.createdAt)}</span></div>
            <div>${escapeHtml(c.text)}</div>
          </div>`
        )
        .join('')
    : '<div class="muted-small">Henüz revize notu yok.</div>';

  el.inspector.innerHTML = `
    <div class="insp-head">
      <div class="insp-title-row">
        <h2 class="insp-title">${escapeHtml(asset.name)}</h2>
        <button class="btn btn-sm btn-danger" id="deleteAssetBtn" title="Modeli tüm versiyonlarıyla sil">Sil</button>
      </div>
      <div class="insp-controls">
        <select id="inspStatus">
          ${Object.entries(STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${asset.status === k ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
        <select id="inspCategory">
          ${Object.entries(CAT_LABELS).map(([k, v]) => `<option value="${k}" ${asset.category === k ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
      </div>
      <div class="version-bar">
        <select id="inspVersion">
          ${asset.versions
            .slice()
            .reverse()
            .map((v) => `<option value="${v.version}" ${v.version === ver.version ? 'selected' : ''}>v${v.version} — ${v.metrics.fileSizeMB} MB (${escapeHtml(v.uploadedBy)})</option>`)
            .join('')}
        </select>
        <button class="btn btn-sm btn-primary" id="newVerBtn">+ v${Math.max(...asset.versions.map((v) => v.version)) + 1}</button>
        <a class="btn btn-sm" href="${ver.url}" download="${escapeHtml(ver.originalFileName || ver.fileName)}">İndir</a>
      </div>
      ${ver.note ? `<div class="muted-small"><b>v${ver.version} Notu:</b> ${escapeHtml(ver.note)}</div>` : ''}
    </div>

    <div class="health-card ${h.grade}">
      <div class="health-head"><span class="dot ${h.grade}"></span><span>${escapeHtml(h.summary)}</span></div>
      ${issuesHtml}
    </div>

    <div>
      <h4 class="sec-title">Teknik Metrikler</h4>
      <div class="metrics-grid">
        <div class="metric-tile"><div class="metric-k">Üçgen (Tris)</div><div class="metric-v">${m.tris.toLocaleString('tr-TR')}</div></div>
        <div class="metric-tile"><div class="metric-k">Vertex</div><div class="metric-v">${m.verts.toLocaleString('tr-TR')}</div></div>
        <div class="metric-tile"><div class="metric-k">Tahmini VRAM</div><div class="metric-v">~${m.estVramMB} MB</div></div>
        <div class="metric-tile"><div class="metric-k">Dosya Boyutu</div><div class="metric-v">${m.fileSizeMB} MB</div></div>
        <div class="metric-tile"><div class="metric-k">Draw Call / Mat</div><div class="metric-v">${m.drawCalls} / ${m.materials}</div></div>
        <div class="metric-tile"><div class="metric-k">Kemik (Rig)</div><div class="metric-v">${m.jointCount > 0 ? m.jointCount + ' kemik' : 'Statik'}</div></div>
        <div class="metric-tile"><div class="metric-k">Boyut (X×Y×Z m)</div><div class="metric-v">${m.bbox ? m.bbox.size.join('×') : '—'}</div></div>
        <div class="metric-tile"><div class="metric-k">Pivot Alt Y / Ölçek</div><div class="metric-v">${m.bbox ? m.bbox.min[1] + ' m' : '—'} · ${m.minNodeScale}×</div></div>
      </div>
    </div>

    <div>
      <h4 class="sec-title">Dokular &amp; Animasyonlar</h4>
      <div class="detail-list">
        ${texHtml}
        <hr style="border:0;border-top:1px solid var(--border);margin:4px 0" />
        ${animHtml}
        <div style="margin-top:4px;font-size:10.5px">Üretici: ${escapeHtml(m.generator)} · doubleSided: <b>${m.doubleSidedCount > 0 ? 'Açık (' + m.doubleSidedCount + ')' : 'Kapalı'}</b></div>
      </div>
    </div>

    <div>
      <h4 class="sec-title">Revize Notları &amp; Yorumlar (${asset.comments.length})</h4>
      <div class="comments-list">${commentsHtml}</div>
      <form class="comment-form" id="commentForm">
        <textarea id="commentText" rows="2" placeholder="Revize notu yazın... (örn. Dokuyu 1K'ya indirip Idle ekle)" required></textarea>
        <div class="comment-form-row">
          <input type="text" id="commentAuthor" placeholder="Adınız" value="${escapeHtml(state.author)}" maxlength="40" />
          <button type="submit" class="btn btn-primary btn-sm" style="white-space:nowrap">Ekle</button>
        </div>
      </form>
    </div>
  `;

  document.getElementById('inspVersion').addEventListener('change', (e) => {
    selectAsset(asset.id, Number(e.target.value), true);
  });

  document.getElementById('inspStatus').addEventListener('change', async (e) => {
    await patchAsset(asset.id, { status: e.target.value });
  });

  document.getElementById('inspCategory').addEventListener('change', async (e) => {
    await patchAsset(asset.id, { category: e.target.value });
  });

  document.getElementById('newVerBtn').addEventListener('click', () => {
    openUploadModal(asset);
  });

  document.getElementById('deleteAssetBtn').addEventListener('click', async () => {
    if (!confirm(`"${asset.name}" modeli ve tüm versiyonları kalıcı olarak silinsin mi?`)) return;
    const res = await fetch(`/api/assets/${asset.id}`, { method: 'DELETE', headers: authHeaders() });
    if (res.status === 401) return promptPin();
    if (!res.ok) return showToast('Silme başarısız.');
    showToast('Model silindi.');
    await fetchConfigAndAssets(false);
  });

  document.getElementById('commentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = document.getElementById('commentText').value.trim();
    const author = document.getElementById('commentAuthor').value.trim() || 'Ekip';
    if (!text) return;
    localStorage.setItem('lz_author', author);
    state.author = author;
    const res = await fetch(`/api/assets/${asset.id}/comments`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ author, text, version: ver.version }),
    });
    if (res.status === 401) return promptPin();
    if (!res.ok) return showToast('Yorum eklenemedi.');
    showToast('Not eklendi.');
    await fetchConfigAndAssets(true);
  });
}

async function patchAsset(id, payload) {
  const res = await fetch(`/api/assets/${id}`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  if (res.status === 401) {
    promptPin();
    await fetchConfigAndAssets(true);
    return;
  }
  if (!res.ok) return showToast('Güncelleme başarısız.');
  showToast('Güncellendi.');
  await fetchConfigAndAssets(true);
}

// ---------------- MODES: COMPOSE & COMPARE ----------------
function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('.mode-tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === mode));
  singleRoot.visible = mode !== 'compose';
  composeRoot.visible = mode === 'compose';
  el.composePanel.classList.toggle('hidden', mode !== 'compose');
  el.comparePanel.classList.toggle('hidden', mode !== 'compare');
  if (mode === 'compose') {
    el.viewportEmpty.classList.toggle('hidden', state.composeItems.length > 0);
    el.animBar.classList.add('hidden');
    if (state.selectedComposeUid) {
      const sel = state.composeItems.find((i) => i.uid === state.selectedComposeUid);
      if (sel) {
        transformControls.attach(sel.group);
        gizmoHelper.visible = true;
      }
    }
  } else {
    transformControls.detach();
    gizmoHelper.visible = false;
    if (state.selectedAssetId) {
      el.viewportEmpty.classList.add('hidden');
      if (animClips.length > 0) el.animBar.classList.remove('hidden');
    }
  }
  frameCurrentRoot();
}

function renderComposeSelect() {
  el.composeAddSelect.innerHTML = state.assets
    .map((a) => {
      const lv = a.versions[a.versions.length - 1];
      return `<option value="${a.id}:${lv.version}">${escapeHtml(a.name)} (v${lv.version})</option>`;
    })
    .join('');
}

function computeSmartPosition(category) {
  if (state.composeItems.length === 0) return { x: 0, y: 0, z: 0, rotY: 0 };

  const platform = state.composeItems.find((i) => i.category === 'platform');
  if ((category === 'karakter' || category === 'kule') && platform) {
    const occupiedOnPlatform = state.composeItems.some(
      (i) => i !== platform && Math.hypot(i.x - platform.x, i.z - platform.z) < 0.8
    );
    if (!occupiedOnPlatform) {
      return { x: platform.x, y: Math.round(Math.max(0.8, platform.height * 0.72) * 100) / 100, z: platform.z, rotY: 0 };
    }
  }
  if (category === 'mermi' && platform) {
    return { x: round2Num(platform.x + 1.15), y: round2Num(platform.height * 0.72 + 0.35), z: round2Num(platform.z + 0.65), rotY: 0 };
  }
  // Place to the right of existing models so nothing overlaps at (0,0,0)
  const maxX = Math.max(...state.composeItems.map((i) => i.x));
  return { x: round2Num(maxX + 2.2), y: 0, z: 0, rotY: 0 };
}

function round2Num(n) {
  return Math.round(n * 100) / 100;
}

function selectComposeItem(uid) {
  state.selectedComposeUid = uid;
  const item = state.composeItems.find((i) => i.uid === uid);
  if (item && state.mode === 'compose') {
    transformControls.attach(item.group);
    gizmoHelper.visible = true;
    el.composeSelectInfo.textContent = `Seçili: ${item.name} (Oklarla taşı / E ile döndür)`;
  } else {
    transformControls.detach();
    gizmoHelper.visible = false;
    el.composeSelectInfo.textContent = '3D sahnede bir modele tıklayıp oklarla taşıyın';
  }
  el.composeItems.querySelectorAll('.compose-row').forEach((r) => {
    r.classList.toggle('selected', r.dataset.uid === uid);
  });
}

function setGizmoMode(mode) {
  state.gizmoMode = mode;
  transformControls.setMode(mode);
  document.querySelectorAll('[data-gizmo]').forEach((b) => b.classList.toggle('active', b.dataset.gizmo === mode));
}

function toggleGizmoSnap() {
  state.gizmoSnap = !state.gizmoSnap;
  transformControls.setTranslationSnap(state.gizmoSnap ? 0.25 : null);
  transformControls.setRotationSnap(state.gizmoSnap ? THREE.MathUtils.degToRad(15) : null);
  el.gizmoSnapBtn.classList.toggle('active', state.gizmoSnap);
  showToast(state.gizmoSnap ? 'Snap açık (0.25m / 15°)' : 'Snap kapalı (serbest)');
}

function syncComposeRowInputs(item) {
  const row = el.composeItems.querySelector(`.compose-row[data-uid="${item.uid}"]`);
  if (!row) return;
  const setVal = (prop, val) => {
    const inp = row.querySelector(`input[data-prop="${prop}"]`);
    if (inp && document.activeElement !== inp) inp.value = val;
  };
  setVal('x', item.x.toFixed(2));
  setVal('y', item.y.toFixed(2));
  setVal('z', item.z.toFixed(2));
  setVal('rotY', String(item.rotY));
}

async function addToComposeScene(assetId, verNum, presetPos = null) {
  const asset = state.assets.find((a) => a.id === assetId);
  if (!asset) return null;
  const ver = asset.versions.find((v) => v.version === verNum) || asset.versions[asset.versions.length - 1];
  el.viewportLoading.classList.remove('hidden');
  el.loadingText.textContent = `${asset.name} sahneye ekleniyor...`;
  try {
    const gltf = await loader.loadAsync(ver.url);
    const group = gltf.scene;
    group.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    applyWireframeTo(group, state.wireframe);
    const box = new THREE.Box3().setFromObject(group);
    const height = box.isEmpty() ? 1 : box.max.y - box.min.y;

    let itemMixer = null;
    let clips = [];
    let action = null;
    if (gltf.animations && gltf.animations.length > 0) {
      itemMixer = new THREE.AnimationMixer(group);
      clips = gltf.animations;
      action = itemMixer.clipAction(clips[0]);
      action.timeScale = state.composeAnimPlaying ? state.composeAnimSpeed : 0;
      action.play();
    }

    const pos = presetPos || computeSmartPosition(asset.category);
    const item = {
      uid: Math.random().toString(36).slice(2, 8),
      assetId: asset.id,
      version: ver.version,
      category: asset.category,
      name: `${asset.name} v${ver.version}`,
      group,
      mixer: itemMixer,
      clips,
      activeClipIdx: 0,
      activeAction: action,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      rotY: pos.rotY || 0,
      height,
    };
    group.position.set(item.x, item.y, item.z);
    group.rotation.y = THREE.MathUtils.degToRad(item.rotY);

    composeRoot.add(group);
    state.composeItems.push(item);
    el.viewportEmpty.classList.add('hidden');
    renderComposeList();
    updateComposeAnimBar();
    selectComposeItem(item.uid);
    frameCurrentRoot();
    return item;
  } catch (err) {
    showToast('Sahneye eklenemedi: ' + err.message);
    return null;
  } finally {
    el.viewportLoading.classList.add('hidden');
  }
}

function updateComposeAnimBar() {
  const animCount = state.composeItems.filter((i) => i.clips && i.clips.length > 0).length;
  el.composeAnimBar.classList.toggle('hidden', animCount === 0);
  el.composeAnimPlayBtn.textContent = state.composeAnimPlaying ? '⏸ Durdur' : '▶ Oynat';
}

function syncComposeAnimSpeed() {
  for (const it of state.composeItems) {
    if (it.activeAction) {
      it.activeAction.timeScale = state.composeAnimPlaying ? state.composeAnimSpeed : 0;
    }
  }
  updateComposeAnimBar();
}

function clearComposeScene() {
  selectComposeItem(null);
  for (const it of state.composeItems) {
    if (it.mixer) it.mixer.stopAllAction();
    composeRoot.remove(it.group);
    disposeObject(it.group);
  }
  state.composeItems = [];
  renderComposeList();
  updateComposeAnimBar();
  el.viewportEmpty.classList.remove('hidden');
  updateBBoxHelper();
}

function renderComposeList() {
  if (state.composeItems.length === 0) {
    el.composeItems.innerHTML = '<div class="muted-small">Platform, Karakter ve Mermi modellerini ekleyip aynı sahnede ölçek ve animasyonlarını test edin.</div>';
    return;
  }
  el.composeItems.innerHTML = state.composeItems
    .map((it) => {
      const animCtrl =
        it.clips && it.clips.length > 0
          ? `<select data-clip="${it.uid}" title="Animasyon klibi">${it.clips
              .map((c, idx) => `<option value="${idx}" ${idx === it.activeClipIdx ? 'selected' : ''}>▶ ${escapeHtml(c.name || `Klip ${idx + 1}`)}</option>`)
              .join('')}<option value="-1" ${it.activeClipIdx === -1 ? 'selected' : ''}>⏹ Kapalı</option></select>`
          : `<span class="muted-small">Statik</span>`;
      return `
      <div class="compose-row${it.uid === state.selectedComposeUid ? ' selected' : ''}" data-uid="${it.uid}">
        <b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(it.name)}</b>
        <label>X <input type="number" step="0.1" data-prop="x" value="${it.x.toFixed(2)}" /></label>
        <label>Y <input type="number" step="0.1" data-prop="y" value="${it.y.toFixed(2)}" /></label>
        <label>Z <input type="number" step="0.1" data-prop="z" value="${it.z.toFixed(2)}" /></label>
        <label>Dön° <input type="number" step="15" data-prop="rotY" value="${it.rotY}" /></label>
        ${animCtrl}
        <button class="btn btn-sm btn-danger" data-remove="${it.uid}">✕</button>
      </div>`;
    })
    .join('');

  el.composeItems.querySelectorAll('.compose-row').forEach((row) => {
    const item = state.composeItems.find((i) => i.uid === row.dataset.uid);
    row.addEventListener('click', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'BUTTON') return;
      selectComposeItem(item.uid);
    });
    row.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', () => {
        const val = Number(inp.value) || 0;
        item[inp.dataset.prop] = val;
        item.group.position.set(item.x, item.y, item.z);
        item.group.rotation.y = THREE.MathUtils.degToRad(item.rotY);
        updateBBoxHelper();
      });
    });
    const clipSel = row.querySelector('[data-clip]');
    if (clipSel) {
      clipSel.addEventListener('change', () => {
        const idx = Number(clipSel.value);
        item.activeClipIdx = idx;
        if (item.mixer) item.mixer.stopAllAction();
        if (idx >= 0 && item.clips[idx]) {
          item.activeAction = item.mixer.clipAction(item.clips[idx]);
          item.activeAction.reset();
          item.activeAction.timeScale = state.composeAnimPlaying ? state.composeAnimSpeed : 0;
          item.activeAction.play();
        } else {
          item.activeAction = null;
        }
      });
    }
    row.querySelector('[data-remove]').addEventListener('click', () => {
      if (state.selectedComposeUid === item.uid) selectComposeItem(null);
      if (item.mixer) item.mixer.stopAllAction();
      composeRoot.remove(item.group);
      disposeObject(item.group);
      state.composeItems = state.composeItems.filter((i) => i.uid !== item.uid);
      renderComposeList();
      updateComposeAnimBar();
      if (state.composeItems.length === 0) el.viewportEmpty.classList.remove('hidden');
      frameCurrentRoot();
    });
  });
}

async function quickBuildTowerScene() {
  const platform = state.assets.find((a) => a.category === 'platform');
  const charModel = state.assets.find((a) => a.category === 'karakter' || a.category === 'kule');
  const proj = state.assets.find((a) => a.category === 'mermi');
  const toAdd = [platform, charModel, proj].filter(Boolean);
  if (toAdd.length === 0) {
    showToast('Katalogda kurulacak model bulunamadı.');
    return;
  }
  clearComposeScene();
  for (const a of toAdd) {
    const lv = a.versions[a.versions.length - 1];
    await addToComposeScene(a.id, lv.version);
  }
  autoStackCompose();
  showToast('Hazır kule sahnesi kuruldu.');
}

function saveComposePreset() {
  if (state.composeItems.length === 0) return showToast('Kaydedilecek parça yok.');
  const preset = state.composeItems.map((i) => ({
    assetId: i.assetId,
    version: i.version,
    x: i.x,
    y: i.y,
    z: i.z,
    rotY: i.rotY,
  }));
  localStorage.setItem('lz_compose_preset', JSON.stringify(preset));
  el.composeLoadBtn.classList.remove('hidden');
  showToast('Sahne düzeni kaydedildi.');
}

async function loadComposePreset() {
  let preset;
  try {
    preset = JSON.parse(localStorage.getItem('lz_compose_preset') || '[]');
  } catch {
    return;
  }
  if (!Array.isArray(preset) || preset.length === 0) return;
  clearComposeScene();
  for (const p of preset) {
    await addToComposeScene(p.assetId, p.version, p);
  }
  showToast('Kayıtlı sahne düzeni yüklendi.');
}

function autoStackCompose() {
  // Put platform at y=0, character on top of platform, projectile in front/beside
  const platform = state.composeItems.find((i) => i.category === 'platform');
  let topY = 0;
  if (platform) {
    platform.x = 0; platform.y = 0; platform.z = 0;
    platform.group.position.set(0, 0, 0);
    topY = Math.max(0.8, platform.height * 0.72);
  }
  let sideOffset = 0;
  for (const it of state.composeItems) {
    if (it === platform) continue;
    if (it.category === 'mermi') {
      it.x = 1.1; it.y = topY + 0.35; it.z = 0.6;
    } else {
      it.x = sideOffset; it.y = topY; it.z = 0;
      sideOffset += 1.6;
    }
    it.group.position.set(it.x, it.y, it.z);
  }
  renderComposeList();
  frameCurrentRoot();
}

function renderCompareControls(asset) {
  if (!asset || asset.versions.length < 2) {
    el.cmpA.innerHTML = '<option>En az 2 versiyon gerekli</option>';
    el.cmpB.innerHTML = '<option>—</option>';
    el.compareTableWrap.innerHTML = '<div class="muted-small">Kıyaslama için seçili modele en az 2 versiyon (v1 ve v2) yüklenmelidir.</div>';
    return;
  }
  const opts = asset.versions.map((v) => `<option value="${v.version}">v${v.version} (${v.metrics.fileSizeMB} MB)</option>`).join('');
  el.cmpA.innerHTML = opts;
  el.cmpB.innerHTML = opts;
  el.cmpA.value = String(asset.versions[asset.versions.length - 2].version);
  el.cmpB.value = String(asset.versions[asset.versions.length - 1].version);
  renderCompareTable(asset);
}

function renderCompareTable(asset) {
  const va = asset.versions.find((v) => v.version === Number(el.cmpA.value));
  const vb = asset.versions.find((v) => v.version === Number(el.cmpB.value));
  if (!va || !vb) return;
  const rows = [
    ['Üçgen (Tris)', va.metrics.tris, vb.metrics.tris, ''],
    ['Vertex', va.metrics.verts, vb.metrics.verts, ''],
    ['Tahmini VRAM', va.metrics.estVramMB, vb.metrics.estVramMB, ' MB'],
    ['Dosya Boyutu', va.metrics.fileSizeMB, vb.metrics.fileSizeMB, ' MB'],
    ['Maks. Doku', va.metrics.maxTexDim, vb.metrics.maxTexDim, ' px'],
    ['Uyarı Sayısı', va.health.issues.length, vb.health.issues.length, ''],
  ];
  el.compareTableWrap.innerHTML = `
    <table class="compare-table">
      <tr><th>Metrik</th><th>v${va.version}</th><th>v${vb.version}</th><th>Fark</th></tr>
      ${rows
        .map(([lbl, a, b, unit]) => {
          const diff = b - a;
          const pct = a > 0 ? Math.round((diff / a) * 100) : 0;
          const cls = diff < 0 ? 'delta-good' : diff > 0 ? 'delta-bad' : '';
          const sign = diff > 0 ? '+' : '';
          return `<tr><td>${lbl}</td><td>${a}${unit}</td><td>${b}${unit}</td><td class="${cls}">${diff === 0 ? 'Aynı' : `${sign}${Math.round(diff * 100) / 100}${unit} (${sign}${pct}%)`}</td></tr>`;
        })
        .join('')}
    </table>`;
}

// ---------------- UPLOAD & PIN MODALS ----------------
function openUploadModal(existingAsset = null, preselectedFile = null) {
  el.uploadForm.reset();
  el.uploadError.classList.add('hidden');
  el.uploadProgressWrap.classList.add('hidden');
  el.upAuthor.value = state.author;
  if (existingAsset) {
    const nextV = Math.max(...existingAsset.versions.map((v) => v.version)) + 1;
    el.uploadModalTitle.textContent = `"${existingAsset.name}" — Yeni Versiyon (v${nextV})`;
    el.upAssetId.value = existingAsset.id;
    el.newAssetFields.classList.add('hidden');
  } else {
    el.uploadModalTitle.textContent = 'Yeni .GLB Model Yükle';
    el.upAssetId.value = '';
    el.newAssetFields.classList.remove('hidden');
  }
  if (preselectedFile) {
    const dt = new DataTransfer();
    dt.items.add(preselectedFile);
    el.upFile.files = dt.files;
    updateSelectedFileLabel(preselectedFile);
  } else {
    el.fileDropLabel.innerHTML = '<b>.GLB dosyası seçin</b> veya buraya sürükleyin<br /><span class="muted-small">Maksimum 100 MB · Sadece glTF 2.0 binary (.glb)</span>';
  }
  el.uploadModal.classList.remove('hidden');
}

function updateSelectedFileLabel(file) {
  if (!file) return;
  const mb = (file.size / 1024 / 1024).toFixed(2);
  el.fileDropLabel.innerHTML = `<b>📦 ${escapeHtml(file.name)}</b><br /><span class="muted-small">${mb} MB</span>`;
  if (!el.upAssetId.value && !el.upName.value) {
    el.upName.value = file.name.replace(/\.glb$/i, '').replace(/[_-]+/g, ' ');
    if (/platform|iskele/i.test(file.name)) el.upCategory.value = 'platform';
    else if (/gulle_oyun|mermi|atis/i.test(file.name)) el.upCategory.value = 'mermi';
    else if (/gulleci|okcu|buzcu|korukcu|balcik/i.test(file.name)) el.upCategory.value = 'karakter';
  }
}

el.upFile.addEventListener('change', () => updateSelectedFileLabel(el.upFile.files[0]));

el.uploadForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const file = el.upFile.files[0];
  if (!file) return;
  if (file.size > state.config.maxFileBytes) {
    el.uploadError.textContent = `Dosya çok büyük (${(file.size / 1024 / 1024).toFixed(1)} MB). Üst sınır ${Math.round(state.config.maxFileBytes / 1024 / 1024)} MB.`;
    el.uploadError.classList.remove('hidden');
    return;
  }

  const author = el.upAuthor.value.trim() || 'Sanatçı';
  localStorage.setItem('lz_author', author);
  state.author = author;

  const meta = {
    assetId: el.upAssetId.value || undefined,
    name: el.upName.value.trim() || file.name.replace(/\.glb$/i, ''),
    category: el.upCategory.value,
    author,
    note: el.upNote.value.trim(),
    fileName: file.name,
  };

  // UTF-8 safe base64 header
  const metaB64 = btoa(unescape(encodeURIComponent(JSON.stringify(meta))));

  el.uploadError.classList.add('hidden');
  el.uploadProgressWrap.classList.remove('hidden');
  el.uploadProgressFill.style.width = '0%';
  el.submitUploadBtn.disabled = true;

  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/upload');
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');
  xhr.setRequestHeader('X-Upload-Meta', metaB64);
  if (state.pin) xhr.setRequestHeader('X-Team-Pin', state.pin);

  xhr.upload.onprogress = (ev) => {
    if (ev.lengthComputable) {
      const pct = Math.round((ev.loaded / ev.total) * 100);
      el.uploadProgressFill.style.width = `${pct}%`;
      el.uploadProgressText.textContent = `Yükleniyor... %${pct} (${(ev.loaded / 1024 / 1024).toFixed(1)} / ${(ev.total / 1024 / 1024).toFixed(1)} MB)`;
    }
  };

  xhr.onload = async () => {
    el.submitUploadBtn.disabled = false;
    let body = {};
    try { body = JSON.parse(xhr.responseText); } catch {}
    if (xhr.status === 401) {
      el.uploadModal.classList.add('hidden');
      promptPin();
      return;
    }
    if (xhr.status >= 200 && xhr.status < 300) {
      el.uploadModal.classList.add('hidden');
      showToast(`${body.asset.name} (v${body.version.version}) yüklendi ve analiz edildi!`);
      state.selectedAssetId = body.asset.id;
      state.selectedVersion = body.version.version;
      await fetchConfigAndAssets(true);
    } else {
      el.uploadError.textContent = body.error || `Yükleme hatası (HTTP ${xhr.status})`;
      el.uploadError.classList.remove('hidden');
    }
  };

  xhr.onerror = () => {
    el.submitUploadBtn.disabled = false;
    el.uploadError.textContent = 'Ağ hatası oluştu. Bağlantıyı kontrol edin.';
    el.uploadError.classList.remove('hidden');
  };

  xhr.send(file);
});

function promptPin() {
  el.pinError.classList.add('hidden');
  el.pinInput.value = '';
  el.pinModal.classList.remove('hidden');
  setTimeout(() => el.pinInput.focus(), 50);
}

el.pinForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = el.pinInput.value.trim();
  const res = await fetch('/api/verify-pin', { method: 'POST', headers: { 'X-Team-Pin': pin } });
  const data = await res.json();
  if (data.valid) {
    state.pin = pin;
    localStorage.setItem('lz_team_pin', pin);
    el.pinModal.classList.add('hidden');
    el.pinBtn.textContent = '🔓 PIN Kayıtlı';
    showToast('Ekip PIN doğrulandı.');
  } else {
    el.pinError.textContent = 'Hatalı PIN kodu.';
    el.pinError.classList.remove('hidden');
  }
});

// ---------------- EVENT BINDINGS ----------------
el.openUploadBtn.addEventListener('click', () => openUploadModal());
el.closeUploadModal.addEventListener('click', () => el.uploadModal.classList.add('hidden'));
el.cancelUploadBtn.addEventListener('click', () => el.uploadModal.classList.add('hidden'));
el.helpBtn.addEventListener('click', () => el.helpModal.classList.remove('hidden'));
el.closeHelpModal.addEventListener('click', () => el.helpModal.classList.add('hidden'));
el.okHelpBtn.addEventListener('click', () => el.helpModal.classList.add('hidden'));
el.helpModal.addEventListener('click', (e) => { if (e.target === el.helpModal) el.helpModal.classList.add('hidden'); });
el.pinBtn.addEventListener('click', promptPin);
el.closePinModal.addEventListener('click', () => el.pinModal.classList.add('hidden'));
el.cancelPinBtn.addEventListener('click', () => el.pinModal.classList.add('hidden'));

el.searchInput.addEventListener('input', renderAssetList);
el.catFilter.addEventListener('change', renderAssetList);
el.statusFilter.addEventListener('change', renderAssetList);

document.querySelectorAll('.mode-tab').forEach((t) => t.addEventListener('click', () => setMode(t.dataset.mode)));
document.querySelectorAll('[data-cam]').forEach((b) => b.addEventListener('click', () => setCameraMode(b.dataset.cam)));
document.querySelectorAll('[data-light]').forEach((b) => b.addEventListener('click', () => applyLightPreset(b.dataset.light)));

document.getElementById('toggleGrid').addEventListener('click', (e) => {
  gridHelper.visible = !gridHelper.visible;
  e.currentTarget.classList.toggle('active', gridHelper.visible);
});
document.getElementById('toggleWire').addEventListener('click', (e) => {
  state.wireframe = !state.wireframe;
  e.currentTarget.classList.toggle('active', state.wireframe);
  applyWireframeTo(singleRoot, state.wireframe);
  applyWireframeTo(composeRoot, state.wireframe);
});
document.getElementById('toggleBox').addEventListener('click', (e) => {
  state.showBox = !state.showBox;
  e.currentTarget.classList.toggle('active', state.showBox);
  updateBBoxHelper();
});
document.getElementById('toggleSpin').addEventListener('click', (e) => {
  state.autoSpin = !state.autoSpin;
  e.currentTarget.classList.toggle('active', state.autoSpin);
});
document.getElementById('resetCam').addEventListener('click', () => {
  singleRoot.rotation.y = 0;
  composeRoot.rotation.y = 0;
  frameCurrentRoot();
});

// Animation controls
el.animSelect.addEventListener('change', (e) => playClip(Number(e.target.value)));
el.animPlayBtn.addEventListener('click', () => {
  state.animPlaying = !state.animPlaying;
  el.animPlayBtn.textContent = state.animPlaying ? '⏸ Durdur' : '▶ Oynat';
  if (activeAction) activeAction.timeScale = state.animPlaying ? state.animSpeed : 0;
});
el.animScrub.addEventListener('input', () => {
  if (!activeAction) return;
  const dur = activeAction.getClip().duration || 1;
  activeAction.time = (Number(el.animScrub.value) / 1000) * dur;
  mixer.update(0);
});
document.querySelectorAll('[data-speed]').forEach((b) => {
  b.addEventListener('click', () => {
    state.animSpeed = Number(b.dataset.speed);
    document.querySelectorAll('[data-speed]').forEach((x) => x.classList.toggle('active', x === b));
    if (activeAction && state.animPlaying) activeAction.timeScale = state.animSpeed;
  });
});

// Compose buttons
el.composeAddBtn.addEventListener('click', () => {
  const val = el.composeAddSelect.value;
  if (!val) return;
  const [id, v] = val.split(':');
  addToComposeScene(id, Number(v));
});
el.composeQuickTowerBtn.addEventListener('click', quickBuildTowerScene);
el.composeStackBtn.addEventListener('click', autoStackCompose);
el.composeSaveBtn.addEventListener('click', saveComposePreset);
el.composeLoadBtn.addEventListener('click', loadComposePreset);
el.composeClearBtn.addEventListener('click', clearComposeScene);

el.composeAnimPlayBtn.addEventListener('click', () => {
  state.composeAnimPlaying = !state.composeAnimPlaying;
  syncComposeAnimSpeed();
});
document.querySelectorAll('[data-gizmo]').forEach((b) => {
  b.addEventListener('click', () => setGizmoMode(b.dataset.gizmo));
});
el.gizmoSnapBtn.addEventListener('click', toggleGizmoSnap);
el.gizmoDeselectBtn.addEventListener('click', () => selectComposeItem(null));
window.addEventListener('keydown', (e) => {
  if (state.mode !== 'compose') return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.key === 'w' || e.key === 'W') setGizmoMode('translate');
  else if (e.key === 'e' || e.key === 'E') setGizmoMode('rotate');
  else if (e.key === 's' || e.key === 'S') toggleGizmoSnap();
  else if (e.key === 'Escape') selectComposeItem(null);
});
document.querySelectorAll('[data-cspeed]').forEach((b) => {
  b.addEventListener('click', () => {
    state.composeAnimSpeed = Number(b.dataset.cspeed);
    document.querySelectorAll('[data-cspeed]').forEach((x) => x.classList.toggle('active', x === b));
    syncComposeAnimSpeed();
  });
});

if (localStorage.getItem('lz_compose_preset')) {
  el.composeLoadBtn.classList.remove('hidden');
}

// Compare buttons
el.cmpA.addEventListener('change', () => {
  const a = state.assets.find((x) => x.id === state.selectedAssetId);
  if (a) renderCompareTable(a);
});
el.cmpB.addEventListener('change', () => {
  const a = state.assets.find((x) => x.id === state.selectedAssetId);
  if (a) renderCompareTable(a);
});
el.cmpShowA.addEventListener('click', () => {
  const a = state.assets.find((x) => x.id === state.selectedAssetId);
  const v = a?.versions.find((x) => x.version === Number(el.cmpA.value));
  if (a && v) loadSingleVersion(a, v);
});
el.cmpShowB.addEventListener('click', () => {
  const a = state.assets.find((x) => x.id === state.selectedAssetId);
  const v = a?.versions.find((x) => x.version === Number(el.cmpB.value));
  if (a && v) loadSingleVersion(a, v);
});

// Global drag & drop onto viewport
let dragCounter = 0;
el.viewport.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragCounter++;
  el.dropOverlay.classList.remove('hidden');
});
el.viewport.addEventListener('dragover', (e) => e.preventDefault());
el.viewport.addEventListener('dragleave', () => {
  dragCounter--;
  if (dragCounter <= 0) {
    dragCounter = 0;
    el.dropOverlay.classList.add('hidden');
  }
});
el.viewport.addEventListener('drop', (e) => {
  e.preventDefault();
  dragCounter = 0;
  el.dropOverlay.classList.add('hidden');
  const file = e.dataTransfer?.files?.[0];
  if (file && file.name.toLowerCase().endsWith('.glb')) {
    openUploadModal(null, file);
  } else if (file) {
    showToast('Sadece .glb dosyaları desteklenir.');
  }
});

// Helpers
let toastTimer;
function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 3200);
}
function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

// Init
fetchConfigAndAssets(false);
