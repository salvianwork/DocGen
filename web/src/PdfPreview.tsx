import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** Draws the PDF itself, because built-in viewers differ between browsers and are missing on phones. */
export function PdfPreview({ file }: { file: Blob }) {
  const [pages, setPages] = useState<PDFPageProxy[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    let loading: { promise: Promise<PDFDocumentProxy>; destroy: () => Promise<void> } | undefined;
    async function open() {
      const data = await file.arrayBuffer();
      if (stopped) return;
      loading = getDocument({ data });
      const pdf = await loading.promise;
      const loaded = await Promise.all(
        Array.from({ length: pdf.numPages }, (_, index) => pdf.getPage(index + 1)),
      );
      if (!stopped) setPages(loaded);
    }
    open().catch((error: unknown) => {
      if (stopped) return;
      console.error(error);
      setFailed(true);
    });
    return () => { stopped = true; void loading?.destroy(); };
  }, [file]);

  if (failed) return <p className="message">Pratinjau tidak bisa ditampilkan. PDF tetap bisa dibuka atau diunduh.</p>;
  return (
    <div className="pages" role="region" aria-label="Pratinjau PDF" tabIndex={0}>
      {pages.map((page) => <Page key={page.pageNumber} page={page} total={pages.length} />)}
    </div>
  );
}

function Page({ page, total }: { page: PDFPageProxy; total: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = page.getViewport({ scale: 1 });

  useEffect(() => {
    const canvas = ref.current!;
    let visible = false;
    let drawnWidth = 0;
    let task: ReturnType<PDFPageProxy['render']> | undefined;

    async function draw() {
      const width = Math.round(canvas.clientWidth * window.devicePixelRatio);
      if (!visible || !width || width === drawnWidth) return;
      drawnWidth = width;
      task?.cancel();
      const viewport = page.getViewport({ scale: width / size.width });
      // Draw out of sight first, so that the old picture stays until the new one is ready.
      const next = document.createElement('canvas');
      next.width = width;
      next.height = Math.round(viewport.height);
      const current = page.render({ canvas: next, viewport });
      task = current;
      try {
        await current.promise;
      } catch (error) {
        if ((error as Error).name === 'RenderingCancelledException') return;
        throw error;
      }
      canvas.width = next.width;
      canvas.height = next.height;
      canvas.getContext('2d')!.drawImage(next, 0, 0);
    }

    // Long documents only use memory for the pages near the screen.
    const nearby = new IntersectionObserver(([entry]) => {
      visible = entry!.isIntersecting;
      if (visible) void draw();
      else if (drawnWidth) {
        task?.cancel();
        drawnWidth = 0;
        canvas.width = Math.round(size.width);
        canvas.height = Math.round(size.height);
      }
      // scrollMargin does the same for the scrolling area. Older browsers ignore it.
    }, { rootMargin: '1000px', scrollMargin: '1000px' } as IntersectionObserverInit);
    const resized = new ResizeObserver(() => void draw());
    nearby.observe(canvas);
    resized.observe(canvas);
    return () => { nearby.disconnect(); resized.disconnect(); task?.cancel(); };
  }, [page]);

  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={`Halaman ${page.pageNumber} dari ${total}`}
      style={{ aspectRatio: `${size.width} / ${size.height}` }}
    />
  );
}
