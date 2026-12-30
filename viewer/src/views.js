// The usual ways to look at a board: from above, from below and three-quarter, always so that all of it can be seen.
import { MathUtils, Vector3 } from 'three';

const FROM = { 'three-quarter': [0.55, 1.25, 0.85], top: [0, 1, 1e-4], bottom: [0, -1, 1e-4] };
const ROOM = 1.12; // a little air around the board

/**
 * How far away the camera has to be to see a whole box from one side.
 * size: [x, y, z] of the box, whose middle is looked at. from: direction of the camera. fov: degrees, up and down. aspect: width / height
 */
export function distanceToSee(size, from, fov, aspect) {
  const towards = new Vector3(...from).normalize();
  const right = new Vector3(0, 1, 0).cross(towards).normalize();
  const up = towards.clone().cross(right);
  const tall = Math.tan(MathUtils.degToRad(fov) / 2);
  let far = 0;
  for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
    const corner = new Vector3(x * size[0], y * size[1], z * size[2]);
    far = Math.max(far, corner.dot(towards) + Math.max(Math.abs(corner.dot(up)) / tall, Math.abs(corner.dot(right)) / (tall * aspect)) * ROOM);
  }
  return far;
}

/** scene: a BoardScene. name: 'three-quarter', 'top', 'bottom', or 'fit' to keep the direction */
export function look(scene, name) {
  if (!scene.board) return;
  const { camera, controls, board: { model: { board_mm: [width, length] } } } = scene;
  const from = FROM[name] ?? camera.position.clone().sub(controls.target).toArray();
  const height = 6; // mm: most parts are not taller
  camera.position.copy(controls.target).add(new Vector3(...from).normalize().multiplyScalar(distanceToSee([width / 1000, height / 1000, length / 1000], from, camera.fov, camera.aspect)));
  controls.update();
  camera.updateMatrixWorld();
  scene.draw();
}

/**
 * How the board lies in the picture: [{ name, to: [right, down], near }], where `to` is up to 1 long and near is above 0 for an axis
 * that points to the viewer. x is to the right on the board, y away from its lower edge, z up from it
 */
export function axesOf({ matrixWorldInverse }) {
  return [['x', 1, 0, 0], ['y', 0, 0, -1], ['z', 0, 1, 0]].map(([name, ...way]) => {
    const { x, y, z } = new Vector3(...way).transformDirection(matrixWorldInverse);
    return { name, to: [x, -y], near: z };
  });
}

/** The largest of 1, 2, 5, 10, 20 ... mm that is at most `most` pixels long. perPixel: mm for each pixel -> { mm, pixels } */
export function scaleFor(perPixel, most) {
  const ten = 10 ** Math.floor(Math.log10(perPixel * most));
  const mm = Number(([5, 2, 1].find((k) => k * ten <= perPixel * most * 1.0001) * ten).toPrecision(1));
  return { mm, pixels: mm / perPixel };
}
