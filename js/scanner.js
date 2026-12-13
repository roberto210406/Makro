// Barcode-Scanner (versucht erst lokales Bundle, fällt sonst auf CDN zurück)

let scriptLoaded = false;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

async function loadHtml5Qrcode() {
  if (scriptLoaded && window.Html5Qrcode) return;
  try {
    await loadScript('./js/vendor/html5-qrcode.min.js');
    scriptLoaded = true;
  } catch (_) {
    await loadScript('https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js');
    scriptLoaded = true;
  }
}

export async function startBarcodeScanner(elementId, onDetected, onError) {
  try {
    await loadHtml5Qrcode();
    const scanner = new window.Html5Qrcode(elementId);
    let handled = false;
    await scanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 250, height: 140 } },
      async (decodedText) => {
        if (handled) return;
        handled = true;
        try {
          await scanner.stop();
          scanner.clear();
        } catch (_) {}
        onDetected(decodedText);
      },
      () => {}
    );
    return async () => {
      try {
        await scanner.stop();
        scanner.clear();
      } catch (_) {}
    };
  } catch (err) {
    if (onError) onError(err.message || 'Kamera-Zugriff nicht möglich (HTTPS erforderlich).');
    return () => {};
  }
}
