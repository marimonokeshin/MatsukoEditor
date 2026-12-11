/* デスクトップ版：タイトルバーと画面の上の帯を一体にする（Matsuko Editor・Scenario Writer・Yahibo Studio Portal で共通）
   - Mac：OS の信号（閉じる・しまう・拡大）は帯の左に重ねて出る（Rust の apps.rs）。帯の左をあける
   - Windows・Linux：OS の枠はない。帯の右に「最小化・最大化・閉じる」を出す
   - 帯のボタン・入力欄でないところをドラッグするとウインドウが動き、ダブルクリックで最大化する
   ブラウザ版では何もしない。使い方：MTB.init(帯の要素) を、帯を描き直すたびに呼ぶ（何度呼んでもよい） */
(function () {
  var T = window.__TAURI_INTERNALS__;
  var ua = navigator.userAgent || '';
  var OS = /Mac OS X|Macintosh/.test(ua) ? 'mac' : /Windows/.test(ua) ? 'win' : 'linux';
  function label() { try { return T.metadata.currentWindow.label; } catch (e) { return 'main'; } }
  function win(cmd) { return T.invoke('plugin:window|' + cmd, { label: label() }); }
  var ICON = {
    min: '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M0 5.5h10" stroke="currentColor" stroke-width="1"/></svg>',
    max: '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1"/></svg>',
    res: '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M2.5 2.5V.5h7v7h-2" fill="none" stroke="currentColor" stroke-width="1"/><rect x=".5" y="2.5" width="7" height="7" fill="none" stroke="currentColor" stroke-width="1"/></svg>',
    close: '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M.5 .5l9 9M9.5 .5l-9 9" stroke="currentColor" stroke-width="1.1"/></svg>'
  };
  var CSS = '.mtb-mac{padding-left:calc(84px / var(--mtbz,1))!important}.mtb-mac.mtb-fs{padding-left:20px!important}' +
    '.mtb-ctl{display:flex;align-self:stretch;margin-left:8px;flex:none}' +
    '.mtb-ctl button{width:calc(46px / var(--mtbz,1));height:100%;padding:0;border:0;border-radius:0;background:none;color:inherit;display:flex;align-items:center;justify-content:center;cursor:default}.mtb-ctl svg{width:calc(10px / var(--mtbz,1));height:calc(10px / var(--mtbz,1))}' +
    '.mtb-ctl button:hover{background:rgba(128,128,128,.22)}.mtb-ctl button.mtb-x:hover{background:#c42b1c;color:#fff}' +
    '.mtb-bar{-webkit-user-select:none;user-select:none}.mtb-has{padding-right:0!important;flex-wrap:nowrap!important}';
  var maxed = false, bars = [], fs = false;
  function sync() {
    win('is_maximized').then(function (m) { maxed = !!m; bars.forEach(paint); }).catch(function () {});
    if (OS === 'mac') win('is_fullscreen').then(function (f) { fs = !!f; bars.forEach(function (b) { b.classList.toggle('mtb-fs', fs); }); }).catch(function () {});
  }
  function paint(bar) {
    var b = bar.querySelector('.mtb-ctl [data-mtb="max"]');
    if (!b) return;
    var t = maxed ? '元のサイズに戻す' : '最大化';
    b.innerHTML = maxed ? ICON.res : ICON.max; b.title = t; b.setAttribute('aria-label', t);
  }
  function btn(k, t, cls) { return '<button type="button" data-mtb="' + k + '"' + (cls ? ' class="' + cls + '"' : '') + ' title="' + t + '" aria-label="' + t + '">' + ICON[k] + '</button>'; }
  /* ボタン・入力欄・リンクなど、押して使うもの（ここからはドラッグしない） */
  var LIVE = 'button,a,input,select,textarea,label,[role=button],[role=menuitem],[contenteditable=true],[data-nodrag],.mtb-ctl';
  function init(bar) {
    if (!T || !bar) return;
    if (!init.css) { var st = document.createElement('style'); var nc = document.querySelector('style[nonce],script[nonce]'); if (nc && nc.nonce) st.nonce = nc.nonce; st.textContent = CSS; document.head.appendChild(st); init.css = 1; addEventListener('resize', function () { clearTimeout(init.t); init.t = setTimeout(sync, 120); }); }
    bar.classList.add('mtb-bar');
    if (OS === 'mac') { bar.classList.add('mtb-mac'); bar.classList.toggle('mtb-fs', fs); }
    else if (!bar.querySelector('.mtb-ctl')) {
      var c = document.createElement('span'); c.className = 'mtb-ctl';
      c.innerHTML = btn('min', '最小化') + btn('max', '最大化') + btn('close', '閉じる', 'mtb-x');
      var cs = getComputedStyle(bar);
      c.style.margin = '-' + cs.paddingTop + ' 0 -' + cs.paddingBottom + ' 8px';
      bar.classList.add('mtb-has'); bar.appendChild(c); paint(bar);
    }
    if (bars.indexOf(bar) < 0) {
      bars = bars.filter(function (b) { return b.isConnected; });
      bars.push(bar);
      bar.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('[data-mtb]'); if (!b) return;
        var k = b.getAttribute('data-mtb');
        if (k === 'min') win('minimize'); else if (k === 'max') win('toggle_maximize').then(sync); else win('close');
      });
      bar.addEventListener('mousedown', function (e) {
        if (e.button !== 0 || (e.target.closest && e.target.closest(LIVE))) return;
        e.preventDefault();
        if (e.detail === 2) win('toggle_maximize').then(sync); else win('start_dragging');
      });
      sync();
    }
  }
  /* WebView の表示倍率（Matsuko Editor の ui/fit.ts）：OS の信号の幅とボタンの大きさを、倍率によらず同じにする */
  function zoom(z) { document.documentElement.style.setProperty('--mtbz', String(z || 1)); }
  window.MTB = { init: init, zoom: zoom, os: OS, on: !!T };
})();
