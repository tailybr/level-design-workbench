/* 存储层：优先 IndexedDB；不可用（例如 file:// 下被浏览器卡住）时退回 localStorage；
   再不行就退回内存。对外统一返回 Promise：put / getAll / get / del */
(function (global) {
  'use strict';

  var DB_NAME = 'guiyuan';
  var DB_VER = 1;
  var STORE = 'projects';
  var OPEN_TIMEOUT = 1200;

  var db = null;
  var mode = 'indexedDB';          // indexedDB | localStorage | memory
  var ready = null;
  var mem = {};                    // 内存兜底：id -> project

  function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { global.localStorage.removeItem(k); } catch (e) { /* ignore */ } }

  function lsIndex() {
    try { return JSON.parse(lsGet('gy:index') || '[]'); } catch (e) { return []; }
  }
  function saveIndex(list) { lsSet('gy:index', JSON.stringify(list)); }

  function open() {
    if (ready) return ready;

    ready = new Promise(function (resolve) {
      var done = false;
      var timer = null;

      function finish(m) {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        mode = m;
        resolve();
      }

      if (!global.indexedDB) { finish('localStorage'); return; }

      var req;
      try { req = global.indexedDB.open(DB_NAME, DB_VER); }
      catch (e) { finish('localStorage'); return; }

      // file:// 下某些浏览器既不成功也不报错，超时就换方案
      timer = setTimeout(function () { finish('localStorage'); }, OPEN_TIMEOUT);

      req.onupgradeneeded = function () {
        var d = req.result;
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = function () { db = req.result; finish('indexedDB'); };
      req.onerror = function () { finish('localStorage'); };
      req.onblocked = function () { finish('localStorage'); };
    });

    return ready;
  }

  function put(p) {
    return open().then(function () {
      if (mode === 'indexedDB') {
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).put(p);
            tx.oncomplete = function () { resolve(true); };
            tx.onerror = function () { resolve(false); };
          } catch (e) { resolve(false); }
        });
      }
      var json = JSON.stringify(p);
      if (mode === 'localStorage' && !lsSet('gy:p:' + p.id, json)) mode = 'memory';
      if (mode === 'memory') mem[p.id] = p;
      if (mode !== 'memory') {
        var idx = lsIndex();
        if (idx.indexOf(p.id) < 0) { idx.push(p.id); saveIndex(idx); }
      }
      return true;
    }).catch(function () { return false; });
  }

  function getAll() {
    return open().then(function () {
      if (mode === 'indexedDB') {
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(STORE, 'readonly');
            var req = tx.objectStore(STORE).getAll();
            req.onsuccess = function () { resolve(req.result || []); };
            req.onerror = function () { resolve([]); };
          } catch (e) { resolve([]); }
        });
      }
      var out = [];
      if (mode === 'memory') {
        for (var k in mem) { if (Object.prototype.hasOwnProperty.call(mem, k)) out.push(mem[k]); }
        return out;
      }
      lsIndex().forEach(function (id) {
        try { out.push(JSON.parse(lsGet('gy:p:' + id))); } catch (e) { /* ignore */ }
      });
      return out.filter(Boolean);
    }).catch(function () { return []; });
  }

  function get(id) {
    return open().then(function () {
      if (mode === 'indexedDB') {
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(STORE, 'readonly');
            var req = tx.objectStore(STORE).get(id);
            req.onsuccess = function () { resolve(req.result || null); };
            req.onerror = function () { resolve(null); };
          } catch (e) { resolve(null); }
        });
      }
      if (mode === 'memory') return mem[id] || null;
      try { return JSON.parse(lsGet('gy:p:' + id)); } catch (e) { return null; }
    }).catch(function () { return null; });
  }

  function del(id) {
    return open().then(function () {
      if (mode === 'indexedDB') {
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).delete(id);
            tx.oncomplete = function () { resolve(true); };
            tx.onerror = function () { resolve(false); };
          } catch (e) { resolve(false); }
        });
      }
      if (mode === 'memory') { delete mem[id]; return true; }
      lsDel('gy:p:' + id);
      saveIndex(lsIndex().filter(function (x) { return x !== id; }));
      return true;
    }).catch(function () { return false; });
  }

  global.Store = {
    put: put, getAll: getAll, get: get, del: del,
    mode: function () { return mode; },
    init: open
  };
})(window);
