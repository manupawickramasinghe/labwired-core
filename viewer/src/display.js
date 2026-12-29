// The picture of a one-colour display: its memory as LabWired gives it, and how it looks.

/** Is dot x, y lit? The memory has a byte for every 8 dots down, the highest dot in the lowest bit */
export const isDot = ({ width, bytes }, x, y) => Boolean((bytes[(y >> 3) * width + x] >> (y & 7)) & 1);

const [LIT, DARK] = [[190, 225, 255], [8, 12, 18]]; // white-blue on black, as most of these displays are

/** picture: { width, height, bytes } */
export function drawDisplay(canvas, picture) {
  const { width, height } = picture;
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  const g = canvas.getContext('2d');
  const image = g.createImageData(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) image.data.set([...(isDot(picture, x, y) ? LIT : DARK), 255], (y * width + x) * 4);
  g.putImageData(image, 0, 0);
}
