// What surfaces look like, and the light that falls on them. Made in code: nothing is downloaded.
import * as THREE from 'three';

// metallic, roughness and usual colour of each finish. The names are those of models3d/build.py; a CAD file brings its own colours
const FINISHES = {
  ic: [0, 0.62, '#1c1d1f'], black: [0, 0.5, '#26272a'], res: [0, 0.32, '#17181a'], cap: [0, 0.42, '#a08a6c'], ceramic: [0, 0.42, '#e6e1d2'], white: [0, 0.45, '#e9e7e0'],
  tin: [1, 0.3, '#d4d4d2'], solder: [1, 0.35, '#c9cacb'], steel: [1, 0.27, '#c4c6c9'], shield: [1, 0.3, '#c3c5c7'], gold: [1, 0.24, '#e4c480'], brass: [1, 0.32, '#d2a65c'], copper: [1, 0.35, '#c98655'],
  lens: [0, 0.14, '#ece1ba'], mark: [0, 0.75, '#b9b9b4'], pcb: [0, 0.4, '#15171c'], plunger: [0, 0.45, '#2b2d31'], glass: [0, 0.08, '#0c0d11'],
  blue: [0, 0.42, '#1f56b0'], green: [0, 0.45, '#2f8f57'], yellow: [0, 0.45, '#d8a028'], red: [0, 0.35, '#b3261e'], board: [0, 0.7, '#8f8863'],
};
// the CAD files give these in one tone, whatever the part; the ones here are nearer to real parts
const TRUER = { mark: '#a9aaa6', lens: '#ece1ba', shield: '#c3c5c7', gold: '#e4c480', ic: '#1c1d1f' };

const made = new Map();

/** The material for a finish, shared by every part that has it. colour: linear [r, g, b] from a CAD file, or a CSS colour */
export function material(finish, colour) {
  const [metalness, roughness, usual] = FINISHES[finish] ?? FINISHES.black;
  const own = new THREE.Color();
  if (typeof colour === 'string') own.set(colour);
  else if (TRUER[finish] || !colour) own.set(TRUER[finish] ?? usual);
  else own.setRGB(...colour);
  const key = `${finish} ${own.getHexString()}`;
  if (!made.has(key)) made.set(key, Object.assign(new THREE.MeshStandardMaterial({ color: own, metalness, roughness }), { name: finish }));
  return made.get(key);
}

/** The same for the material of a whole board from a CAD file: gold as gold looks, and the bare board as dark as solder mask */
export function truer(own) {
  if (own.name === 'gold') own.color.set(TRUER.gold);
  if (own.name === 'pcb') own.color.multiplyScalar(0.6);
}

/** An even, neutral studio: large soft lamps above and beside, and a floor that throws some light back up. -> texture for scene.environment */
export function studio(renderer) {
  const room = new THREE.Scene();
  const glow = (level) => new THREE.MeshBasicMaterial({ color: new THREE.Color(level, level, level), side: THREE.DoubleSide });
  const add = (geometry, level, [x, y, z], look = [0, 0, 0]) => {
    const mesh = new THREE.Mesh(geometry, glow(level));
    mesh.position.set(x, y, z);
    mesh.lookAt(...look);
    room.add(mesh);
  };
  // the walls are brighter towards the top, as in a tent of white cloth
  const walls = new THREE.SphereGeometry(20, 48, 32);
  const shade = new Float32Array(walls.attributes.position.count * 3);
  for (let i = 0; i < shade.length / 3; i++) {
    const up = walls.attributes.position.getY(i) / 20;
    shade.fill(up > 0 ? 0.62 + 0.25 * up : 0.62 + 0.4 * up, i * 3, i * 3 + 3);
  }
  walls.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  room.add(new THREE.Mesh(walls, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  add(new THREE.PlaneGeometry(13, 9), 4.4, [-3, 12, 5]);
  add(new THREE.PlaneGeometry(4, 12), 4.2, [13, 6, 2]);
  add(new THREE.PlaneGeometry(4, 10), 2.6, [-14, 5, -4]);
  add(new THREE.PlaneGeometry(14, 2.4), 3.6, [0, 6, -14]);
  add(new THREE.PlaneGeometry(12, 8), 1.5, [4, -13, 5]); // for the other side of the board
  add(new THREE.PlaneGeometry(3, 9), 1.8, [-12, -6, 3]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const { texture } = pmrem.fromScene(room, 0.025);
  pmrem.dispose();
  room.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  return texture;
}
