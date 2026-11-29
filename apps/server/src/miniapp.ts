// The Homing Telegram Mini App: a self-contained page served at /tg/.
//
// It is kept as a single string (no build step, travels inside the server
// bundle). Its inline script uses string concatenation and plain quotes only
// -- no backticks and no ${...} -- so the whole page can live in this template
// literal without escaping.

export const MINIAPP_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Homing</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
  :root {
    --bg: #0f1216; --card: #171c22; --fg: #f3f5f7; --muted: #9aa6b2;
    --accent: #4aa8ff; --accent-ink: #04121f; --ok: #37d39b; --warn: #ffb020; --line: #27303a;
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body { margin: 0; height: 100%; }
  body {
    background: var(--tg-theme-bg-color, var(--bg));
    color: var(--tg-theme-text-color, var(--fg));
    font: 16px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif;
    padding: env(safe-area-inset-top) 16px env(safe-area-inset-bottom);
    display: flex; flex-direction: column; min-height: 100%;
  }
  header { padding: 14px 2px 8px; }
  .brand { font-weight: 700; font-size: 20px; letter-spacing: .2px; }
  .status { color: var(--tg-theme-hint-color, var(--muted)); font-size: 14px; margin-top: 2px; min-height: 18px; }
  main { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 18px; padding-top: 8px; }
  .dial {
    position: relative; width: min(74vw, 300px); aspect-ratio: 1; border-radius: 50%;
    background: var(--tg-theme-secondary-bg-color, var(--card));
    border: 1px solid var(--line);
    display: grid; place-items: center; box-shadow: 0 10px 40px rgba(0,0,0,.25);
  }
  .dial svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  #needle { transform-box: fill-box; transform-origin: 50% 50%; transition: transform .35s ease; }
  .center { position: relative; text-align: center; z-index: 2; }
  .dist { font-size: 40px; font-weight: 700; line-height: 1; }
  .dist small { font-size: 16px; font-weight: 600; color: var(--tg-theme-hint-color, var(--muted)); }
  .sub { color: var(--tg-theme-hint-color, var(--muted)); font-size: 13px; margin-top: 6px; min-height: 16px; }
  .who { font-size: 16px; font-weight: 600; min-height: 20px; text-align: center; }
  .who.close { color: var(--ok); }
  .actions { width: 100%; max-width: 420px; display: flex; flex-direction: column; gap: 10px; }
  .btn {
    appearance: none; border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px;
    font-size: 16px; font-weight: 600; color: var(--tg-theme-text-color, var(--fg));
    background: var(--tg-theme-secondary-bg-color, var(--card)); cursor: pointer;
  }
  .btn.primary { background: var(--tg-theme-button-color, var(--accent)); color: var(--tg-theme-button-text-color, var(--accent-ink)); border-color: transparent; }
  .btn.ghost { background: transparent; }
  .btn[disabled] { opacity: .55; }
  .hint { color: var(--tg-theme-hint-color, var(--muted)); font-size: 13px; text-align: center; min-height: 16px; margin: 2px 0 10px; }
  .toast {
    position: fixed; left: 50%; bottom: calc(18px + env(safe-area-inset-bottom)); transform: translateX(-50%);
    background: var(--ok); color: #04231a; padding: 10px 16px; border-radius: 999px; font-weight: 600;
    opacity: 0; transition: opacity .2s; pointer-events: none; z-index: 10; max-width: 90vw;
  }
  .toast.show { opacity: 1; }
  .toast.err { background: var(--warn); color: #231a04; }
</style>
</head>
<body>
  <header>
    <div class="brand">Homing</div>
    <div id="status" class="status">Starting&hellip;</div>
  </header>
  <main>
    <div class="dial">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="47" fill="none" stroke="var(--line)" stroke-width="1"></circle>
        <g id="needle" opacity="0.25">
          <path d="M50 12 L61 54 L50 47 L39 54 Z" fill="var(--accent)"></path>
          <circle cx="50" cy="50" r="3.2" fill="var(--accent)"></circle>
        </g>
      </svg>
      <div class="center">
        <div class="dist" id="dist">&mdash;</div>
        <div class="sub" id="sub"></div>
      </div>
    </div>
    <div id="who" class="who"></div>
    <div class="actions">
      <button id="see" class="btn primary" hidden>I see you &#128075;</button>
      <button id="invite" class="btn">Invite a friend</button>
      <button id="enable" class="btn" hidden>Enable location</button>
      <button id="compass" class="btn ghost" hidden>Enable compass</button>
    </div>
    <p class="hint" id="hint"></p>
  </main>
  <div id="toast" class="toast"></div>

<script>
(function () {
  'use strict';
  var tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  if (tg) { try { tg.ready(); tg.expand(); } catch (e) {} }

  var $ = function (id) { return document.getElementById(id); };
  var TOKEN_KEY = 'homing_tg_token';
  var token = null;
  try { token = localStorage.getItem(TOKEN_KEY); } catch (e) {}

  var myFix = null;         // {lat, lon, accuracy, heading, speed, at}
  var heading = 0;          // degrees the wearer faces/moves, 0 = north
  var headingKnown = false;
  var friend = null;        // nearest sharing friend from /api/state
  var lastPost = 0;
  var authing = false;

  function setStatus(t) { $('status').textContent = t; }
  function setHint(t) { $('hint').textContent = t || ''; }
  function toast(msg, isErr) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'toast show' + (isErr ? ' err' : '');
    setTimeout(function () { el.className = 'toast'; }, 2200);
  }

  function headers() {
    var h = { 'content-type': 'application/json' };
    if (token) h.authorization = 'Bearer ' + token;
    return h;
  }

  // ---- auth: trade the Telegram initData for a device token ----
  function signIn() {
    if (authing) return Promise.resolve(false);
    authing = true;
    var initData = tg ? tg.initData : '';
    return fetch('/api/tg/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ initData: initData }) })
      .then(function (r) { return r.ok ? r.json() : r.json().then(function (j) { throw new Error(j && j.error ? j.error : 'sign-in failed'); }); })
      .then(function (data) {
        token = data.token;
        try { localStorage.setItem(TOKEN_KEY, token); } catch (e) {}
        authing = false;
        return true;
      })
      .catch(function (err) {
        authing = false;
        if (!tg || !initData) setStatus('Open Homing from inside Telegram to sign in.');
        else setStatus(err.message || 'Could not sign in.');
        return false;
      });
  }

  function ensureAuth() {
    if (token) return Promise.resolve(true);
    return signIn();
  }

  // ---- location ----
  function postMyLocation() {
    if (!token || !myFix) return;
    var now = Date.now();
    if (now - lastPost < 2000) return;
    lastPost = now;
    var body = { lat: myFix.lat, lon: myFix.lon };
    if (myFix.accuracy != null) body.accuracy = myFix.accuracy;
    if (myFix.heading != null) body.heading = myFix.heading;
    if (myFix.speed != null) body.speed = myFix.speed;
    fetch('/api/me/location', { method: 'POST', headers: headers(), body: JSON.stringify(body) }).catch(function () {});
  }

  function onPosition(p) {
    var c = p.coords;
    myFix = {
      lat: c.latitude, lon: c.longitude,
      accuracy: c.accuracy != null ? c.accuracy : undefined,
      heading: (c.heading != null && !isNaN(c.heading)) ? c.heading : undefined,
      speed: (c.speed != null && !isNaN(c.speed)) ? c.speed : undefined,
      at: Date.now()
    };
    // If we have no compass, use the direction of travel when moving.
    if (!headingKnown && myFix.heading != null && myFix.speed != null && myFix.speed > 0.4) heading = myFix.heading;
    $('enable').hidden = true;
    postMyLocation();
    render();
  }

  function onPositionError(err) {
    if (err && err.code === 1) {
      setStatus('Location permission is off. Tap "Enable location".');
      $('enable').hidden = false;
    } else {
      setStatus('Waiting for a GPS fix&hellip;');
    }
  }

  function startLocation() {
    if (!('geolocation' in navigator)) { setStatus('This device has no location.'); return; }
    navigator.geolocation.watchPosition(onPosition, onPositionError, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }

  // ---- compass (optional, makes the arrow point relative to where you face) ----
  function onOrient(e) {
    var h = null;
    if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;       // iOS
    else if (e.absolute === true && typeof e.alpha === 'number') h = 360 - e.alpha;    // Android absolute
    if (h != null && !isNaN(h)) { heading = h; headingKnown = true; render(); }
  }

  function enableCompass() {
    var DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === 'function') {
      DOE.requestPermission().then(function (state) {
        if (state === 'granted') { window.addEventListener('deviceorientation', onOrient, true); $('compass').hidden = true; }
        else toast('Compass permission denied', true);
      }).catch(function () {});
    } else if ('ondeviceorientationabsolute' in window) {
      window.addEventListener('deviceorientationabsolute', onOrient, true); $('compass').hidden = true;
    } else if (DOE) {
      window.addEventListener('deviceorientation', onOrient, true); $('compass').hidden = true;
    } else {
      toast('No compass on this device', true);
    }
  }

  // ---- geo math ----
  function toRad(d) { return d * Math.PI / 180; }
  function distMeters(a, b) {
    var R = 6371000;
    var dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
    var la1 = toRad(a.lat), la2 = toRad(b.lat);
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function bearingDeg(a, b) {
    var la1 = toRad(a.lat), la2 = toRad(b.lat), dLon = toRad(b.lon - a.lon);
    var y = Math.sin(dLon) * Math.cos(la2);
    var x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
    var brng = Math.atan2(y, x) * 180 / Math.PI;
    return (brng + 360) % 360;
  }
  function fmtDist(m) {
    if (m < 1000) return { n: String(Math.round(m)), u: 'm' };
    return { n: (m / 1000).toFixed(m < 10000 ? 1 : 0), u: 'km' };
  }
  function fmtEta(m, speed) {
    var v = (speed && speed > 0.4) ? speed : 1.4; // walking pace fallback
    var mins = m / v / 60;
    if (mins < 1) return 'under a minute away';
    if (mins < 60) return 'about ' + Math.round(mins) + ' min away';
    return 'over an hour away';
  }

  // ---- polling + render ----
  function poll() {
    if (!token) return;
    fetch('/api/state', { headers: headers() })
      .then(function (r) {
        if (r.status === 401) { token = null; try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} return null; }
        return r.ok ? r.json() : null;
      })
      .then(function (data) {
        if (!data) return;
        var list = data.friends || [];
        if (myFix && list.length) {
          list.sort(function (a, b) { return distMeters(myFix, a.fix) - distMeters(myFix, b.fix); });
        }
        friend = list.length ? list[0] : null;
        render(data);
      })
      .catch(function () {});
  }

  function render(data) {
    var needle = $('needle');
    if (!friend) {
      needle.setAttribute('opacity', '0.25');
      needle.setAttribute('transform', 'rotate(0)');
      $('dist').innerHTML = '&mdash;';
      $('sub').textContent = '';
      $('who').textContent = '';
      $('who').className = 'who';
      $('see').hidden = true;
      if (token) setStatus(myFix ? 'Waiting for a friend to share their live location.' : 'Getting your location&hellip;');
      return;
    }
    if (!myFix) {
      setStatus('Getting your location&hellip;');
      $('enable').hidden = ('geolocation' in navigator) ? $('enable').hidden : false;
      return;
    }
    var d = distMeters(myFix, friend.fix);
    var brg = bearingDeg(myFix, friend.fix);
    var rot = ((brg - heading) + 360) % 360;
    needle.setAttribute('opacity', '1');
    needle.setAttribute('transform', 'rotate(' + rot.toFixed(0) + ')');
    var f = fmtDist(d);
    $('dist').innerHTML = f.n + ' <small>' + f.u + '</small>';
    $('sub').textContent = headingKnown ? 'turn until the arrow points up' : 'north-up (enable compass to steer)';
    var close = d <= 30;
    $('who').textContent = close ? ('Look up — ' + friend.name + ' is right here') : (friend.name + ' · ' + fmtEta(d, myFix.speed));
    $('who').className = close ? 'who close' : 'who';
    $('see').hidden = false;
    setStatus('Tracking ' + friend.name + (myFix.accuracy ? ' · your GPS ±' + Math.round(myFix.accuracy) + ' m' : ''));
    if (!headingKnown) $('compass').hidden = false;
  }

  // ---- actions ----
  $('see').addEventListener('click', function () {
    if (!friend) return;
    $('see').disabled = true;
    fetch('/api/reply', { method: 'POST', headers: headers(), body: JSON.stringify({ friendId: friend.id, replyId: 'see' }) })
      .then(function (r) { return r.ok ? r.json() : r.json().then(function (j) { throw new Error(j && j.error ? j.error : 'could not send'); }); })
      .then(function () { toast('Sent "I see you" to ' + friend.name); })
      .catch(function (err) { toast(err.message || 'Could not send', true); })
      .then(function () { $('see').disabled = false; });
  });

  $('invite').addEventListener('click', function () {
    $('invite').disabled = true;
    fetch('/api/invite', { method: 'POST', headers: headers() })
      .then(function (r) { return r.ok ? r.json() : r.json().then(function (j) { throw new Error(j && j.error ? j.error : 'could not create a link'); }); })
      .then(function (data) {
        var text = 'Open this and share your live location so I can find you:';
        var shareUrl = 'https://t.me/share/url?url=' + encodeURIComponent(data.url) + '&text=' + encodeURIComponent(text);
        if (tg && tg.openTelegramLink) tg.openTelegramLink(shareUrl);
        else window.open(shareUrl, '_blank');
      })
      .catch(function (err) { toast(err.message || 'Could not create a link', true); })
      .then(function () { $('invite').disabled = false; });
  });

  $('enable').addEventListener('click', function () { $('enable').hidden = true; startLocation(); });
  $('compass').addEventListener('click', enableCompass);

  // ---- boot ----
  setStatus('Signing you in…');
  ensureAuth().then(function (ok) {
    if (!ok) return;
    setStatus('Getting your location…');
    startLocation();
    poll();
    setInterval(poll, 2000);
  });
})();
</script>
</body>
</html>`
