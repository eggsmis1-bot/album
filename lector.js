// Lee los QR en segundo plano para que el 3D no se entrecorte.
importScripts('vendor/lector-qr.js');
ZXingWASM.prepareZXingModule({ overrides: { locateFile: (f) => new URL('vendor/' + f, location.href).href }, fireImmediately: true })
  .catch(() => postMessage({ failed: true }));
const options = { formats: ['QRCode'], tryHarder: true, tryRotate: true, tryDownscale: true, tryInvert: false, maxNumberOfSymbols: 1 };
onmessage = async ({ data: { buf, w, h } }) => {
  let out = null;
  try {
    const [r] = await ZXingWASM.readBarcodes(new ImageData(new Uint8ClampedArray(buf), w, h), options);
    if (r?.isValid) { const p = r.position; out = { text: r.text, corners: [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft] }; }
  } catch {}
  postMessage(out);
};
