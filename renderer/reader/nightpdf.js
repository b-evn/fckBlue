// A night PDF: the document as it looks tonight, page by page, through the same
// darkener as the screen (photos kept, the rest in the ink on warm dark paper),
// with its text laid invisibly over each page so it can still be searched.
// Made on the device reading it, so a phone does it with the PC off.

import { writePdf } from './pdfwrite.js';

// Sharp enough to zoom into a little, and never more than a phone's canvas allows.
const SCALE = 2;
const MAX_PIXELS = 3.6e6;
const QUALITY = 0.74;

const toBlob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));

export async function nightPdf({ pdfjsLib, doc, darkener, from, to, title, author, onPage = () => {}, stopped = () => false }) {
  const pages = [];
  let bytes = 0;
  for (let n = from; n <= to; n++) {
    if (stopped()) return null;
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(SCALE, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const params = {
      canvasContext: canvas.getContext('2d', { alpha: false }),
      viewport,
      annotationMode: pdfjsLib.AnnotationMode.ENABLE,
      __fckExport: true,
    };
    await page.render(params).promise;
    const out = await darkener.night(canvas, page, params);
    const jpeg = new Uint8Array(await (await toBlob(out)).arrayBuffer());
    const { items } = await page.getTextContent();
    // Into the page's own points, y up, as the PDF has it.
    const text = items.filter((i) => i.str && i.transform).map((i) => {
      const m = pdfjsLib.Util.transform(base.transform, i.transform);
      return { str: i.str, width: i.width, m: [m[0], -m[1], -m[2], m[3], m[4], base.height - m[5]] };
    });
    pages.push({ width: base.width, height: base.height, jpeg, pixels: [out.width, out.height], text });
    bytes += jpeg.length;
    canvas.width = canvas.height = out.width = out.height = 0;
    onPage(n - from + 1, to - from + 1, bytes);
  }
  return writePdf(pages, { title, author });
}
