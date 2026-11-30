(() => {
  if (window.__qaCursor) return
  window.__qaCursor = true
  const style = document.createElement('style')
  style.textContent = `
    #qa-cursor { position: fixed; left: 0; top: 0; width: 22px; height: 22px; margin: -11px 0 0 -11px;
      border: 3px solid #fff; border-radius: 50%; background: rgba(229, 57, 53, 0.85);
      box-shadow: 0 0 0 2px rgba(229, 57, 53, 0.5), 0 2px 6px rgba(0, 0, 0, 0.4);
      pointer-events: none; z-index: 2147483647; transition: transform 0.1s; }
    #qa-cursor.down { transform: scale(0.7); }
    .qa-ring { position: fixed; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%;
      border: 3px solid rgba(229, 57, 53, 0.9); pointer-events: none; z-index: 2147483646;
      animation: qa-ring 0.6s ease-out forwards; }
    @keyframes qa-ring { to { transform: scale(3); opacity: 0; } }`
  const cursor = document.createElement('div')
  cursor.id = 'qa-cursor'
  const place = (el, e) => { el.style.left = `${e.clientX}px`; el.style.top = `${e.clientY}px` }
  const mount = () => document.documentElement.append(style, cursor)
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', mount) : mount()
  addEventListener('mousemove', (e) => place(cursor, e), true)
  addEventListener('mousedown', (e) => {
    cursor.classList.add('down')
    const ring = document.createElement('div')
    ring.className = 'qa-ring'
    place(ring, e)
    document.documentElement.append(ring)
    setTimeout(() => ring.remove(), 700)
  }, true)
  addEventListener('mouseup', () => cursor.classList.remove('down'), true)
})()
