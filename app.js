import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { ThreeMFLoader } from "three/addons/loaders/3MFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { FILAMENT_LINES } from "./filaments.js";

const $ = (id) => document.getElementById(id);
const els = {
  dropzone: $("dropzone"), fileInput: $("fileInput"), fileMeta: $("fileMeta"),
  fileName: $("fileName"), fileInfo: $("fileInfo"), removeFile: $("removeFile"),
  demoBtn: $("demoBtn"), error: $("error"), stats: $("stats"),
  statSize: $("statSize"), statTris: $("statTris"), statVolume: $("statVolume"),
  urlInput: $("urlInput"), urlLoad: $("urlLoad"),
  urlStatus: $("urlStatus"), nowSwatch: $("nowSwatch"), nowName: $("nowName"),
  nowHex: $("nowHex"), storeLink: $("storeLink"), stage: $("stage"),
  resetView: $("resetView"), spinToggle: $("spinToggle"), shotBtn: $("shotBtn"),
  loading: $("loading"),
};

/* ---------------- state ---------------- */
let selectedLine = FILAMENT_LINES[0];
let selected = { name: "Bambu Green", hex: "#00AE42", custom: false };
let currentObject = null;
let modelRadius = 100; // bounding-sphere radius in mm, frames the camera
let modelHeight = 60;

/* ---------------- three.js scene ---------------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
renderer.outputColorSpace = THREE.SRGBColorSpace;
els.stage.prepend(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 10000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.autoRotateSpeed = 1.6;

const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
keyLight.position.set(120, 220, 140);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.bias = -0.0002;
scene.add(keyLight);
scene.add(new THREE.AmbientLight(0xffffff, 0.25));

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(100000, 100000),
  new THREE.ShadowMaterial({ opacity: 0.32 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const grid = new THREE.GridHelper(10, 10, 0x3a3f45, 0x2a2e33);
grid.position.y = 0.05;
grid.material.transparent = true;
grid.material.opacity = 0.55;
scene.add(grid);

/* One shared material for every mesh — picking a filament just restyles it. */
const filamentMaterial = new THREE.MeshPhysicalMaterial({
  color: new THREE.Color(selected.hex),
  roughness: 0.48, metalness: 0, clearcoat: 0.18,
  envMapIntensity: 0.6,
  side: THREE.DoubleSide,
});

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();

function resize() {
  const w = els.stage.clientWidth, h = els.stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(els.stage);
resize();

/* ---------------- filament application ---------------- */
function applyFilament() {
  const f = selectedLine.finish;
  filamentMaterial.color.set(selected.hex);
  filamentMaterial.roughness = f.roughness;
  filamentMaterial.metalness = f.metalness;
  filamentMaterial.clearcoat = f.clearcoat;
  filamentMaterial.clearcoatRoughness = 0.35;
  filamentMaterial.transmission = f.transmission;
  filamentMaterial.thickness = f.transmission > 0 ? 4 : 0;
  filamentMaterial.attenuationColor = new THREE.Color(selected.hex);
  filamentMaterial.attenuationDistance = f.transmission > 0 ? 18 : Infinity;
  filamentMaterial.needsUpdate = true;

  els.nowSwatch.style.background = selected.hex;
  els.nowName.textContent = selected.custom
    ? `Custom colour — in ${selectedLine.name}`
    : `${selectedLine.name} · ${selected.name}`;
  els.nowHex.textContent = selected.hex.toUpperCase();
  els.storeLink.href = selected.variantId && selectedLine.handle
    ? `${selectedLine.storeUrl.split("?")[0]}?id=${selected.variantId}`
    : selectedLine.storeUrl;
}

/* ---------------- model loading ---------------- */
function showError(msg) {
  els.error.textContent = msg;
  els.error.hidden = !msg;
}
function fmt(n, digits = 0) {
  return n.toLocaleString("en-GB", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function measure(object) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  let tris = 0, volume = 0;
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();
  object.updateMatrixWorld(true);
  object.traverse((child) => {
    if (!child.isMesh || !child.geometry?.attributes?.position) return;
    const pos = child.geometry.attributes.position;
    const idx = child.geometry.index;
    const count = idx ? idx.count : pos.count;
    tris += count / 3;
    const m = child.matrixWorld;
    for (let i = 0; i < count; i += 3) {
      const a = idx ? idx.getX(i) : i, b = idx ? idx.getX(i + 1) : i + 1, c = idx ? idx.getX(i + 2) : i + 2;
      vA.fromBufferAttribute(pos, a).applyMatrix4(m);
      vB.fromBufferAttribute(pos, b).applyMatrix4(m);
      vC.fromBufferAttribute(pos, c).applyMatrix4(m);
      volume += vA.dot(new THREE.Vector3().crossVectors(vB, vC)) / 6;
    }
  });
  return { box, size, tris: Math.round(tris), volumeMm3: Math.abs(volume) };
}

function frameCamera() {
  const dir = new THREE.Vector3(1, 0.62, 1.3).normalize();
  const dist = modelRadius * 3.3;
  camera.position.copy(dir.multiplyScalar(dist));
  camera.near = Math.max(modelRadius / 100, 0.05);
  camera.far = modelRadius * 120;
  camera.updateProjectionMatrix();
  controls.target.set(0, modelHeight * 0.5, 0);
  controls.update();

  const s = modelRadius * 1.7;
  keyLight.position.set(modelRadius * 1.4, modelRadius * 2.4, modelRadius * 1.5);
  const sc = keyLight.shadow.camera;
  sc.left = -s; sc.right = s; sc.top = s; sc.bottom = -s;
  sc.near = 1; sc.far = modelRadius * 10;
  sc.updateProjectionMatrix();
  grid.scale.setScalar(modelRadius * 0.32);
}

function setModel(object, label, info) {
  if (currentObject) scene.remove(currentObject);
  currentObject = object;

  const box = new THREE.Box3().setFromObject(object);
  if (!isFinite(box.min.x) || box.isEmpty()) {
    throw new Error("No geometry found in that file — it may be empty or corrupted.");
  }
  const center = box.getCenter(new THREE.Vector3());
  object.position.x = -center.x;
  object.position.z = -center.z;
  object.position.y = -box.min.y;
  scene.add(object);

  const { size, tris, volumeMm3 } = measure(object);
  modelRadius = size.length() / 2 || 1;
  modelHeight = size.y || 1;
  frameCamera();

  els.fileMeta.hidden = false;
  els.fileName.textContent = label;
  els.fileInfo.textContent = info;
  els.stats.hidden = false;
  els.statSize.textContent = `${fmt(size.x, 1)} × ${fmt(size.y, 1)} × ${fmt(size.z, 1)}`;
  els.statTris.textContent = fmt(tris);
  els.statVolume.textContent = volumeMm3 > 0 && isFinite(volumeMm3) ? `${fmt(volumeMm3 / 1000, 1)} cm³` : "—";
  showError("");
}

function hasUsableNormals(geometry) {
  const n = geometry.attributes.normal;
  if (!n) return false;
  for (let i = 0; i < n.array.length; i++) {
    if (n.array[i] !== 0) return true;
  }
  return false;
}

function restyle(object) {
  object.traverse((child) => {
    if (child.isMesh) {
      // Some loaders (notably 3MF) ship no normals — without them the
      // surface renders blown-out white. Derive flat facet normals.
      if (!hasUsableNormals(child.geometry)) {
        let g = child.geometry;
        if (g.index) g = g.toNonIndexed();
        g.computeVertexNormals();
        child.geometry = g;
      }
      child.material = filamentMaterial;
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

async function loadFile(file) {
  if (!file) return;
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext !== "stl" && ext !== "3mf") {
    showError("Please choose an .stl or .3mf file.");
    return;
  }
  els.loading.hidden = false;
  showError("");
  try {
    await new Promise((r) => setTimeout(r, 30)); // let the spinner paint before the parse blocks
    const buffer = await file.arrayBuffer();
    // Sniff the format: 3MF is a ZIP archive ("PK"), STL is not.
    const bytes = new Uint8Array(buffer.slice(0, 2));
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    let object;
    if (isZip || ext === "3mf") {
      object = new ThreeMFLoader().parse(buffer);
    } else {
      const geometry = new STLLoader().parse(buffer);
      const pos = geometry.attributes.position;
      if (!pos || pos.count === 0 || pos.count % 3 !== 0) {
        throw new Error("Truncated or malformed STL geometry.");
      }
      // Some exporters emit zero facet normals; fall back to computed ones.
      const normals = geometry.attributes.normal;
      let needsNormals = !normals;
      if (normals) {
        needsNormals = true;
        for (let i = 0; i < normals.array.length; i++) {
          if (normals.array[i] !== 0) { needsNormals = false; break; }
        }
      }
      if (needsNormals) geometry.computeVertexNormals();
      object = new THREE.Mesh(geometry);
    }
    restyle(object);
    const mb = (file.size / 1024 / 1024).toFixed(1);
    setModel(object, file.name, `${ext.toUpperCase()} · ${mb} MB`);
  } catch (err) {
    console.error(err);
    showError("Couldn't read that file. Make sure it's a valid STL or 3MF model and try again.");
  } finally {
    els.loading.hidden = true;
  }
}

function loadDemo() {
  const geo = new THREE.TorusKnotGeometry(30, 11, 220, 28);
  const mesh = new THREE.Mesh(geo);
  restyle(mesh);
  setModel(mesh, "Demo model — torus knot", "Built-in sample");
}

/* ---------------- events ---------------- */
els.dropzone.addEventListener("click", () => els.fileInput.click());
els.dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); els.fileInput.click(); }
});
els.fileInput.addEventListener("change", () => {
  loadFile(els.fileInput.files[0]);
  els.fileInput.value = "";
});
els.removeFile.addEventListener("click", () => {
  if (currentObject) scene.remove(currentObject);
  currentObject = null;
  els.fileMeta.hidden = true;
  els.stats.hidden = true;
  loadDemo();
});
els.demoBtn.addEventListener("click", loadDemo);

for (const zone of [els.dropzone, els.stage]) {
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("drag-over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("drag-over");
    loadFile(e.dataTransfer.files[0]);
  });
}
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

els.resetView.addEventListener("click", frameCamera);

function setSpin(on) {
  controls.autoRotate = on;
  els.spinToggle.textContent = `Auto-rotate: ${on ? "on" : "off"}`;
  els.spinToggle.setAttribute("aria-pressed", String(on));
}
els.spinToggle.addEventListener("click", () => setSpin(!controls.autoRotate));
setSpin(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);

els.shotBtn.addEventListener("click", () => {
  renderer.render(scene, camera);
  const a = document.createElement("a");
  a.href = renderer.domElement.toDataURL("image/png");
  a.download = "filament-preview.png";
  a.click();
});

/* ---------------- load a filament from a Bambu Lab store link ----------------
   Only PLA product pages are supported. The variant id in the link
   (…/products/pla-marble?id=43964050964699) picks the colour; the colour
   name comes from the page's JSON-LD "hasVariant" list, matched against
   the hex catalog above. Fetch order: local server.py endpoint (no CORS),
   then direct, then public CORS proxies (static-hosting fallback). */

const HANDLE_TO_LINE = {
  "pla-basic-filament": "pla-basic",
  "pla-silk": "pla-silk",
  "pla-silk-upgrade": "pla-silk",
  "pla-matte": "pla-matte",
  "pla-matte-filament": "pla-matte",
  "pla-translucent": "pla-translucent",
  "pla-marble": "pla-marble",
  "pla-pure": "pla-pure",
};

const normalizeColorName = (s) =>
  String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const HEX_BY_NAME = new Map();
for (const line of FILAMENT_LINES) {
  for (const [name, hex] of line.colors) {
    const key = normalizeColorName(name);
    if (!HEX_BY_NAME.has(key)) HEX_BY_NAME.set(key, hex);
  }
}

function plaFinishFor(text) {
  const t = String(text).toLowerCase();
  if (t.includes("silk")) return { roughness: 0.3, metalness: 0.35, clearcoat: 0.5, transmission: 0 };
  if (t.includes("translucent")) return { roughness: 0.35, metalness: 0, clearcoat: 0.25, transmission: 0.55 };
  if (t.includes("matte") || t.includes("marble")) return { roughness: 0.8, metalness: 0, clearcoat: 0, transmission: 0 };
  return { roughness: 0.5, metalness: 0, clearcoat: 0.18, transmission: 0 };
}

function parseStoreUrl(raw) {
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("That doesn't look like a link — paste the full Bambu Lab product URL.");
  }
  const host = url.hostname.toLowerCase();
  if (!/(^|\.)bambulab\.com$/.test(host)) {
    throw new Error("That link isn't from bambulab.com — paste a Bambu Lab store product link.");
  }
  const m = url.pathname.match(/\/products\/([a-z0-9-]+)/i);
  if (!m) throw new Error("Couldn't find a product in that link — it should look like …/products/pla-marble?id=…");
  return {
    host: host === "bambulab.com" ? "eu.store.bambulab.com" : host,
    handle: m[1].toLowerCase(),
    variantId: url.searchParams.get("id") || "",
  };
}

function variantsFromLdJson(doc) {
  const variants = [];
  const seen = new Set();
  let title = "";
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return;
    if (node["@type"] === "Product" && node.hasVariant && typeof node.name === "string" && !title) {
      title = node.name;
    }
    for (const v of node.hasVariant || []) {
      const id = String(v.sku || "");
      if (id && !seen.has(id)) {
        seen.add(id);
        variants.push({ id, name: v.name || "", image: v.image || "" });
      }
    }
    Object.values(node).forEach(visit);
  };
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try { visit(JSON.parse(s.textContent)); } catch { /* not JSON-LD we want */ }
  });
  return { title, variants };
}

function variantsFromHtml(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const fromLd = variantsFromLdJson(doc);
  if (fromLd.variants.length) return fromLd;
  // Fallback: scrape sku/image/name triples from the raw markup.
  const variants = [];
  const seen = new Set();
  const re = /"sku":\s*"(\d+)"[^}]*?"image":\s*"([^"]+)"[^}]*?"name":\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(html.replace(/\\"/g, '"'))) !== null) {
    if (!seen.has(m[1])) { seen.add(m[1]); variants.push({ id: m[1], image: m[2], name: m[3] }); }
  }
  const t = doc.querySelector("title")?.textContent || "";
  return { title: t.replace(/\s*\|.*$/, "").trim(), variants };
}

async function fetchProductViaApi(host, handle) {
  const r = await fetch(`/api/product?host=${encodeURIComponent(host)}&handle=${encodeURIComponent(handle)}`);
  if (!r.ok) throw new Error(`local API ${r.status}`);
  const data = await r.json();
  if (!data.variants?.length) throw new Error("no variants");
  return data;
}

async function fetchProductViaHtml(pageUrl) {
  const attempts = [
    pageUrl,
    `https://api.codetabs.com/v1/proxy/?quest=${encodeURIComponent(pageUrl)}`,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(pageUrl)}`,
  ];
  let lastErr;
  for (const url of attempts) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const html = await r.text();
      const parsed = variantsFromHtml(html);
      if (parsed.variants.length) return parsed;
      lastErr = new Error("no variants on page");
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("fetch failed");
}

function colorNameFromVariant(variantName) {
  let s = String(variantName || "").split(" / ")[0].trim();
  s = s.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const dash = s.indexOf(" - ");
  return dash >= 0 ? s.slice(dash + 3).trim() : s;
}

/* Last-resort hex: average the colour of the variant's product image. */
function sampleImageColor(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => resolve(null), 8000);
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.onload = () => {
      clearTimeout(timer);
      try {
        const c = document.createElement("canvas");
        c.width = c.height = 24;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 24, 24);
        const px = ctx.getImageData(0, 0, 24, 24).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] < 200) continue; // skip transparent background
          r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
        }
        if (!n) return resolve(null);
        const hex = (v) => Math.round(v).toString(16).padStart(2, "0");
        resolve(`#${hex(r / n)}${hex(g / n)}${hex(b / n)}`);
      } catch { resolve(null); }
    };
    img.src = src;
  });
}

function setUrlStatus(msg, kind = "") {
  els.urlStatus.textContent = msg;
  els.urlStatus.className = `muted small url-status ${kind ? `${kind}-text` : ""}`;
}

async function loadFilamentFromUrl() {
  const raw = els.urlInput.value;
  if (!raw.trim()) { setUrlStatus("Paste a Bambu Lab PLA product link first.", "error"); return; }
  els.urlLoad.disabled = true;
  setUrlStatus("Loading product page…");
  try {
    const { host, handle, variantId } = parseStoreUrl(raw);
    let product;
    try {
      product = await fetchProductViaApi(host, handle);
    } catch {
      product = await fetchProductViaHtml(`https://${host}/en/products/${handle}`);
    }
    let title = product.title || handle;
    if ((title.includes("/") || title.includes(" - ")) && product.variants?.length) {
      const first = String(product.variants[0].name).split(" / ")[0].replace(/\s*\([^)]*\)\s*$/, "");
      title = first.split(" - ")[0].trim() || title;
    }
    const isPla = /pla/i.test(handle) || /\bPLA\b/.test(title);
    if (!isPla) {
      throw new Error(`"${title}" isn't PLA — only PLA filament links are supported.`);
    }
    const variant = variantId
      ? product.variants.find((v) => v.id === variantId)
      : product.variants[0];
    if (!variant) {
      throw new Error(`Variant id ${variantId} wasn't found on that page — try the link without the ?id= part.`);
    }
    const colorName = colorNameFromVariant(variant.name) || variant.name;
    let hex = HEX_BY_NAME.get(normalizeColorName(colorName)) || null;
    let estimated = false;
    if (!hex && variant.image) {
      hex = await sampleImageColor(variant.image);
      estimated = !!hex;
    }
    if (!hex) throw new Error(`Couldn't determine a colour for "${colorName}" from that page.`);

    const knownId = HANDLE_TO_LINE[handle];
    const knownLine = knownId && FILAMENT_LINES.find((l) => l.id === knownId);
    if (knownLine) {
      selectedLine = knownLine;
    } else {
      const existing = FILAMENT_LINES.find((l) => l.handle === handle);
      if (existing) {
        selectedLine = existing;
      } else {
        const colors = await Promise.all(product.variants.map(async (v) => {
          const cn = colorNameFromVariant(v.name) || v.name;
          const hx = HEX_BY_NAME.get(normalizeColorName(cn))
            || (v.image ? await sampleImageColor(v.image) : null)
            || "#888888";
          return [cn, hx.toUpperCase()];
        }));
        selectedLine = {
          id: `url-${handle}`, name: title, handle,
          storeUrl: `https://${host}/en/products/${handle}`,
          finish: plaFinishFor(`${handle} ${title}`),
          colors,
          variantsByName: Object.fromEntries(
            product.variants.map((v) => [colorNameFromVariant(v.name) || v.name, v.id])),
        };
        FILAMENT_LINES.push(selectedLine);
      }
    }
    selected = { name: colorName, hex: hex.toUpperCase(), custom: false, variantId: variant.id };
    applyFilament();
    setUrlStatus(
      `Loaded ${title} · ${colorName} (${hex.toUpperCase()})${estimated ? " — colour estimated from the product photo" : ""}.`,
      "ok",
    );
  } catch (err) {
    console.error(err);
    setUrlStatus(err.message || "Couldn't load that link.", "error");
  } finally {
    els.urlLoad.disabled = false;
  }
}

els.urlLoad.addEventListener("click", loadFilamentFromUrl);
els.urlInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") loadFilamentFromUrl();
});

window.__filamentPreview = {
  scene, camera, filamentMaterial,
  get currentObject() { return currentObject; },
};

/* ---------------- init ---------------- */
applyFilament();
loadDemo();
