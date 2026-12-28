// Draws one board. Knows nothing about firmware: it is told which LEDs are lit.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { partName, pinPosition } from './board.js';

export class BoardScene {
  #leds = new Map();
  #own = []; // glows and lights that belong to the board on show
  #pointer = new THREE.Vector2();
  #ray = new THREE.Raycaster();
  #queued = false;
  #turn = 0;

  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.toneMapping = THREE.NeutralToneMapping; // keeps the CAD colours true
    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.75;
    pmrem.dispose();
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(0.04, 0.09, 0.03);
    this.scene.add(key);
    const under = new THREE.DirectionalLight(0xffffff, 1.2); // for the other side
    under.position.set(0.04, -0.09, 0.03);
    this.scene.add(under);

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.001, 2);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.minDistance = 0.012;
    this.controls.maxDistance = 0.2;
    this.controls.addEventListener('change', () => this.draw());
    new ResizeObserver(() => this.#resize()).observe(canvas);
  }

  /** Show this board in place of the one before. -> false if another was asked for before it had loaded */
  async load(board, url) {
    const turn = (this.#turn += 1);
    const { scene: model } = await new GLTFLoader().loadAsync(url);
    if (turn !== this.#turn) return false; // another board was chosen meanwhile
    this.#clear();
    this.board = board;
    this.model = model;
    this.scene.add(model);
    model.updateMatrixWorld(true);
    const meshes = this.#meshes();

    for (const led of board.leds) {
      const lens = meshes.find((m) => m.userData.name.startsWith(`${led.name}, led`));
      if (!lens) throw new Error(`the 3D model has no lens for "${led.name}"`);
      lens.material = lens.material.clone(); // lighting it must not change other parts
      const box = new THREE.Box3().setFromObject(lens);
      const at = box.getCenter(new THREE.Vector3());
      // parts are drawn with z up from their board: 1 on the upper side, -1 on the lower
      const side = Math.sign(new THREE.Vector3().setFromMatrixColumn(lens.matrixWorld, 2).y) || 1;
      // light falling on the board: a flat disc just above it, so taller parts still hide it
      const glow = new THREE.Mesh(new THREE.CircleGeometry(0.0042, 48).rotateX((side * -Math.PI) / 2), new THREE.MeshBasicMaterial({
        map: glowTexture(), color: led.color ?? '#ffffff', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false,
      }));
      glow.position.set(at.x, side > 0 ? board.model.board_mm[2] / 1000 + 0.00012 : box.max.y, at.z);
      const light = new THREE.PointLight(led.color ?? '#ffffff', 0.00006, 0.02, 2);
      light.position.copy(at).y += side * 0.0009;
      this.#own.push(glow, light);
      this.scene.add(glow, light);
      this.#leds.set(led.key, { lens, glow, light, base: lens.material.color.clone(), color: new THREE.Color(led.color ?? '#ffffff') });
    }

    const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
    this.controls.target.set(0, 0.001, 0);
    this.controls.maxDistance = Math.max(0.2, size.length() * 5);
    this.camera.far = this.controls.maxDistance * 2;
    this.camera.position.set(0.55, 1.25, 0.85).normalize().multiplyScalar(size.length() * 2.15);
    this.#lookAgain();
    this.home = this.camera.position.clone();
    this.#resize();
    return true;
  }

  /** Take the board away, and give its memory on the graphics card back */
  #clear() {
    if (!this.model) return;
    for (const mesh of this.#meshes()) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    for (const thing of this.#own) {
      thing.geometry?.dispose();
      thing.material?.dispose();
      thing.dispose?.();
    }
    this.scene.remove(this.model, ...this.#own);
    this.#own = [];
    this.#leds.clear();
    this.model = null;
  }

  setLed(key, lit) {
    const { lens, glow, light, base, color } = this.#leds.get(key);
    lens.material.color.copy(lit ? color : base);
    lens.material.emissive.copy(lit ? color : new THREE.Color(0));
    lens.material.emissiveIntensity = lit ? 2.2 : 0;
    glow.visible = light.visible = lit;
    this.draw();
  }

  /** Where a pin or LED is on the canvas, in CSS pixels. `front` is false when it faces away. */
  project([x, y, z]) {
    const p = new THREE.Vector3(x, y, z);
    const above = this.camera.position.y > y;
    p.project(this.camera);
    const front = above && Math.abs(p.z) <= 1; // outside that it is behind the camera
    return { x: ((p.x + 1) / 2) * this.canvas.clientWidth, y: ((1 - p.y) / 2) * this.canvas.clientHeight, front };
  }

  pinOnScreen(pin) {
    return this.project(pinPosition(this.board.model, pin));
  }

  ledOnScreen(key) {
    return this.project(new THREE.Box3().setFromObject(this.#leds.get(key).lens).getCenter(new THREE.Vector3()).toArray());
  }

  /** Name of the part under a point of the canvas, or null */
  partAt(x, y) {
    if (!this.model) return null;
    this.#pointer.set((x / this.canvas.clientWidth) * 2 - 1, 1 - (y / this.canvas.clientHeight) * 2);
    this.#ray.setFromCamera(this.#pointer, this.camera);
    const [hit] = this.#ray.intersectObject(this.model, true);
    return hit ? partName(hit.object.userData.name) : null;
  }

  /** 'full', or 'light' for slow devices */
  setDetail(detail) {
    if (this.detail === detail) return;
    this.detail = detail;
    this.#resize();
  }

  /** Look at the other side, from the same distance */
  turnOver() {
    const from = this.camera.position.clone().sub(this.controls.target);
    from.y = -from.y;
    this.camera.position.copy(this.controls.target).add(from);
    this.#lookAgain();
    this.draw();
  }

  resetView() {
    this.camera.position.copy(this.home);
    this.#lookAgain();
    this.draw();
  }

  /** Draw once, soon. Nothing runs while nothing changes. */
  draw() {
    if (this.#queued) return;
    this.#queued = true;
    requestAnimationFrame(() => {
      this.#queued = false;
      this.renderer.render(this.scene, this.camera);
      this.onDraw?.();
    });
  }

  /** Move the camera now, not at the next frame, so that project() and partAt() are right at once */
  #lookAgain() {
    this.controls.update();
    this.camera.updateMatrixWorld();
  }

  #meshes() {
    const found = [];
    // GLTFLoader cleans up object names, but keeps the original in userData.name
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      o.userData.name ??= o.name;
      found.push(o);
    });
    return found;
  }

  #resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setPixelRatio(this.detail === 'light' ? Math.min(devicePixelRatio, 1) * 0.6 : Math.min(devicePixelRatio, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 44 : 32; // a tall phone screen needs a wider view
    this.camera.updateProjectionMatrix();
    this.draw();
  }
}

let shared;
function glowTexture() {
  if (shared) return shared;
  const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
  const g = c.getContext('2d');
  const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, 'rgba(255,255,255,.9)');
  fade.addColorStop(0.25, 'rgba(255,255,255,.35)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, 64, 64);
  shared = new THREE.CanvasTexture(c);
  return shared;
}
