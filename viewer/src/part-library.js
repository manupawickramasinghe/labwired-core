// Loads CAD models of parts, each when a board first needs it. They are KiCad's: see models3d/parts/README.md
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as THREE from 'three';
import supermini from '../../models3d/glb/esp32-c3-supermini.glb?url';
import { models } from '../../models3d/models.json';
import footprints from '../../models3d/parts/index.json';

const files = import.meta.glob('../../models3d/parts/glb/*.glb', { query: '?url&no-inline', import: 'default', eager: true });
const urlOf = (name) => (name === 'ESP32-C3-SuperMini' ? supermini : files[`../../models3d/parts/glb/${name}.glb`]);
const loaded = new Map();

const mini = models.find((m) => m.id === 'esp32-c3-supermini');
/** The pads of every model, for findModels(). Our own CAD board counts as a part too, because people solder it onto theirs */
export const index = { ...footprints, 'ESP32-C3-SuperMini': { pads: mini.pins.map(({ name, at: [x, y] }) => [name, x, y - mini.board_mm[1] / 2, 1.6, 1.6]) } };

const plainNumbers = (geometry) => {
  // small whole numbers from the file -> metres, because pieces of different files and places are joined
  const own = new THREE.BufferGeometry();
  for (const name of ['position', 'normal']) {
    const from = geometry.attributes[name];
    const to = new Float32Array(from.count * 3);
    for (let i = 0; i < from.count; i++) to.set([from.getX(i), from.getY(i), from.getZ(i)], i * 3);
    own.setAttribute(name, new THREE.BufferAttribute(to, 3));
  }
  return own.setIndex(geometry.index ? new THREE.BufferAttribute(new Uint32Array(geometry.index.array), 1) : null);
};

/** What a loaded file is made of, joined to one piece for each role and material: [{ role, finish, colour, geometry }] */
export function surfacesOf(scene) {
  scene.updateMatrixWorld(true);
  const groups = new Map();
  scene.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const name = mesh.userData.name ?? mesh.name;
    const [, finish] = /, ([a-z]+)$/.exec(name) ?? [];
    const role = /^(body|lead|mark|led|plunger), /.exec(name)?.[1] ?? 'body';
    const key = `${role} ${finish} ${mesh.material.color.getHexString()}`;
    if (!groups.has(key)) groups.set(key, { role, finish, colour: mesh.material.color.toArray(), pieces: [] });
    const { pieces } = groups.get(key);
    const plain = plainNumbers(mesh.geometry);
    if (mesh.isInstancedMesh) {
      const place = new THREE.Matrix4();
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, place);
        pieces.push(plain.clone().applyMatrix4(place.premultiply(mesh.matrixWorld)));
      }
    } else pieces.push(plain.applyMatrix4(mesh.matrixWorld));
  });
  return [...groups.values()].map(({ pieces, ...rest }) => ({ ...rest, geometry: mergeGeometries(pieces) }));
}

/** -> [{ role, finish, colour, geometry }] in metres with y up, or null if the model cannot be had: a board must show without it */
export function loadModel(name) {
  if (!loaded.has(name)) {
    const url = urlOf(name);
    loaded.set(name, url ? new GLTFLoader().loadAsync(url).then(({ scene }) => surfacesOf(scene)).catch(() => { loaded.delete(name); return null; }) : Promise.resolve(null));
  }
  return loaded.get(name);
}
