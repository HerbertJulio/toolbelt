"use strict";
// FullShot PDF writer, no library. It writes a minimal PDF 1.4 file where every page is A4 and shows one
// horizontal slice of the screenshot, scaled to the page width (a long page becomes several A4 pages).
// Each slice is a JPEG made by the canvas, embedded as it is: the PDF filter /DCTDecode is JPEG.
globalThis.FullShotPdf = (() => {
  const A4 = [595.28, 841.89]; // width and height in points (1/72 inch)

  // parts: [{blob}] PNG images, top to bottom. Returns a Blob of type application/pdf.
  async function make(parts, onPage = () => {}) {
    const slices = [];
    for (const part of parts) {
      const bitmap = await createImageBitmap(part.blob);
      const rows = Math.floor(bitmap.width * A4[1] / A4[0]); // image rows that fill one page
      for (let y = 0; y < bitmap.height; y += rows) {
        const h = Math.min(rows, bitmap.height - y), c = new OffscreenCanvas(bitmap.width, h), g = c.getContext("2d");
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, h); // JPEG has no transparency
        g.drawImage(bitmap, 0, y, bitmap.width, h, 0, 0, bitmap.width, h);
        const jpeg = new Uint8Array(await (await c.convertToBlob({type:"image/jpeg", quality:0.9})).arrayBuffer());
        slices.push({jpeg, width:bitmap.width, height:h});
        onPage(slices.length);
      }
      bitmap.close();
    }
    return file(slices);
  }

  // slices: [{jpeg: Uint8Array, width, height}] -> PDF Blob. Objects: 1 catalog, 2 page tree, then for each
  // page three objects: the page, its image and the drawing instructions that place the image.
  function file(slices) {
    const encoder = new TextEncoder(), chunks = [], offsets = [];
    let size = 0;
    const put = data => { const bytes = typeof data === "string" ? encoder.encode(data) : data; chunks.push(bytes); size += bytes.length; };
    const obj = (n, dict, stream) => {
      offsets[n] = size; // byte position, for the cross-reference table
      put(`${n} 0 obj\n${dict}\n`);
      if (stream) { put("stream\n"); put(stream); put("\nendstream\n"); }
      put("endobj\n");
    };
    const [W, H] = A4, f = v => v.toFixed(2);
    put("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"); // the second line marks the file as binary
    obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    obj(2, `<< /Type /Pages /Count ${slices.length} /Kids [${slices.map((_, i) => `${3 + 3 * i} 0 R`).join(" ")}] >>`);
    slices.forEach((s, i) => {
      const page = 3 + 3 * i, image = page + 1, content = page + 2;
      const h = s.height * W / s.width; // drawn height in points; the slice sits at the top of the page
      const draw = encoder.encode(`q ${f(W)} 0 0 ${f(h)} 0 ${f(H - h)} cm /Im Do Q`);
      obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources << /XObject << /Im ${image} 0 R >> >> /Contents ${content} 0 R >>`);
      obj(image, `<< /Type /XObject /Subtype /Image /Width ${s.width} /Height ${s.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${s.jpeg.length} >>`, s.jpeg);
      obj(content, `<< /Length ${draw.length} >>`, draw);
    });
    const xref = size, count = 3 + 3 * slices.length;
    put(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let n = 1; n < count; n++) put(String(offsets[n]).padStart(10, "0") + " 00000 n \n"); // 20 bytes each
    put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(chunks, {type:"application/pdf"});
  }

  return Object.freeze({make, file});
})();
