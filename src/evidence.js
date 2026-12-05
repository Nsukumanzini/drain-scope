export function captureEvidence(canvas) {
  if (!canvas?.width || !canvas.height) return null;
  const picture = document.createElement('canvas');
  const scale = Math.min(1, 544 / canvas.width, 360 / canvas.height);
  picture.width = Math.round(canvas.width * scale);
  picture.height = Math.round(canvas.height * scale);
  picture.getContext('2d').drawImage(canvas, 0, 0, picture.width, picture.height);
  return picture.toDataURL('image/jpeg', .76);
}
