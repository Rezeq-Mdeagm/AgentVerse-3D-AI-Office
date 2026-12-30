/* Captions, the title cards and a pointer you can see, drawn over the office for the video. A headless
 * browser shows no pointer of its own. Everything sits in the top layer, above the office's windows. */
export function overlay(): void {
  if (window.top !== window) return;
  const start = (): void => {
    const css = document.createElement('style');
    css.textContent = `
      .demo { position: fixed; margin: 0; padding: 0; border: 0; overflow: visible; background: transparent; pointer-events: none; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
      #demo-caption { inset: auto; left: 0; right: 0; bottom: 74px; width: auto; display: flex; justify-content: center; }
      #demo-caption span { max-width: 820px; padding: 11px 22px; border-radius: 14px; background: rgba(13, 20, 34, .9); color: #fff; font-size: 25px; font-weight: 650; line-height: 1.3; text-align: center; box-shadow: 0 10px 30px rgba(0,0,0,.3); opacity: 0; transform: translateY(-8px); transition: opacity .25s, transform .25s; }
      #demo-caption span.on { opacity: 1; transform: none; }
      #demo-card { inset: 0; width: 100vw; height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; background: radial-gradient(120% 120% at 20% 10%, #23457a, #0d1422 65%); color: #fff; opacity: 0; transition: opacity .5s; }
      #demo-card.on { opacity: 1; }
      #demo-card h1 { margin: 0; font-size: 92px; font-weight: 800; letter-spacing: -.02em; }
      #demo-card p { margin: 0; font-size: 34px; opacity: .92; }
      #demo-card small { margin-top: 26px; font-size: 18px; opacity: .6; }
      #demo-pointer { inset: auto; left: 0; top: 0; width: 0; height: 0; }
      #demo-pointer svg { position: absolute; left: -4px; top: -3px; width: 28px; height: 28px; filter: drop-shadow(0 2px 3px rgba(0,0,0,.45)); }
      #demo-pointer i { position: absolute; left: -22px; top: -22px; width: 44px; height: 44px; border-radius: 50%; border: 3px solid #ffd166; opacity: 0; }
      #demo-pointer i.go { animation: demo-ripple .45s ease-out; }
      @keyframes demo-ripple { from { opacity: 1; transform: scale(.35); } to { opacity: 0; transform: scale(1.25); } }
    `;
    document.head.append(css);
    const layer = (id: string, html: string): HTMLDivElement => {
      const d = document.createElement('div');
      d.id = id;
      d.className = 'demo';
      d.setAttribute('popover', 'manual');
      d.innerHTML = html;
      document.documentElement.append(d);
      return d;
    };
    const card = layer('demo-card', '<h1></h1><p></p><small></small>'), caption = layer('demo-caption', '<span></span>');
    const pointer = layer('demo-pointer', '<i></i><svg viewBox="0 0 24 24"><path d="M4 2l15 11-7 1 4 7-3 1.5-4-7-5 5z" fill="#fff" stroke="#111827" stroke-width="1.4" stroke-linejoin="round"/></svg>');
    // Last shown is on top. Shown again whenever the office opens a window of its own in the top layer.
    const raise = (): void => {
      for (const d of [card, caption, pointer]) {
        const shown = d.matches(':popover-open');
        if (d === card && !card.classList.contains('on')) continue;
        if (shown) d.hidePopover();
        d.showPopover();
      }
    };
    caption.showPopover();
    pointer.showPopover();
    new MutationObserver((list) => {
      if (list.some((m) => (m.type === 'attributes' && m.target instanceof HTMLDialogElement) || [...m.addedNodes].some((n) => n instanceof HTMLDialogElement || (n instanceof Element && n.querySelector('dialog'))))) setTimeout(raise, 0);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    let high = false;
    // The caption keeps clear of the list on the left and of whatever is open on the right.
    setInterval(() => {
      const box = (q: string): DOMRect | undefined => [...document.querySelectorAll(q)].map((e) => e.getBoundingClientRect()).find((r) => r.width > 0 && r.top < innerHeight - 40);
      const list = box('[aria-label="Employees"]'), side = box('[role="dialog"][aria-label$="file"]') ?? box('[aria-label="Phone"]');
      const page = !!document.querySelector('iframe');
      const left = !page && list && list.left < 60 ? list.right + 12 : 0;
      const right = !page && side && side.left > innerWidth / 2 ? innerWidth - side.left + 12 : 0;
      const up = page || high;
      Object.assign(caption.style, { left: `${left}px`, right: `${right}px`, bottom: up ? 'auto' : '74px', top: up ? '8px' : 'auto' });
    }, 120);
    addEventListener('mousemove', (e) => (pointer.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`), true);
    addEventListener('mousedown', () => {
      const i = pointer.querySelector('i')!;
      i.classList.remove('go');
      void i.offsetWidth;
      i.classList.add('go');
    }, true);
    (window as unknown as { demo: object }).demo = {
      caption(text: string, top = false): void {
        const s = caption.querySelector('span')!;
        s.classList.remove('on');
        setTimeout(() => {
          high = top;
          s.textContent = text;
          if (text) s.classList.add('on');
          raise();
        }, 200);
      },
      card(title: string, line: string, small: string): void {
        card.querySelector('h1')!.textContent = title;
        card.querySelector('p')!.textContent = line;
        card.querySelector('small')!.textContent = small;
        card.classList.add('on');
        raise();
      },
      uncard(): void {
        card.classList.remove('on');
        setTimeout(() => card.matches(':popover-open') && card.hidePopover(), 550);
      },
    };
  };
  if (document.body) start();
  else addEventListener('DOMContentLoaded', start);
}
