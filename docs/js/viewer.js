// three.js viewer: STL reactor parts + GLB PCB, lazy-loaded on selection.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const host = document.getElementById("viewer");
const status = document.getElementById("viewer-status");
const select = document.getElementById("model-select");

function setStatus(t) { status.textContent = t; status.hidden = !t; }

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
} catch (e) {
  setStatus("3D preview needs WebGL, which is not available in this browser.");
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
host.prepend(renderer.domElement);
renderer.domElement.setAttribute("aria-hidden", "true");

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a90, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 2.0); key.position.set(1, 2, 1.5); scene.add(key);
const fill = new THREE.DirectionalLight(0xffffff, 0.7); fill.position.set(-1.5, 0.5, -1); scene.add(fill);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const stlMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc4, metalness: 0.1, roughness: 0.55 });
let current = null, home = null, token = 0;
const cache = new Map();

function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(host);

function frame(obj) {
  const box = new THREE.Box3().setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3());
  obj.position.sub(c);
  const r = box.getSize(new THREE.Vector3()).length() / 2 || 1;
  const d = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.05;
  camera.near = d / 100; camera.far = d * 100; camera.updateProjectionMatrix();
  camera.position.set(d * 0.6, d * 0.45, d * 0.65);
  controls.target.set(0, 0, 0); controls.update();
  home = camera.position.clone();
}

async function loadModel(url) {
  if (cache.has(url)) return cache.get(url);
  let obj;
  if (url.endsWith(".glb")) {
    const gltf = await new GLTFLoader().loadAsync(url);
    obj = gltf.scene;
  } else {
    const geo = await new STLLoader().loadAsync(url);
    geo.computeVertexNormals();
    obj = new THREE.Mesh(geo, stlMat);
    obj.rotation.x = -Math.PI / 2; // CAD exports are Z-up
    const g = new THREE.Group(); g.add(obj); obj = g;
  }
  cache.set(url, obj);
  return obj;
}

async function show(url) {
  const my = ++token;
  setStatus("Loading model...");
  try {
    const obj = await loadModel(url);
    if (my !== token) return;
    if (current) scene.remove(current);
    obj.position.set(0, 0, 0);
    scene.add(obj); current = obj; frame(obj);
    setStatus("");
  } catch (e) {
    if (my === token) setStatus("Could not load this model.");
    console.error(e);
  }
}

select.addEventListener("change", () => show(select.value));
document.getElementById("reset-view").addEventListener("click", () => {
  if (home) { camera.position.copy(home); controls.target.set(0, 0, 0); controls.update(); }
});
document.getElementById("show-pcb").addEventListener("click", () => {
  select.value = "assets/models/pcb.glb";
  show(select.value);
  document.getElementById("models").scrollIntoView();
});

// Only start loading when the viewer approaches the viewport.
new IntersectionObserver((entries, io) => {
  if (entries.some(e => e.isIntersecting)) { io.disconnect(); resize(); show(select.value); }
}, { rootMargin: "300px" }).observe(host);

renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
