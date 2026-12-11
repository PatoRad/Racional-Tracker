// Extrae el texto de un PDF dentro del navegador. El archivo y la clave no salen del equipo.
import * as pdfjs from './vendor/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

window.CartolaPdf = {
  async leer(file, password) {
    if (!file || file.size > 5 * 1024 * 1024) throw new Error('El archivo supera 5 MB');
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), password, isEvalSupported: false });
    try {
      const doc = await task.promise;
      if (doc.numPages > 30) throw new Error('La cartola tiene demasiadas páginas');
      const pages = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const content = await (await doc.getPage(n)).getTextContent();
        pages.push(content.items.map(i => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width })));
      }
      return pages;
    } finally {
      await task.destroy();
    }
  }
};
