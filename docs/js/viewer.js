// three.js viewer: full labeled assembly (default) or single parts. Lazy-loaded.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";

const host = document.getElementById("viewer");
const status = document.getElementById("viewer-status");
const select = document.getElementById("model-select");
const asmCtl = document.getElementById("asm-controls");
const explodeIn = document.getElementById("explode");
const labelsIn = document.getElementById("show-labels");
const legend = document.getElementById("asm-legend");

function setStatus(t) { status.textContent = t; status.hidden = !t; }

let renderer;
try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
catch (e) { setStatus("3D preview needs WebGL, which is not available in this browser."); throw e; }
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
host.prepend(renderer.domElement);
renderer.domElement.setAttribute("aria-hidden", "true");

const labelRenderer = new CSS2DRenderer();
labelRenderer.domElement.className = "label-layer";
host.appendChild(labelRenderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a90, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 2.0); key.position.set(1, 2, 1.5); scene.add(key);
const fill = new THREE.DirectionalLight(0xffffff, 0.7); fill.position.set(-1.5, 0.5, -1); scene.add(fill);

const controls = new OrbitControls(camera, labelRenderer.domElement);
controls.enableDamping = true;

let current = null, home = null, homeTarget = new THREE.Vector3(), token = 0;
const geoCache = new Map(), glbCache = new Map();

function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  renderer.setSize(w, h, false); labelRenderer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(host);

function frame(obj, center = true, k = 0.8) {
  const box = new THREE.Box3().setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3());
  if (center) obj.position.sub(c);
  const tgt = center ? new THREE.Vector3() : c;
  const r = box.getSize(new THREE.Vector3()).length() / 2 || 1;
  const d = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * k;
  camera.near = d / 100; camera.far = d * 100; camera.updateProjectionMatrix();
  camera.position.set(tgt.x + d * 0.6, tgt.y + d * 0.45, tgt.z + d * 0.65);
  controls.target.copy(tgt); controls.update();
  home = camera.position.clone(); homeTarget.copy(tgt);
}

function loadGeo(url) {
  if (!geoCache.has(url)) geoCache.set(url, new STLLoader().loadAsync(url).then(g => { g.computeVertexNormals(); return g; }));
  return geoCache.get(url);
}
function loadGLB(url) {
  if (!glbCache.has(url)) glbCache.set(url, new GLTFLoader().loadAsync(url).then(g => g.scene));
  return glbCache.get(url);
}
const grey = () => new THREE.MeshStandardMaterial({ color: 0xb8bcc4, metalness: 0.1, roughness: 0.55 });

function clearScene() {
  if (!current) return;
  current.traverse(o => { if (o.isCSS2DObject) o.element.remove(); });
  scene.remove(current); current = null;
}

// ---------- Single part ----------
async function showPart(url) {
  const my = ++token;
  setStatus("Loading model...");
  asmCtl.hidden = true; legend.hidden = true;
  try {
    let obj;
    if (url.endsWith(".glb")) {
      obj = (await loadGLB(url)).clone();
      obj.scale.setScalar(1000); // glTF is in meters
      const g = new THREE.Group(); g.add(obj); g.rotation.x = -Math.PI / 2; obj = new THREE.Group(); obj.add(g);
    } else {
      const m = new THREE.Mesh(await loadGeo(url), grey());
      m.rotation.x = -Math.PI / 2; // CAD exports are Z-up
      obj = new THREE.Group(); obj.add(m);
    }
    if (my !== token) return;
    clearScene(); scene.add(obj); current = obj; frame(obj); setStatus("");
  } catch (e) { if (my === token) setStatus("Could not load this model."); console.error(e); }
}

// ---------- Assembly ----------
// Placement in mm, Z-up. z = assembled height; ex = extra rise when exploded.
// Reactor body and body-lid gasket share one CAD frame; lid and chimney share the lid frame
// (flange underside z = -3 sits on the gasket top z = 116.2). Small parts are placed by eye
// from our section view. Positions are approximate.
const C = { body: 0xa58d62, blue: 0x2f6fd6, gasket: 0x9b59d0, metal: 0x9aa1aa, white: 0xe4e4e7, steel: 0xc4c9d0, imp: 0x3b7be0 };
const PARTS = [
  { id: "body", name: "Reactor body", file: "reactor-body.stl", color: C.body, z: 0, ex: 0, body: true },
  { id: "bearing", name: "Bearing cap", file: "bearing-cap.stl", color: C.metal, z: 6, ex: -60, left: true },
  { id: "down", name: "Down gasket", file: "downgasket.stl", color: C.gasket, z: 6, ex: -130 },
  { id: "ibg", name: "Inner bearing lid gasket", file: "inner-bearing-lid-gasket.stl", color: C.gasket, z: 6, ex: 30, left: true },
  { id: "obg", name: "Outer bearing lid gasket", file: "outer-bearing-lid-gasket.stl", color: C.gasket, z: 6, ex: 60 },
  { id: "imp", name: "Stirring impeller", file: "stirring.stl", color: C.imp, z: 20, ex: 100 },
  { id: "shaft", name: "Stainless shaft (bought, shown for reference)", shaft: true, color: C.steel, z: 12, ex: 150, left: true },
  { id: "blg", name: "Body-lid gasket", file: "body-lid-gasket.stl", color: C.gasket, z: 0, ex: 185, left: true },
  { id: "lid", name: "Lid", file: "lid2-the-lid.stl", color: C.blue, z: 119.2, ex: 245 },
  { id: "chim", name: "Chimney (motor tower)", file: "lid2-the-chimney.stl", color: C.blue, z: 119.2, ex: 335 },
  { id: "coup", name: "Motor coupler", file: "motor-coupler.stl", color: C.metal, z: 235, ex: 450 },
  { id: "hbase", name: "Electronics housing base", file: "hbase.stl", color: C.white, x: 180, y: -97.5, z: 0, ex: 0 },
  { id: "pcb", name: "Custom carrier PCB", glb: "pcb.glb", x: 180 + 81 - 103.3, y: -75.5, z: 22, ex: 90 },
  { id: "hlid", name: "Electronics housing lid", file: "hlid.stl", color: C.white, x: 180, y: -97.5, z: 0, ex: 190 }
];
const BASE = "assets/models/";
let asm = null; // { root, items: [{part, obj, label}] }

async function buildAssembly() {
  const root = new THREE.Group(), zup = new THREE.Group();
  zup.rotation.x = -Math.PI / 2; root.add(zup);
  const items = []; let done = 0;
  setStatus(`Loading parts 0/${PARTS.length}...`);
  await Promise.all(PARTS.map(async p => {
    let obj;
    if (p.shaft) {
      const g = new THREE.CylinderGeometry(3, 3, 240, 24); g.rotateX(Math.PI / 2); g.translate(0, 0, 120);
      obj = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: p.color, metalness: 0.6, roughness: 0.35 }));
    } else if (p.glb) {
      obj = (await loadGLB(BASE + p.glb)).clone(); obj.scale.setScalar(1000);
    } else {
      const mat = new THREE.MeshStandardMaterial({ color: p.color, metalness: 0.05, roughness: 0.6, transparent: !!p.body, side: p.body ? THREE.DoubleSide : THREE.FrontSide });
      obj = new THREE.Mesh(await loadGeo(BASE + p.file), mat);
    }
    const wrap = new THREE.Group(); wrap.add(obj);
    wrap.position.set(p.x || 0, p.y || 0, p.z);
    zup.add(wrap);
    const el = document.createElement("button");
    el.type = "button"; el.className = "part-label" + (p.left ? " left" : ""); el.textContent = p.name; el.tabIndex = -1;
    el.addEventListener("click", () => highlight(p.id));
    const lab = new CSS2DObject(el);
    wrap.add(lab);
    items.push({ part: p, wrap, obj, lab });
    done++; setStatus(`Loading parts ${done}/${PARTS.length}...`);
  }));
  root.updateMatrixWorld(true);
  // label anchors: right side of each part's own box (local space of the wrap)
  for (const it of items) {
    const b = new THREE.Box3().setFromObject(it.obj);
    const inv = new THREE.Matrix4().copy(it.wrap.matrixWorld).invert();
    b.applyMatrix4(inv);
    const c = b.getCenter(new THREE.Vector3());
    it.lab.position.set(it.part.left ? b.min.x - 8 : b.max.x + 8, c.y, c.z);
  }
  legend.innerHTML = "";
  for (const p of PARTS) {
    const li = document.createElement("li");
    const b = document.createElement("button"); b.type = "button"; b.textContent = p.name; b.dataset.id = p.id;
    b.addEventListener("click", () => highlight(p.id));
    li.appendChild(b); legend.appendChild(li);
  }
  return { root, items };
}

let hl = null;
function highlight(id) {
  hl = hl === id ? null : id;
  if (!asm) return;
  for (const it of asm.items) {
    const on = hl === it.part.id;
    it.obj.traverse(o => { if (o.isMesh && o.material && "emissive" in o.material) { o.material = o.material.clone(); o.material.emissive.setHex(on ? 0xb93d0b : 0x000000); o.material.emissiveIntensity = on ? 0.55 : 0; } });
    it.lab.element.classList.toggle("on", on);
  }
  legend.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.id === hl)));
}

function applyExplode() {
  if (!asm) return;
  const e = parseFloat(explodeIn.value);
  labelRenderer.domElement.classList.toggle("dense", e < 0.35);
  for (const it of asm.items) {
    it.wrap.position.z = it.part.z + it.part.ex * e;
    if (it.part.body) { it.obj.material.opacity = 0.3 + 0.7 * e; it.obj.material.depthWrite = e > 0.6; }
  }
}

async function showAssembly() {
  const my = ++token;
  asmCtl.hidden = false; legend.hidden = false;
  try {
    if (!asm) asm = await buildAssembly();
    if (my !== token) return;
    clearScene(); scene.add(asm.root); current = asm.root;
    // labels are removed by clearScene; re-add their elements
    for (const it of asm.items) { if (!it.lab.parent) it.wrap.add(it.lab); }
    labelRenderer.domElement.classList.toggle("hide", !labelsIn.checked);
    applyExplode();
    asm.root.position.set(0, 0, 0); asm.root.updateMatrixWorld(true);
    frame(asm.root, false, 1.0);
    setStatus("");
  } catch (e) { if (my === token) setStatus("Could not load the assembly."); console.error(e); }
}

function show(v) { return v === "assembly" ? showAssembly() : showPart(v); }

select.addEventListener("change", () => show(select.value));
explodeIn.addEventListener("input", applyExplode);
labelsIn.addEventListener("change", () => labelRenderer.domElement.classList.toggle("hide", !labelsIn.checked));
document.getElementById("reset-view").addEventListener("click", () => {
  if (home) { camera.position.copy(home); controls.target.copy(homeTarget); controls.update(); }
});
document.getElementById("show-pcb").addEventListener("click", () => {
  select.value = "assets/models/pcb.glb";
  show(select.value);
  document.getElementById("models").scrollIntoView();
});

new IntersectionObserver((entries, io) => {
  if (entries.some(e => e.isIntersecting)) { io.disconnect(); resize(); show(select.value); }
}, { rootMargin: "300px" }).observe(host);

renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); labelRenderer.render(scene, camera); });
