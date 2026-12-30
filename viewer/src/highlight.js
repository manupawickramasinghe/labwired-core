// Shows on the 3D board what is selected and scene.select() does not know: the copper of a net, a header pin, or a part without a reference.
import { Box3, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, ShapeUtils, Vector2, Vector3 } from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { partOfMesh } from './contents.js';

const ABOVE = 0.00006; // m over the board, so that the copper below does not shine through
const CORNER = 0.28; // of an edge

/** The corners of a box as pairs of points: three short lines at each */
export function cornersOf({ min, max }) {
  const points = [];
  for (const x of ['min', 'max']) for (const y of ['min', 'max']) for (const z of ['min', 'max']) {
    const side = { x, y, z };
    const at = ['x', 'y', 'z'].map((k) => (side[k] === 'min' ? min : max)[k]);
    ['x', 'y', 'z'].forEach((k, i) => {
      const to = [...at];
      to[i] += (side[k] === 'min' ? 1 : -1) * (max[k] - min[k]) * CORNER;
      points.push(...at, ...to);
    });
  }
  return points;
}

/** Triangles of flat pieces, as [x, y] in mm. track: { a, b, width } */
export function trianglesOf({ tracks = [], polygons = [] }) {
  const found = [];
  for (const { a, b, width } of tracks) {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [x, y] = [((b[1] - a[1]) / long) * (width / 2), (-(b[0] - a[0]) / long) * (width / 2)];
    const [p, q, r, s] = [[a[0] + x, a[1] + y], [b[0] + x, b[1] + y], [b[0] - x, b[1] - y], [a[0] - x, a[1] - y]];
    found.push([p, q, r], [p, r, s]);
  }
  for (const polygon of polygons) {
    const points = polygon.map(([x, y]) => new Vector2(x, y));
    found.push(...ShapeUtils.triangulateShape(points, []).map((corners) => corners.map((i) => polygon[i])));
  }
  return found;
}

const colour = () => getComputedStyle(document.documentElement).getPropertyValue('--marked').trim();

export class Highlight {
  #group = new Group();

  /** scene: a BoardScene */
  constructor(scene) {
    this.scene = scene;
    scene.scene.add(this.#group);
  }

  clear() {
    for (const thing of this.#group.children) {
      thing.geometry.dispose();
      thing.material.dispose();
    }
    this.#group.clear();
    this.scene.draw();
  }

  part(id) {
    this.clear();
    const box = new Box3();
    this.scene.model?.traverse((o) => o.isMesh && partOfMesh(o.userData.name ?? o.name)?.id === id && box.expandByObject(o));
    if (!box.isEmpty()) this.#frame(box.expandByScalar(0.0002));
  }

  /** at: the middle of a header pin, see pinPosition() */
  pin(at) {
    this.clear();
    this.#frame(new Box3().setFromCenterAndSize(new Vector3(...at), new Vector3(0.0022, 0.0004, 0.0022)));
  }

  #frame(box) {
    const geometry = new LineSegmentsGeometry().setPositions(cornersOf(box));
    this.#add(new LineSegments2(geometry, new LineMaterial({ color: colour(), linewidth: 2, depthTest: false, toneMapped: false })));
  }

  /** net: from readCopper(). middle: of the board in its file, mm. back: the place of the lowest layer */
  net(net, middle, back) {
    this.clear();
    const thickness = this.scene.board.model.board_mm[2] / 1000;
    for (const [layer, height] of [[0, thickness + ABOVE], [back, -ABOVE]]) {
      const triangles = trianglesOf({
        tracks: net.tracks.filter((t) => t.layer === layer),
        polygons: [...net.pads.filter((p) => p.layers.includes(layer)).flatMap((p) => p.polygons), ...net.fills.filter((f) => f.layer === layer).map((f) => f.polygon)],
      });
      if (!triangles.length) continue;
      const places = triangles.flat().flatMap(([x, y]) => new Vector3((x - middle[0]) / 1000, height, (y - middle[1]) / 1000).toArray());
      const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(places, 3));
      this.#add(new Mesh(geometry, new MeshBasicMaterial({ color: colour(), transparent: true, opacity: 0.8, side: DoubleSide, depthWrite: false, toneMapped: false })));
    }
  }

  #add(thing) {
    thing.renderOrder = 5;
    this.#group.add(thing);
    this.scene.draw();
  }
}
