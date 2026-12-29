// Arrows on both sides of the board that run along the copper, all in one draw call.
import * as THREE from 'three';
import { along } from './flow.js';

const MOST = 1500;
const GAPS = 45; // arrows along the longer side of the board
const SECONDS = 0.5; // to the next arrow's place, for the strongest current
const SLOWEST = 0.12; // of that speed, so that a small current still shows its way
const ABOVE = 0.00008; // m over the board
const M = 0.001;

export class FlowArrows {
  #arrows = null;
  #shift = [];

  constructor() {
    // a flat arrow head of 1 by 1, that points along x
    const shape = new THREE.Shape([[0.5, 0], [-0.5, 0.5], [-0.2, 0], [-0.5, -0.5]].map(([x, y]) => new THREE.Vector2(x, y)));
    const material = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, toneMapped: false });
    this.mesh = new THREE.InstancedMesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), material, MOST);
    this.mesh.frustumCulled = false; // it is as large as the board, and its own box is that of one arrow
    this.mesh.visible = false;
  }

  /** arrows: see flow.js; null hides them. Strong currents get their own, faster group */
  show(arrows, full, middle, size) {
    this.mesh.visible = Boolean(arrows);
    this.#arrows = null;
    if (!arrows) return;
    const groups = [1, 0.5, 0.25, 0].map(() => []);
    for (let i = 0; i < arrows.length; i += 7) groups[[0.5, 0.25, 0.125, 0].findIndex((least) => arrows[i + 6] >= least * full)].push(...arrows.slice(i, i + 7));
    this.#arrows = groups;
    this.place = { middle, thickness: size[2], gap: Math.max(1, Math.max(size[0], size[1]) / GAPS) };
    this.move(0);
  }

  /** The groups move at the full speed, half of it, a quarter, and the slowest */
  move(seconds) {
    if (!this.#arrows) return;
    const { middle: [mx, my], thickness, gap } = this.place;
    const [turn, at, size, matrix, up] = [new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Matrix4(), new THREE.Vector3(0, 1, 0)];
    let count = 0;
    this.#arrows.forEach((arrows, i) => {
      this.#shift[i] = ((this.#shift[i] ?? 0) + (seconds / SECONDS) * [1, 0.5, 0.25, SLOWEST][i]) % 1;
      for (const { back, at: [x, y], turn: angle, width } of along(arrows, gap, MOST - count, this.#shift[i])) {
        const wide = Math.min(Math.max(width * 0.8, gap * 0.3), gap * 0.6) * M;
        at.set((x - mx) * M, back ? -ABOVE : thickness * M + ABOVE, (y - my) * M);
        this.mesh.setMatrixAt(count++, matrix.compose(at, turn.setFromAxisAngle(up, -angle), size.set(wide * 1.2, 1, wide)));
      }
    });
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
