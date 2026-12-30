// Draws one board. Knows nothing about firmware: it is told which LEDs are lit.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { partName, pinPosition } from './board.js';
import { FlowArrows } from './flow-arrows.js';

const LIGHT = 0.00006; // of a bright LED on the parts around it
const FRAME_MS = 32; // between two pictures of moving arrows
const NEEDLE = 0.011; // m, the length of a probe

export class BoardScene {
  #leds = new Map();
  #plungers = new Map(); // of the buttons, by the name of the part
  #screens = new Map(); // the pictures on the displays, by the name of the device
  #heat = null; // colours by part while the heat view is on
  #plain = new Map(); // each mesh's own material meanwhile
  #painted = []; // the materials of the heat view
  #own = []; // glows and lights that belong to the board on show
  #pointer = new THREE.Vector2();
  #ray = new THREE.Raycaster();
  #queued = false;
  #turn = 0;
  #needles = new Map(); // 'red' and 'black'
  #flow = null;
  #running = false;
  #moving = false;
  #moved = 0;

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

  /**
   * Show this board in place of the one before. from: the address of a .glb file, or a function that makes the model.
   * -> false if another was asked for before it had loaded
   */
  async load(board, from) {
    const turn = (this.#turn += 1);
    const model = typeof from === 'function' ? await from() : (await new GLTFLoader().loadAsync(from)).scene;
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
      const side = lens.userData.side || Math.sign(new THREE.Vector3().setFromMatrixColumn(lens.matrixWorld, 2).y) || 1;
      // light falling on the board: a flat disc just above it, so taller parts still hide it
      const glow = new THREE.Mesh(new THREE.CircleGeometry(0.0042, 48).rotateX((side * -Math.PI) / 2), new THREE.MeshBasicMaterial({
        map: glowTexture(), color: led.color ?? '#ffffff', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false,
      }));
      glow.position.set(at.x, side > 0 ? board.model.board_mm[2] / 1000 + 0.00012 : Math.min(box.max.y, -0.00012), at.z);
      const light = new THREE.PointLight(led.color ?? '#ffffff', LIGHT, 0.02, 2);
      light.position.copy(at).y += side * 0.0009;
      this.#own.push(glow, light);
      this.scene.add(glow, light);
      this.#leds.set(led.key, { lens, material: lens.material, level: 0, glow, light, base: lens.material.color.clone(), color: new THREE.Color(led.color ?? '#ffffff') });
    }

    for (const { name } of board.buttons) {
      const plunger = meshes.find((m) => m.userData.name === `${name}, plunger`);
      if (!plunger) continue;
      plunger.material = plunger.material.clone();
      const box = new THREE.Box3().setFromObject(plunger);
      const side = plunger.userData.side || Math.sign(new THREE.Vector3().setFromMatrixColumn(plunger.matrixWorld, 2).y) || 1;
      const down = plunger.getWorldPosition(new THREE.Vector3());
      down.y -= side * Math.min((box.max.y - box.min.y) * 0.6, 0.0004);
      this.#plungers.set(name, { plunger, material: plunger.material, at: box.getCenter(new THREE.Vector3()), up: plunger.position.clone(), down: plunger.parent.worldToLocal(down), pressed: false });
    }

    for (const { id, name, turn } of board.displays) {
      const part = meshes.find((m) => m.userData.name === `${name}, part`);
      if (part) this.#screens.set(id, { box: new THREE.Box3().setFromObject(part), side: part.userData.side, turn });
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
    this.setHeat(null);
    this.#flow?.show(null);
    for (const mesh of this.#meshes()) {
      mesh.geometry.dispose();
      for (const material of [mesh.material].flat()) {
        material.map?.dispose();
        material.dispose();
      }
    }
    for (const thing of this.#own) {
      thing.geometry?.dispose();
      thing.material?.dispose();
      thing.dispose?.();
    }
    this.scene.remove(this.model, ...this.#own, ...this.#needles.values());
    this.#own = [];
    this.#leds.clear();
    this.#plungers.clear();
    for (const { picture } of this.#screens.values()) picture?.material.map.dispose();
    this.#screens.clear();
    this.model = null;
    this.#needles.clear();
  }

  /** Arrows that run over the copper while the program does. arrows: see arrowsOf() in flow.js, or null for none. middle: of the board in its file */
  showFlow(arrows, full, middle) {
    if (!arrows?.length || !this.model) {
      this.#flow?.show(null);
      return this.draw();
    }
    if (!this.#flow) {
      this.#flow = new FlowArrows();
      this.scene.add(this.#flow.mesh);
    }
    this.#flow.show(arrows, full, middle, this.board.model.board_mm);
    this.draw();
    this.#keepMoving();
  }

  setRunning(running) {
    this.#running = running;
    this.#keepMoving();
  }

  /** Draws again and again, but only while there is something that moves */
  #keepMoving() {
    if (this.#moving || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const step = (now) => {
      this.#moving = this.#running && Boolean(this.#flow?.mesh.visible) && this.canvas.clientWidth > 0;
      if (!this.#moving) return;
      requestAnimationFrame(step);
      if (now - this.#moved < FRAME_MS) return;
      this.#flow.move((now - this.#moved) / 1000);
      this.#moved = now;
      this.draw();
    };
    this.#moving = true;
    this.#moved = performance.now();
    requestAnimationFrame(step);
  }

  /** lit: from 0, dark, to 1, as bright as it gets. rgb: [r, g, b], each up to 1, for an LED that changes its colour */
  setLed(key, lit, rgb) {
    const level = Number(lit);
    const led = this.#leds.get(key);
    if (rgb) {
      led.color.setRGB(...rgb, THREE.SRGBColorSpace);
      led.light.color.copy(led.color);
      led.glow.material.color.copy(led.color);
    }
    const { material, glow, light, base, color } = led;
    led.level = level;
    material.color.copy(base).lerp(color, level);
    material.emissive.copy(level ? color : new THREE.Color(0));
    material.emissiveIntensity = 2.2 * level;
    glow.material.opacity = level;
    light.intensity = LIGHT * level;
    glow.visible = light.visible = level > 0 && !this.#heat; // the heat view shows heat only
    this.draw();
  }

  /** Show what a display shows on its part. canvas: the picture, or null for none */
  setPicture(id, canvas) {
    const screen = this.#screens.get(id);
    if (!screen) return;
    if (!canvas) {
      if (screen.picture) screen.picture.visible = false;
      return this.draw();
    }
    if (!screen.picture) {
      const { box, side, turn } = screen;
      const size = box.getSize(new THREE.Vector3());
      const [across, down] = Math.round(turn / 90) % 2 ? [size.z, size.x] : [size.x, size.z];
      const width = 0.94 * Math.min(across, (down * canvas.width) / canvas.height);
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      screen.picture = new THREE.Mesh(new THREE.PlaneGeometry(width, (width * canvas.height) / canvas.width), new THREE.MeshBasicMaterial({ map, toneMapped: false }));
      screen.picture.rotation.set((-side * Math.PI) / 2, 0, (side * turn * Math.PI) / 180, 'YXZ');
      box.getCenter(screen.picture.position).y = side > 0 ? box.max.y + 0.00005 : box.min.y - 0.00005;
      this.#own.push(screen.picture);
      this.scene.add(screen.picture);
    }
    screen.picture.visible = !this.#heat;
    screen.picture.material.map.needsUpdate = true;
    this.draw();
  }

  /** Show a button of the board pressed down, or up again */
  setPressed(name, pressed) {
    const button = this.#plungers.get(name);
    if (!button || button.pressed === pressed) return;
    button.pressed = pressed;
    button.plunger.position.copy(pressed ? button.down : button.up);
    button.material.emissive.set(pressed ? '#4da3ff' : '#000000');
    this.draw();
  }

  /**
   * Show parts by temperature instead of as they look. colours: { 'K1': '#rrggbb' } by reference; every other
   * part is grey. null goes back to normal.
   */
  setHeat(colours) {
    if (!this.model || JSON.stringify(colours) === JSON.stringify(this.#heat)) return;
    for (const [mesh, material] of this.#plain) mesh.material = material;
    this.#plain.clear();
    for (const material of this.#painted) material.dispose();
    this.#painted = [];
    this.#heat = colours;
    if (colours) {
      const paint = (color, emissive) => {
        // mostly its own light, so that the colour can be compared with the scale; a little shade keeps the shape
        const material = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(emissive === '#000000' ? 1 : 0.22), emissive, emissiveIntensity: 0.8, roughness: 0.9, toneMapped: false });
        this.#painted.push(material);
        return material;
      };
      const grey = paint('#59616b', '#000000');
      const own = Object.entries(colours).map(([ref, colour]) => [`${ref} `, paint(colour, colour)]);
      for (const mesh of this.#meshes()) {
        this.#plain.set(mesh, mesh.material);
        mesh.material = own.find(([start]) => mesh.userData.name.startsWith(start))?.[1] ?? grey;
      }
    }
    for (const { picture } of this.#screens.values()) if (picture) picture.visible = !colours;
    for (const [key, { level }] of this.#leds) this.setLed(key, level);
    this.draw();
  }

  /** Show the copper of a board from a KiCad file coloured by its current, see kicad-model.js; without lines as it looks */
  showCopper(lines, full) {
    this.model?.userData.showCopper?.(lines, full);
    this.draw();
  }

  /** Show the board of a KiCad file by its temperature, see drawHeat() in kicad-draw.js. null goes back to normal */
  showBoardHeat(map, full, arrows) {
    this.model?.userData.showHeat?.(map, full);
    this.showFlow(arrows?.list ?? null, arrows?.full, [0, 0]);
    for (const { glow, light, level } of this.#leds.values()) glow.visible = light.visible = !map && level > 0;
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

  buttonOnScreen(name) {
    return this.project((this.#plungers.get(name)?.at ?? new THREE.Vector3()).toArray());
  }

  /** Name of the part under a point of the canvas, or null */
  partAt(x, y) {
    if (!this.model) return null;
    this.#pointer.set((x / this.canvas.clientWidth) * 2 - 1, 1 - (y / this.canvas.clientHeight) * 2);
    this.#ray.setFromCamera(this.#pointer, this.camera);
    const [hit] = this.#ray.intersectObject(this.model, true);
    return hit ? partName(hit.object.userData.name) : null;
  }

  /** What is under a point of the canvas: { at: [x, y] in mm from the middle of the board as seen from the front, height: in mm above its back, side, ref: of a part }, or null */
  pointAt(x, y) {
    if (!this.model) return null;
    this.#pointer.set((x / this.canvas.clientWidth) * 2 - 1, 1 - (y / this.canvas.clientHeight) * 2);
    this.#ray.setFromCamera(this.#pointer, this.camera);
    const hit = this.#ray.intersectObject(this.model, true).find(({ object }) => object.visible); // the copper view hides the parts
    if (!hit) return null;
    const name = hit.object.userData.name;
    return {
      at: [hit.point.x * 1000, hit.point.z * 1000],
      height: hit.point.y * 1000,
      side: hit.point.y * 1000 > this.board.model.board_mm[2] / 2 ? 'front' : 'back',
      ...(name.startsWith('Board, ') ? {} : { ref: partName(name).split(' ')[0] }),
    };
  }

  /** Put the red or black probe on the board, or take it away with null. place: { at: [x, y] in mm from the middle, side, height: without it, on the board } */
  setNeedle(colour, place) {
    let needle = this.#needles.get(colour);
    if (!place) {
      if (needle) needle.visible = false;
      return this.draw();
    }
    if (!needle) {
      const tip = NEEDLE * 0.35;
      const parts = [
        [new THREE.ConeGeometry(0.00035, tip, 16).rotateX(Math.PI).translate(0, tip / 2, 0), new THREE.MeshStandardMaterial({ color: '#d9dde2', metalness: 0.9, roughness: 0.25 })],
        [new THREE.CylinderGeometry(0.0011, 0.0007, NEEDLE - tip, 20).translate(0, tip + (NEEDLE - tip) / 2, 0), new THREE.MeshStandardMaterial({ color: colour === 'red' ? '#d62f2f' : '#17181a', roughness: 0.55 })],
      ].map(([geometry, material]) => new THREE.Mesh(geometry, material));
      this.#own.push(...parts); // so that #clear() gives their memory back
      needle = new THREE.Group().add(...parts);
      this.#needles.set(colour, needle);
      this.model.parent.add(needle);
    }
    const up = place.side === 'front';
    needle.visible = true;
    needle.position.set(place.at[0] / 1000, (place.height ?? (up ? this.board.model.board_mm[2] : 0)) / 1000, place.at[1] / 1000);
    needle.rotation.set(up ? 0.35 : Math.PI - 0.35, 0, colour === 'red' ? -0.45 : 0.45);
    this.draw();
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
