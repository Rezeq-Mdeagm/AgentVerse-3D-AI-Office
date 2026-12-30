/* What the builder writes in the demo: the launch page of a made-up coffee shop. */
export const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Harbor Beans</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { font: 17px/1.5 system-ui, sans-serif; background: #f7f0e3; color: #1d3244; }
  header { position: relative; overflow: hidden; padding: 56px 6vw 96px; background: linear-gradient(160deg, #16324a, #2a6785); color: #f7f0e3; }
  .brand { font-weight: 700; letter-spacing: .18em; text-transform: uppercase; font-size: 13px; opacity: .85; }
  h1 { font: 700 clamp(38px, 7vw, 68px)/1.05 Georgia, serif; margin: 18px 0 12px; }
  header p { font-size: 20px; opacity: .9; }
  button { margin-top: 26px; font: 600 17px system-ui; padding: 14px 28px; border: 0; border-radius: 40px; background: #f0735a; color: #fff; cursor: pointer; }
  .sun { position: absolute; right: 8vw; top: 56px; width: 130px; height: 130px; border-radius: 50%; background: radial-gradient(#ffd9a0, #f0735a); }
  svg.sea { position: absolute; left: 0; bottom: -1px; width: 100%; height: 56px; }
  main { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; padding: 34px 6vw; }
  article { background: #fff; border-radius: 16px; padding: 20px; box-shadow: 0 8px 24px #16324a14; }
  article h2 { font: 700 21px Georgia, serif; }
  article b { display: block; margin-top: 10px; color: #f0735a; }
  footer { padding: 6px 6vw 30px; color: #5b6f7d; }
</style>
<header>
  <div class="sun"></div>
  <div class="brand">Harbor Beans</div>
  <h1>Coffee by the water</h1>
  <p>Fresh roasted, open from six.</p>
  <button onclick="this.textContent = 'See you at the harbor!'">Come say hi</button>
  <svg class="sea" viewBox="0 0 1200 60" preserveAspectRatio="none" aria-hidden="true"><path fill="#f7f0e3" d="M0 30 C150 60 300 0 450 30 S750 60 900 30 S1100 0 1200 28 V60 H0Z"/></svg>
</header>
<main>
  <article><h2>Sunrise espresso</h2><p>Bright, with a hint of orange.</p><b>$3.00</b></article>
  <article><h2>Sea salt latte</h2><p>Soft foam and a pinch of salt.</p><b>$4.50</b></article>
  <article><h2>Cold brew</h2><p>Steeped all night, poured all day.</p><b>$4.00</b></article>
</main>
<footer>Pier 4, every day from 6:00 to 18:00</footer>
</html>
`;
