import vm from 'node:vm';
import { readFileSync } from 'node:fs';

/**
 * Runs the real save-as-image script against a stub canvas and reports what it
 * drew. No browser: the script only needs getElementById, createElement,
 * Image and a 2D context, all of which are small enough to fake honestly.
 *
 * Executing the draw is the point. Checking the script's source text for a
 * field name passes just as happily on code that can never run.
 */
export function runSaveScript(html, { logoSize = { width: 300, height: 80 } } = {}) {
  const payload = html.match(/id="receiptData">([\s\S]*?)<\/script>/)[1]
    .replace(/\\u003c/g, '<');

  const drawn = [];   // every string painted
  const images = [];  // every image painted: source and the box it filled
  const handlers = {};

  const ctx = {
    font: '', fillStyle: '', strokeStyle: '', textAlign: 'left', textBaseline: '',
    lineWidth: 1,
    fillText: (s) => drawn.push(String(s)),
    // Width proportional to length is enough to exercise the wrapping.
    measureText: (s) => ({ width: String(s).length * 6 }),
    drawImage: (img, x, y, w, h) => images.push({
      src: img && img.src ? String(img.src) : 'image',
      w: Math.round(w), h: Math.round(h),
    }),
    scale() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() {}, setLineDash() {}, roundRect() {}, fill() {},
  };
  const canvas = {
    width: 0, height: 0,
    getContext: () => ctx,
    toBlob: (cb) => cb(null),
    toDataURL: () => 'data:,',
  };

  // The barcode is read off the page, so the stub serves the one the server
  // rendered into this very html.
  const barcodeSvg = (html.match(/<div class="barcode"[\s\S]*?(<svg[\s\S]*?<\/svg>)/) || [])[1];
  const el = (id) => ({
    id,
    textContent: id === 'receiptData' ? payload : '',
    classList: { add() {}, remove() {} },
    addEventListener: (_e, fn) => { handlers[id] = fn; },
  });

  const sandbox = {
    XMLSerializer: class { serializeToString(n) { return n.outerHTML; } },
    document: {
      getElementById: el,
      querySelector: (sel) => (sel === '.barcode svg' && barcodeSvg
        ? { cloneNode: () => ({ setAttribute() {}, outerHTML: barcodeSvg }) }
        : null),
      createElement: (t) => (t === 'canvas' ? canvas : { style: {}, click() {}, remove() {} }),
      body: { appendChild() {}, removeChild() {} },
    },
    Image: class {
      set src(v) { this._src = v; setTimeout(() => this.onload && this.onload(), 0); }
      get src() { return this._src; }
      get width() { return logoSize.width; }
      get height() { return logoSize.height; }
    },
    navigator: {}, window: {}, URL: { createObjectURL: () => '', revokeObjectURL() {} },
    File: class {}, Blob: class {},
    Intl, Promise, setTimeout, clearTimeout, JSON, Math, Number, String, Object, Array, Date,
    RegExp, console,
  };
  sandbox.self = sandbox;

  const src = readFileSync(new URL('../../src/receipt-client.js', import.meta.url), 'utf8');
  vm.runInNewContext(src, vm.createContext(sandbox));

  return new Promise((resolve) => {
    handlers.saveBtn();                       // the click the customer makes
    setTimeout(() => resolve({ drawn, images }), 50);
  });
}
