/* Scenario Writer のデスクトップ版（docs/suite-plan.md の段階 S1）
   claude.ai の window.claude（db・user・room・downloads）と同じ形を、この PC の中だけで作る。
   - db：WebView の localStorage（アプリのデータのフォルダーに残る）
   - downloads：保存先を選んでファイルに書く（Rust の save_pick・save_write）
   ネットにつながっているときは、サイトの Scenario Writer に移る（docs/cloud-sync-plan.md の段階 2）。
   「この PC のプロジェクト」を選んだとき（?local=1）は、ysw.mode を local にして、ここで動く */
(function () {
  if (window.claude) return;
  var T = window.__TAURI_INTERNALS__;
  window.__yswDesktop = true;
  var K = 'yswd:', L = [];
  function rnd(n) { var c = 'abcdefghijkmnpqrstuvwxyz23456789', a = new Uint8Array(n), s = ''; crypto.getRandomValues(a); for (var i = 0; i < n; i++) s += c[a[i] % c.length]; return s; }
  var pid = localStorage.getItem('ysw.pid'); if (!pid) { pid = 'u' + rnd(15); localStorage.setItem('ysw.pid', pid); }
  function get(p) { var v = localStorage.getItem(K + p); return v === null ? undefined : v; }
  function snap(p, v) { if (arguments.length < 2) v = get(p); return { id: p.split('/').pop(), exists: v !== undefined, data: function () { return v === undefined ? undefined : JSON.parse(v); } }; }
  function fire() { L.slice().forEach(function (f) { f(); }); }
  function put(p, o) { if (o === undefined) localStorage.removeItem(K + p); else localStorage.setItem(K + p, JSON.stringify(o)); fire(); return Promise.resolve(); }
  function listen(run) { L.push(run); setTimeout(run, 0); return function () { L = L.filter(function (f) { return f !== run; }); }; }
  function doc(p) {
    return {
      get: function () { return Promise.resolve(snap(p)); },
      set: function (o) { return put(p, o); },
      update: function (o) { var s = snap(p); if (!s.exists) return Promise.reject(new Error('missing')); return put(p, Object.assign(s.data(), o)); },
      delete: function () { return put(p, undefined); },
      onSnapshot: function (cb) { var last; return listen(function () { var j = get(p); if (last !== undefined && j === last) return; last = j; cb(snap(p)); }); }
    };
  }
  function col(c, ord, lim) {
    function list() {
      var pf = K + c + '/', o = [];
      for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf(pf) === 0 && k.slice(pf.length).indexOf('/') < 0) o.push(snap(k.slice(K.length), localStorage.getItem(k))); }
      if (ord) o.sort(function (a, b) { var x = a.data()[ord[0]], y = b.data()[ord[0]]; return (x < y ? -1 : x > y ? 1 : 0) * (ord[1] === 'desc' ? -1 : 1); });
      return lim ? o.slice(0, lim) : o;
    }
    return {
      get: function () { return Promise.resolve({ docs: list() }); },
      add: function (o) { var id = Date.now().toString(36) + rnd(4); return put(c + '/' + id, o).then(function () { return { id: id }; }); },
      orderBy: function (f, d) { return col(c, [f, d], lim); },
      limit: function (n) { return col(c, ord, n); },
      onSnapshot: function (cb) { var last; return listen(function () { var d = list(), j = JSON.stringify(d.map(function (x) { return [x.id, x.data()]; })); if (last !== undefined && j === last) return; last = j; cb({ docs: d }); }); }
    };
  }
  var room = { presence: function () { return Promise.resolve(); }, onPeers: function (f) { setTimeout(function () { f({ peers: [] }); }, 0); return function () {}; } };
  var downloads = {
    save: function (o) {
      var name = o.filename || 'download', m = name.match(/\.([A-Za-z0-9]+)$/), ext = m ? m[1] : 'bin';
      var d = o.data, b = d instanceof Blob ? d : new Blob([d]);
      if (!T) return Promise.reject(new Error('保存できません'));
      return T.invoke('save_pick', { name: name, ext: ext }).then(function (path) {
        if (!path) return;
        return b.arrayBuffer().then(function (buf) { return T.invoke('save_write', new Uint8Array(buf)); });
      });
    }
  };
  var C = {
    db: function () { return { doc: doc, collection: function (c) { return col(c); } }; },
    user: function () { return { id: function () { return Promise.resolve(pid); }, me: function () { return Promise.resolve({ name: '' }); } }; },
    room: function () { return room; },
    downloads: function () { return downloads; }
  };
  /* サイトに移るか、この PC の中で動くかを決める。決まるまで画面を起動しない */
  var SITE = 'https://yahibostudio.pages.dev/';
  function mode(v) { try { if (v) localStorage.setItem('ysw.mode', v); return localStorage.getItem('ysw.mode') || 'site'; } catch (e) { return 'local'; } }
  try { if (localStorage.getItem('ysw.openLocal')) { localStorage.removeItem('ysw.openLocal'); mode('local'); } } catch (e) {}
  if (/[?&]local=1/.test(location.search)) { mode('local'); try { history.replaceState(null, '', location.pathname); } catch (e) {} }
  function toSite() { location.replace(SITE + 'scenario/'); }
  /* ダブルクリック・「このアプリで開く」で渡されたプロジェクトファイル（.swdx）。あるときは、この PC の画面で開く */
  var FILE = T ? T.invoke('sw_take_file').catch(function (e) { return { err: String(e) }; }) : Promise.resolve(null);
  var ready = FILE.then(function (f) { return new Promise(function (res) {
    if (f || !T || mode() !== 'site' || navigator.onLine === false) return res();
    var done = false, t = setTimeout(function () { if (!done) { done = true; res(); } }, 4000);
    fetch(SITE + 'api/ping', { cache: 'no-store' }).then(function (r) {
      if (done) return; done = true; clearTimeout(t);
      if (r.ok) toSite(); else res();
    }, function () { if (!done) { done = true; clearTimeout(t); res(); } });
  }); });
  function esc(t) { return String(t).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  /* 画面ができたら、今のプロジェクトと置き換えてよいかを聞いてから開く（「プロジェクトファイルを開く…」と同じ処理） */
  function openFile(f) {
    if (typeof dlg !== 'function' || typeof apply !== 'function' || typeof S === 'undefined') return setTimeout(function () { openFile(f); }, 200);
    if (f.err) { toast('読み込めませんでした'); return; }
    dlg('<p>「' + esc(f.name) + '」を開きます。今のプロジェクトは置き換わります。</p><div style="display:flex;gap:8px;justify-content:flex-end"><button class="b" id="c0">キャンセル</button><button class="b pri" id="c1">開く</button></div>');
    document.getElementById('c0').onclick = close0;
    document.getElementById('c1').onclick = function () {
      close0();
      var o; try { o = JSON.parse(f.json); } catch (e) { o = null; }
      if (o && apply(o)) { S.view = 'plan'; render(); flip(); store(); toast('プロジェクトを開きました'); } else toast('読み込めませんでした');
    };
  }
  FILE.then(function (f) { if (!f) return; var go = function () { setTimeout(function () { openFile(f); }, 300); }; if (document.readyState === 'complete') go(); else window.addEventListener('load', go); });
  window.claude = { use: function (n) { return ready.then(function () { return C[n] ? C[n]() : null; }); } };
  /* 上の帯をタイトルバーと一体にする（titlebar.js）。サイトのプロジェクトに移るボタンを置く */
  document.addEventListener('DOMContentLoaded', function () {
    var h = document.querySelector('header');
    if (h && T) {
      var b = document.createElement('button'); b.type = 'button'; b.id = 'ysw-site';
      b.title = 'サイトのプロジェクト'; b.setAttribute('aria-label', 'サイトのプロジェクト');
      b.style.cssText = 'background:none;border:0;color:inherit;cursor:pointer;padding:0 6px;display:flex;align-items:center;opacity:.8';
      b.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 9.5 4.25 4.25 0 0 0 7 18z"/></svg>';
      b.onclick = function () { mode('site'); toSite(); };
      h.appendChild(b);
    }
    if (window.MTB) window.MTB.init(h);
  });
})();
