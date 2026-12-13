try {
  var t = localStorage.getItem('crm-theme');
  var sys = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  var dark = (t || sys) === 'dark';
  if (dark) document.documentElement.classList.add('dark');
  // Status bar matches the header surface (see --surface in globals.css).
  var tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.setAttribute('content', dark ? '#1D1F1F' : '#FFFFFF');
} catch (e) {}
try {
  var lang = localStorage.getItem('crm-lang') || 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  if (lang === 'ar') document.documentElement.classList.add('lang-ar');
} catch (e) {}
try {
  // Mark the document when running as an INSTALLED app (home-screen / standalone)
  // vs. a normal browser tab. Runs before first paint so the native launch
  // screen and app-only touch behaviours apply with no flash. The website in a
  // regular browser keeps normal website behaviour.
  var standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    window.navigator.standalone === true;
  if (standalone) document.documentElement.classList.add('pwa-standalone');
} catch (e) {}
try {
  // Chrome fires beforeinstallprompt once, often before React mounts. Catch it
  // here so the landing page's Install button always has it.
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    window.__installPrompt = e;
    window.dispatchEvent(new CustomEvent('install-prompt-ready'));
  });
  window.addEventListener('appinstalled', function () { window.__installPrompt = null; });
} catch (e) {}
try {
  // Liquid Glass lens: SVG refraction through `backdrop-filter: url()` renders
  // only in Chromium (WebKit and Gecko parse it but draw nothing), and every
  // browser on iOS is WebKit. Gate on that plus enough hardware to filter the
  // backdrop every frame; everywhere else the glass keeps its blur, rim and
  // sheen layers. localStorage 'crm-glass' = 'on' | 'off' overrides.
  var pref = localStorage.getItem('crm-glass');
  var ua = navigator.userAgent || '';
  var brands = (navigator.userAgentData && navigator.userAgentData.brands) || [];
  // Edge and Opera are Chromium too; Safari and Firefox never claim Chrome/.
  var chromium = brands.some(function (b) { return /Chromium/.test(b.brand); }) || /Chrome\/\d+/.test(ua);
  var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var lowEnd = (navigator.hardwareConcurrency || 8) < 4 || (navigator.deviceMemory || 8) < 4;
  var lessGlass = window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
  // Never on touch screens: Chromium runs SVG backdrop filters on the CPU, so
  // on a phone the tab bar re-refracted every scroll frame and dragged the
  // whole page down. (The only lensed surface is that phone tab bar.)
  var touch = window.matchMedia('(pointer: coarse)').matches;
  var supports = window.CSS && CSS.supports && CSS.supports('backdrop-filter', 'url(#lg) blur(1px)');
  var on = pref === 'on' || (pref !== 'off' && chromium && !ios && !touch && !lowEnd && !lessGlass && supports);
  if (on) document.documentElement.classList.add('lg-refract');
} catch (e) {}
