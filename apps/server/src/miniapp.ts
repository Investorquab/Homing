// The Homing Telegram Mini App: a self-contained page served at /tg/.
//
// Kept as one string (no build step; travels inside the server bundle). Its
// inline script uses string concatenation and plain quotes only -- no
// backticks and no ${...} -- so the whole page lives in this template literal
// without escaping.

export const MINIAPP_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Homing</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
  :root {
    --bg:#0f1216; --card:#171c22; --fg:#f3f5f7; --muted:#9aa6b2;
    --accent:#4aa8ff; --accent-ink:#04121f; --ok:#37d39b; --warn:#ffb020; --line:#27303a;
  }
  * { box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
  html,body { margin:0; height:100%; }
  body {
    background: var(--tg-theme-bg-color, var(--bg));
    color: var(--tg-theme-text-color, var(--fg));
    font: 16px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif;
    padding: env(safe-area-inset-top) 16px env(safe-area-inset-bottom);
    display:flex; flex-direction:column; min-height:100%;
  }
  header { padding:14px 2px 6px; }
  .brand { font-weight:700; font-size:20px; letter-spacing:.2px; display:flex; align-items:center; gap:8px; }
  .dot { width:8px; height:8px; border-radius:50%; background:var(--muted); }
  .dot.live { background:var(--ok); box-shadow:0 0 0 4px rgba(55,211,155,.18); }
  .status { color:var(--tg-theme-hint-color,var(--muted)); font-size:13.5px; margin-top:3px; min-height:17px; }
  main { flex:1; display:flex; flex-direction:column; align-items:center; gap:16px; padding-top:6px; }
  .dial {
    position:relative; width:min(66vw,260px); aspect-ratio:1; border-radius:50%;
    background: var(--tg-theme-secondary-bg-color, var(--card)); border:1px solid var(--line);
    display:grid; place-items:center; box-shadow:0 10px 40px rgba(0,0,0,.25);
  }
  .dial svg { position:absolute; inset:0; width:100%; height:100%; }
  #needle { transform-box:fill-box; transform-origin:50% 50%; transition:transform .35s ease; }
  .center { position:relative; text-align:center; z-index:2; }
  .dist { font-size:38px; font-weight:700; line-height:1; }
  .dist small { font-size:15px; font-weight:600; color:var(--tg-theme-hint-color,var(--muted)); }
  .subdial { color:var(--tg-theme-hint-color,var(--muted)); font-size:12px; margin-top:6px; min-height:14px; }
  .who { font-size:17px; font-weight:600; min-height:22px; text-align:center; }
  .who.close { color:var(--ok); }
  .panel { width:100%; max-width:460px; display:flex; flex-direction:column; gap:12px; }
  .card { background:var(--tg-theme-secondary-bg-color,var(--card)); border:1px solid var(--line); border-radius:14px; padding:14px 16px; }
  .card h2 { margin:0 0 8px; font-size:15px; }
  .steps { margin:0; padding-left:18px; color:var(--tg-theme-hint-color,var(--muted)); font-size:14px; }
  .steps li { margin:4px 0; }
  .replies { display:flex; flex-wrap:wrap; gap:8px; justify-content:center; }
  .chip {
    appearance:none; border:1px solid var(--line); border-radius:999px; padding:9px 13px; font-size:14px; font-weight:600;
    color:var(--tg-theme-text-color,var(--fg)); background:var(--tg-theme-secondary-bg-color,var(--card)); cursor:pointer;
  }
  .chip.primary { background:var(--tg-theme-button-color,var(--accent)); color:var(--tg-theme-button-text-color,var(--accent-ink)); border-color:transparent; }
  .actions { width:100%; max-width:460px; display:flex; flex-direction:column; gap:10px; margin-top:2px; }
  .btn {
    appearance:none; border:1px solid var(--line); border-radius:12px; padding:14px 16px; font-size:16px; font-weight:600;
    color:var(--tg-theme-text-color,var(--fg)); background:var(--tg-theme-secondary-bg-color,var(--card)); cursor:pointer;
  }
  .btn.primary { background:var(--tg-theme-button-color,var(--accent)); color:var(--tg-theme-button-text-color,var(--accent-ink)); border-color:transparent; }
  .btn.ghost { background:transparent; }
  .btn[disabled] { opacity:.55; }
  .hint { color:var(--tg-theme-hint-color,var(--muted)); font-size:13px; text-align:center; min-height:15px; margin:0 0 10px; }
  [hidden] { display:none !important; }
  .toast {
    position:fixed; left:50%; bottom:calc(18px + env(safe-area-inset-bottom)); transform:translateX(-50%);
    background:var(--ok); color:#04231a; padding:10px 16px; border-radius:999px; font-weight:600; opacity:0;
    transition:opacity .2s; pointer-events:none; z-index:10; max-width:90vw; text-align:center;
  }
  .toast.show { opacity:1; }
  .toast.err { background:var(--warn); color:#231a04; }
</style>
</head>
<body>
  <header>
    <div class="brand"><span id="dot" class="dot"></span> Homing</div>
    <div id="status" class="status">Starting&hellip;</div>
  </header>
  <main>
    <div class="dial">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="47" fill="none" stroke="var(--line)" stroke-width="1"></circle>
        <g id="needle" opacity="0.22">
          <path d="M50 12 L61 54 L50 47 L39 54 Z" fill="var(--accent)"></path>
          <circle cx="50" cy="50" r="3.2" fill="var(--accent)"></circle>
        </g>
      </svg>
      <div class="center">
        <div class="dist" id="dist">&mdash;</div>
        <div class="subdial" id="subdial"></div>
      </div>
    </div>
    <div id="who" class="who"></div>

    <div class="panel">
      <div id="replies" class="replies" hidden></div>

      <div id="intro" class="card" hidden>
        <h2>Find a friend in the crowd</h2>
        <ol class="steps">
          <li>Tap <b>Invite a friend</b> and send them the link.</li>
          <li>They open it and tap <b>Share&nbsp;Live&nbsp;Location</b> in Telegram &mdash; no app to install.</li>
          <li>The arrow above points straight at them, with the distance. Walk until it points up.</li>
        </ol>
      </div>
    </div>

    <div class="actions">
      <button id="invite" class="btn primary">Invite a friend</button>
      <button id="enable" class="btn" hidden>Enable location</button>
      <button id="compass" class="btn ghost" hidden>Enable compass</button>
    </div>
    <p class="hint" id="hint"></p>
  </main>
  <div id="toast" class="toast"></div>

<script>
(function () {
  'use strict';
  var tg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;
  if (tg) {
    try {
      tg.ready(); tg.expand();
      if (tg.setHeaderColor) tg.setHeaderColor('secondary_bg_color');
    } catch (e) {}
  }

  var $ = function (id) { return document.getElementById(id); };
  var TOKEN_KEY = 'homing_tg_token';
  var token = null;
  try { token = localStorage.getItem(TOKEN_KEY); } catch (e) {}

  var myFix = null, heading = 0, headingKnown = false;
  var friend = null, waiting = [], lastPost = 0, authing = false;
  var usingLM = false;

  var REPLIES = [
    { id: 'see', label: 'I see you \u{1F44B}', primary: true },
    { id: 'coming', label: 'On my way' },
    { id: 'wait', label: 'Wait there' },
    { id: 'come', label: 'Come to me' },
    { id: 'late', label: '5 more min' }
  ];

  function num(v) { return (typeof v === 'number' && !isNaN(v)) ? v : undefined; }
  function setStatus(t) { $('status').innerHTML = t; }
  function setLive(on) { $('dot').className = on ? 'dot live' : 'dot'; }
  function toast(msg, isErr) {
    var el = $('toast'); el.textContent = msg; el.className = 'toast show' + (isErr ? ' err' : '');
    setTimeout(function () { el.className = 'toast'; }, 2300);
  }
  function headers() { var h = { 'content-type': 'application/json' }; if (token) h.authorization = 'Bearer ' + token; return h; }
  function showEnable(label) { var b = $('enable'); b.textContent = label; b.hidden = false; }

  // ---------- sign in with Telegram initData ----------
  function signIn() {
    if (authing) return Promise.resolve(false);
    authing = true;
    var initData = tg ? tg.initData : '';
    return fetch('/api/tg/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ initData: initData }) })
      .then(function (r) { return r.ok ? r.json() : r.json().then(function (j) { throw new Error(j && j.error ? j.error : 'sign-in failed'); }); })
      .then(function (data) { token = data.token; try { localStorage.setItem(TOKEN_KEY, token); } catch (e) {} authing = false; return true; })
      .catch(function (err) {
        authing = false;
        setStatus((!tg || !initData) ? 'Open Homing from the menu button inside Telegram.' : (err.message || 'Could not sign in.'));
        return false;
      });
  }
  function ensureAuth() { return token ? Promise.resolve(true) : signIn(); }

  // ---------- my location: Telegram LocationManager first (works on iOS), else browser ----------
  function onFix(f) {
    myFix = { lat: f.lat, lon: f.lon, accuracy: num(f.accuracy), heading: num(f.heading), speed: num(f.speed), at: Date.now() };
    if (!headingKnown && myFix.heading != null && myFix.speed != null && myFix.speed > 0.4) heading = myFix.heading;
    $('enable').hidden = true;
    postMyLocation();
    render();
  }
  function postMyLocation() {
    if (!token || !myFix) return;
    var now = Date.now(); if (now - lastPost < 2000) return; lastPost = now;
    var body = { lat: myFix.lat, lon: myFix.lon };
    if (myFix.accuracy != null) body.accuracy = myFix.accuracy;
    if (myFix.heading != null) body.heading = myFix.heading;
    if (myFix.speed != null) body.speed = myFix.speed;
    fetch('/api/me/location', { method: 'POST', headers: headers(), body: JSON.stringify(body) }).catch(function () {});
  }

  function startLocation() {
    var lm = (tg && tg.LocationManager) ? tg.LocationManager : null;
    var canLM = !!(lm && tg.isVersionAtLeast && tg.isVersionAtLeast('8.0'));
    if (canLM) {
      usingLM = true;
      lm.init(function () {
        if (!lm.isLocationAvailable) { usingLM = false; startGeo(); return; }
        pollLM(lm); setInterval(function () { pollLM(lm); }, 3000);
      });
    } else {
      startGeo();
    }
  }
  function pollLM(lm) {
    lm.getLocation(function (loc) {
      if (loc && typeof loc.latitude === 'number') {
        onFix({ lat: loc.latitude, lon: loc.longitude, accuracy: loc.horizontal_accuracy, heading: loc.course, speed: loc.speed });
      } else if (lm.isAccessRequested && !lm.isAccessGranted) {
        setStatus('Location is turned off for Homing.');
        showEnable('Turn on location');
      }
    });
  }
  function startGeo() {
    if (!('geolocation' in navigator)) { setStatus('This device has no location.'); return; }
    navigator.geolocation.watchPosition(
      function (p) { var c = p.coords; onFix({ lat: c.latitude, lon: c.longitude, accuracy: c.accuracy, heading: c.heading, speed: c.speed }); },
      function (err) {
        if (err && err.code === 1) { setStatus('Location permission is off.'); showEnable('Enable location'); }
        else setStatus('Waiting for a GPS fix&hellip;');
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 }
    );
  }

  // ---------- compass (optional) ----------
  function onOrient(e) {
    var h = null;
    if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
    else if (e.absolute === true && typeof e.alpha === 'number') h = 360 - e.alpha;
    if (h != null && !isNaN(h)) { heading = h; headingKnown = true; render(); }
  }
  function enableCompass() {
    var DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === 'function') {
      DOE.requestPermission().then(function (s) { if (s === 'granted') { window.addEventListener('deviceorientation', onOrient, true); $('compass').hidden = true; } else toast('Compass permission denied', true); }).catch(function () {});
    } else if ('ondeviceorientationabsolute' in window) { window.addEventListener('deviceorientationabsolute', onOrient, true); $('compass').hidden = true; }
    else if (DOE) { window.addEventListener('deviceorientation', onOrient, true); $('compass').hidden = true; }
    else toast('No compass on this device', true);
  }

  // ---------- geo ----------
  function toRad(d) { return d * Math.PI / 180; }
  function distMeters(a, b) {
    var R = 6371000, dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon), la1 = toRad(a.lat), la2 = toRad(b.lat);
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function bearingDeg(a, b) {
    var la1 = toRad(a.lat), la2 = toRad(b.lat), dLon = toRad(b.lon - a.lon);
    var y = Math.sin(dLon) * Math.cos(la2), x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function fmtDist(m) { return m < 1000 ? { n: String(Math.round(m)), u: 'm' } : { n: (m / 1000).toFixed(m < 10000 ? 1 : 0), u: 'km' }; }
  function fmtEta(m, speed) {
    var v = (speed && speed > 0.4) ? speed : 1.4, mins = m / v / 60;
    if (mins < 1) return 'under a minute away';
    if (mins < 60) return 'about ' + Math.round(mins) + ' min away';
    return 'over an hour away';
  }

  // ---------- replies ----------
  function buildReplies() {
    var box = $('replies'); box.innerHTML = '';
    REPLIES.forEach(function (r) {
      var b = document.createElement('button');
      b.className = 'chip' + (r.primary ? ' primary' : '');
      b.textContent = r.label;
      b.addEventListener('click', function () { sendReply(r.id, b); });
      box.appendChild(b);
    });
  }
  function sendReply(id, btn) {
    if (!friend) return;
    btn.disabled = true;
    fetch('/api/reply', { method: 'POST', headers: headers(), body: JSON.stringify({ friendId: friend.id, replyId: id }) })
      .then(function (r) { return r.ok ? r.json() : r.json().then(function (j) { throw new Error(j && j.error ? j.error : 'could not send'); }); })
      .then(function () { toast('Sent to ' + friend.name); })
      .catch(function (e) { toast(e.message || 'Could not send', true); })
      .then(function () { btn.disabled = false; });
  }

  // ---------- poll + render ----------
  function poll() {
    if (!token) return;
    fetch('/api/state', { headers: headers() })
      .then(function (r) { if (r.status === 401) { token = null; try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} signIn(); return null; } return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        var list = data.friends || [];
        if (myFix && list.length) list.sort(function (a, b) { return distMeters(myFix, a.fix) - distMeters(myFix, b.fix); });
        friend = list.length ? list[0] : null;
        waiting = data.waiting || [];
        render();
      })
      .catch(function () {});
  }

  function render() {
    var needle = $('needle');
    if (friend && myFix) {
      setLive(true);
      var d = distMeters(myFix, friend.fix), brg = bearingDeg(myFix, friend.fix), rot = ((brg - heading) + 360) % 360;
      needle.setAttribute('opacity', '1'); needle.setAttribute('transform', 'rotate(' + rot.toFixed(0) + ')');
      var f = fmtDist(d);
      $('dist').innerHTML = f.n + ' <small>' + f.u + '</small>';
      $('subdial').textContent = headingKnown ? 'walk until the arrow points up' : 'north-up — enable compass to steer';
      var close = d <= 30;
      $('who').textContent = close ? ('Look up — ' + friend.name + ' is right here') : (friend.name + ' · ' + fmtEta(d, myFix.speed));
      $('who').className = close ? 'who close' : 'who';
      $('replies').hidden = false; $('intro').hidden = true;
      $('invite').textContent = 'Invite another friend'; $('invite').className = 'btn ghost';
      $('compass').hidden = headingKnown;
      setStatus('Tracking ' + friend.name + (myFix.accuracy ? ' · GPS ±' + Math.round(myFix.accuracy) + ' m' : ''));
      return;
    }
    // no one to point at yet
    setLive(false);
    needle.setAttribute('opacity', '0.22'); needle.setAttribute('transform', 'rotate(0)');
    $('dist').innerHTML = '&mdash;'; $('subdial').textContent = '';
    $('replies').hidden = true; $('compass').hidden = true;
    $('invite').textContent = 'Invite a friend'; $('invite').className = 'btn primary';
    if (waiting.length) {
      $('who').textContent = waiting[0] + ' accepted — waiting for them to share';
      $('who').className = 'who';
      $('intro').hidden = true;
      setStatus(myFix ? 'Ask ' + waiting[0] + ' to tap Share Live Location in Telegram.' : 'Getting your location…');
    } else {
      $('who').textContent = '';
      $('intro').hidden = false;
      setStatus(myFix ? 'Ready. Invite a friend to begin.' : 'Getting your location…');
    }
  }

  // ---------- actions ----------
  $('invite').addEventListener('click', function () {
    $('invite').disabled = true;
    fetch('/api/invite', { method: 'POST', headers: headers() })
      .then(function (r) { return r.ok ? r.json() : r.json().then(function (j) { throw new Error(j && j.error ? j.error : 'could not create a link'); }); })
      .then(function (data) {
        var text = 'Open this and share your live location so I can find you:';
        var shareUrl = 'https://t.me/share/url?url=' + encodeURIComponent(data.url) + '&text=' + encodeURIComponent(text);
        if (tg && tg.openTelegramLink) tg.openTelegramLink(shareUrl); else window.open(shareUrl, '_blank');
      })
      .catch(function (e) { toast(e.message || 'Could not create a link', true); })
      .then(function () { $('invite').disabled = false; });
  });
  $('enable').addEventListener('click', function () {
    var lm = (tg && tg.LocationManager) ? tg.LocationManager : null;
    if (usingLM && lm && lm.openSettings) lm.openSettings(); else startGeo();
  });
  $('compass').addEventListener('click', enableCompass);

  // ---------- boot ----------
  buildReplies();
  setStatus('Signing you in…');
  ensureAuth().then(function (ok) {
    if (!ok) { render(); return; }
    setStatus('Getting your location…');
    startLocation();
    poll(); setInterval(poll, 2000);
  });
})();
</script>
</body>
</html>`
