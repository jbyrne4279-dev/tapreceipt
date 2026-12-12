/* eslint-env browser */
/**
 * Client script for the customer receipt page: save-as-image and share.
 *
 * This lives in its own file and is read verbatim at startup rather than sitting
 * in a template literal. It used to be inlined, and every backslash was being
 * eaten before the browser saw it — `\s+` silently became `s+` and `\x00-\x1f`
 * became `[ -]`, so the filename sanitiser was stripping the letter "s" and all
 * the spaces. Nothing failed loudly. Keeping it as a real file removes that
 * whole class of bug.
 *
 * The image is drawn on a canvas rather than screenshotting the DOM, so there is
 * no third-party library and the output is deterministic.
 */
(function () {
  var d = JSON.parse(document.getElementById('receiptData').textContent);

  // The shop's own wording, with the built-ins as a fallback for a receipt
  // rendered before these were carried in the payload.
  var L = Object.assign({
    itemsCol: 'QTY  DESCRIPTION', amountCol: 'AMOUNT', total: 'BALANCE DUE',
    vat: 'Includes VAT at {rate}%', itemCount: 'Number of items:',
    code: 'Receipt no.', noItems: 'Total only \u2014 no itemised lines',
  }, d.labels || {});
  var H = d.hide || {};
  var toastEl = document.getElementById('toast');
  var t;

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(t);
    t = setTimeout(function () { toastEl.classList.remove('on'); }, 2600);
  }

  function money(p) {
    try {
      return new Intl.NumberFormat('en-GB', {
        style: 'currency',
        currency: d.currency || 'GBP',
      }).format(p / 100);
    } catch (e) {
      return (p / 100).toFixed(2);
    }
  }

  /** "Corner Shop receipt B8TF-B5H2.png" — shop first, so a phone's downloads
   *  folder groups a customer's receipts by where they shopped. */
  function fileName() {
    var shop = String(d.shop || '')
      .replace(/[\\/:*?"<>|]/g, ' ')   // characters no filesystem accepts
      .replace(/[\x00-\x1f]/g, '')     // control characters
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60)
      .replace(/[. ]+$/, '');          // Windows rejects a trailing dot or space

    var parts = [];
    if (shop) parts.push(shop);
    parts.push('receipt');
    if (d.code) parts.push(d.code);
    return parts.join(' ') + '.png';
  }

  function loadLogo() {
    return new Promise(function (resolve) {
      if (!d.logoUrl) return resolve(null);
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = d.logoUrl;   // same-origin only, so the canvas is never tainted
    });
  }

  /** Mirrors the till-receipt layout: centred header, monospace body. */
  function draw(logo) {
    var S = 2, W = 380, pad = 26;
    // The saved image has to match the page it came from. A modern receipt
    // downloading as a monospace one is the same mismatch as the labels.
    var MONO = d.theme === 'classic'
      ? 'ui-monospace, Menlo, Consolas, monospace'
      : '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif';
    var c = document.createElement('canvas');
    var x = c.getContext('2d');

    function centre(text, y, font, colour) {
      x.font = font; x.fillStyle = colour; x.textAlign = 'center';
      x.fillText(text, W / 2, y); x.textAlign = 'left';
    }
    function rule(y) {
      x.strokeStyle = '#d7e0e8'; x.lineWidth = 1; x.setLineDash([3, 3]);
      x.beginPath(); x.moveTo(pad, y); x.lineTo(W - pad, y); x.stroke(); x.setLineDash([]);
    }

    var logoH = logo ? Math.min(46, logo.height) : 0;
    var H = 30 + (logo ? logoH + 16 : 0) + 26 + d.header.length * 15 + 30
          + 20 + Math.max(d.items.length, 1) * 19 + 44 + (d.vat ? 18 : 0)
          + 30 + (d.code ? 22 : 0) + (d.footer ? 22 : 0) + 34;

    c.width = W * S; c.height = H * S;
    x.scale(S, S);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);

    var y = 30;
    if (logo) {
      var lw = logo.width * (logoH / logo.height);
      if (lw > 170) { lw = 170; logoH = logo.height * (170 / logo.width); }
      x.drawImage(logo, (W - lw) / 2, y, lw, logoH);
      y += logoH + 18;
    }
    centre(d.shop, y, '700 19px ' + MONO, d.accent || '#0a1f3c');
    y += 24;
    d.header.forEach(function (line) {
      centre(line, y, '11px ' + MONO, '#5a7183');
      y += 15;
    });

    y += 12; rule(y); y += 18;
    x.font = '10px ' + MONO; x.fillStyle = '#90a4ae';
    x.fillText(L.itemsCol, pad, y);
    x.textAlign = 'right'; x.fillText(L.amountCol, W - pad, y); x.textAlign = 'left';
    y += 14;

    x.font = '12px ' + MONO;
    if (d.items.length) {
      d.items.forEach(function (i) {
        x.fillStyle = '#0a1f3c';
        var label = String(i.qty) + '  ' + i.name;
        if (label.length > 26) label = label.slice(0, 25) + '…';
        x.fillText(label, pad, y);
        x.textAlign = 'right';
        x.fillText(money(i.unitPence * i.qty), W - pad, y);
        x.textAlign = 'left';
        y += 19;
      });
    } else {
      x.fillStyle = '#6b8296';
      x.fillText(L.noItems, pad, y);
      y += 19;
    }

    y += 8; rule(y); y += 24;
    x.fillStyle = '#0a1f3c'; x.font = '700 15px ' + MONO;
    x.fillText(L.total, pad, y);
    x.textAlign = 'right'; x.fillText(money(d.total), W - pad, y); x.textAlign = 'left';
    y += 20;

    if (d.vat) {
      x.font = '11px ' + MONO; x.fillStyle = '#6b8296';
      x.fillText(L.vat.replace('{rate}', d.vat.rate), pad, y);
      x.textAlign = 'right'; x.fillText(money(d.vat.amount), W - pad, y); x.textAlign = 'left';
      y += 18;
    }

    y += 10; rule(y); y += 20;
    if (!H.itemCount) {
      centre(L.itemCount + ' ' + d.itemCount, y, '11px ' + MONO, '#5a7183');
      y += 20;
    }
    if (d.code && !H.code) {
      centre(L.code + ' ' + d.code, y, '700 12px ' + MONO, '#0a1f3c');
      y += 22;
    }
    if (d.footer) { centre(d.footer.slice(0, 40).toUpperCase(), y, '700 11px ' + MONO, '#5a7183'); }
    return c;
  }

  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  document.getElementById('saveBtn').addEventListener('click', function () {
    loadLogo().then(function (logo) {
      var canvas;
      try {
        canvas = draw(logo);
      } catch (e) {
        return toast('Could not create the image.');
      }

      canvas.toBlob(function (blob) {
        if (!blob) return toast('Could not create the image.');
        var name = fileName();

        // Sharing the file beats downloading it on a phone: the share sheet is
        // the only route into the photo library on iOS, where a download lands
        // in Files instead. Desktop browsers report canShare false and get the
        // download, which is what works there.
        var file;
        try {
          file = new File([blob], name, { type: 'image/png' });
        } catch (e) {
          file = null;
        }

        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
          navigator.share({ files: [file], title: d.shop + ' receipt' })
            .catch(function (err) {
              if (err && err.name === 'AbortError') return;  // user closed the sheet
              download(blob, name);
              toast('Saved to your downloads.');
            });
          return;
        }

        download(blob, name);
        toast('Saved to your downloads.');
      }, 'image/png');
    });
  });

  document.getElementById('shareBtn').addEventListener('click', function () {
    var payload = {
      title: d.shop + ' receipt',
      text: d.shop + ' — ' + money(d.total),
      url: location.href,
    };
    if (navigator.share) {
      navigator.share(payload).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        copyLink();
      });
    } else {
      copyLink();
    }
  });

  function copyLink() {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(location.href)
        .then(function () { toast('Link copied.'); })
        .catch(function () { toast('Copy the link from your address bar.'); });
    } else {
      toast('Copy the link from your address bar.');
    }
  }
})();
