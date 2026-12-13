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

  /** Loads a same-origin image, resolving null rather than rejecting so one
   *  missing promo picture never costs the customer the whole image. */
  function loadImage(src) {
    return new Promise(function (resolve) {
      if (!src) return resolve(null);
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = src;   // same-origin or an inline SVG, so the canvas is never tainted
    });
  }

  /** The barcode already on the page, as something a canvas can draw. Taking
   *  it from the DOM keeps one copy of the bars in the response instead of
   *  two, and Safari needs the explicit width and height. */
  function barcodeSource() {
    if (!d.barcode) return null;
    var svg = document.querySelector('.barcode svg');
    if (!svg) return null;
    var copy = svg.cloneNode(true);
    copy.setAttribute('width', '180');
    copy.setAttribute('height', '63');
    return 'data:image/svg+xml;charset=utf-8,'
      + encodeURIComponent(new XMLSerializer().serializeToString(copy));
  }

  function loadAssets() {
    var barcode = barcodeSource();
    var promos = (d.promotions || []).map(function (p) { return p.image || null; });
    return Promise.all(
      [loadImage(d.logoUrl), loadImage(barcode)].concat(promos.map(loadImage)),
    ).then(function (all) {
      return { logo: all[0], barcode: all[1], promos: all.slice(2) };
    });
  }

  /**
   * Mirrors the receipt on screen, field for field.
   *
   * Laid out in two passes over one op list: the first measures and the second
   * paints. The height used to be a hand-written sum of every block, so each
   * new field on the page needed that sum updated too, and the saved image
   * quietly fell behind the receipt it came from.
   */
  function draw(assets) {
    var S = 2, W = 380, pad = 26;
    var FONT = d.theme === 'classic'
      ? 'ui-monospace, Menlo, Consolas, monospace'
      : '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif';

    var c = document.createElement('canvas');
    var x = c.getContext('2d');
    var ops = [];
    var y = 30;

    var INK = '#0a1f3c', MUTED = '#5a7183', FAINT = '#6b8296', PALE = '#90a4ae';

    function font(spec) { return spec + ' ' + FONT; }
    function put(s, px, py, f, fill, align) {
      ops.push({ t: 'text', s: s, x: px, y: py, f: f, fill: fill, align: align || 'left' });
    }
    function centre(s, f, fill, gap) {
      put(s, W / 2, y, f, fill, 'center');
      y += gap;
    }
    function rule(gap) {
      ops.push({ t: 'rule', y: y });
      y += gap;
    }
    /** Wraps to the column width, as the page does, instead of truncating. */
    function wrap(s, maxW, f) {
      x.font = f;
      var words = String(s).split(/\s+/), lines = [], cur = '';
      for (var i = 0; i < words.length; i++) {
        var next = cur ? cur + ' ' + words[i] : words[i];
        if (x.measureText(next).width > maxW && cur) { lines.push(cur); cur = words[i]; }
        else cur = next;
      }
      if (cur) lines.push(cur);
      return lines.length ? lines : [''];
    }
    function paragraph(s, f, fill, lineH, gapAfter) {
      wrap(s, W - pad * 2, f).forEach(function (line) {
        put(line, W / 2, y, f, fill, 'center');
        y += lineH;
      });
      y += gapAfter;
    }

    /* ---- header ---------------------------------------------------- */
    if (assets.logo) {
      var lg = assets.logo;
      var sc = (Number(d.logoScale) || 100) / 100;
      var lw = Math.round(170 * sc), lh = lg.height * (lw / lg.width);
      var maxH = Math.round(46 * sc);
      if (lh > maxH) { lh = maxH; lw = lg.width * (lh / lg.height); }
      ops.push({ t: 'img', img: lg, x: (W - lw) / 2, y: y, w: lw, h: lh });
      y += lh + 18;
    }
    centre(d.shop, font('700 19px'), d.accent || INK, 24);
    (d.header || []).forEach(function (line) {
      wrap(line, W - pad * 2, font('11px')).forEach(function (part) {
        put(part, W / 2, y, font('11px'), MUTED, 'center');
        y += 15;
      });
    });

    y += 12; rule(18);

    /* ---- items ------------------------------------------------------ */
    var vatW = d.anyVat ? 14 : 0;
    var amtR = W - pad - vatW;
    var priceR = d.showUnit ? amtR - 58 : amtR;
    var descL = pad + 22;
    var descR = (d.showUnit ? priceR - 50 : amtR - 54);

    put(d.labels.itemsCol, pad, y, font('10px'), PALE);
    if (d.showUnit) put(d.labels.priceCol, priceR, y, font('10px'), PALE, 'right');
    put(d.labels.amountCol, amtR, y, font('10px'), PALE, 'right');
    y += 16;

    if ((d.items || []).length) {
      d.items.forEach(function (i) {
        var lines = wrap(i.name, descR - descL, font('12px'));
        put(String(i.qty), pad, y, font('12px'), FAINT);
        lines.forEach(function (line, n) {
          put(line, descL, y + n * 17, font('12px'), INK);
        });
        if (d.showUnit) put(money(i.unitPence), priceR, y, font('12px'), FAINT, 'right');
        put(money(i.unitPence * i.qty), amtR, y, font('12px'), INK, 'right');
        if (i.vatCode) put(i.vatCode, W - pad, y, font('9px'), PALE, 'right');
        y += lines.length * 17 + 5;
      });
    } else {
      put(d.labels.noItems, pad, y, font('12px'), FAINT);
      y += 22;
    }

    y += 6; rule(24);

    /* ---- totals ------------------------------------------------------ */
    put(d.labels.total, pad, y, font('700 15px'), INK);
    put(money(d.total), amtR, y, font('700 17px'), INK, 'right');
    y += 22;
    if (d.vat) {
      put(d.labels.vat.replace('{rate}', d.vat.rate), pad, y, font('11px'), FAINT);
      put(money(d.vat.amount), amtR, y, font('11px'), FAINT, 'right');
      y += 18;
    }

    /* ---- card payment details ---------------------------------------- */
    var p = d.payment;
    if (p) {
      y += 8; rule(20);
      var rows = [
        [d.labels.tender, [p.funding, p.brand].filter(Boolean).join(' ').toUpperCase() || p.method],
        ['AID', p.aid],
        ['PAN', p.last4
          ? '•••• ' + p.last4 + (p.entry ? '  ' + p.entry.toUpperCase() : '')
          : null],
        ['Account', p.accountType],
        ['Auth code', p.authCode],
        ['Merchant', p.merchantId],
        ['Terminal', p.terminalId],
        ['Reference', p.reference],
      ];
      rows.forEach(function (row) {
        if (!row[1]) return;
        put(row[0], pad, y, font('11px'), FAINT);
        put(String(row[1]), W - pad, y, font('11px'), INK, 'right');
        y += 17;
      });
      y += 2;
    }

    /* ---- footer ------------------------------------------------------- */
    y += 8; rule(20);
    if (!H.itemCount) centre(d.labels.itemCount + ' ' + d.itemCount, font('11px'), MUTED, 20);
    if (d.code && !H.code) centre(d.labels.code + ' ' + d.code, font('700 12px'), INK, 20);
    if (assets.barcode) {
      var bw = 180, bh = 44;
      ops.push({ t: 'img', img: assets.barcode, x: (W - bw) / 2, y: y, w: bw, h: bh });
      y += bh + 14;
    }
    if (d.returns) paragraph(d.returns, font('10px'), FAINT, 14, 8);
    if (d.footer) centre(d.footer.slice(0, 40).toUpperCase(), font('700 11px'), MUTED, 20);
    if (!H.keep) {
      paragraph(
        d.labels.keep + (d.until ? ' ' + d.labels.keepUntil + ' ' + d.until + '.' : ''),
        font('10px'), FAINT, 14, 6,
      );
    }

    /* ---- offers -------------------------------------------------------- */
    if (d.promoText) {
      y += 6;
      var pl = wrap(d.promoText, W - pad * 2 - 24, font('11px'));
      var ph = pl.length * 15 + 16;
      ops.push({ t: 'rect', x: pad, y: y, w: W - pad * 2, h: ph, fill: '#eef4f9', r: 10 });
      pl.forEach(function (line, n) {
        put(line, W / 2, y + 19 + n * 15, font('11px'), INK, 'center');
      });
      y += ph + 10;
    }
    (d.promotions || []).forEach(function (pr, n) {
      var img = assets.promos[n];
      var textL = pad + 12 + (img ? 44 : 0);
      var titleLines = wrap(pr.title, W - pad - 12 - textL, font('700 12px'));
      var detailLines = pr.detail ? wrap(pr.detail, W - pad - 12 - textL, font('11px')) : [];
      var boxH = Math.max(img ? 50 : 0, titleLines.length * 15 + detailLines.length * 14) + 16;
      ops.push({ t: 'rect', x: pad, y: y, w: W - pad * 2, h: boxH, fill: '#f4f7fa', r: 10 });
      if (img) ops.push({ t: 'img', img: img, x: pad + 10, y: y + (boxH - 38) / 2, w: 38, h: 38 });
      var ty = y + 20;
      titleLines.forEach(function (line) { put(line, textL, ty, font('700 12px'), INK); ty += 15; });
      detailLines.forEach(function (line) { put(line, textL, ty, font('11px'), FAINT); ty += 14; });
      y += boxH + 8;
    });

    /* ---- paint --------------------------------------------------------- */
    var Hgt = Math.ceil(y + 22);
    c.width = W * S; c.height = Hgt * S;
    x.scale(S, S);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, Hgt);
    x.textBaseline = 'alphabetic';

    ops.forEach(function (o) {
      if (o.t === 'text') {
        x.font = o.f; x.fillStyle = o.fill; x.textAlign = o.align;
        x.fillText(o.s, o.x, o.y);
      } else if (o.t === 'rule') {
        x.strokeStyle = '#d7e0e8'; x.lineWidth = 1; x.setLineDash([3, 3]);
        x.beginPath(); x.moveTo(pad, o.y); x.lineTo(W - pad, o.y); x.stroke();
        x.setLineDash([]);
      } else if (o.t === 'img') {
        x.drawImage(o.img, o.x, o.y, o.w, o.h);
      } else if (o.t === 'rect') {
        x.fillStyle = o.fill;
        if (x.roundRect) { x.beginPath(); x.roundRect(o.x, o.y, o.w, o.h, o.r); x.fill(); }
        else x.fillRect(o.x, o.y, o.w, o.h);
      }
    });
    x.textAlign = 'left';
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
    loadAssets().then(function (assets) {
      var canvas;
      try {
        canvas = draw(assets);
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
