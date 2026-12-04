// Injected into every page record.mjs films. The recorder captures what the page paints, and
// the mouse pointer is not painted, so the page draws its own: a dot that follows the mouse
// and a ring where it presses. Screenshots hide both (HIDE_OVERLAYS in lib.mjs).
(() => {
  if (window.__rtrCursor) return
  window.__rtrCursor = true
  const style = document.createElement('style')
  style.textContent = `
    #rtr-cursor { position: fixed; left: 0; top: 0; width: 22px; height: 22px; margin: -11px 0 0 -11px;
      border: 3px solid #fff; border-radius: 50%; background: rgba(229, 57, 53, 0.85);
      box-shadow: 0 0 0 2px rgba(229, 57, 53, 0.5), 0 2px 6px rgba(0, 0, 0, 0.4);
      pointer-events: none; z-index: 2147483647; transition: transform 0.1s; }
    #rtr-cursor.down { transform: scale(0.7); }
    .rtr-ring { position: fixed; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%;
      border: 3px solid rgba(229, 57, 53, 0.9); pointer-events: none; z-index: 2147483646;
      animation: rtr-ring 0.6s ease-out forwards; }
    @keyframes rtr-ring { to { transform: scale(3); opacity: 0; } }`
  const cursor = document.createElement('div')
  cursor.id = 'rtr-cursor'
  const place = (el, e) => { el.style.left = `${e.clientX}px`; el.style.top = `${e.clientY}px` }
  const mount = () => document.documentElement.append(style, cursor)
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', mount) : mount()
  addEventListener('mousemove', (e) => place(cursor, e), true)
  addEventListener('mousedown', (e) => {
    cursor.classList.add('down')
    const ring = document.createElement('div')
    ring.className = 'rtr-ring'
    place(ring, e)
    document.documentElement.append(ring)
    setTimeout(() => ring.remove(), 700)
  }, true)
  addEventListener('mouseup', () => cursor.classList.remove('down'), true)
})()
