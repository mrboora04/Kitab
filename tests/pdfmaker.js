// Makes small PDFs for the tests: pages that are only pictures (like a scanned book), or pages with text.
//   makePdf(40)                          40 picture-only pages
//   makePdf(40, { text: (n) => '...' })  pages with real text
//   makePdf(40, { labels: { start: 29 } })  printed page numbers: the 29th page is "1" (a /PageLabels entry)
function makePdf(pages, opts) {
  opts = opts || {};
  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  const catalog = add(null), tree = add(null), font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = [];
  for (let n = 1; n <= pages; n++) {
    const t = opts.text && opts.text(n);
    // a grey box stands for the scanned picture of the page
    const body = `0.6 g 60 80 480 650 re f` + (t ? ` 0 g BT /F1 14 Tf 72 700 Td (${t.replace(/[()\\]/g, '')}) Tj ET` : '');
    const content = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objs[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${pages} >>`;
  const labels = opts.labels ? ` /PageLabels << /Nums [0 << /S /r >> ${opts.labels.start - 1} << /S /D >>] >>` : '';
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R${labels} >>`;
  let out = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
module.exports = { makePdf };
