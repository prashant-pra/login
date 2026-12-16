import { detectCorners, perspective, validCorners } from './photo-geometry.js';

function canvas(width, height) {
  const image = document.createElement('canvas');
  image.width = Math.max(1, Math.round(width));
  image.height = Math.max(1, Math.round(height));
  const context = image.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, image.width, image.height);
  return [image, context];
}

export async function decodePhoto(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG, or WebP photo of the front of the cheque.');
  }
  if (file.size > 15 * 1024 * 1024) throw new Error('Choose a photo smaller than 15 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width < 100 || bitmap.height < 80) throw new Error('Choose a clearer photo with a larger image.');
    const scale = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height));
    const [image, context] = canvas(bitmap.width * scale, bitmap.height * scale);
    context.drawImage(bitmap, 0, 0, image.width, image.height);
    return image;
  } finally {
    bitmap.close();
  }
}

export function rotatePhoto(photo) {
  const [output, context] = canvas(photo.height, photo.width);
  context.translate(output.width, 0);
  context.rotate(Math.PI / 2);
  context.drawImage(photo, 0, 0);
  return output;
}

export function findLeaf(photo) {
  const scale = Math.min(1, 350 / Math.max(photo.width, photo.height));
  const [small, context] = canvas(photo.width * scale, photo.height * scale);
  context.drawImage(photo, 0, 0, small.width, small.height);
  return detectCorners(context.getImageData(0, 0, small.width, small.height));
}

export function rectifyPhoto(photo, corners, aspectRatio) {
  if (!validCorners(corners)) throw new Error('Set four corners around the cheque without crossing the guide lines.');
  const input = photo.getContext('2d').getImageData(0, 0, photo.width, photo.height);
  const [output, context] = canvas(1200, 1200 / aspectRatio);
  const pixels = context.createImageData(output.width, output.height);
  const project = perspective(corners);
  for (let y = 0; y < output.height; y++) {
    for (let x = 0; x < output.width; x++) {
      const [u, v] = project(x / (output.width - 1), y / (output.height - 1));
      const sx = Math.max(0, Math.min(photo.width - 1, Math.round(u * (photo.width - 1))));
      const sy = Math.max(0, Math.min(photo.height - 1, Math.round(v * (photo.height - 1))));
      const inputIndex = (sy * photo.width + sx) * 4;
      const outputIndex = (y * output.width + x) * 4;
      pixels.data[outputIndex] = input.data[inputIndex];
      pixels.data[outputIndex + 1] = input.data[inputIndex + 1];
      pixels.data[outputIndex + 2] = input.data[inputIndex + 2];
      pixels.data[outputIndex + 3] = 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  return output;
}
