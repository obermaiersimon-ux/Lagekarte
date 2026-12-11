// QR-Codes zeigen und mit der Kamera lesen – für Einrichtung und Einladungen ohne Abtippen.
// qrcode-generator (MIT, K. Arase) erzeugt, jsQR (Apache-2.0) liest; beides lokal in vendor/qr.
import qrcode from '../vendor/qr/qrcode.mjs';
import { sheet, toast } from './util.js';

export function qrSVG(text) {
  const q = qrcode(0, 'M'); q.addData(text, 'Byte'); q.make();
  return q.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
}
export function showQR(title, text, hint = '', buttons) {
  return sheet({ title, body: `<div class="qr-box">${qrSVG(text)}</div>${hint ? `<div class="hint">${hint}</div>` : ''}`, buttons });
}

let libP = null;
const lib = () => libP ||= new Promise((res, rej) => {
  if (window.jsQR) return res(window.jsQR);
  const s = document.createElement('script'); s.src = 'vendor/qr/jsQR.js';
  s.onload = () => res(window.jsQR); s.onerror = e => { libP = null; rej(e); }; document.head.append(s);
});

// Kamera öffnen und warten, bis ein QR-Code erkannt ist (match: optionaler Filter)
export function scanQR(title = 'QR-Code scannen', match = () => true) {
  return new Promise(async resolve => {
    let stream = null, done = false, raf = 0;
    const sh = sheet({ title, body: `<div class="qr-scan"><video playsinline muted autoplay></video><div class="qr-frame"></div></div><div class="hint">Den QR-Code vom anderen Gerät in den Rahmen halten.</div>`,
      buttons: [{ label: 'Abbrechen', onClick: () => finish(null) }] });
    const finish = v => { if (done) return; done = true; cancelAnimationFrame(raf); stream?.getTracks().forEach(t => t.stop()); sh.close(); resolve(v); };
    sh.onClose = () => finish(null);
    try {
      const [jsQR, s] = await Promise.all([lib(), navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false })]);
      stream = s;
      if (done) return finish(null);
      const v = sh.el.querySelector('video'); v.srcObject = s; await v.play().catch(() => {});
      const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true });
      const tick = () => {
        if (done) return;
        if (v.readyState >= 2 && v.videoWidth) {
          const k = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
          c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const r = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' });
          if (r?.data) { if (match(r.data)) return finish(r.data); toast('Das ist nicht der passende QR-Code', 2500); }
        }
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch (err) {
      toast(err?.name === 'NotAllowedError' ? 'Kamerazugriff nicht erlaubt – bitte in den Einstellungen erlauben' : 'Kamera nicht verfügbar', 5000);
      finish(null);
    }
  });
}
