/* Scenario Writer のデスクトップ版（docs/suite-plan.md の段階 S1）
   claude.ai の window.claude（db・user・room・downloads）と同じ形を、この PC の中だけで作る。
   - db：WebView の localStorage（アプリのデータのフォルダーに残る）
   - downloads：保存先を選んでファイルに書く（Rust の save_pick・save_write）
   チームの共有（Cloudflare）は段階 S6 で足す */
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
  window.claude = { use: function (n) { return Promise.resolve(C[n] ? C[n]() : null); } };
  /* 上の帯をタイトルバーと一体にする（titlebar.js） */
  document.addEventListener('DOMContentLoaded', function () { if (window.MTB) window.MTB.init(document.querySelector('header')); });
})();
