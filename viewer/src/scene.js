// Draws one board. Knows nothing about firmware: it is told which LEDs are lit.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { partName, pinPosition } from './board.js';
import { FlowArrows } from './flow-arrows.js';
import { studio, truer } from './materials.js';

const LIGHT = 0.00006; // of a bright LED on the parts around it
const FRAME_MS = 32; // between two pictures of moving arrows
const NEEDLE = 0.011; // m, the length of a probe
const HOME = [0.42, 1.15, 0.95]; // where the camera stands at first, seen from the board
const VIEWS = { top: [0, 1, 1e-4], bottom: [0, -1, -1e-4], 'three-quarter': HOME }; // from below as if the board was turned over like a page
const ROOM = 1.06; // of the picture around the board

export class BoardScene {
  #leds = new Map();
  #plungers = new Map(); // of the buttons, by the name of the part
  #screens = new Map(); // the pictures on the displays, by the name of the device
  #covered = false; // the board has the colours of a result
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
  #size = new THREE.Box3();
  #corners = []; // of the boxes around all meshes, for fit()
  #fitted = true; // nobody has moved the camera since fit()
  #marked = null; // the part that select() shows
  #watchers = new Set();
  #shade = new THREE.Color();

  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.toneMapping = THREE.NeutralToneMapping; // keeps the CAD colours true
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false; // only when something moved
    canvas.style.background = 'linear-gradient(var(--view-top, #23282f), var(--view-bottom, #14171b))'; // follows the theme by itself
    this.scene = new THREE.Scene();
    this.scene.environment = studio(this.renderer);
    this.scene.environmentIntensity = 0.8;
    this.sun = new THREE.DirectionalLight(0xffffff, 1.5); // one soft lamp that throws shadows
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.radius = 5;
    this.scene.add(this.sun, this.sun.target);
    const under = new THREE.DirectionalLight(0xffffff, 1.1); // for the other side
    under.position.set(0.04, -0.09, -0.03);
    this.scene.add(under);

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.001, 2);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.zoomToCursor = true;
    this.controls.minDistance = 0.008;
    this.controls.maxDistance = 0.2;
    this.controls.addEventListener('start', () => { this.#fitted = false; });
    this.controls.addEventListener('change', () => this.draw());
    new ResizeObserver(() => this.#resize()).observe(canvas);
    // a phone may take the graphics card away in the background: the board draws its faces again
    canvas.addEventListener('webglcontextrestored', () => { this.model?.userData.restore?.(); this.#shadowsMoved(); this.draw(); });
  }

  /**
   * Show this board in place of the one before. from: the address of a .glb file, or a function that makes the model.
   * -> false if another was asked for before it had loaded
   */
  async load(board, from) {
    const turn = (this.#turn += 1);
    const model = typeof from === 'function' ? await from({ detail: this.detail }) : (await new GLTFLoader().loadAsync(from)).scene;
    if (turn !== this.#turn) return false; // another board was chosen meanwhile
    this.#clear();
    this.board = board;
    this.model = model;
    this.scene.add(model);
    model.updateMatrixWorld(true);
    const meshes = this.#meshes();
    if (typeof from !== 'function') for (const mesh of meshes) { mesh.castShadow = mesh.receiveShadow = true; truer(mesh.material); }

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

    this.#size.setFromObject(model);
    this.#corners = meshes.map((mesh) => new THREE.Box3().setFromObject(mesh)).flatMap(({ min, max }) => Array.from({ length: 8 }, (_, i) => new THREE.Vector3(i & 1 ? min.x : max.x, i & 2 ? min.y : max.y, i & 4 ? min.z : max.z)));
    const size = this.#size.getSize(new THREE.Vector3());
    const middle = this.#size.getCenter(new THREE.Vector3());
    this.controls.maxDistance = Math.max(0.2, size.length() * 5);
    this.camera.far = this.controls.maxDistance * 2;

    const reach = size.length() / 2;
    this.sun.position.set(-0.45, 1, 0.35).normalize().multiplyScalar(reach * 3).add(middle);
    this.sun.target.position.copy(middle);
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: reach, far: reach * 5 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.normalBias = reach / 1200;
    this.#shadowsMoved();
    const [w, h] = board.model.board_mm.map((v) => v / 1000);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.7, h * 1.7).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: floorTexture(), color: '#000000', transparent: true, depthWrite: false, toneMapped: false }));
    floor.position.set(size.x * 0.015, Math.min(this.#size.min.y, 0) - 0.002, size.z * 0.025);
    floor.renderOrder = -1;
    this.#own.push(floor);
    this.scene.add(floor);

    this.#resize();
    this.view('three-quarter');
    this.home = this.camera.position.clone();
    return true;
  }

  /** Parts moved, came or went: work their shadows out again */
  #shadowsMoved() {
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Take the board away, and give its memory on the graphics card back */
  #clear() {
    if (!this.model) return;
    this.select(null);
    this.setHeat(null);
    this.#covered = false;
    this.#flow?.show(null);
    this.model.userData.dispose?.();
    for (const mesh of this.#meshes()) {
      mesh.geometry.dispose();
      for (const material of [mesh.material].flat()) {
        material.map?.dispose();
        material.dispose();
      }
      mesh.dispose?.();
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
    material.color.copy(base).lerp(this.#shade.copy(color).multiplyScalar(0.45), level); // most of a lit lens is its own light, or it looks pale
    material.emissive.copy(level ? color : new THREE.Color(0));
    material.emissiveIntensity = 1.25 * level;
    glow.material.opacity = level;
    light.intensity = LIGHT * level;
    glow.visible = light.visible = level > 0 && !this.#heat && !this.#covered; // light would change the colours of a result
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
    this.#shadowsMoved();
    this.draw();
  }

  /**
   * Show parts by temperature instead of as they look. colours: { 'K1': '#rrggbb' } by reference; every other
   * part is grey. null goes back to normal.
   */
  setHeat(colours) {
    if (!this.model || JSON.stringify(colours) === JSON.stringify(this.#heat)) return;
    for (const [mesh, material] of this.#plain) {
      mesh.material = material;
      if (mesh.userData.sheet) mesh.visible = true;
    }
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
        if (mesh.userData.sheet) { mesh.visible = false; continue; } // letters are a sheet with holes: paint would fill it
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
    this.#cover(lines);
    this.#shadowsMoved();
    this.draw();
  }

  /** Show the board of a KiCad file by its temperature, see drawHeat() in kicad-draw.js. null goes back to normal */
  showBoardHeat(map, full, arrows) {
    this.model?.userData.showHeat?.(map, full);
    this.showFlow(arrows?.list ?? null, arrows?.full, [0, 0]);
    this.#cover(map);
    this.draw();
  }

  /** While the board has the colours of a result, no LED lights it up */
  #cover(result) {
    this.#covered = Boolean(result);
    for (const [key, { level }] of this.#leds) this.setLed(key, level);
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
    // full size beside a board of 50 mm, smaller on small boards, which the view shows larger
    needle.scale.setScalar(Math.min(1, Math.max(0.35, Math.max(...this.board.model.board_mm.slice(0, 2)) / 50)));
    needle.position.set(place.at[0] / 1000, (place.height ?? (up ? this.board.model.board_mm[2] : 0)) / 1000, place.at[1] / 1000);
    needle.rotation.set(up ? 0.35 : Math.PI - 0.35, 0, colour === 'red' ? -0.45 : 0.45);
    this.draw();
  }

  /** 'full', or 'light' for slow devices */
  setDetail(detail) {
    if (this.detail === detail) return;
    this.detail = detail;
    this.sun.castShadow = detail !== 'light';
    this.#shadowsMoved();
    this.#resize();
  }

  /** Look at the other side, from the same distance, as if the board was turned over like a page */
  turnOver() {
    const from = this.camera.position.clone().sub(this.controls.target);
    this.camera.position.copy(this.controls.target).add(from.set(from.x, -from.y, -from.z));
    this.#lookAgain();
    this.draw();
  }

  resetView() {
    this.view('three-quarter');
  }

  /** which: 'top', 'bottom' or 'three-quarter', with the whole board in the picture */
  view(which) {
    if (!VIEWS[which]) throw new Error(`There is no view "${which}". Known are ${Object.keys(VIEWS).join(', ')}.`);
    this.#fitFrom(new THREE.Vector3(...VIEWS[which]).normalize());
  }

  /** Move closer or further away until the whole board fills the picture, from the same direction */
  fit() {
    this.#fitFrom(this.camera.position.clone().sub(this.controls.target).normalize());
  }

  #fitFrom(way) {
    const middle = this.#size.getCenter(new THREE.Vector3());
    const side = new THREE.Vector3().crossVectors(this.camera.up, way).normalize();
    const up = new THREE.Vector3().crossVectors(way, side);
    const high = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / ROOM;
    // seen from there, how far each corner is to the side and up, for each metre that it is away; then move the middle to match
    const wide = high * this.camera.aspect;
    const reach = (list, k, sign) => Math.max(...list.map((p) => sign * p[k] / [wide, high][k] + p[2]));
    const corners = this.#corners.map((corner) => { const p = corner.clone().sub(middle); return [p.dot(side), p.dot(up), p.dot(way)]; });
    const [right, left, above, below] = [reach(corners, 0, 1), reach(corners, 0, -1), reach(corners, 1, 1), reach(corners, 1, -1)];
    const far = Math.max((right + left) / 2, (above + below) / 2);
    const target = middle.addScaledVector(side, ((right - left) / 2) * wide).addScaledVector(up, ((above - below) / 2) * high);
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(way, far);
    this.#lookAgain();
    this.#fitted = true;
    this.draw();
  }

  /**
   * How the board lies in the picture, for a small cross of axes: [{ name: 'x', to: [right, down], near }], where `to` is up to 1 long
   * and near is above 0 for an axis that points to the viewer. x is to the right on the board, y away from its lower edge, z up from it
   */
  axes() {
    const turn = new THREE.Matrix3().setFromMatrix4(this.camera.matrixWorldInverse);
    return [['x', 1, 0, 0], ['y', 0, 0, -1], ['z', 0, 1, 0]].map(([name, ...way]) => {
      const { x, y, z } = new THREE.Vector3(...way).applyMatrix3(turn);
      return { name, to: [x, -y], near: z };
    });
  }

  /** A length for a scale: the largest of 1, 2, 5, 10, 20 ... mm that is at most `most` pixels long at the middle of the view -> { mm, pixels } */
  scale(most = 120) {
    const metres = 2 * this.camera.position.distanceTo(this.controls.target) * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const perPixel = (metres * 1000) / (this.canvas.clientHeight || 1);
    const ten = 10 ** Math.floor(Math.log10(perPixel * most));
    const mm = Number((ten * ([5, 2].find((k) => k * ten <= perPixel * most) ?? 1)).toPrecision(1));
    return { mm, pixels: mm / perPixel };
  }

  /** Calls back after every picture, for things that lie over the board. -> a function that ends it */
  watch(listener) {
    this.#watchers.add(listener);
    return () => this.#watchers.delete(listener);
  }

  /** Show which part is selected, by its reference, or none with null. -> is there such a part? */
  select(ref) {
    for (const mesh of this.#marked?.meshes ?? []) {
      this.scene.remove(mesh);
      if (mesh.userData.frame) mesh.geometry.dispose();
    }
    for (const material of this.#marked?.materials ?? []) material.dispose();
    this.#marked = null;
    this.draw();
    if (!ref || !this.model) return !ref;
    const own = this.#meshes().filter((m) => !m.isInstancedMesh && !m.userData.sheet && [m.userData.ref ?? partName(m.userData.name).split(' ')[0], partName(m.userData.name)].includes(ref)); // some parts of a CAD model have only a name
    if (!own.length) return false;
    this.canvas.style.color = 'var(--accent-text, #6aa9ff)'; // so that the browser works out the colour of the theme
    const { color } = getComputedStyle(this.canvas);
    const tint = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, toneMapped: false });
    const line = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false });
    const meshes = own.map((mesh) => {
      const copy = new THREE.Mesh(mesh.geometry, tint);
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(mesh.matrixWorld);
      return copy;
    });
    // and a frame around it on the board, which also shows while the parts are hidden
    const box = own.reduce((all, mesh) => all.union(new THREE.Box3().setFromObject(mesh)), new THREE.Box3());
    const [thick, back] = [this.board.model.board_mm[2] / 1000, box.max.y + box.min.y < this.board.model.board_mm[2] / 1000];
    const wide = Math.max(this.#size.getSize(new THREE.Vector3()).length() / 400, 0.00012);
    const outer = (by) => [[box.min.x - by, box.min.z - by], [box.max.x + by, box.min.z - by], [box.max.x + by, box.max.z + by], [box.min.x - by, box.max.z + by]].map(([x, z]) => new THREE.Vector2(x, -z));
    const ring = new THREE.Shape(outer(wide * 2.2));
    ring.holes.push(new THREE.Path(outer(wide * 1.2)));
    const frame = new THREE.Mesh(new THREE.ShapeGeometry(ring).rotateX(-Math.PI / 2), line);
    frame.position.y = back ? -0.00006 : thick + 0.00006;
    frame.userData.frame = true;
    meshes.push(frame);
    this.#marked = { ref, meshes, materials: [tint, line] };
    this.scene.add(...meshes);
    return true;
  }

  /** The reference of the part that select() shows, or null */
  get selected() {
    return this.#marked?.ref ?? null;
  }

  /** Draw once, soon. Nothing runs while nothing changes. */
  draw() {
    if (this.#queued) return;
    this.#queued = true;
    requestAnimationFrame(() => {
      this.#queued = false;
      this.renderer.render(this.scene, this.camera);
      this.onDraw?.();
      for (const watcher of this.#watchers) watcher();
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
    if (this.#fitted && this.model) this.fit(); // the board keeps its place in a window of another size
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

let floor;
/** Soft darkness under the board, the same for each: a square whose edges fade out */
function floorTexture() {
  if (floor) return floor;
  const size = 256;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const g = canvas.getContext('2d');
  const image = g.createImageData(size, size);
  const inside = 0.5 / 0.85; // of the way from the middle to the edge, there ends the board
  const fade = (v) => { const t = Math.min(Math.max((v - inside * 0.8) / (1 - inside * 0.8), 0), 1); return 1 - t * t * (3 - 2 * t); };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) image.data[(y * size + x) * 4 + 3] = 72 * fade(Math.abs(x / size - 0.5) * 2) * fade(Math.abs(y / size - 0.5) * 2);
  g.putImageData(image, 0, 0);
  floor = new THREE.CanvasTexture(canvas);
  return floor;
}
