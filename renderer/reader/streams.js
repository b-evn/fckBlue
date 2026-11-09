// Safari cannot walk a ReadableStream with `for await` yet, which pdf.js does to
// read a page's text: marks, find and night PDFs all rest on it. The same walk,
// by hand, where it is missing. Loaded before anything else in the reader.

if (typeof ReadableStream !== 'undefined' && !ReadableStream.prototype[Symbol.asyncIterator]) {
  ReadableStream.prototype[Symbol.asyncIterator] = async function* walk() {
    const reader = this.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        yield value;
      }
    } finally {
      reader.releaseLock();
    }
  };
}
