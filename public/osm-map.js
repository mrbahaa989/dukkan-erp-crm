/* Dukkan ERP — Lightweight zero-dependency OpenStreetMap slippy map (no API keys, strict CSP safe) */
(function () {
  'use strict';
  const TILE_SIZE = 256;
  const esc = (s) => (window.DK?.esc ? window.DK.esc(s) : String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

  function ensureStyles() {
    if (document.getElementById('dk-osm-style')) return;
    const st = document.createElement('style');
    st.id = 'dk-osm-style';
    st.textContent = `
      .osm-box{position:relative;width:100%;height:420px;border:1px solid var(--line,#dbe4e1);border-radius:12px;overflow:hidden;background:#e8efec;touch-action:none;user-select:none;direction:ltr}
      .osm-tiles,.osm-overlay,.osm-pins{position:absolute;inset:0;overflow:hidden}
      .osm-tile{position:absolute;width:256px;height:256px;pointer-events:none;image-rendering:auto}
      .osm-overlay svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
      .osm-pin{position:absolute;transform:translate(-50%,-100%);cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:2px;background:transparent;border:0;padding:0;z-index:2}
      .osm-pin-dot{width:28px;height:28px;border-radius:999px;border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.28);color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;font-family:"IBM Plex Sans Arabic",sans-serif}
      .osm-pin-lbl{background:rgba(15,23,21,.84);color:#fff;font-size:11px;font-weight:600;padding:2px 6px;border-radius:6px;white-space:nowrap;max-width:140px;overflow:hidden;text-overflow:ellipsis;direction:rtl;font-family:"IBM Plex Sans Arabic",sans-serif}
      .osm-ctrl{position:absolute;top:10px;right:10px;z-index:5;display:flex;flex-direction:column;gap:4px}
      .osm-ctrl button{width:36px;height:36px;border:1px solid var(--line,#cbd5d1);background:var(--surface,#fff);color:var(--ink,#132220);border-radius:8px;font-size:17px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,.1)}
      .osm-popup{position:absolute;bottom:10px;left:10px;right:10px;max-width:340px;z-index:6;background:var(--surface,#fff);color:var(--ink,#132220);border:1px solid var(--line,#dbe4e1);border-radius:10px;padding:10px 12px;box-shadow:0 6px 20px rgba(0,0,0,.14);direction:rtl;font-size:12.5px;display:none}
      .osm-popup.open{display:block}
      .osm-attr{position:absolute;bottom:2px;right:6px;z-index:4;font-size:10px;color:#334155;background:rgba(255,255,255,.78);padding:1px 5px;border-radius:4px;direction:ltr}
      .osm-attr a{color:#0f766e;text-decoration:none}
    `;
    document.head.appendChild(st);
  }

  function lonToX(lon, z) {
    return ((lon + 180) / 360) * TILE_SIZE * Math.pow(2, z);
  }
  function latToY(lat, z) {
    const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
    const rad = (clamped * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * TILE_SIZE * Math.pow(2, z);
  }
  function xToLon(x, z) {
    return (x / (TILE_SIZE * Math.pow(2, z))) * 360 - 180;
  }
  function yToLat(y, z) {
    const n = Math.PI - (2 * Math.PI * y) / (TILE_SIZE * Math.pow(2, z));
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  function render(container, opts = {}) {
    ensureStyles();
    const markers = (opts.markers || []).filter((m) => Number.isFinite(Number(m.lat)) && Number.isFinite(Number(m.lng)));
    const polylines = (opts.polylines || []).map((pl) => ({
      color: pl.color || '#059669',
      points: (pl.points || []).filter((p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng))),
    })).filter((pl) => pl.points.length >= 2);

    const allPts = [...markers, ...polylines.flatMap((pl) => pl.points)];
    let centerLat = Number(opts.center?.lat);
    let centerLng = Number(opts.center?.lng);
    let zoom = Number(opts.zoom) || 13;

    if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) {
      if (allPts.length) {
        const lats = allPts.map((p) => Number(p.lat));
        const lngs = allPts.map((p) => Number(p.lng));
        centerLat = (Math.min(...lats) + Math.max(...lats)) / 2;
        centerLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
      } else {
        // Default: Cairo, Egypt
        centerLat = 30.0444;
        centerLng = 31.2357;
        zoom = 11;
      }
    }

    container.innerHTML = `<div class="osm-box">
      <div class="osm-tiles"></div>
      <div class="osm-overlay"><svg></svg></div>
      <div class="osm-pins"></div>
      <div class="osm-ctrl">
        <button type="button" data-zoom="1" title="تكبير">+</button>
        <button type="button" data-zoom="-1" title="تصغير">−</button>
        <button type="button" data-fit="1" title="احتواء الكل">⌖</button>
      </div>
      <div class="osm-popup"></div>
      <div class="osm-attr">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a></div>
    </div>`;

    const box = container.querySelector('.osm-box');
    const tilesEl = container.querySelector('.osm-tiles');
    const svgEl = container.querySelector('.osm-overlay svg');
    const pinsEl = container.querySelector('.osm-pins');
    const popupEl = container.querySelector('.osm-popup');

    function fitBounds() {
      if (!allPts.length) return;
      if (allPts.length === 1) {
        centerLat = Number(allPts[0].lat);
        centerLng = Number(allPts[0].lng);
        zoom = 15;
        return;
      }
      const w = Math.max(240, box.clientWidth || 640);
      const h = Math.max(200, box.clientHeight || 420);
      const lats = allPts.map((p) => Number(p.lat));
      const lngs = allPts.map((p) => Number(p.lng));
      const minLat = Math.min(...lats);
      const maxLat = Math.max(...lats);
      const minLng = Math.min(...lngs);
      const maxLng = Math.max(...lngs);
      centerLat = (minLat + maxLat) / 2;
      centerLng = (minLng + maxLng) / 2;
      for (let z = 17; z >= 4; z--) {
        const dx = Math.abs(lonToX(maxLng, z) - lonToX(minLng, z));
        const dy = Math.abs(latToY(minLat, z) - latToY(maxLat, z));
        if (dx < w * 0.78 && dy < h * 0.72) {
          zoom = z;
          return;
        }
      }
      zoom = 6;
    }

    function draw() {
      const w = box.clientWidth || 640;
      const h = box.clientHeight || 420;
      const cx = lonToX(centerLng, zoom);
      const cy = latToY(centerLat, zoom);
      const topLeftX = cx - w / 2;
      const topLeftY = cy - h / 2;
      const maxTile = Math.pow(2, zoom);

      const x0 = Math.floor(topLeftX / TILE_SIZE);
      const x1 = Math.floor((topLeftX + w) / TILE_SIZE);
      const y0 = Math.floor(topLeftY / TILE_SIZE);
      const y1 = Math.floor((topLeftY + h) / TILE_SIZE);

      let tilesHtml = '';
      for (let tx = x0; tx <= x1; tx++) {
        for (let ty = y0; ty <= y1; ty++) {
          if (ty < 0 || ty >= maxTile) continue;
          const wrapX = ((tx % maxTile) + maxTile) % maxTile;
          const left = Math.round(tx * TILE_SIZE - topLeftX);
          const top = Math.round(ty * TILE_SIZE - topLeftY);
          tilesHtml += `<img class="osm-tile" src="https://tile.openstreetmap.org/${zoom}/${wrapX}/${ty}.png" alt="" referrerpolicy="no-referrer" loading="lazy" style="left:${left}px;top:${top}px">`;
        }
      }
      tilesEl.innerHTML = tilesHtml;

      svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
      svgEl.innerHTML = polylines.map((pl) => {
        const pts = pl.points.map((p) => `${(lonToX(Number(p.lng), zoom) - topLeftX).toFixed(1)},${(latToY(Number(p.lat), zoom) - topLeftY).toFixed(1)}`).join(' ');
        return `<polyline points="${pts}" fill="none" stroke="${esc(pl.color)}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity="0.82"/>`;
      }).join('');

      pinsEl.innerHTML = markers.map((m, idx) => {
        const px = lonToX(Number(m.lng), zoom) - topLeftX;
        const py = latToY(Number(m.lat), zoom) - topLeftY;
        const bg = m.color || '#059669';
        return `<button type="button" class="osm-pin" data-midx="${idx}" style="left:${px.toFixed(1)}px;top:${py.toFixed(1)}px">
          ${m.showLabel !== false && m.label ? `<span class="osm-pin-lbl">${esc(m.label)}</span>` : ''}
          <span class="osm-pin-dot" style="background:${esc(bg)}">${esc(m.short || '•')}</span>
        </button>`;
      }).join('');

      pinsEl.querySelectorAll('[data-midx]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const m = markers[Number(btn.dataset.midx)];
          if (!m) return;
          if (typeof opts.onMarkerClick === 'function') opts.onMarkerClick(m);
          const mapsHref = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(m.lat)}&mlon=${encodeURIComponent(m.lng)}#map=17/${encodeURIComponent(m.lat)}/${encodeURIComponent(m.lng)}`;
          popupEl.innerHTML = `<div class="row" style="align-items:start;gap:8px">
            <div style="flex:1">
              <b>${esc(m.title || m.label || 'موقع')}</b>
              ${m.subtitle ? `<div class="muted small">${esc(m.subtitle)}</div>` : ''}
              <div class="mono small muted" style="margin-top:4px">${esc(Number(m.lat).toFixed(5))}, ${esc(Number(m.lng).toFixed(5))}</div>
              <a class="small" href="${esc(mapsHref)}" target="_blank" rel="noopener">فتح في OpenStreetMap</a>
            </div>
            <button type="button" class="btn xs" data-close-pop>×</button>
          </div>`;
          popupEl.classList.add('open');
          popupEl.querySelector('[data-close-pop]').onclick = () => popupEl.classList.remove('open');
        };
      });
    }

    if (opts.fit !== false && allPts.length > 0) fitBounds();
    requestAnimationFrame(draw);

    box.querySelectorAll('[data-zoom]').forEach((b) => {
      b.onclick = () => {
        zoom = Math.max(4, Math.min(18, zoom + Number(b.dataset.zoom)));
        draw();
      };
    });
    box.querySelector('[data-fit]').onclick = () => { fitBounds(); draw(); };
    box.addEventListener('click', () => popupEl.classList.remove('open'));

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originCx = 0;
    let originCy = 0;
    box.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button,a,.osm-popup')) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      originCx = lonToX(centerLng, zoom);
      originCy = latToY(centerLat, zoom);
      box.setPointerCapture?.(e.pointerId);
    });
    box.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      centerLng = xToLon(originCx - (e.clientX - startX), zoom);
      centerLat = yToLat(originCy - (e.clientY - startY), zoom);
      draw();
    });
    box.addEventListener('pointerup', () => { dragging = false; });
    box.addEventListener('pointercancel', () => { dragging = false; });
    box.addEventListener('wheel', (e) => {
      if (e.target.closest('.osm-popup')) return;
      e.preventDefault();
      const step = e.deltaY < 0 ? 1 : -1;
      const next = Math.max(4, Math.min(18, zoom + step));
      if (next !== zoom) { zoom = next; draw(); }
    }, { passive: false });

    return { draw, fitBounds };
  }

  window.DKOsmMap = { render };
})();
