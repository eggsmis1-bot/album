// Tamaño de la foto medido en «lados de QR»: así cae sobre el papel con los centímetros elegidos en el panel.
export const DEFAULT_SIZE = { qr: 4, photo: 12 };
export function photoSize({ w, h }, size = DEFAULT_SIZE) {
  const k = size.photo / size.qr / Math.max(w, h);
  return { w: w * k, h: h * k };
}
