// Arrows on both sides of the board that run along the copper, all in one draw call. On a track they march one behind
// the other; on an area they stand in an even grid, and each drifts a little way with the current and starts again.
import * as THREE from 'three';
import { arrowPlaces, piecesOf } from './arrow-places.js';

const MOST = 2400;
const GAPS = 32; // arrows along the longer side of the board
const SECONDS = 0.9; // to the next arrow's place, for the strongest current
const SLOWEST = 0.15; // of that speed, so that a small current still shows its way
const ABOVE = 0.00008; // m over the board
const M = 0.001;

export class FlowArrows {
  #pieces = null;
  #shift = 0;

  constructor() {
    // a slim arrow head with a tail, 1 long and 1 wide, that points along x
    const shape = new THREE.Shape([[0.5, 0], [-0.06, 0.5], [0.04, 0.12], [-0.5, 0.08], [-0.5, -0.08], [0.04, -0.12], [-0.06, -0.5]].map(([x, y]) => new THREE.Vector2(x, y)));
    const material = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, toneMapped: false, transparent: true, opacity: 0.88 });
    this.mesh = new THREE.InstancedMesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), material, MOST);
    this.mesh.frustumCulled = false; // it is as large as the board, and its own box is that of one arrow
    this.mesh.visible = false;
  }

  /**
   * arrows: see flow.js; null hides them. full: the density of the strongest, or { full, colour } with colour({ density, at })
   * -> [red, green, blue], each 0 to 255. Without it they are white
   */
  show(arrows, full, middle, size) {
    this.mesh.visible = Boolean(arrows);
    this.#pieces = null;
    if (!arrows) return;
    const { full: most, colour: colourOf = () => [255, 255, 255] } = typeof full === 'number' ? { full } : full;
    const gap = Math.max(1, Math.max(size[0], size[1]) / GAPS);
    this.#pieces = piecesOf(arrows, most, gap, MOST);
    this.place = { middle, thickness: size[2], gap };
    const colour = new THREE.Color();
    // each piece has its own number of arrows, which stays while they move
    let count = 0;
    for (const piece of this.#pieces) {
      colour.setRGB(...colourOf(piece).map((v) => v / 255), THREE.SRGBColorSpace);
      for (let i = 0; i < piece.count && count < MOST; i++) this.mesh.setColorAt(count++, colour);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.move(0);
  }

  /** The strongest current moves at full speed, a weaker one slower */
  move(seconds) {
    if (!this.#pieces) return;
    this.#shift += seconds / SECONDS;
    const { middle: [mx, my], thickness, gap } = this.place;
    const [turn, at, size, matrix, up] = [new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Matrix4(), new THREE.Vector3(0, 1, 0)];
    let count = 0;
    for (const { back, at: [x, y], turn: angle, size: s } of arrowPlaces(this.#pieces, gap, this.#shift, SLOWEST)) {
      if (count === MOST) break;
      at.set((x - mx) * M, back ? -ABOVE : thickness * M + ABOVE, (y - my) * M);
      this.mesh.setMatrixAt(count++, matrix.compose(at, turn.setFromAxisAngle(up, -angle), size.set(s * M, 1, s * 0.56 * M)));
    }
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
