// The one page a browser sees before it's paired (served by server.ts): a code box, a name for
// the device, and what to check. Its own small script and style sheet (the page's CSP allows
// nothing inline). Catppuccin Mocha. No Electron.

import { BRAND } from '../../../shared/brand'

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

export function pairHtml(o: { https: boolean }): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Pair this device - ${esc(BRAND.name)}</title>
<link rel="stylesheet" href="/pair.css">
<script src="/pair.js" defer></script>
</head>
<body>
<main>
  <h1>${esc(BRAND.name)}</h1>
  <p class="lead">This browser isn't paired with this ${esc(BRAND.shortName)} yet.</p>
  <ol>
    <li>On the host, the terminal shows a <b>pairing code</b> (or run <code>kestrels-nest --pair</code>, or open <code>pairing-code.txt</code> in the app's <code>remote</code> folder).</li>
    <li>Type it here with a name for this device.</li>
  </ol>
  <form id="pair" autocomplete="off">
    <label>Pairing code <input id="code" name="code" inputmode="text" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="ABCD-EFGH" required autofocus></label>
    <label>Name for this device <input id="name" name="name" maxlength="40" placeholder="My phone"></label>
    <button type="submit">Pair</button>
    <p id="msg" role="status" aria-live="polite"></p>
  </form>
  ${o.https ? `<p class="note">Your browser warned about the certificate because it's self-signed. Before pairing, open the certificate details (the icon left of the address) and check that its <b>SHA-256 fingerprint</b> is the one the host printed. If it isn't, don't pair: someone may be in between.</p>` : `<p class="note">This connection is plain HTTP, which is only allowed on this computer itself (127.0.0.1). To reach the host from another device, use an SSH tunnel or start it with <code>--lan</code> (HTTPS).</p>`}
  <p class="note">Only pair your own devices. A paired device can do anything the app can, except what needs the host's screen.</p>
</main>
</body>
</html>
`
}

export const PAIR_CSS = `
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #1e1e2e; color: #cdd6f4; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { width: min(460px, 92vw); background: #181825; border: 1px solid #313244; border-radius: 14px; padding: 28px; }
h1 { margin: 0 0 6px; font-size: 22px; color: #cba6f7; }
.lead { margin: 0 0 12px; color: #bac2de; }
ol { padding-left: 20px; color: #a6adc8; }
code { background: #313244; padding: 1px 5px; border-radius: 5px; font-size: 13px; }
form { display: grid; gap: 12px; margin: 18px 0; }
label { display: grid; gap: 4px; font-size: 13px; color: #a6adc8; }
input { background: #11111b; color: #cdd6f4; border: 1px solid #45475a; border-radius: 8px; padding: 10px 12px; font-size: 16px; }
#code { letter-spacing: 3px; font-family: ui-monospace, Consolas, monospace; font-size: 20px; text-transform: uppercase; }
input:focus { outline: 2px solid #89b4fa; border-color: #89b4fa; }
button { background: #89b4fa; color: #11111b; border: 0; border-radius: 8px; padding: 11px; font-weight: 600; font-size: 15px; cursor: pointer; }
button:disabled { opacity: .6; cursor: default; }
#msg { min-height: 1.5em; margin: 0; font-size: 14px; }
#msg.bad { color: #f38ba8; }
#msg.good { color: #a6e3a1; }
.note { font-size: 13px; color: #9399b2; border-left: 3px solid #fab387; padding-left: 10px; }
`

export const PAIR_JS = `
(function () {
  var form = document.getElementById('pair');
  var msg = document.getElementById('msg');
  var say = function (t, cls) { msg.textContent = t; msg.className = cls || ''; };
  // already paired (opened from a link on another site, which leaves the cookie out): go in
  fetch('/api/session', { credentials: 'same-origin' }).then(function (r) { if (r.ok) location.replace('/'); }).catch(function () {});
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = form.querySelector('button');
    btn.disabled = true;
    say('Pairing...');
    fetch('/api/pair', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-KN': '1' },
      body: JSON.stringify({ code: document.getElementById('code').value, name: document.getElementById('name').value })
    }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { r: r, j: j }; }); })
      .then(function (x) {
        if (x.r.ok && x.j.ok) { say('Paired. Opening the app...', 'good'); location.replace('/'); return; }
        say(x.j.error || 'That did not work.', 'bad');
        btn.disabled = false;
      })
      .catch(function () { say('The host did not answer.', 'bad'); btn.disabled = false; });
  });
})();
`
