/* 归元 · P1
   画图 → 改属性 → 3D 预览 → 自动保存 → 项目库 */
(function () {
  'use strict';

  var PX = 20;                                  // 100% 缩放时 1m = 20px
  var COS30 = Math.cos(Math.PI / 6);
  var SIN30 = Math.sin(Math.PI / 6);
  var MIN_ZOOM = 0.1, MAX_ZOOM = 8;
  var OTHER_FLOOR_FADE = 0.32;             // 3D 里非当前楼层的箭头 / 点位淡化比例
  var DOOR_COLOR = '#B5623F';
  var WINDOW_COLOR = '#3F7C8C';
  var DOOR_DEFAULT_HEIGHT = 2.8;
  var WINDOW_DEFAULT_HEIGHT = 3.0;
  var WINDOW_DEFAULT_SILL = 1.0;
  var SCHEMA = 1;

  var PALETTE = [
    { id: 'transition', name: '过场',     hex: '#DCC496' },
    { id: 'explore',    name: '探索',     hex: '#A6B6C6' },
    { id: 'puzzle',     name: '解谜',     hex: '#B9A6C2' },
    { id: 'platform',   name: '平台跳跃', hex: '#97B19D' },
    { id: 'combat',     name: '战斗',     hex: '#CB9585' },
    { id: 'boss',       name: 'Boss',     hex: '#9C6F78' },
    { id: 'arrow',      name: '动线',     hex: '#3D5681' }
  ];
  var ROOM_COLORS = PALETTE.filter(function (c) { return c.id !== 'arrow'; });
  var TYPE_LABEL = { rect: '矩形', circle: '圆形', polygon: '多边形', stairs: '楼梯', arrow: '箭头', door: '门', window: '窗', marker: '点位' };
  var CUSTOM_PRESETS = ['#5F8A84', '#6E6A9A', '#B5623F'];
  // 点位类型：6 个内置 + 项目里最多自定义 2 个（各自带一个图标和颜色）
  var MARKER_KINDS = [
    { id: 'spawn', name: '出生点', icon: 'flag',  hex: '#1B1B18' },
    { id: 'chest', name: '宝箱',   icon: 'chest', hex: '#9A7B4F' },
    { id: 'enemy', name: '敌人',   icon: 'enemy', hex: '#A9534B' },
    { id: 'item',  name: '道具',   icon: 'item',  hex: '#5F8A84' },
    { id: 'event', name: '事件',   icon: 'event', hex: '#7E6A9A' },
    { id: 'exit',  name: '出入口', icon: 'exit',  hex: '#3D5681' }
  ];
  var MARKER_ICON_PATHS = {
    flag:  ['M7 20V4', 'M7 5h10l-2.5 3.2L17 11.4H7'],
    chest: ['M4.5 9.5h15v10h-15z', 'M4.5 13h15', 'M11 13v3h2v-3'],
    enemy: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
    item:  ['M12 3.5l8 8.5-8 8.5-8-8.5z', 'M12 7.5v9'],
    event: ['M12 4v10', 'M12 18.5v1.5'],
    exit:  ['M10 4.5H5v15h5', 'M14 8l4 4-4 4', 'M18 12H9'],
    star:  ['M12 3.5l2.7 5.4 6 .9-4.3 4.2 1 6-5.4-2.8-5.4 2.8 1-6L3.3 9.8l6-.9z'],
    ring:  ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z']
  };
  var CUSTOM_MARKER_PRESETS = [
    { icon: 'star', hex: '#6E6A9A' },
    { icon: 'ring', hex: '#B5623F' }
  ];

  var state = {
    screen: 'gallery',
    project: null,
    view: '2d',
    tool: 'select',
    zoom: 1,
    cam: { x: 0, y: 0 },
    azimuth: 0,
    onlyCurrent: false,
    grid: true,
    showDims: true,
    showWalls: true,
    selectedIds: [],
    selectedImageId: null,
    currentFloorId: null,
    markerKind: 'spawn',
    showMarkers: true,
    showArrows: true,
    draft: null,
    poly: null,
    marquee: null,
    drag: null,
    alt: false,
    undo: [],
    redo: [],
    dirty: false,
    saveState: '已保存'
  };

  var canvas = null, ctx = null;
  var size = { w: 0, h: 0 };
  var toastTimer = null, saveTimer = null, pivotCache = null;
  var projects = [];
  // 底图：HTMLImageElement 缓存 + 原图数据缓存（撤销时快照只存位置等，不重复存图片本身）
  var imageCache = {};
  var imageSrcById = {};
  // 3D 用独立的 WebGL 画布做真深度遮挡；不可用时回退到老的 Canvas 2D 排序渲染
  var glCanvas = null, gl = null, glReady = false;
  var glProgram = null, glPosBuf = null, glColBuf = null;
  var glPosLoc = -1, glColLoc = -1, glColorCache = {};

  function $(id) { return document.getElementById(id); }
  function uid(p) { return p + Math.random().toString(36).slice(2, 9); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function round1(v) { return Math.round(v * 10) / 10; }
  function round2(v) { return Math.round(v * 100) / 100; }
  // 尺寸最小网格 0.2m：手动输入的数值吸附到最近的 0.2m（一位小数只会出现偶数）
  function snapDim(v) {
    v = Math.round(v * 5) / 5;
    if (v < 0.2) v = 0.2;
    return round1(v);
  }

  /* ---------------- 模型 ---------------- */

  function newProject(name) {
    return {
      id: uid('p'),
      schema: SCHEMA,
      name: name || '未命名关卡',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      thumb: '',
      customColors: [],
      customMarkers: [],
      floors: [
        { id: 'f1', name: '1F', height: 6, visible: true, shapes: [] },
        { id: 'f2', name: '2F', height: 6, visible: true, shapes: [] },
        { id: 'f3', name: '3F', height: 6, visible: true, shapes: [] }
      ]
    };
  }

  function makeShape(type, x, y, w, h, colorId, extra) {
    var s = {
      id: uid('s'), type: type, name: '',
      x: round1(x), y: round1(y), w: round1(w), h: round1(h),
      rot: 0,
      colorId: colorId || 'explore',
      walls: false, wallTo: null, cap: false, dims: true, hidden: false, note: ''
    };
    if (extra) { for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) s[k] = extra[k]; } }
    return s;
  }

  function makeMarker(x, y, kindId) {
    return {
      id: uid('s'), type: 'marker', kind: kindId || state.markerKind || 'spawn',
      name: '', autoName: true, x: round1(x), y: round1(y), hidden: false, note: ''
    };
  }

  function customMarkerKinds() {
    return (state.project && Array.isArray(state.project.customMarkers)) ? state.project.customMarkers : [];
  }

  function allMarkerKinds() {
    return MARKER_KINDS.concat(customMarkerKinds());
  }

  function markerKindOf(id) {
    var all = allMarkerKinds();
    for (var i = 0; i < all.length; i++) { if (all[i].id === id) return all[i]; }
    return all[0] || MARKER_KINDS[0];
  }

  function isCustomMarkerKind(id) {
    return customMarkerKinds().some(function (k) { return k.id === id; });
  }

  function markerIconPaths(kind) {
    return MARKER_ICON_PATHS[kind && kind.icon] || MARKER_ICON_PATHS.flag;
  }

  function markerIconSvg(kind) {
    return '<svg viewBox="0 0 24 24">' +
      markerIconPaths(kind).map(function (d) { return '<path d="' + d + '"/>'; }).join('') +
      '</svg>';
  }

  function nextMarkerName(kindId, floor, excludeId) {
    var k = markerKindOf(kindId);
    var n = 0;
    if (floor) {
      floor.shapes.forEach(function (s) {
        if (s.type === 'marker' && s.kind === kindId && s.id !== excludeId) n++;
      });
    }
    return k.name + ' ' + (n + 1);
  }

  // 名称是不是系统自动起的（类型名 + 序号）；用户手动改过的名字不再自动替换
  function markerNameIsAuto(s) {
    if (!s || s.type !== 'marker') return false;
    if (s.autoName === true) return true;
    if (s.autoName === false) return false;
    if (!s.name) return true;
    var k = markerKindOf(s.kind);
    if (s.name.indexOf(k.name) !== 0) return false;
    return /^\d+$/.test(s.name.slice(k.name.length).trim());
  }

  // 同层同类型的自动名称保持连续编号；手动改过名的不动，但仍占用序号
  function renumberAutoMarkers(floor) {
    if (!floor) return;
    var counts = {};
    floor.shapes.forEach(function (s) {
      if (s.type !== 'marker') return;
      var n = (counts[s.kind] || 0) + 1;
      counts[s.kind] = n;
      if (markerNameIsAuto(s)) {
        s.autoName = true;
        s.name = markerKindOf(s.kind).name + ' ' + n;
      }
    });
  }

  function setMarkerKind(marker, kindId) {
    if (!marker || marker.type !== 'marker' || marker.kind === kindId) return;
    var wasAuto = markerNameIsAuto(marker);
    marker.kind = kindId;
    marker.autoName = wasAuto;
    renumberAutoMarkers(floorOfShape(marker));
  }

  function curFloor() {
    if (!state.project) return null;
    var id = state.currentFloorId;
    var f = state.project.floors.filter(function (x) { return x.id === id; })[0];
    if (f) return f;
    return state.project.floors[0] || null;
  }

  function floorById(id) {
    return state.project.floors.filter(function (f) { return f.id === id; })[0] || null;
  }

  function floorIndexOf(f) { return state.project.floors.indexOf(f); }

  function allShapes() {
    var out = [];
    if (!state.project) return out;
    state.project.floors.forEach(function (f) {
      f.shapes.forEach(function (s) { out.push(s); });
    });
    return out;
  }

  function findShape(id) {
    var found = null;
    allShapes().forEach(function (s) { if (s.id === id) found = s; });
    return found;
  }

  function floorOfShape(s) {
    if (!state.project) return null;
    for (var i = 0; i < state.project.floors.length; i++) {
      if (state.project.floors[i].shapes.indexOf(s) >= 0) return state.project.floors[i];
    }
    return null;
  }

  function selectedShapes() {
    return state.selectedIds.map(findShape).filter(Boolean);
  }

  function allColors() {
    return ROOM_COLORS.concat(state.project ? state.project.customColors : []);
  }

  function isCustomColor(id) {
    return !!(state.project && state.project.customColors.some(function (c) { return c.id === id; }));
  }

  function colorOf(id) {
    var i;
    for (i = 0; i < PALETTE.length; i++) { if (PALETTE[i].id === id) return PALETTE[i]; }
    if (state.project) {
      for (i = 0; i < state.project.customColors.length; i++) {
        if (state.project.customColors[i].id === id) return state.project.customColors[i];
      }
    }
    return ROOM_COLORS[1];
  }

  /* ---------------- 门 / 窗（挂在墙体某条边上的洞口） ---------------- */

  function isOpening(s) {
    return !!s && (s.type === 'door' || s.type === 'window');
  }

  function openingColor(s) {
    return s && s.type === 'window' ? WINDOW_COLOR : DOOR_COLOR;
  }

  // 门窗不存绝对坐标，而是记在「哪面墙的哪条边 + 沿边距离」上，
  // 这样房间移动、缩放、旋转时，门窗会跟着墙体走
  function openingGeometry(s, floor) {
    if (!isOpening(s)) return null;
    var f = floor || floorOfShape(s);
    if (!f) return null;
    var parent = null;
    for (var i = 0; i < f.shapes.length; i++) {
      if (f.shapes[i].id === s.parentId) { parent = f.shapes[i]; break; }
    }
    if (!parent || parent.hidden) return null;
    if (parent.type !== 'rect' && parent.type !== 'polygon') return null;
    if (!parent.walls) return null;
    var pts = rotatedPoints(parent);
    if (!pts || pts.length < 3) return null;
    var ei = s.edge | 0;
    if (ei < 0 || ei >= pts.length) return null;
    var a = pts[ei], b = pts[(ei + 1) % pts.length];
    var dx = b[0] - a[0], dy = b[1] - a[1];
    var len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    var t0 = clamp(Math.min(s.t0, s.t1), 0, len);
    var t1 = clamp(Math.max(s.t0, s.t1), 0, len);
    if (t1 - t0 < 1e-4) return null;
    return {
      a: [a[0] + dx / len * t0, a[1] + dy / len * t0],
      b: [a[0] + dx / len * t1, a[1] + dy / len * t1],
      edgeA: [a[0], a[1]], edgeB: [b[0], b[1]],
      parent: parent, floor: f, edge: ei, len: len, t0: t0, t1: t1
    };
  }

  // Liang-Barsky：把线段裁到矩形内，返回沿线段方向的距离范围（米）
  function clipSegmentToRect(a, b, x0, y0, x1, y1) {
    var dx = b[0] - a[0], dy = b[1] - a[1];
    var p = [-dx, dx, -dy, dy];
    var q = [a[0] - x0, x1 - a[0], a[1] - y0, y1 - a[1]];
    var u0 = 0, u1 = 1;
    for (var i = 0; i < 4; i++) {
      if (Math.abs(p[i]) < 1e-12) {
        if (q[i] < 0) return null;
        continue;
      }
      var r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > u1) return null;
        if (r > u0) u0 = r;
      } else {
        if (r < u0) return null;
        if (r < u1) u1 = r;
      }
    }
    if (u1 - u0 < 1e-6) return null;
    var len = Math.hypot(dx, dy);
    return { t0: u0 * len, t1: u1 * len };
  }

  function openingWidth(s) {
    var g = openingGeometry(s);
    return g ? round2(g.t1 - g.t0) : 0;
  }

  // 改宽度时保持当前中心，向两侧同时伸缩；碰到墙边就停（不超出所在墙段）
  function setOpeningWidth(s, target) {
    var g = openingGeometry(s);
    if (!g) return false;
    var L = g.len;
    var c = (g.t0 + g.t1) / 2;
    var maxW = Math.min(L, 2 * Math.min(c, L - c));
    if (!(maxW > 0)) return false;
    var minW = Math.min(0.1, maxW);
    var w = Math.max(minW, Math.min(maxW, target));
    s.t0 = round2(Math.max(0, Math.min(L, c - w / 2)));
    s.t1 = round2(Math.max(0, Math.min(L, c + w / 2)));
    return true;
  }

  // 多边形拉伸 / 压扁时，墙上的门窗按所在边长度变化比例移动并变宽
  function scaleOpeningsForPolygon(parent, oldPts, newPts) {
    if (!parent || parent.type !== 'polygon' || !oldPts || !newPts) return;
    var n = oldPts.length;
    if (n < 3 || newPts.length !== n) return;
    var f = floorOfShape(parent);
    if (!f) return;
    f.shapes.forEach(function (o) {
      if (!isOpening(o) || o.parentId !== parent.id) return;
      var e = o.edge | 0;
      if (e < 0 || e >= n) return;
      var oa = oldPts[e], ob = oldPts[(e + 1) % n];
      var na = newPts[e], nb = newPts[(e + 1) % n];
      var oldLen = Math.hypot(ob[0] - oa[0], ob[1] - oa[1]);
      var newLen = Math.hypot(nb[0] - na[0], nb[1] - na[1]);
      if (oldLen < 1e-9) return;
      var ratio = newLen / oldLen;
      o.t0 = round2(clamp(o.t0 * ratio, 0, newLen));
      o.t1 = round2(clamp(o.t1 * ratio, 0, newLen));
    });
  }

  function scaleOpeningsForRect(parent, oldW, oldH, newW, newH) {
    if (!parent || parent.type !== 'rect') return;
    var f = floorOfShape(parent);
    if (!f) return;
    f.shapes.forEach(function (o) {
      if (!isOpening(o) || o.parentId !== parent.id) return;
      var e = o.edge | 0;
      var oldLen, newLen;
      if (e === 0 || e === 2) { oldLen = Math.abs(oldW); newLen = Math.abs(newW); }
      else if (e === 1 || e === 3) { oldLen = Math.abs(oldH); newLen = Math.abs(newH); }
      else return;
      if (oldLen < 1e-9) return;
      var ratio = newLen / oldLen;
      o.t0 = round2(clamp(o.t0 * ratio, 0, newLen));
      o.t1 = round2(clamp(o.t1 * ratio, 0, newLen));
    });
  }

  function openingsSplitByVertex(parent, edgeIdx, a, b) {
    var f = floorOfShape(parent);
    if (!f) return false;
    var half = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
    return f.shapes.some(function (o) {
      if (!isOpening(o) || o.parentId !== parent.id || (o.edge | 0) !== edgeIdx) return false;
      return Math.min(o.t0, o.t1) < half - 1e-6 && Math.max(o.t0, o.t1) > half + 1e-6;
    });
  }

  function remapOpeningsForVertexInsert(parent, oldPts, edgeIdx) {
    var f = floorOfShape(parent);
    if (!f) return;
    var n = oldPts.length;
    var a = oldPts[edgeIdx], b = oldPts[(edgeIdx + 1) % n];
    var half = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
    f.shapes.forEach(function (o) {
      if (!isOpening(o) || o.parentId !== parent.id) return;
      var e = o.edge | 0;
      if (e === edgeIdx) {
        if (Math.min(o.t0, o.t1) >= half - 1e-6) {
          o.edge = e + 1;
          o.t0 = round2(clamp(o.t0 - half, 0, half));
          o.t1 = round2(clamp(o.t1 - half, 0, half));
        }
      } else if (e > edgeIdx) {
        o.edge = e + 1;
      }
    });
  }

  function remapOpeningsForVertexDelete(parent, oldPts, deletedIdx) {
    var f = floorOfShape(parent);
    if (!f) return;
    var n = oldPts.length;
    if (n < 4) return;
    function edgeLen(pts, idx) {
      var m = pts.length;
      var p = pts[idx % m], q = pts[(idx + 1) % m];
      return Math.hypot(q[0] - p[0], q[1] - p[1]);
    }
    var oldA = (deletedIdx - 1 + n) % n;
    var oldB = deletedIdx % n;
    var lenA = edgeLen(oldPts, oldA), lenB = edgeLen(oldPts, oldB);
    var combined = lenA + lenB;
    var newEdge = (deletedIdx - 1 + n - 1) % (n - 1);
    var newLen = edgeLen(parent.points, newEdge);
    var scale = newLen / Math.max(1e-9, combined);
    f.shapes.forEach(function (o) {
      if (!isOpening(o) || o.parentId !== parent.id) return;
      var e = o.edge | 0;
      if (e === oldA) {
        o.edge = newEdge;
        o.t0 = round2(clamp(o.t0 * scale, 0, newLen));
        o.t1 = round2(clamp(o.t1 * scale, 0, newLen));
      } else if (e === oldB) {
        o.edge = newEdge;
        o.t0 = round2(clamp((lenA + o.t0) * scale, 0, newLen));
        o.t1 = round2(clamp((lenA + o.t1) * scale, 0, newLen));
      } else if (e > deletedIdx) {
        o.edge = e - 1;
      }
    });
  }

  // 2D 叠放层级：数字越大越靠上；绘制和点选都按这个顺序
  function shapeLayer(s) {
    if (s.type === 'marker') return 5;
    if (isOpening(s)) return 4;
    if (s.type === 'arrow') return 3;
    if (s.type === 'stairs') return 2;
    return 1;
  }

  function shouldDraw(f) {
    if (!f.visible) return false;
    if (state.onlyCurrent && f.id !== state.currentFloorId) return false;
    return true;
  }

  function floorBaseZ() {
    var map = {}, z = 0;
    if (!state.project) return map;
    state.project.floors.forEach(function (f) { map[f.id] = z; z += f.height; });
    return map;
  }

  function wallHeight(floor, s) {
    var bases = floorBaseZ();
    var z0 = bases[floor.id] || 0;
    if (s.wallTo && bases[s.wallTo] != null && bases[s.wallTo] > z0) return bases[s.wallTo] - z0;
    return floor.height;
  }

  /* ---------------- 几何 ---------------- */

  function shapePoints(s) {
    if (s.type === 'marker') {
      var mr = 0.45;
      return [[s.x, s.y - mr], [s.x + mr, s.y], [s.x, s.y + mr], [s.x - mr, s.y]];
    }
    if (isOpening(s)) {
      var og = openingGeometry(s);
      return og ? [og.a, og.b] : [];
    }
    if (s.type === 'circle') {
      var rx = s.w / 2, ry = s.h / 2, cx = s.x + rx, cy = s.y + ry, n = 44, out = [];
      for (var i = 0; i < n; i++) {
        var t = i / n * Math.PI * 2;
        out.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]);
      }
      return out;
    }
    if (s.type === 'arrow') return arrowPolygon(s);
    if (s.type === 'polygon' && s.points && s.points.length) return s.points;
    return [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]];
  }

  function arrowPolygon(s) {
    var x1 = s.x, y1 = s.y, x2 = s.x2, y2 = s.y2;
    var dx = x2 - x1, dy = y2 - y1;
    var L = Math.sqrt(dx * dx + dy * dy) || 1;
    var ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
    var shaft = Math.min(0.22, L * 0.05);
    var headL = Math.min(1.5, L * 0.26);
    var headW = Math.min(0.62, L * 0.12);
    return [
      [x1 + nx * shaft, y1 + ny * shaft],
      [x2 - ux * headL + nx * shaft, y2 - uy * headL + ny * shaft],
      [x2 - ux * headL + nx * headW, y2 - uy * headL + ny * headW],
      [x2, y2],
      [x2 - ux * headL - nx * headW, y2 - uy * headL - ny * headW],
      [x2 - ux * headL - nx * shaft, y2 - uy * headL - ny * shaft],
      [x1 - nx * shaft, y1 - ny * shaft]
    ];
  }

  function stairsCount(s) {
    var len = (s.dir === 'left' || s.dir === 'right') ? s.w : s.h;
    return Math.max(2, Math.round(len / 0.333));
  }

  function shapeBBox(s) {
    if (s.type === 'marker') {
      return { x: s.x - 0.45, y: s.y - 0.45, w: 0.9, h: 0.9 };
    }
    if (isOpening(s)) {
      var og = openingGeometry(s);
      if (!og) return { x: 0, y: 0, w: 0, h: 0 };
      var pad = 0.2;
      var ox0 = Math.min(og.a[0], og.b[0]) - pad, oy0 = Math.min(og.a[1], og.b[1]) - pad;
      var ox1 = Math.max(og.a[0], og.b[0]) + pad, oy1 = Math.max(og.a[1], og.b[1]) + pad;
      return { x: ox0, y: oy0, w: ox1 - ox0, h: oy1 - oy0 };
    }
    if (s.type === 'rect' || s.type === 'circle' || s.type === 'stairs') {
      return { x: s.x, y: s.y, w: s.w, h: s.h };
    }
    var pts = shapePoints(s);
    var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    pts.forEach(function (p) {
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] > maxY) maxY = p[1];
    });
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  function anchorOf(s) {
    if (s.type === 'polygon' || s.type === 'arrow') {
      var bb = shapeBBox(s);
      return [bb.x, bb.y];
    }
    return [s.x, s.y];
  }

  // 图形"实际显示出来"的包围盒（旋转后取旋转后的轴对齐框）——吸附以它为准，
  // 这样 90° 旋转过的图形、缩放过的楼梯，拖一下就能把边贴回网格
  function renderBBox(s) {
    var pts = rotatedPoints(s);
    var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    pts.forEach(function (p) {
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] > maxY) maxY = p[1];
    });
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  function renderAnchor(s) {
    if (s.type === 'marker') return [s.x, s.y];
    var b = renderBBox(s);
    return [b.x, b.y];
  }

  // 改尺寸的统一入口：矩形等直接改宽高；多边形只拉伸对应方向（和矩形一样）
  function setShapeSize(s, prop, v) {
    if (isOpening(s)) return false;
    if (s.type === 'polygon') {
      var bb = shapeBBox(s);
      var factor = prop === 'w' ? v / bb.w : v / bb.h;
      if (!isFinite(factor) || factor <= 0) return false;
      var oldPts = s.points.map(function (p) { return [p[0], p[1]]; });
      if (prop === 'w') {
        s.points = s.points.map(function (p) { return [bb.x + (p[0] - bb.x) * factor, p[1]]; });
      } else {
        s.points = s.points.map(function (p) { return [p[0], bb.y + (p[1] - bb.y) * factor]; });
      }
      scaleOpeningsForPolygon(s, oldPts, s.points);
      var nb = shapeBBox(s);
      s.x = nb.x; s.y = nb.y; s.w = nb.w; s.h = nb.h;
      return true;
    }
    if (s.type === 'rect') {
      var oldW = s.w, oldH = s.h;
      s[prop] = v;
      scaleOpeningsForRect(s, oldW, oldH, s.w, s.h);
      return true;
    }
    s[prop] = v;
    return true;
  }

  function translateShape(s, dx, dy) {
    if (isOpening(s)) return;
    if (s.type === 'polygon') {
      s.points = s.points.map(function (p) { return [p[0] + dx, p[1] + dy]; });
      s.x = round1(s.x + dx);
      s.y = round1(s.y + dy);
      return;
    }
    s.x = round1(s.x + dx);
    s.y = round1(s.y + dy);
    if (s.type === 'arrow') { s.x2 = round1(s.x2 + dx); s.y2 = round1(s.y2 + dy); }
  }

  /* ---------------- 旋转 ---------------- */

  function shapeRot(s) { return (s.rot || 0) * Math.PI / 180; }

  function centerU(s) {
    var b = shapeBBox(s);
    return [b.x + b.w / 2, b.y + b.h / 2];
  }

  function rotateAbout(p, c, a) {
    if (!a) return [p[0], p[1]];
    var dx = p[0] - c[0], dy = p[1] - c[1];
    var ca = Math.cos(a), sa = Math.sin(a);
    return [c[0] + dx * ca - dy * sa, c[1] + dx * sa + dy * ca];
  }

  function rotPt(s, p) { return rotateAbout(p, centerU(s), shapeRot(s)); }

  function rotatedPoints(s) {
    var a = shapeRot(s);
    if (!a) return shapePoints(s);
    return shapePoints(s).map(function (p) { return rotPt(s, p); });
  }

  /* ---------------- 集合运算（2D 多边形布尔） ---------------- */

  function isBooleanShape(s) {
    return !!s && (s.type === 'rect' || s.type === 'circle' || s.type === 'polygon');
  }

  // 集合运算的输入：矩形 / 多边形取旋转后的轮廓；圆按 64 边形逼近（需求约定）
  function booleanShapePoints(s) {
    if (s.type === 'circle') {
      var rx = Math.abs(s.w / 2), ry = Math.abs(s.h / 2);
      var cx = s.x + s.w / 2, cy = s.y + s.h / 2, n = 64, out = [];
      for (var i = 0; i < n; i++) {
        var t = i / n * Math.PI * 2;
        var p = [cx + Math.cos(t) * rx, cy + Math.sin(t) * ry];
        out.push(s.rot ? rotPt(s, p) : p);
      }
      return out;
    }
    if (s.type === 'rect' || s.type === 'polygon') {
      return rotatedPoints(s).map(function (p) { return [p[0], p[1]]; });
    }
    return null;
  }

  function cleanBooleanRing(ring) {
    var pts = [];
    if (!ring || ring.length < 3) return pts;
    for (var i = 0; i < ring.length; i++) {
      var q = [round2(ring[i][0]), round2(ring[i][1])];
      var last = pts[pts.length - 1];
      if (!last || last[0] !== q[0] || last[1] !== q[1]) pts.push(q);
    }
    if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    // 四舍五入后可能出现共线的多余点，去掉不在拐角上的点
    var changed = true;
    while (changed && pts.length > 3) {
      changed = false;
      for (var j = pts.length - 1; j >= 0; j--) {
        var a = pts[(j + pts.length - 1) % pts.length], b = pts[j], c = pts[(j + 1) % pts.length];
        var cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        var between = (b[0] - a[0]) * (b[0] - c[0]) + (b[1] - a[1]) * (b[1] - c[1]) <= 0;
        if (Math.abs(cross) < 1e-7 && between) {
          pts.splice(j, 1);
          changed = true;
          if (pts.length <= 3) break;
        }
      }
    }
    return pts;
  }

  // 集合运算后记下哪些边来自圆的 64 边形弧段：这些边不标长度，
  // 其余（矩形 / 多边形贡献的直边）正常标长度
  function booleanInputEdges(s) {
    var pts = booleanShapePoints(s);
    if (!pts) return [];
    var arcs = null;
    if (s.type === 'circle') {
      arcs = pts.map(function () { return true; });
    } else if (s.arcMask && s.arcMask.length === pts.length) {
      arcs = s.arcMask;
    } else {
      arcs = pts.map(function () { return false; });
    }
    var edges = [];
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length];
      edges.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], arc: !!arcs[i] });
    }
    return edges;
  }

  function booleanArcMask(ring, list) {
    var hasArcSource = list.some(function (s) {
      return s.type === 'circle' || (s.arcMask && s.arcMask.length);
    });
    if (!hasArcSource) return null;
    var arcInputs = [];
    list.forEach(function (s) {
      booleanInputEdges(s).forEach(function (e) { if (e.arc) arcInputs.push(e); });
    });
    if (!arcInputs.length) return null;
    function nearArc(x, y) {
      for (var j = 0; j < arcInputs.length; j++) {
        var e = arcInputs[j];
        if (distToSeg(x, y, e.ax, e.ay, e.bx, e.by) <= 0.03) return true;
      }
      return false;
    }
    var mask = [], anyArc = false;
    for (var i = 0; i < ring.length; i++) {
      var p = ring[i], q = ring[(i + 1) % ring.length];
      var mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
      var isArc = nearArc(p[0], p[1]) && nearArc(q[0], q[1]) && nearArc(mx, my);
      mask.push(isArc);
      if (isArc) anyArc = true;
    }
    return anyArc ? mask : null;
  }

  function applyBooleanOperation(op) {
    var lib = window.polygonClipping;
    if (!lib) { showToast('集合运算组件未加载'); return; }
    var list = selectedShapes();
    if (list.length < 2) return;
    if (!list.every(isBooleanShape)) { showToast('楼梯、箭头、点位、门窗不参与集合运算'); return; }
    var floors = [];
    list.forEach(function (s) {
      var f = floorOfShape(s);
      if (f && floors.indexOf(f) < 0) floors.push(f);
    });
    if (floors.length !== 1) { showToast('请先移到同一层'); return; }
    var base = list[0];
    var polys = list.map(function (s) { return [booleanShapePoints(s)]; });
    var result;
    try {
      var args = [polys[0]].concat(polys.slice(1));
      if (op === 'union') result = lib.union.apply(null, args);
      else if (op === 'intersect') result = lib.intersection.apply(null, args);
      else if (op === 'subtract') result = lib.difference.apply(null, args);
      else return;
    } catch (e) {
      showToast('集合运算失败，请调整图形后重试');
      return;
    }
    if (!result || !result.length) {
      showToast(op === 'intersect' ? '两个图形没有重叠部分' : (op === 'subtract' ? '相减后没有剩余图形' : '没有可合并的图形'));
      return;
    }
    if (result.length > 1) { showToast('运算结果是多个分离的区域，当前版本只支持合成一个图形'); return; }
    if (result[0].length > 1) { showToast('运算结果中间有洞，当前版本暂不支持带洞多边形'); return; }
    var ring = cleanBooleanRing(result[0][0]);
    if (ring.length < 3) { showToast('运算结果为空'); return; }
    var floor = floors[0];
    var res = {};
    for (var k in base) { if (Object.prototype.hasOwnProperty.call(base, k)) res[k] = base[k]; }
    res.id = base.id;
    res.type = 'polygon';
    res.points = ring;
    res.rot = 0;
    var bb = shapeBBox(res);
    res.x = round2(bb.x);
    res.y = round2(bb.y);
    res.w = round2(bb.w);
    res.h = round2(bb.h);
    var arcMask = booleanArcMask(ring, list);
    if (arcMask) res.arcMask = arcMask;
    else delete res.arcMask;
    var ids = list.map(function (s) { return s.id; });
    var baseIdx = floor.shapes.indexOf(base);
    pushUndo();
    floor.shapes = floor.shapes.filter(function (s) {
      if (ids.indexOf(s.id) >= 0) return false;
      if (isOpening(s) && ids.indexOf(s.parentId) >= 0) return false;
      return true;
    });
    baseIdx = Math.min(Math.max(0, baseIdx), floor.shapes.length);
    floor.shapes.splice(baseIdx, 0, res);
    state.selectedIds = [res.id];
    state.selectedImageId = null;
    afterChange();
    showToast(op === 'union' ? '已合并为一个多边形' : (op === 'intersect' ? '已只保留相交部分' : '已相减'));
  }

  // 把世界坐标的点转到图形自己的（未旋转）坐标系里，用于命中测试
  function toLocal(s, w) { return rotateAbout(w, centerU(s), -shapeRot(s)); }

  function pointInPoly(x, y, pts) {
    var inside = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      var xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  function distToSeg(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    var len2 = dx * dx + dy * dy;
    var t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function bboxOfShapes(list) {
    var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9, any = false;
    list.forEach(function (s) {
      if (s.hidden || s.type === 'marker' || isOpening(s)) return;
      var b = shapeBBox(s);
      any = true;
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
    });
    return any ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null;
  }

  /* ---------------- 投影 ---------------- */

  function unitPx() { return PX * state.zoom; }

  function pivot() {
    var bb = bboxOfShapes(allShapes());
    if (!bb) return { x: 0, y: 0 };
    return { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 };
  }
  function getPivot() {
    if (!pivotCache) pivotCache = pivot();
    return pivotCache;
  }

  function rotatePlan(x, y) {
    if (state.view !== '3d' || !state.azimuth) return [x, y];
    var a = state.azimuth, c = Math.cos(a), s = Math.sin(a), p = getPivot();
    var dx = x - p.x, dy = y - p.y;
    return [p.x + dx * c - dy * s, p.y + dx * s + dy * c];
  }

  function w2s(x, y) {
    var u = unitPx();
    return [x * u + state.cam.x, y * u + state.cam.y];
  }
  function s2w(sx, sy) {
    var u = unitPx();
    return [(sx - state.cam.x) / u, (sy - state.cam.y) / u];
  }
  function p3(x, y, z) {
    var u = unitPx(), r = rotatePlan(x, y);
    return [(r[0] - r[1]) * COS30 * u + state.cam.x,
            ((r[0] + r[1]) * SIN30 - z) * u + state.cam.y];
  }

  function shapeCenter(s) {
    var pts = shapePoints(s), cx = 0, cy = 0;
    pts.forEach(function (p) { cx += p[0]; cy += p[1]; });
    return [cx / pts.length, cy / pts.length];
  }

  function snapStep() { return state.alt ? 0.2 : 1; }
  function snapVal(v) { var st = snapStep(); return Math.round(v / st) * st; }

  /* ---------------- 颜色工具 ---------------- */

  function hexToRgb(h) {
    h = String(h).replace('#', '');
    return [parseInt(h.substr(0, 2), 16), parseInt(h.substr(2, 2), 16), parseInt(h.substr(4, 2), 16)];
  }
  function rgba(hex, a) {
    var c = hexToRgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }
  function tintRgba(hex, k, a) {
    var c = hexToRgb(hex).map(function (v) { return Math.max(0, Math.min(255, Math.round(v * k))); });
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------------- 画布渲染 ---------------- */

  function resizeCanvas() {
    var wrap = $('canvasWrap');
    if (!wrap) return;
    var rect = wrap.getBoundingClientRect();
    size.w = Math.max(200, Math.round(rect.width));
    size.h = Math.max(200, Math.round(rect.height));
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    canvas.style.width = size.w + 'px';
    canvas.style.height = size.h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (glCanvas) {
      glCanvas.width = Math.round(size.w * dpr);
      glCanvas.height = Math.round(size.h * dpr);
    }
    render();
  }

  function render() {
    if (!ctx || !state.project) return;
    var useGL = state.view === '3d' && glReady;
    if (glCanvas) glCanvas.style.display = useGL ? 'block' : 'none';
    if (useGL) {
      render3dGL();
    } else {
      ctx.clearRect(0, 0, size.w, size.h);
      ctx.fillStyle = '#FCFBF8';
      ctx.fillRect(0, 0, size.w, size.h);
      if (state.view === '2d') { drawGrid(); render2d(); }
      else { render3d(); }
    }
    $('zoomLabel').textContent = Math.round(state.zoom * 100) + '%';
    updateHint();
    updateUndoButtons();
  }

  function drawGrid() {
    if (!state.grid) return;
    var u = unitPx();
    var minor = 0.2 * u, major = 1 * u;
    var x, y;

    if (minor >= 4) {
      ctx.beginPath();
      var x0 = state.cam.x % minor; if (x0 > 0) x0 -= minor;
      for (x = x0; x <= size.w; x += minor) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, size.h); }
      var y0 = state.cam.y % minor; if (y0 > 0) y0 -= minor;
      for (y = y0; y <= size.h; y += minor) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(size.w, Math.round(y) + 0.5); }
      ctx.strokeStyle = 'rgba(30,28,20,0.018)';
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }

    if (major >= 6) {
      ctx.beginPath();
      var mx = state.cam.x % major; if (mx > 0) mx -= major;
      for (x = mx; x <= size.w; x += major) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, size.h); }
      var my = state.cam.y % major; if (my > 0) my -= major;
      for (y = my; y <= size.h; y += major) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(size.w, Math.round(y) + 0.5); }
      ctx.strokeStyle = 'rgba(30,28,20,0.085)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function render2d() {
    var cur = curFloor();
    if (!cur) return;
    var list = state.project.floors.filter(shouldDraw);
    var curIn = list.indexOf(cur) >= 0;
    var others = list.filter(function (f) { return f.id !== cur.id; });

    // 本层底图压在所有图形下面，只在 2D 显示
    if (curIn) drawFloorImage2d(cur);

    others.forEach(function (f) {
      f.shapes.forEach(function (s) {
        if (s.hidden) return;
        if (s.type === 'marker' && !state.showMarkers) return;
        if (isOpening(s) && !state.showWalls) return;
        drawShape2d(s, 1, true);
      });
    });
    if (curIn) {
      // 同层绘制顺序：房间(1) → 楼梯(2) → 箭头(3) → 门/窗(4) → 标记点位(5)
      var layers = [[], [], [], [], [], []];
      cur.shapes.forEach(function (s) {
        if (s.hidden) return;
        if (s.type === 'marker' && !state.showMarkers) return;
        if (isOpening(s) && !state.showWalls) return;
        layers[shapeLayer(s)].push(s);
      });
      for (var li = 1; li <= 5; li++) {
        layers[li].forEach(function (s) {
          drawShape2d(s, 1, false);
          drawLabels2d(s, 1);
        });
      }
    }
    drawDraft2d();
    drawSelection2d();
    drawImageSelection2d();
  }

  function shapePath2d(s) {
    var u = unitPx();
    ctx.beginPath();
    if (s.type === 'circle') {
      var c = w2s(s.x + s.w / 2, s.y + s.h / 2);
      ctx.ellipse(c[0], c[1], Math.abs(s.w / 2) * u, Math.abs(s.h / 2) * u, 0, 0, Math.PI * 2);
      return;
    }
    var pts = shapePoints(s).map(function (p) { return w2s(p[0], p[1]); });
    if (!pts.length) return;
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  }

  function drawShape2d(s, alpha, ghost) {
    if (s.type === 'arrow' && !state.showArrows) return;
    if (isOpening(s)) { drawOpening2d(s, alpha, ghost); return; }
    if (s.type === 'marker') {
      if (!state.showMarkers) return;
      drawMarker2d(s, alpha, ghost);
      return;
    }
    var u = unitPx();
    var col = colorOf(s.colorId);
    ctx.save();
    ctx.globalAlpha = alpha;

    var cu = centerU(s), sc = w2s(cu[0], cu[1]);
    ctx.translate(sc[0], sc[1]);
    ctx.rotate(shapeRot(s));
    ctx.translate(-sc[0], -sc[1]);

    shapePath2d(s);

    if (ghost) {
      ctx.fillStyle = tintRgba(col.hex, 1, 0.15);
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = tintRgba(col.hex, 0.8, 0.5);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (s.type === 'arrow') {
      ctx.fillStyle = rgba(col.hex, 0.42);
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = tintRgba(col.hex, 0.62, 1);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (s.type === 'stairs') {
      ctx.fillStyle = tintRgba(col.hex, 1.05, 0.82);
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = tintRgba(col.hex, 0.72, 0.9);
      ctx.stroke();
      drawTreads2d(s, col);
      ctx.restore();
      return;
    }

    ctx.fillStyle = rgba(col.hex, 0.55);
    ctx.fill();

    if (!state.showWalls) {
      // 关掉"显示墙体"后只留一条细边，避免房间糊成一片
      ctx.lineWidth = 1;
      ctx.strokeStyle = tintRgba(col.hex, 0.72, 0.4);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (s.walls) {
      // 墙体只向图形内部长：裁掉路径外侧那一半，留下 0.2m 的内圈
      ctx.save();
      ctx.clip();
      ctx.lineWidth = Math.max(2, 0.4 * u);
      ctx.lineJoin = 'miter';
      ctx.strokeStyle = tintRgba(col.hex, 0.58, 1);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.lineWidth = 1;
      ctx.strokeStyle = rgba('#000000', 0.3);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawOpening2d(s, alpha, ghost) {
    var g = openingGeometry(s);
    if (!g) return;
    var u = unitPx();
    var wallW = Math.max(2, 0.4 * u);
    var parentPts = rotatedPoints(g.parent);
    var parentScreen = parentPts.map(function (p) { return w2s(p[0], p[1]); });
    if (parentScreen.length < 3) return;
    var a = w2s(g.a[0], g.a[1]), b = w2s(g.b[0], g.b[1]);
    // 白色短边朝房间内侧画（用墙线中点往里一点判断哪侧是室内）
    var edx = g.edgeB[0] - g.edgeA[0], edy = g.edgeB[1] - g.edgeA[1];
    var elen = Math.hypot(edx, edy) || 1;
    var nx = -edy / elen, ny = edx / elen;
    var midX = (g.a[0] + g.b[0]) / 2, midY = (g.a[1] + g.b[1]) / 2;
    var insideSign = pointInPoly(midX + nx * 0.05, midY + ny * 0.05, parentPts) ? 1 : -1;
    var inx = nx * insideSign, iny = ny * insideSign;
    ctx.save();
    ctx.globalAlpha = (alpha == null ? 1 : alpha) * (ghost ? 0.35 : 1);
    // 裁到房间内侧，和墙体一样只保留墙厚的半边，颜色标记不会越出墙外
    ctx.beginPath();
    ctx.moveTo(parentScreen[0][0], parentScreen[0][1]);
    for (var pi = 1; pi < parentScreen.length; pi++) ctx.lineTo(parentScreen[pi][0], parentScreen[pi][1]);
    ctx.closePath();
    ctx.clip();
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineWidth = wallW;
    ctx.strokeStyle = openingColor(s);
    ctx.stroke();
    // 两端各一小段白色短边，和两边墙体拉开区分；不要沿线方向的白色描边
    ctx.strokeStyle = 'rgba(252,251,248,0.95)';
    ctx.lineWidth = Math.max(1.5, Math.min(3, 0.035 * u));
    var capLen = wallW / 2 + 2;
    [a, b].forEach(function (p) {
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(p[0] + inx * capLen, p[1] + iny * capLen);
      ctx.stroke();
    });
    ctx.restore();
  }

  // ---- 标记点位：屏幕上的固定大小徽标 + 下方名称 ----
  function drawMarkerIcon2d(paths, cx, cy, sz, color) {
    ctx.save();
    ctx.translate(cx - sz / 2, cy - sz / 2);
    ctx.scale(sz / 24, sz / 24);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    paths.forEach(function (d) { ctx.stroke(new Path2D(d)); });
    ctx.restore();
  }

  function drawMarker2d(s, alpha, ghost) {
    var p = w2s(s.x, s.y);
    var kind = markerKindOf(s.kind);
    ctx.save();
    ctx.globalAlpha = (alpha == null ? 1 : alpha) * (ghost ? 0.35 : 1);
    ctx.beginPath();
    ctx.arc(p[0], p[1], 11, 0, Math.PI * 2);
    ctx.fillStyle = kind.hex;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.stroke();
    drawMarkerIcon2d(markerIconPaths(kind), p[0], p[1], 15, '#FFFFFF');
    if (!ghost && s.name) {
      ctx.font = '600 12px system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(252,251,248,0.92)';
      ctx.strokeText(s.name, p[0], p[1] + 25, 140);
      ctx.fillStyle = '#2B2B26';
      ctx.fillText(s.name, p[0], p[1] + 25, 140);
    }
    ctx.restore();
  }

  // ---- 参考底图 ----
  function getImageEntry(im) {
    if (!im || !im.src) return null;
    var entry = imageCache[im.id];
    if (entry && entry.src === im.src) return entry;
    var img = new Image();
    entry = { src: im.src, img: img, ready: false, failed: false };
    entry.img.onload = function () { entry.ready = true; render(); };
    entry.img.onerror = function () { entry.failed = true; render(); };
    entry.img.src = im.src;
    imageCache[im.id] = entry;
    return entry;
  }

  function drawFloorImage2d(f) {
    if (!f || !f.image || !f.image.visible) return;
    var im = f.image;
    var entry = getImageEntry(im);
    if (!entry || !entry.ready) return;
    var a = w2s(im.x, im.y);
    var u = unitPx();
    ctx.save();
    ctx.globalAlpha = clamp(im.opacity == null ? 0.5 : im.opacity, 0, 1);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(entry.img, a[0], a[1], im.w * u, im.h * u);
    ctx.restore();
  }

  function imageScreenRect(im) {
    var a = w2s(im.x, im.y), u = unitPx();
    return { x: a[0], y: a[1], w: im.w * u, h: im.h * u };
  }

  function pointInImageWorld(im, w) {
    return w[0] >= im.x && w[0] <= im.x + im.w && w[1] >= im.y && w[1] <= im.y + im.h;
  }

  function hitImageHandle(px, py, im) {
    if (!im || im.locked || !im.visible) return -1;
    var r = imageScreenRect(im);
    var cs = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
    for (var i = 0; i < 4; i++) {
      if (Math.hypot(px - cs[i][0], py - cs[i][1]) < 10) return i;
    }
    return -1;
  }

  function drawImageSelection2d() {
    var f = curFloor();
    var im = f && f.image;
    if (!im || !im.visible || state.selectedImageId !== im.id || im.locked) return;
    var r = imageScreenRect(im);
    ctx.save();
    ctx.strokeStyle = 'rgba(61,86,129,0.95)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.setLineDash([]);
    [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].forEach(function (p) {
      ctx.beginPath();
      ctx.rect(p[0] - 4, p[1] - 4, 8, 8);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = '#1B1B18';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    });
    ctx.restore();
  }

  function drawTreads2d(s, col) {
    var n = stairsCount(s);
    var dir = s.dir || 'up';
    var i, a, b;
    ctx.beginPath();
    for (i = 1; i < n; i++) {
      var t = i / n;
      if (dir === 'up' || dir === 'down') {
        var y = s.y + s.h * t;
        a = w2s(s.x, y); b = w2s(s.x + s.w, y);
      } else {
        var x = s.x + s.w * t;
        a = w2s(x, s.y); b = w2s(x, s.y + s.h);
      }
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
    }
    ctx.strokeStyle = 'rgba(66,64,55,0.3)';
    ctx.lineWidth = 0.75;
    ctx.stroke();

    var tip, back;
    var cx = s.x + s.w / 2, cy = s.y + s.h / 2;
    if (dir === 'up') { tip = [cx, s.y + s.h * 0.35]; back = [cx, s.y + s.h * 0.65]; }
    else if (dir === 'down') { tip = [cx, s.y + s.h * 0.65]; back = [cx, s.y + s.h * 0.35]; }
    else if (dir === 'left') { tip = [s.x + s.w * 0.35, cy]; back = [s.x + s.w * 0.65, cy]; }
    else { tip = [s.x + s.w * 0.65, cy]; back = [s.x + s.w * 0.35, cy]; }

    var p1 = w2s(tip[0], tip[1]), p2 = w2s(back[0], back[1]);
    var ang = Math.atan2(p1[1] - p2[1], p1[0] - p2[0]);
    var head = 6;
    ctx.beginPath();
    ctx.moveTo(p2[0], p2[1]);
    ctx.lineTo(p1[0], p1[1]);
    ctx.moveTo(p1[0], p1[1]);
    ctx.lineTo(p1[0] - Math.cos(ang - 0.45) * head, p1[1] - Math.sin(ang - 0.45) * head);
    ctx.moveTo(p1[0], p1[1]);
    ctx.lineTo(p1[0] - Math.cos(ang + 0.45) * head, p1[1] - Math.sin(ang + 0.45) * head);
    ctx.strokeStyle = tintRgba(col.hex, 0.5, 0.9);
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  function slopeHintText(height) {
    // 画布最小单元格是 0.2m，建议值也要落在 0.2m 的格点上
    var snap = function (v) { return Math.round(v / 0.2) * 0.2; };
    var suggest = snap(height / Math.tan(Math.PI / 6));        // 30° 舒适坡度
    var steep = snap(height / Math.tan(Math.PI / 4));          // 45° 最陡
    var gentle = snap(height / Math.tan(Math.PI * 20 / 180));  // 20° 最缓
    return '层高 ' + fmt(height) + '，建议梯长 ' + fmt(suggest) +
      '（舒适梯长范围：' + fmt(steep) + '~' + fmt(gentle) + '）';
  }

  function drawLabels2d(s, alpha) {
    if (alpha <= 0.02 || s.type === 'arrow' || s.type === 'stairs' || s.type === 'marker' || isOpening(s)) return;
    if (!s.name && !s.dims) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var u = unitPx();
    var cu = centerU(s);
    var c = w2s(cu[0], cu[1]);

    if (s.name) {
      ctx.fillStyle = '#2B2B26';
      ctx.font = '600 12.5px system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
      var maxW = s.w * u - 14;
      if (maxW > 30) ctx.fillText(s.name, c[0], c[1], Math.max(34, maxW));
    }

    if (state.showDims && s.dims && s.type !== 'polygon' && s.type !== 'stairs') {
      ctx.save();
      ctx.translate(c[0], c[1]);
      ctx.rotate(shapeRot(s));
      ctx.translate(-c[0], -c[1]);

      ctx.fillStyle = 'rgba(72,70,60,0.62)';
      ctx.font = '11.5px system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
      var off = Math.max(8, 0.15 * u + 7);

      if (s.type === 'circle') {
        if (s.h * u > 34) {
          var bc = w2s(s.x + s.w / 2, s.y + s.h);
          ctx.fillText('⌀ ' + fmt(s.w), bc[0], bc[1] - off);
        }
      } else {
        if (s.w * u > 34) {
          var top = w2s(s.x + s.w / 2, s.y);
          var bot = w2s(s.x + s.w / 2, s.y + s.h);
          ctx.fillText(fmt(s.w), top[0], top[1] + off);
          ctx.fillText(fmt(s.w), bot[0], bot[1] - off);
        }
        if (s.h * u > 34) {
          var lf = w2s(s.x, s.y + s.h / 2);
          var rt = w2s(s.x + s.w, s.y + s.h / 2);
          ctx.save(); ctx.translate(lf[0] + off, lf[1]); ctx.rotate(-Math.PI / 2);
          ctx.fillText(fmt(s.h), 0, 0); ctx.restore();
          ctx.save(); ctx.translate(rt[0] - off, rt[1]); ctx.rotate(Math.PI / 2);
          ctx.fillText(fmt(s.h), 0, 0); ctx.restore();
        }
      }
      ctx.restore();
    }

    // 多边形逐边标长度；和圆形做布尔运算得到的弧段不标（arcMask）。
    if (state.showDims && s.dims && s.type === 'polygon' && s.points && s.points.length >= 3) {
      var ppts = rotatedPoints(s);
      var pn = ppts.length;
      var mask = (s.arcMask && s.arcMask.length === pn) ? s.arcMask : null;
      var pOff = Math.max(8, 0.15 * u + 7);
      ctx.save();
      ctx.fillStyle = 'rgba(72,70,60,0.62)';
      ctx.font = '11.5px system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
      for (var ei = 0; ei < pn; ei++) {
        if (mask && mask[ei]) continue;
        var pa = ppts[ei], pb = ppts[(ei + 1) % pn];
        var ex = pb[0] - pa[0], ey = pb[1] - pa[1];
        var elen = Math.hypot(ex, ey);
        if (elen < 1e-6) continue;
        var sa = w2s(pa[0], pa[1]), sb = w2s(pb[0], pb[1]);
        if (elen * u <= 34) continue;
        var midW = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
        var pnx = -ey / elen, pny = ex / elen;
        var insideSign = pointInPoly(midW[0] + pnx * 0.05, midW[1] + pny * 0.05, ppts) ? 1 : -1;
        var pMid = w2s(midW[0], midW[1]);
        var ang = Math.atan2(sb[1] - sa[1], sb[0] - sa[0]);
        if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
        ctx.save();
        ctx.translate(pMid[0] + pnx * insideSign * pOff, pMid[1] + pny * insideSign * pOff);
        ctx.rotate(ang);
        ctx.fillText(fmt(elen), 0, 0);
        ctx.restore();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function fmt(v) {
    var r = round1(v);
    return (r % 1 === 0 ? r.toFixed(0) : r.toFixed(1)) + 'm';
  }

  function drawDashedBox(x, y, w, h, color) {
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = color || 'rgba(27,27,24,0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  function selectionHandles(s) {
    var bb = shapeBBox(s);
    var corners = [[bb.x, bb.y], [bb.x + bb.w, bb.y], [bb.x + bb.w, bb.y + bb.h], [bb.x, bb.y + bb.h]]
      .map(function (p) { return rotPt(s, p); })
      .map(function (p) { return w2s(p[0], p[1]); });
    var mid = [
      [bb.x + bb.w / 2, bb.y],
      [bb.x + bb.w, bb.y + bb.h / 2],
      [bb.x + bb.w / 2, bb.y + bb.h],
      [bb.x, bb.y + bb.h / 2]
    ].map(function (p) { return rotPt(s, p); })
     .map(function (p) { return w2s(p[0], p[1]); });
    var topC = rotPt(s, [bb.x + bb.w / 2, bb.y]);
    var tc = w2s(topC[0], topC[1]);
    var a = shapeRot(s);
    var knob = [tc[0] + Math.sin(a) * 26, tc[1] - Math.cos(a) * 26];
    return { corners: corners, edges: mid, topCenter: tc, knob: knob };
  }

  function hitHandle(px, py) {
    var list = selectedShapes();
    if (list.length !== 1) return null;
    var s = list[0];
    if (s.type === 'marker') return null;
    if (isOpening(s)) {
      var og = openingGeometry(s);
      if (!og) return null;
      var oa = w2s(og.a[0], og.a[1]), ob = w2s(og.b[0], og.b[1]);
      if (Math.hypot(px - oa[0], py - oa[1]) < 10) return { type: 'openingEnd', shape: s, end: 0 };
      if (Math.hypot(px - ob[0], py - ob[1]) < 10) return { type: 'openingEnd', shape: s, end: 1 };
      return null;
    }
    var hd = selectionHandles(s);
    if (Math.hypot(px - hd.knob[0], py - hd.knob[1]) < 11) return { type: 'rotate', shape: s };

    if (s.type === 'arrow') {
      var tip = w2s(s.x2, s.y2);
      if (Math.hypot(px - tip[0], py - tip[1]) < 11) return { type: 'arrowEnd', shape: s };
      return null;
    }

    for (var i = 0; i < 4; i++) {
      if (Math.hypot(px - hd.corners[i][0], py - hd.corners[i][1]) < 9) {
        return { type: (s.type === 'polygon') ? 'scale' : 'resize', shape: s, corner: i };
      }
    }
    if (s.type === 'rect' || s.type === 'circle' || s.type === 'stairs') {
      for (var j = 0; j < 4; j++) {
        if (Math.hypot(px - hd.edges[j][0], py - hd.edges[j][1]) < 9) {
          return { type: 'edge', shape: s, edge: j };
        }
      }
    }
    return null;
  }

  function drawVertexHandles(s) {
    var scr = vertexScreen(s);
    var mids = edgeMidScreen(scr);
    ctx.save();

    ctx.beginPath();
    scr.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
    ctx.closePath();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = 'rgba(27,27,24,0.75)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);

    mids.forEach(function (p) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], 3.4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(27,27,24,0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
    });

    scr.forEach(function (p) {
      ctx.beginPath();
      ctx.rect(p[0] - 3.5, p[1] - 3.5, 7, 7);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = '#1B1B18';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    });

    ctx.restore();
  }

  function drawSelection2d() {
    var list = selectedShapes();
    if (!list.length) return;

    if (state.tool === 'vertex' && list.length === 1 && list[0].type === 'polygon') {
      drawVertexHandles(list[0]);
      return;
    }
    list.forEach(function (s) {
      if (s.type === 'marker') {
        if (!state.showMarkers) return;
        var mp = w2s(s.x, s.y);
        if (list.length > 1) {
          ctx.save();
          ctx.setLineDash([]);
          ctx.strokeStyle = 'rgba(61,86,129,0.95)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(mp[0] - 14, mp[1] - 14, 28, 28);
          ctx.restore();
        } else {
          drawDashedBox(mp[0] - 14, mp[1] - 14, 28, 28);
        }
        return;
      }
      if (isOpening(s)) {
        var og = openingGeometry(s);
        if (!og) return;
        var oa = w2s(og.a[0], og.a[1]), ob = w2s(og.b[0], og.b[1]);
        var opad = 9;
        var ox0 = Math.min(oa[0], ob[0]) - opad, oy0 = Math.min(oa[1], ob[1]) - opad;
        var ox1 = Math.max(oa[0], ob[0]) + opad, oy1 = Math.max(oa[1], ob[1]) + opad;
        if (list.length > 1) {
          ctx.save();
          ctx.setLineDash([]);
          ctx.strokeStyle = 'rgba(61,86,129,0.95)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(ox0 - 3, oy0 - 3, ox1 - ox0 + 6, oy1 - oy0 + 6);
          ctx.restore();
        } else {
          drawDashedBox(ox0, oy0, ox1 - ox0, oy1 - oy0);
          // 选中门窗时，两端各有一个可拖动的圆点，用来改宽度
          ctx.save();
          ctx.fillStyle = '#fff';
          ctx.strokeStyle = '#1B1B18';
          ctx.lineWidth = 1;
          [oa, ob].forEach(function (p) {
            ctx.beginPath();
            ctx.arc(p[0], p[1], 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          });
          ctx.restore();
        }
        return;
      }
      var pts = rotatedPoints(s).map(function (p) { return w2s(p[0], p[1]); });
      var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
      pts.forEach(function (p) {
        minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]);
        maxX = Math.max(maxX, p[0]); maxY = Math.max(maxY, p[1]);
      });
      if (list.length > 1) {
        // Shift 加选后：每个被选中的图形单独描一圈实线深蓝框，便于看清选中有哪些
        ctx.save();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(61,86,129,0.95)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(minX - 3, minY - 3, maxX - minX + 6, maxY - minY + 6);
        ctx.restore();
      } else {
        drawDashedBox(minX, minY, maxX - minX, maxY - minY);
      }

      if (list.length === 1) {
        var hd = selectionHandles(s);
        ctx.save();
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#1B1B18';
        ctx.lineWidth = 1;

        if (s.type !== 'arrow') {
          hd.corners.forEach(function (p) {
            ctx.beginPath();
            ctx.rect(p[0] - 3.5, p[1] - 3.5, 7, 7);
            ctx.fill();
            ctx.stroke();
          });
        }

        // 边中点手柄：只改一个方向
        if (s.type === 'rect' || s.type === 'circle' || s.type === 'stairs') {
          hd.edges.forEach(function (p) {
            ctx.beginPath();
            ctx.arc(p[0], p[1], 3.6, 0, Math.PI * 2);
            ctx.fillStyle = '#fff';
            ctx.fill();
            ctx.strokeStyle = '#1B1B18';
            ctx.stroke();
          });
        }

        // 箭头的箭头端可以拖着改变长度
        if (s.type === 'arrow') {
          var tip = w2s(s.x2, s.y2);
          ctx.beginPath();
          ctx.arc(tip[0], tip[1], 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#fff';
          ctx.fill();
          ctx.strokeStyle = '#1B1B18';
          ctx.stroke();
        }

        // 旋转手柄：从顶边伸出一根短线 + 圆钮
        ctx.beginPath();
        ctx.moveTo(hd.topCenter[0], hd.topCenter[1]);
        ctx.lineTo(hd.knob[0], hd.knob[1]);
        ctx.strokeStyle = 'rgba(27,27,24,0.45)';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(hd.knob[0], hd.knob[1], 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.strokeStyle = '#1B1B18';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(hd.knob[0], hd.knob[1], 2.2, -0.5, 3.7);
        ctx.stroke();

        ctx.restore();
      }
    });
  }

  function drawDraft2d() {
    if (state.draft && state.draft.openingType && state.draft.shape) {
      var ds = state.draft.shape;
      var da = w2s(ds.x, ds.y), du = unitPx();
      var ocol = openingColor({ type: state.draft.openingType });
      ctx.save();
      ctx.fillStyle = rgba(ocol, 0.12);
      ctx.fillRect(da[0], da[1], ds.w * du, ds.h * du);
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = ocol;
      ctx.lineWidth = 1.4;
      ctx.strokeRect(da[0], da[1], ds.w * du, ds.h * du);
      ctx.restore();
    } else if (state.draft && state.draft.shape) {
      var s = state.draft.shape;
      ctx.save();
      ctx.globalAlpha = 0.75;
      drawShape2d(s, 1, false);
      ctx.restore();
    }
    if (state.poly && state.poly.points.length) {
      var pts = state.poly.points.map(function (p) { return w2s(p[0], p[1]); });
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      if (state.poly.cursor) {
        var c = w2s(state.poly.cursor[0], state.poly.cursor[1]);
        ctx.lineTo(c[0], c[1]);
      }
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(27,27,24,0.75)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();

      pts.forEach(function (p, i) {
        ctx.beginPath();
        ctx.arc(p[0], p[1], i === 0 ? 4 : 3, 0, Math.PI * 2);
        ctx.fillStyle = i === 0 ? '#1B1B18' : '#fff';
        ctx.fill();
        ctx.strokeStyle = '#1B1B18';
        ctx.lineWidth = 1;
        ctx.stroke();
      });
    }
    if (state.marquee) {
      var m = state.marquee;
      var a = w2s(m.x0, m.y0), b = w2s(m.x1, m.y1);
      var x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
      var w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
      ctx.save();
      ctx.fillStyle = 'rgba(61,86,129,0.06)';
      ctx.fillRect(x, y, w, h);
      drawDashedBox(x, y, w, h, 'rgba(61,86,129,0.7)');
      ctx.restore();
    }
  }

  /* ---------------- 3D ---------------- */

  // 楼梯跨墙：墙是一个大面、只有一个深度值，楼梯跨在墙上时整条楼梯会被
  // 判到墙前或墙后，旋转就会错位。这里沿墙的竖直面把楼梯面切开，
  // 按"墙的哪一侧靠相机"决定每片排在墙前还是墙后。
  function cross2(a, b, p) {
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  }

  function segCross(a, b, c, d) {
    var d1 = cross2(c, d, a), d2 = cross2(c, d, b);
    var d3 = cross2(a, b, c), d4 = cross2(a, b, d);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
           ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }

  function segHitsPoly(a, b, poly) {
    if (pointInPoly(a[0], a[1], poly) || pointInPoly(b[0], b[1], poly)) return true;
    for (var i = 0; i < poly.length; i++) {
      if (segCross(a, b, poly[i], poly[(i + 1) % poly.length])) return true;
    }
    return false;
  }

  // 用竖直半平面裁 3D 多边形（fn > 0 的一侧留下）
  function clipHalf3(pts, fn) {
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var A = pts[i], B = pts[(i + 1) % pts.length];
      var fa = fn(A[0], A[1]), fb = fn(B[0], B[1]);
      if (fa >= 0) out.push(A);
      if ((fa > 1e-9 && fb < -1e-9) || (fa < -1e-9 && fb > 1e-9)) {
        var t = fa / (fa - fb);
        out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
      }
    }
    return out;
  }

  function screenBBox(pts) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var q = p3(pts[i][0], pts[i][1], pts[i][2]);
      if (q[0] < x0) x0 = q[0];
      if (q[0] > x1) x1 = q[0];
      if (q[1] < y0) y0 = q[1];
      if (q[1] > y1) y1 = q[1];
    }
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  }

  function bboxOverlap(a, b) {
    return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;
  }

  function render3d() {
    var bases = floorBaseZ();
    var list = state.project.floors.filter(shouldDraw);
    drawGroundPlane(list);

    var faces = [];
    var arrows = [];

    function pushFace(pts, fill, stroke, meta) {
      var d = 0;
      for (var i = 0; i < pts.length; i++) {
        var r = rotatePlan(pts[i][0], pts[i][1]);
        d += r[0] + r[1] + pts[i][2];
      }
      var fc = { pts: pts, fill: fill, stroke: stroke, d: d / pts.length };
      if (meta) { for (var k in meta) { if (Object.prototype.hasOwnProperty.call(meta, k)) fc[k] = meta[k]; } }
      faces.push(fc);
    }

    list.forEach(function (f) {
      var z0 = bases[f.id] || 0;
      if (state.view === '2d' && f.id === state.currentFloorId && f.image && f.image.visible) {
        push(f.image.x, f.image.y, 0);
        push(f.image.x + f.image.w, f.image.y + f.image.h, 0);
      }
      f.shapes.forEach(function (s) {
        if (s.hidden) return;
        if (s.type === 'marker') return;
        if (s.type === 'arrow' && !state.showArrows) return;
        if (isOpening(s)) return;
        if (s.type === 'arrow') {
          if (!state.showArrows) return;
          arrows.push({ s: s, z0: z0, floorId: f.id });
          return;
        }

        var col = colorOf(s.colorId);
        if (s.type === 'stairs') {
          var before = faces.length;
          pushStairsFaces(s, f, z0, col, pushFace);
          for (var si = before; si < faces.length; si++) {
            faces[si].kind = 'stairs';
            faces[si].floorId = f.id;
            faces[si].stair = s;
          }
          return;
        }

        var pts = rotatedPoints(s);
        if (!pts.length) return;
        var h = wallHeight(f, s);

        pushFace(pts.map(function (p) { return [p[0], p[1], z0]; }), rgba(col.hex, 1), 'rgba(58,56,48,0.35)',
          { kind: 'slab', floorId: f.id, poly: pts });

        if (s.walls && state.showWalls && h > 0) {
          var edgeStroke = (s.type === 'circle') ? null : 'rgba(110,107,96,0.5)';
          for (var i = 0; i < pts.length; i++) {
            var a = pts[i], b = pts[(i + 1) % pts.length];
            pushFace([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z0 + h], [a[0], a[1], z0 + h]],
              'rgba(253,252,248,0.88)', edgeStroke,
              { kind: 'wall', floorId: f.id, edgeA: a, edgeB: b });
          }
        }

        if (s.cap) {
          var capPts = pts.map(function (p) { return [p[0], p[1], z0 + h]; });
          pushFace(capPts, mixColor('#FDFCF8', col.hex, 0.06), 'rgba(110,107,96,0.5)');
        }
      });
    });

    // 楼梯永远在它所在房间的地板之上。
    // 地板是整块大面、深度取的是重心；房间后半段里的楼梯会排在它后面被盖住，
    // 这里把落在某块地板范围内的楼梯面，深度提到那块地板之后。
    var slabsByFloor = {};
    faces.forEach(function (fc) {
      if (fc.kind !== 'slab') return;
      if (!slabsByFloor[fc.floorId]) slabsByFloor[fc.floorId] = [];
      slabsByFloor[fc.floorId].push(fc);
    });
    faces.forEach(function (fc) {
      if (fc.kind !== 'stairs') return;
      var slabs = slabsByFloor[fc.floorId];
      if (!slabs) return;
      var cx = 0, cy = 0;
      for (var i = 0; i < fc.pts.length; i++) { cx += fc.pts[i][0]; cy += fc.pts[i][1]; }
      cx /= fc.pts.length; cy /= fc.pts.length;
      slabs.forEach(function (sl) {
        if (pointInPoly(cx, cy, sl.poly) && fc.d <= sl.d) fc.d = sl.d + 0.001;
      });
    });

    // 楼梯和墙的前后关系只有一条规则：
    // 同一层里，凡是画面上会碰到楼梯的墙，都按墙所在的竖直面判前后——
    // 楼梯在墙的相机一侧 → 墙先画；楼梯在墙的另一侧 → 墙后画。
    // 楼梯跨过墙时，先沿墙的竖直面把楼梯面切开，再按这条规则取舍。
    // 不管楼梯在房间里、房间外还是跨着墙，用的都是同一套判断。
    if (state.showWalls) {
      var wallsByFloor = {};
      faces.forEach(function (fc) {
        if (fc.kind !== 'wall') return;
        if (!wallsByFloor[fc.floorId]) wallsByFloor[fc.floorId] = [];
        wallsByFloor[fc.floorId].push(fc);
      });
      var az = state.azimuth;
      var gx = Math.cos(az) + Math.sin(az), gy = Math.cos(az) - Math.sin(az);
      var stairsByKey = {};
      faces.forEach(function (fc) {
        if (fc.kind !== 'stairs' || !fc.stair) return;
        var key = fc.stair.id || fc.floorId;
        if (!stairsByKey[key]) stairsByKey[key] = { stair: fc.stair, floorId: fc.floorId, list: [] };
        stairsByKey[key].list.push(fc);
      });
      var extra = [];
      var changed = false;
      Object.keys(stairsByKey).forEach(function (key) {
        var grp = stairsByKey[key];
        var walls = wallsByFloor[grp.floorId] || [];
        if (!walls.length) return;
        var poly = rotatedPoints(grp.stair);
        var stairBoxes = grp.list.map(function (fc) { return screenBBox(fc.pts); });
        var crossedWalls = [];
        var constraintWalls = [];
        walls.forEach(function (w) {
          if (!w.edgeA || !w.edgeB) return;
          var isCrossed = segHitsPoly(w.edgeA, w.edgeB, poly);
          var hit = isCrossed;
          if (!hit) {
            var wb = screenBBox(w.pts);
            for (var i = 0; i < stairBoxes.length; i++) {
              if (bboxOverlap(stairBoxes[i], wb)) { hit = true; break; }
            }
          }
          if (!hit) return;
          if (isCrossed) crossedWalls.push(w);
          constraintWalls.push(w);
        });
        if (!constraintWalls.length) return;
        var mkWall = function (w) {
          var cam = cross2(w.edgeA, w.edgeB, [w.edgeA[0] + gx, w.edgeA[1] + gy]);
          if (Math.abs(cam) < 1e-6) return null;
          return { ax: w.edgeA[0], ay: w.edgeA[1], bx: w.edgeB[0], by: w.edgeB[1], d: w.d, cam: cam };
        };
        var split = [], constraints = [];
        crossedWalls.forEach(function (w) { var m = mkWall(w); if (m) split.push(m); });
        constraintWalls.forEach(function (w) { var m = mkWall(w); if (m) constraints.push(m); });
        if (!constraints.length) return;
        var pieces = grp.list.map(function (fc) {
          return { pts: fc.pts, fill: fc.fill, stroke: fc.stroke, d: fc.d, kind: 'stairs', floorId: fc.floorId, stair: fc.stair };
        });
        split.forEach(function (w) {
          var next = [];
          pieces.forEach(function (pc) {
            var fn = function (x, y) {
              var val = (w.bx - w.ax) * (y - w.ay) - (w.by - w.ay) * (x - w.ax);
              return w.cam > 0 ? val : -val;
            };
            var pos = clipHalf3(pc.pts, fn);
            var neg = clipHalf3(pc.pts, function (x, y) { return -fn(x, y); });
            if (pos.length >= 3) next.push({ pts: pos, fill: pc.fill, stroke: pc.stroke, d: pc.d, kind: 'stairs', floorId: pc.floorId, stair: pc.stair });
            if (neg.length >= 3) next.push({ pts: neg, fill: pc.fill, stroke: pc.stroke, d: pc.d, kind: 'stairs', floorId: pc.floorId, stair: pc.stair });
          });
          pieces = next;
        });
        var slabs = slabsByFloor[grp.floorId] || [];
        pieces.forEach(function (pc) {
          var cx = 0, cy = 0;
          for (var i = 0; i < pc.pts.length; i++) { cx += pc.pts[i][0]; cy += pc.pts[i][1]; }
          cx /= pc.pts.length; cy /= pc.pts.length;
          // 地板：楼梯落在哪块地板范围内，就排在那块地板之后
          var floorLo = -Infinity;
          slabs.forEach(function (sl) {
            if (pointInPoly(cx, cy, sl.poly) && sl.d + 0.001 > floorLo) floorLo = sl.d + 0.001;
          });
          // 墙：靠相机一侧的墙在楼梯之前，另一侧在楼梯之后
          var wallLo = -Infinity, wallHi = Infinity;
          constraints.forEach(function (w) {
            var val = (w.bx - w.ax) * (cy - w.ay) - (w.by - w.ay) * (cx - w.ax);
            var cameraSide = (w.cam > 0 ? val : -val) > 0;
            if (cameraSide) { if (w.d + 0.001 > wallLo) wallLo = w.d + 0.001; }
            else { if (w.d - 0.001 < wallHi) wallHi = w.d - 0.001; }
          });
          var lo = Math.max(floorLo, wallLo);
          var hi = wallHi;
          // 极端情况下地板和墙的深度会打架：先保墙的前后关系
          if (lo > hi) lo = wallLo;
          var d = pc.d;
          if (d < lo) d = lo;
          if (d > hi) d = hi;
          if (lo > hi) d = hi;
          pc.d = d;
          extra.push(pc);
        });
        grp.list.forEach(function (fc) { fc.drop = true; });
        changed = true;
      });
      if (changed) {
        faces = faces.filter(function (fc) { return !fc.drop; }).concat(extra);
      }
    }

    // 按"到相机远近"排序：深度 = x' + y' + z（轴测投影的视线方向就是 (1,1,1)）
    faces.sort(function (a, b) { return a.d - b.d; });
    faces.forEach(function (fc) {
      ctx.beginPath();
      fc.pts.forEach(function (p, i) {
        var q = p3(p[0], p[1], p[2]);
        if (i === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]);
      });
      ctx.closePath();
      if (fc.fill) { ctx.fillStyle = fc.fill; ctx.fill(); }
      if (fc.stroke) { ctx.strokeStyle = fc.stroke; ctx.lineWidth = 1; ctx.stroke(); }
    });

    arrows.forEach(function (a) {
      drawArrow3d(a.s, a.z0, a.floorId === state.currentFloorId ? 1 : OTHER_FLOOR_FADE);
    });
    drawMarkers3d(list, bases);
  }

  function mixColor(hexA, hexB, t) {
    var a = hexToRgb(hexA), b = hexToRgb(hexB);
    return 'rgb(' + a.map(function (v, i) { return Math.round(v * (1 - t) + b[i] * t); }).join(',') + ')';
  }

  function pushStairsFaces(s, f, z0, col, pushFace) {
    var n = stairsCount(s);
    var dir = s.dir || 'up';
    var h = wallHeight(f, s);
    var dh = h / n;
    var along = (dir === 'left' || dir === 'right') ? s.w : s.h;
    var step = along / n;
    var topFill = tintRgba(col.hex, 1, 0.95);
    var topStroke = tintRgba(col.hex, 0.65, 0.35);
    var riserFill = tintRgba(col.hex, 0.9, 0.96);

    for (var i = 0; i < n; i++) {
      var r = stepRect(s, dir, i, step);
      var zt = z0 + dh * (i + 1);
      var top = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]].map(function (p) { return rotPt(s, p); });
      pushFace(top.map(function (p) { return [p[0], p[1], zt]; }), topFill, topStroke);

      // 踢面：i=0 也要画，否则最底下一级和地面之间会露出缝
      var zb = z0 + dh * i;
      var a, b;
      if (dir === 'up') { a = [r.x0, r.y1]; b = [r.x1, r.y1]; }
      else if (dir === 'down') { a = [r.x0, r.y0]; b = [r.x1, r.y0]; }
      else if (dir === 'left') { a = [r.x1, r.y0]; b = [r.x1, r.y1]; }
      else { a = [r.x0, r.y0]; b = [r.x0, r.y1]; }
      a = rotPt(s, a); b = rotPt(s, b);
      pushFace([[a[0], a[1], zb], [b[0], b[1], zb], [b[0], b[1], zt], [a[0], a[1], zt]], riserFill, tintRgba(col.hex, 0.6, 0.35));
    }
    // 楼梯只画踏步面和踢面，不做两侧的实体三角面（太实，前期构思不需要）
  }

  function drawGroundPlane(list) {
    var bb = null, any = false;
    list.forEach(function (f) {
      f.shapes.forEach(function (s) {
        if (s.hidden) return;
        any = true;
        var b = shapeBBox(s);
        if (!bb) bb = { x: b.x, y: b.y, x2: b.x + b.w, y2: b.y + b.h };
        else {
          bb.x = Math.min(bb.x, b.x); bb.y = Math.min(bb.y, b.y);
          bb.x2 = Math.max(bb.x2, b.x + b.w); bb.y2 = Math.max(bb.y2, b.y + b.h);
        }
      });
    });
    if (!any || !bb) return;

    var pad = 6;
    var minX = bb.x - pad, minY = bb.y - pad, maxX = bb.x2 + pad, maxY = bb.y2 + pad;

    var corners = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]].map(function (p) { return p3(p[0], p[1], 0); });
    ctx.beginPath();
    ctx.moveTo(corners[0][0], corners[0][1]);
    for (var i = 1; i < 4; i++) ctx.lineTo(corners[i][0], corners[i][1]);
    ctx.closePath();
    ctx.fillStyle = '#F7F6F1';
    ctx.fill();

    ctx.beginPath();
    for (var x = Math.ceil(minX); x <= maxX; x++) {
      var a = p3(x, minY, 0), b = p3(x, maxY, 0);
      ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    }
    for (var y = Math.ceil(minY); y <= maxY; y++) {
      var c = p3(minX, y, 0), d = p3(maxX, y, 0);
      ctx.moveTo(c[0], c[1]); ctx.lineTo(d[0], d[1]);
    }
    ctx.strokeStyle = 'rgba(30,28,20,0.05)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawPrism(item) {
    var s = item.s;
    if (s.type === 'arrow') { drawArrow3d(s, item.z0); return; }
    if (s.type === 'stairs') { drawStairs3d(s, item.z0, item.h); return; }

    var z0 = item.z0, h = item.h;
    var col = colorOf(s.colorId);
    var pts = rotatedPoints(s);
    if (!pts.length) return;

    ctx.beginPath();
    pts.forEach(function (p, i) {
      var q = p3(p[0], p[1], z0);
      if (i === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]);
    });
    ctx.closePath();
    ctx.fillStyle = rgba(col.hex, 1);
    ctx.fill();
    ctx.strokeStyle = rgba('#3A3830', 0.35);
    ctx.lineWidth = 1;
    ctx.stroke();

    if (s.walls && state.showWalls && h > 0) {
      var edges = [];
      for (var i = 0; i < pts.length; i++) {
        var a = pts[i], b = pts[(i + 1) % pts.length];
        var ra = rotatePlan(a[0], a[1]), rb = rotatePlan(b[0], b[1]);
        edges.push({ a: a, b: b, d: (ra[0] + ra[1] + rb[0] + rb[1]) / 2 });
      }
      edges.sort(function (m, n) { return m.d - n.d; });

      // 圆形是多边形逼近出来的，逐段描边会变成"笼子"，所以圆只填不描
      var edgeStroke = (s.type === 'circle') ? null : 'rgba(110,107,96,0.5)';

      edges.forEach(function (e) {
        var p1 = p3(e.a[0], e.a[1], z0), p2 = p3(e.b[0], e.b[1], z0);
        var p3t = p3(e.b[0], e.b[1], z0 + h), p4 = p3(e.a[0], e.a[1], z0 + h);
        ctx.beginPath();
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        ctx.lineTo(p3t[0], p3t[1]);
        ctx.lineTo(p4[0], p4[1]);
        ctx.closePath();
        ctx.fillStyle = 'rgba(253,252,248,0.88)';
        ctx.fill();
        if (edgeStroke) {
          ctx.strokeStyle = edgeStroke;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      });
    }

    if (s.cap) {
      ctx.beginPath();
      pts.forEach(function (p, i) {
        var q = p3(p[0], p[1], z0 + h);
        if (i === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]);
      });
      ctx.closePath();
      // 盖板做成和墙一样的白面，只留一点房间色倾向
      ctx.fillStyle = 'rgba(253,252,248,0.92)';
      ctx.fill();
      ctx.fillStyle = rgba(col.hex, 0.06);
      ctx.fill();
      ctx.strokeStyle = 'rgba(110,107,96,0.5)';
      ctx.stroke();
    }
  }

  function quadAt(pts, z, fill, stroke) {
    ctx.beginPath();
    pts.forEach(function (p, i) {
      var q = p3(p[0], p[1], z);
      if (i === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]);
    });
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }

  function stepRect(s, dir, i, step) {
    if (dir === 'up') return { x0: s.x, x1: s.x + s.w, y0: s.y + s.h - (i + 1) * step, y1: s.y + s.h - i * step };
    if (dir === 'down') return { x0: s.x, x1: s.x + s.w, y0: s.y + i * step, y1: s.y + (i + 1) * step };
    if (dir === 'left') return { x0: s.x + s.w - (i + 1) * step, x1: s.x + s.w - i * step, y0: s.y, y1: s.y + s.h };
    return { x0: s.x + i * step, x1: s.x + (i + 1) * step, y0: s.y, y1: s.y + s.h };
  }

  function drawStairs3d(s, z0, h) {
    var col = colorOf(s.colorId);
    var n = stairsCount(s);
    var dir = s.dir || 'up';
    var dh = h / n;
    var along = (dir === 'left' || dir === 'right') ? s.w : s.h;
    var step = along / n;
    var alpha = 0.92;

    for (var i = 0; i < n; i++) {
      var r = stepRect(s, dir, i, step);
      var zt = z0 + dh * (i + 1);
      var top = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]].map(function (p) { return rotPt(s, p); });
      quadAt(top, zt, tintRgba(col.hex, 1, alpha), tintRgba(col.hex, 0.65, 0.35));

      if (i > 0) {
        var zb = z0 + dh * i;
        var a, b;
        if (dir === 'up') { a = [r.x0, r.y1]; b = [r.x1, r.y1]; }
        else if (dir === 'down') { a = [r.x0, r.y0]; b = [r.x1, r.y0]; }
        else if (dir === 'left') { a = [r.x1, r.y0]; b = [r.x1, r.y1]; }
        else { a = [r.x0, r.y0]; b = [r.x0, r.y1]; }
        a = rotPt(s, a); b = rotPt(s, b);
        var q1 = p3(a[0], a[1], zb), q2 = p3(b[0], b[1], zb);
        var q3 = p3(b[0], b[1], zt), q4 = p3(a[0], a[1], zt);
        ctx.beginPath();
        ctx.moveTo(q1[0], q1[1]); ctx.lineTo(q2[0], q2[1]);
        ctx.lineTo(q3[0], q3[1]); ctx.lineTo(q4[0], q4[1]);
        ctx.closePath();
        ctx.fillStyle = tintRgba(col.hex, 0.9, alpha);
        ctx.fill();
        ctx.strokeStyle = tintRgba(col.hex, 0.6, 0.35);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }

  function drawArrow3d(s, z0, fade) {
    if (!state.showArrows) return;
    if (fade == null) fade = 1;
    var col = colorOf(s.colorId);
    quadAt(arrowPolygon(s), z0 + 0.04, rgba(col.hex, 0.42 * fade), tintRgba(col.hex, 0.62, fade));
  }

  // 3D 里的点位：屏幕大小固定的菱形小标 + 一根连到地面的短线（总是画在最上层）
  function drawMarkers3d(list, bases) {
    if (!state.showMarkers) return;
    list.forEach(function (f) {
      var z0 = bases[f.id] || 0;
      var fade = f.id === state.currentFloorId ? 1 : OTHER_FLOOR_FADE;
      f.shapes.forEach(function (s) {
        if (s.type !== 'marker' || s.hidden) return;
        var kind = markerKindOf(s.kind);
        var c = p3(s.x, s.y, z0 + 0.8);
        var floor = p3(s.x, s.y, z0);
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.beginPath();
        ctx.moveTo(c[0], c[1] + 8);
        ctx.lineTo(floor[0], floor[1]);
        ctx.strokeStyle = kind.hex;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(c[0], c[1] - 8);
        ctx.lineTo(c[0] + 7, c[1]);
        ctx.lineTo(c[0], c[1] + 8);
        ctx.lineTo(c[0] - 7, c[1]);
        ctx.closePath();
        ctx.fillStyle = rgba(kind.hex, 0.95);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.92)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      });
    });
  }

  /* ---------------- 3D · WebGL 深度缓冲 ---------------- */

  // 深度偏移：只用于把描边压在自己的面上，以及让本层地板压住下一层刚好顶到
  // 楼板平面的墙顶 / 楼梯最高踏步（同 z 的“打架”）。
  var GL_FLOOR_BIAS = -0.0006;
  var GL_LINE_BIAS = -0.0001;
  var GL_LINE_BASE_BIAS = -0.0008;
  var GL_WALL_LINE_BIAS = -0.0008;
  // 楼梯面（尤其是最底部踢面）和墙体重合时，让墙稳定地盖在上面，避免深度打架闪烁
  var GL_STAIR_BIAS = 0.0001;
  // 贴墙 / 贴地的线在几何上退进所属面一点，让深度缓冲按当前视角自然判断遮挡；
  // 不像以前那样按固定几何关系永久裁掉，绕到另一侧仍会重新显示。
  var WALL_T_LINE_INSET = 0.02;
  var FLOOR_LINE_INSET = 0.02;

  function init3dGL() {
    glCanvas = $('stage3d');
    if (!glCanvas) return;
    var opts = { antialias: true, alpha: false, depth: true, preserveDrawingBuffer: true };
    try {
      gl = glCanvas.getContext('webgl', opts) || glCanvas.getContext('experimental-webgl', opts);
    } catch (e) { gl = null; }
    if (!gl) { glCanvas.style.display = 'none'; return; }
    function compile(type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { gl.deleteShader(sh); return null; }
      return sh;
    }
    var vs = compile(gl.VERTEX_SHADER,
      'attribute vec3 aPos; attribute vec4 aCol; varying vec4 vCol;' +
      'void main(){ gl_Position = vec4(aPos, 1.0); vCol = aCol; }');
    var fs = compile(gl.FRAGMENT_SHADER,
      'precision mediump float; varying vec4 vCol;' +
      'void main(){ gl_FragColor = vCol; }');
    if (!vs || !fs) { gl = null; glCanvas.style.display = 'none'; return; }
    glProgram = gl.createProgram();
    gl.attachShader(glProgram, vs);
    gl.attachShader(glProgram, fs);
    gl.linkProgram(glProgram);
    if (!gl.getProgramParameter(glProgram, gl.LINK_STATUS)) { gl = null; glCanvas.style.display = 'none'; return; }
    gl.useProgram(glProgram);
    glPosLoc = gl.getAttribLocation(glProgram, 'aPos');
    glColLoc = gl.getAttribLocation(glProgram, 'aCol');
    glPosBuf = gl.createBuffer();
    glColBuf = gl.createBuffer();
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    glReady = true;
  }

  function glParseColor(str) {
    if (!str) return [0, 0, 0, 1];
    if (glColorCache[str]) return glColorCache[str];
    var s = String(str).trim(), m, r = 0, g = 0, b = 0, a = 1;
    if ((m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(s))) {
      var h = m[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      r = parseInt(h.substr(0, 2), 16) / 255;
      g = parseInt(h.substr(2, 2), 16) / 255;
      b = parseInt(h.substr(4, 2), 16) / 255;
    } else if ((m = /^rgba?\(([^)]+)\)$/i.exec(s))) {
      var p = m[1].split(',');
      r = parseFloat(p[0]) / 255;
      g = parseFloat(p[1]) / 255;
      b = parseFloat(p[2]) / 255;
      a = p.length > 3 ? parseFloat(p[3]) : 1;
    }
    var out = [r, g, b, a];
    glColorCache[str] = out;
    return out;
  }

  // 任意朝向的平面多边形 → 三角形（耳切法；按法线方向投影到最合适的平面）
  function triangulateFace(pts) {
    var n = pts.length;
    if (n < 3) return [];
    if (n === 3) return [[pts[0], pts[1], pts[2]]];
    var nx = 0, ny = 0, nz = 0, i;
    for (i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    var ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz), u, v;
    if (az >= ax && az >= ay) { u = 0; v = 1; }
    else if (ax >= ay) { u = 1; v = 2; }
    else { u = 0; v = 2; }
    var P = pts.map(function (p) { return [p[u], p[v]]; });
    var idx = [];
    for (i = 0; i < n; i++) idx.push(i);
    var area = 0;
    for (i = 0; i < n; i++) {
      var p = P[i], q = P[(i + 1) % n];
      area += p[0] * q[1] - q[0] * p[1];
    }
    if (area < 0) idx.reverse();
    function cross2(a, b, c) {
      return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    }
    var tris = [];
    var guard = 0;
    while (idx.length > 3 && guard++ < n * n + 10) {
      var cut = false;
      for (i = 0; i < idx.length; i++) {
        var i0 = idx[(i + idx.length - 1) % idx.length];
        var i1 = idx[i];
        var i2 = idx[(i + 1) % idx.length];
        var A = P[i0], B = P[i1], C = P[i2];
        if (cross2(A, B, C) <= 1e-9) continue;
        var bad = false;
        for (var j = 0; j < idx.length; j++) {
          var ij = idx[j];
          if (ij === i0 || ij === i1 || ij === i2) continue;
          var pt = P[ij];
          if (cross2(A, B, pt) > 1e-9 && cross2(B, C, pt) > 1e-9 && cross2(C, A, pt) > 1e-9) {
            bad = true;
            break;
          }
        }
        if (bad) continue;
        tris.push([pts[i0], pts[i1], pts[i2]]);
        idx.splice(i, 1);
        cut = true;
        break;
      }
      if (!cut) break;
    }
    if (idx.length === 3) tris.push([pts[idx[0]], pts[idx[1]], pts[idx[2]]]);
    if (!tris.length) {
      for (i = 1; i < n - 1; i++) tris.push([pts[0], pts[i], pts[i + 1]]);
    }
    return tris;
  }

  // 把世界坐标投到当前 3D 视图的 NDC；flat=true 时不参与深度排序（地面、箭头）
  function glProjectPoint(x, y, z, zlo, zhi, flat, zb) {
    var q = p3(x, y, z);
    var nx = q[0] / size.w * 2 - 1;
    var ny = 1 - q[1] / size.h * 2;
    var nz = 0;
    if (!flat) {
      var r = rotatePlan(x, y);
      var d = r[0] + r[1] + z;
      nz = zhi > zlo ? 1 - 2 * (d - zlo) / (zhi - zlo) : 0;
      if (zb) nz += zb;
    }
    return [nx, ny, nz];
  }

  function glPassNew() { return { pos: [], col: [] }; }

  function glPushVertex(pass, p, c) {
    pass.pos.push(p[0], p[1], p[2]);
    pass.col.push(c[0], c[1], c[2], c[3]);
  }

  function glAddFaceTriangles(pass, fc, color, zlo, zhi, flat, zb) {
    var tris = triangulateFace(fc.pts);
    for (var t = 0; t < tris.length; t++) {
      for (var k = 0; k < 3; k++) {
        var pt = tris[t][k];
        glPushVertex(pass, glProjectPoint(pt[0], pt[1], pt[2], zlo, zhi, flat, zb), color);
      }
    }
  }

  function glAddFaceLines(pass, fc, zlo, zhi, flat) {
    if (!fc.stroke) return;
    var sc = glParseColor(fc.stroke);
    var pts = fc.pts;
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length];
      var ba = Math.abs(a[2] - fc.baseZ) < 0.001 ? GL_LINE_BASE_BIAS : GL_LINE_BIAS;
      var bb = Math.abs(b[2] - fc.baseZ) < 0.001 ? GL_LINE_BASE_BIAS : GL_LINE_BIAS;
      glPushVertex(pass, glProjectPoint(a[0], a[1], a[2], zlo, zhi, flat, ba), sc);
      glPushVertex(pass, glProjectPoint(b[0], b[1], b[2], zlo, zhi, flat, bb), sc);
    }
  }

  // 地板轮廓线向地板内部退一点：贴墙的边会落到墙的内侧，
  // 从墙外侧看被墙挡住，从室内 / 上方看仍能看到；露出的地板边照常显示。
  function glAddFloorLines(pass, fc, zlo, zhi) {
    if (!fc.stroke) return;
    var sc = glParseColor(fc.stroke);
    var pts = fc.pts;
    var n = pts.length;
    if (n < 3) return;
    var area = 0;
    for (var i = 0; i < n; i++) {
      var p = pts[i], q = pts[(i + 1) % n];
      area += p[0] * q[1] - q[0] * p[1];
    }
    var side = area >= 0 ? 1 : -1;
    for (var j = 0; j < n; j++) {
      var a = pts[j], b = pts[(j + 1) % n];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      var nx = side * (-dy / len), ny = side * (dx / len);
      var ax = a[0] + nx * FLOOR_LINE_INSET, ay = a[1] + ny * FLOOR_LINE_INSET;
      var bx = b[0] + nx * FLOOR_LINE_INSET, by = b[1] + ny * FLOOR_LINE_INSET;
      glPushVertex(pass, glProjectPoint(ax, ay, a[2], zlo, zhi, false, GL_LINE_BASE_BIAS), sc);
      glPushVertex(pass, glProjectPoint(bx, by, b[2], zlo, zhi, false, GL_LINE_BASE_BIAS), sc);
    }
  }

  function glDrawPass(pass, mode) {
    if (!pass || !pass.pos.length) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, glPosBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pass.pos), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(glPosLoc);
    gl.vertexAttribPointer(glPosLoc, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, glColBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pass.col), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(glColLoc);
    gl.vertexAttribPointer(glColLoc, 4, gl.FLOAT, false, 0, 0);
    gl.drawArrays(mode, 0, pass.pos.length / 3);
  }

  function glPushScreenVertex(pass, sx, sy, c) {
    glPushVertex(pass, [sx / size.w * 2 - 1, 1 - sy / size.h * 2, 0], c);
  }

  // 同一平面上贴合的墙（例如相邻房间共用一面墙）先合并成一张面：
  // 1) 去掉完全重合的墙面，避免旋转时深度相同时闪；2) 只画拼合后的外轮廓线，内部接缝的竖线不再透出来。
  function buildMergedWallGeometry(wallQuads, addFace, openingQuads) {
    function planeInfo(ax, ay, bx, by) {
      var dx = bx - ax, dy = by - ay;
      var len = Math.hypot(dx, dy);
      if (!len) return null;
      var ux = dx / len, uy = dy / len;
      if (ux < -1e-9 || (Math.abs(ux) <= 1e-9 && uy < 0)) { ux = -ux; uy = -uy; }
      var c = -uy * ax + ux * ay;
      return {
        ux: ux, uy: uy, c: c,
        key: Math.round(ux * 100000) + '|' + Math.round(uy * 100000) + '|' + Math.round(c * 1000)
      };
    }

    var groups = {}, order = [];
    wallQuads.forEach(function (q) {
      var info = planeInfo(q.ax, q.ay, q.bx, q.by);
      if (!info) return;
      var key = info.key + '|' + (q.stroke ? '1' : '0');
      var g = groups[key];
      if (!g) {
        g = { ux: info.ux, uy: info.uy, c: info.c, planeKey: info.key, stroke: q.stroke, rects: [] };
        groups[key] = g;
        order.push(g);
      }
      var s0 = g.ux * q.ax + g.uy * q.ay;
      var s1 = g.ux * q.bx + g.uy * q.by;
      if (s0 > s1) { var tmp = s0; s0 = s1; s1 = tmp; }
      g.rects.push({ s0: s0, s1: s1, z0: q.z0, z1: q.z0 + q.h });
    });

    // 门窗洞口：按所在平面归组，后续从同一平面的合并墙面里统一挖掉
    var holesByPlane = {};
    (openingQuads || []).forEach(function (o) {
      var info = planeInfo(o.ax, o.ay, o.bx, o.by);
      if (!info) return;
      var s0 = info.ux * o.ax + info.uy * o.ay;
      var s1 = info.ux * o.bx + info.uy * o.by;
      if (s0 > s1) { var tmpS = s0; s0 = s1; s1 = tmpS; }
      var z0 = Math.min(o.z0, o.z1), z1 = Math.max(o.z0, o.z1);
      if (s1 - s0 < 1e-6 || z1 - z0 < 1e-6) return;
      if (!holesByPlane[info.key]) holesByPlane[info.key] = [];
      holesByPlane[info.key].push({ s0: s0, s1: s1, z0: z0, z1: z1 });
    });

    function sortedUnique(vals) {
      vals.sort(function (a, b) { return a - b; });
      var out = [];
      for (var i = 0; i < vals.length; i++) {
        if (!out.length || Math.abs(vals[i] - out[out.length - 1]) > 1e-5) out.push(vals[i]);
      }
      return out;
    }
    function wallPoint(g, s, z) {
      return [s * g.ux - g.c * g.uy, s * g.uy + g.c * g.ux, z];
    }
    function wallGroupCovers(gr, s, z) {
      for (var r = 0; r < gr.rects.length; r++) {
        var rc = gr.rects[r];
        if (s > rc.s0 + 1e-4 && s < rc.s1 - 1e-4 && z > rc.z0 + 1e-4 && z < rc.z1 - 1e-4) return true;
      }
      return false;
    }
    // 竖向墙边按高度判断：只有被另一面墙盖住的那一段才是 T 形接合，
    // 需要把线退进自己墙里；未被盖住的上 / 下段仍画在原位。
    function wallVerticalRuns(g, s, z1, z2) {
      var cuts = [z1, z2];
      var p = wallPoint(g, s, z1);
      var candidates = [];
      for (var oi = 0; oi < order.length; oi++) {
        var h = order[oi];
        if (h === g || h.planeKey === g.planeKey) continue;
        if (Math.abs(-h.uy * p[0] + h.ux * p[1] - h.c) > 0.02) continue;
        var hs = h.ux * p[0] + h.uy * p[1];
        candidates.push({ h: h, hs: hs });
        for (var ri = 0; ri < h.rects.length; ri++) {
          var rc = h.rects[ri];
          if (rc.z0 > z1 + 1e-4 && rc.z0 < z2 - 1e-4) cuts.push(rc.z0);
          if (rc.z1 > z1 + 1e-4 && rc.z1 < z2 - 1e-4) cuts.push(rc.z1);
        }
      }
      cuts = sortedUnique(cuts);
      var runs = [];
      for (var ci = 0; ci < cuts.length - 1; ci++) {
        var a = cuts[ci], b = cuts[ci + 1];
        if (b - a < 1e-5) continue;
        var mid = (a + b) / 2;
        var buried = false;
        for (var hi = 0; hi < candidates.length; hi++) {
          var cand = candidates[hi];
          if (wallGroupCovers(cand.h, cand.hs - 0.02, mid) && wallGroupCovers(cand.h, cand.hs + 0.02, mid)) {
            buried = true;
            break;
          }
        }
        var last = runs[runs.length - 1];
        if (last && last.buried === buried && Math.abs(last.z1 - a) < 1e-4) last.z1 = b;
        else runs.push({ z0: a, z1: b, buried: buried });
      }
      return runs;
    }

    var lines = [];
    order.forEach(function (g) {
      var holes = holesByPlane[g.planeKey] || [];
      var ss = [], zs = [];
      g.rects.forEach(function (r) { ss.push(r.s0, r.s1); zs.push(r.z0, r.z1); });
      holes.forEach(function (h) { ss.push(h.s0, h.s1); zs.push(h.z0, h.z1); });
      ss = sortedUnique(ss);
      zs = sortedUnique(zs);
      if (ss.length < 2 || zs.length < 2) return;
      var ni = ss.length - 1, nj = zs.length - 1, i, j;
      var cover = [];
      for (i = 0; i < ni; i++) {
        cover[i] = [];
        var sm = (ss[i] + ss[i + 1]) / 2;
        for (j = 0; j < nj; j++) {
          var zm = (zs[j] + zs[j + 1]) / 2, hit = false;
          for (var r = 0; r < g.rects.length; r++) {
            var rc = g.rects[r];
            if (sm > rc.s0 && sm < rc.s1 && zm > rc.z0 && zm < rc.z1) { hit = true; break; }
          }
          if (hit) {
            for (var h = 0; h < holes.length; h++) {
              var ho = holes[h];
              if (sm > ho.s0 && sm < ho.s1 && zm > ho.z0 && zm < ho.z1) { hit = false; break; }
            }
          }
          cover[i][j] = hit;
        }
      }

      // 填充：按高度分段，每段把连续区间合并成一块，再把上下相邻、区间相同的块并高，
      // 这样贴合的墙面内部既不会重叠，也不会因为分段而多出横缝
      var runsByJ = [], consumed = [];
      for (j = 0; j < nj; j++) {
        var row = [];
        i = 0;
        while (i < ni) {
          if (!cover[i][j]) { i++; continue; }
          var startI = i;
          while (i < ni && cover[i][j]) i++;
          row.push({ a: startI, b: i });
        }
        runsByJ.push(row);
        consumed.push({});
      }
      for (j = 0; j < nj; j++) {
        runsByJ[j].forEach(function (run) {
          var runKey = run.a + ':' + run.b;
          if (consumed[j][runKey]) return;
          consumed[j][runKey] = true;
          var jEnd = j + 1;
          while (jEnd < nj) {
            var nextRun = null;
            for (var k = 0; k < runsByJ[jEnd].length; k++) {
              var rr = runsByJ[jEnd][k];
              if (rr.a === run.a && rr.b === run.b) { nextRun = rr; break; }
            }
            if (!nextRun || consumed[jEnd][runKey]) break;
            consumed[jEnd][runKey] = true;
            jEnd++;
          }
          addFace([
            wallPoint(g, ss[run.a], zs[j]), wallPoint(g, ss[run.b], zs[j]),
            wallPoint(g, ss[run.b], zs[jEnd]), wallPoint(g, ss[run.a], zs[jEnd])
          ], 'rgba(253,252,248,0.88)', null, 'wall', zs[j]);
        });
      }

      if (!g.stroke) return;
      var bases = [];
      g.rects.forEach(function (r) { bases.push(r.z0); });
      bases = sortedUnique(bases);
      var zIsBase = function (z) {
        for (var k = 0; k < bases.length; k++) if (Math.abs(bases[k] - z) < 1e-4) return true;
        return false;
      };

      // 水平边：只在覆盖面 / 空白面的交界处画线
      for (var jk = 0; jk <= nj; jk++) {
        var hi = 0;
        while (hi < ni) {
          var aboveH = jk < nj ? cover[hi][jk] : false;
          var belowH = jk > 0 ? cover[hi][jk - 1] : false;
          if (aboveH === belowH) { hi++; continue; }
          var stateH = aboveH;
          var startH = hi;
          while (hi < ni) {
            var aH = jk < nj ? cover[hi][jk] : false;
            var bH = jk > 0 ? cover[hi][jk - 1] : false;
            if (aH === bH || aH !== stateH) break;
            hi++;
          }
          var zH = zs[jk];
          lines.push({
            a: wallPoint(g, ss[startH], zH), b: wallPoint(g, ss[hi], zH),
            aBase: zIsBase(zH), bBase: zIsBase(zH)
          });
        }
      }

      // 竖向边：只在覆盖面 / 空白面的交界处画线（贴合墙面内部的竖向接缝不画）
      for (var ik = 0; ik <= ni; ik++) {
        var vi = 0;
        while (vi < nj) {
          var rightV = ik < ni ? cover[ik][vi] : false;
          var leftV = ik > 0 ? cover[ik - 1][vi] : false;
          if (rightV === leftV) { vi++; continue; }
          var stateV = rightV;
          var startV = vi;
          while (vi < nj) {
            var rV = ik < ni ? cover[ik][vi] : false;
            var lV = ik > 0 ? cover[ik - 1][vi] : false;
            if (rV === lV || rV !== stateV) break;
            vi++;
          }
          var sV = ss[ik];
          var runs = wallVerticalRuns(g, sV, zs[startV], zs[vi]);
          runs.forEach(function (run) {
            var sDraw = run.buried ? sV + (rightV ? WALL_T_LINE_INSET : -WALL_T_LINE_INSET) : sV;
            lines.push({
              a: wallPoint(g, sDraw, run.z0), b: wallPoint(g, sDraw, run.z1),
              aBase: zIsBase(run.z0), bBase: zIsBase(run.z1)
            });
          });
        }
      }
    });
    return lines;
  }

  function collect3dFacesGL() {
    var bases = floorBaseZ();
    var list = state.project.floors.filter(shouldDraw);
    var faces = [];
    var wallQuads = [];
    var openingQuads = [];
    var arcWallLines = [];
    function add(pts, fill, stroke, kind, baseZ) {
      if (!pts || pts.length < 3) return;
      var d = 0;
      for (var i = 0; i < pts.length; i++) {
        var r = rotatePlan(pts[i][0], pts[i][1]);
        d += r[0] + r[1] + pts[i][2];
      }
      faces.push({ pts: pts, fill: fill, stroke: stroke, kind: kind, baseZ: baseZ, d: d / pts.length });
    }
    list.forEach(function (f) {
      var z0 = bases[f.id] || 0;
      f.shapes.forEach(function (s) {
        if (s.hidden) return;
        if (s.type === 'marker') return;
        if (s.type === 'arrow' && !state.showArrows) return;
        if (isOpening(s)) return;
        var col = colorOf(s.colorId);
        if (s.type === 'arrow') {
          var ap = arrowPolygon(s).map(function (p) { return [p[0], p[1], z0 + 0.04]; });
          var arrowFade = f.id === state.currentFloorId ? 1 : OTHER_FLOOR_FADE;
          add(ap, rgba(col.hex, 0.42 * arrowFade), tintRgba(col.hex, 0.62, arrowFade), 'arrow', z0);
          return;
        }
        if (s.type === 'stairs') {
          pushStairsFaces(s, f, z0, col, function (pts, fill, stroke) {
            add(pts, fill, stroke, 'stairs', z0);
          });
          return;
        }
        var pts = rotatedPoints(s);
        if (!pts.length) return;
        var arcFlags = null;
        if (s.type === 'circle') {
          arcFlags = pts.map(function () { return true; });
        } else if (s.arcMask && s.arcMask.length === pts.length) {
          var hasArc = false;
          for (var ai = 0; ai < pts.length; ai++) if (s.arcMask[ai]) { hasArc = true; break; }
          if (hasArc) arcFlags = s.arcMask.map(function (v) { return !!v; });
        }
        var h = wallHeight(f, s);
        add(pts.map(function (p) { return [p[0], p[1], z0]; }), rgba(col.hex, 1), 'rgba(58,56,48,0.35)', 'floor', z0);
        if (s.walls && state.showWalls && h > 0) {
          var edgeStroke = (s.type === 'circle') ? null : 'rgba(110,107,96,0.5)';
          for (var i = 0; i < pts.length; i++) {
            var a = pts[i], b = pts[(i + 1) % pts.length];
            var isArc = !!(arcFlags && arcFlags[i]);
            wallQuads.push({
              ax: a[0], ay: a[1], bx: b[0], by: b[1], z0: z0, h: h,
              stroke: isArc ? null : edgeStroke
            });
          }
          if (arcFlags) {
            var zTop = z0 + h;
            var addArcLine = function (ax, ay, az, bx, by, bz) {
              arcWallLines.push({ a: [ax, ay, az], b: [bx, by, bz] });
            };
            var iArc;
            for (iArc = 0; iArc < pts.length; iArc++) {
              if (!arcFlags[iArc]) continue;
              var ap = pts[iArc], bp = pts[(iArc + 1) % pts.length];
              if (!s.cap) addArcLine(ap[0], ap[1], zTop, bp[0], bp[1], zTop);
              addArcLine(ap[0], ap[1], z0, bp[0], bp[1], z0);
            }
            var screenX = function (p) {
              var r = rotatePlan(p[0], p[1]);
              return r[0] - r[1];
            };
            var addArcVertical = function (p) {
              addArcLine(p[0], p[1], z0, p[0], p[1], zTop);
            };
            var allArc = true;
            for (iArc = 0; iArc < pts.length; iArc++) {
              if (!arcFlags[iArc]) { allArc = false; break; }
            }
            if (allArc) {
              var startIdx = 0, foundBreak = false;
              for (iArc = 0; iArc < pts.length; iArc++) {
                if (Math.abs(screenX(pts[iArc]) - screenX(pts[(iArc + pts.length - 1) % pts.length])) > 1e-6) {
                  startIdx = iArc;
                  foundBreak = true;
                  break;
                }
              }
              if (foundBreak) {
                var orderedPts = [], orderedX = [];
                for (iArc = 0; iArc < pts.length; iArc++) {
                  var oi = (startIdx + iArc) % pts.length;
                  orderedPts.push(pts[oi]);
                  orderedX.push(screenX(pts[oi]));
                }
                var closedRuns = [];
                for (var ci = 0; ci < orderedX.length;) {
                  var cj = ci;
                  while (cj + 1 < orderedX.length && Math.abs(orderedX[cj + 1] - orderedX[ci]) <= 1e-6) cj++;
                  closedRuns.push({ s: ci, e: cj, v: orderedX[ci] });
                  ci = cj + 1;
                }
                if (closedRuns.length >= 3) {
                  for (var cr = 0; cr < closedRuns.length; cr++) {
                    var cg = closedRuns[cr];
                    var pg = closedRuns[(cr + closedRuns.length - 1) % closedRuns.length];
                    var ng = closedRuns[(cr + 1) % closedRuns.length];
                    if ((cg.v < pg.v - 1e-7 && cg.v < ng.v - 1e-7) ||
                        (cg.v > pg.v + 1e-7 && cg.v > ng.v + 1e-7)) {
                      var cmid = Math.floor((cg.s + cg.e) / 2);
                      addArcVertical(orderedPts[cmid]);
                    }
                  }
                }
              }
            } else {
              for (var startArc = 0; startArc < pts.length; startArc++) {
                if (!arcFlags[startArc] || arcFlags[(startArc + pts.length - 1) % pts.length]) continue;
                var run = [pts[startArc]];
                var edgeI = startArc;
                while (arcFlags[edgeI]) {
                  var nextEdge = (edgeI + 1) % pts.length;
                  run.push(pts[nextEdge]);
                  edgeI = nextEdge;
                }
                var runVals = run.map(screenX);
                var flatRuns = [];
                for (var vi = 0; vi < runVals.length;) {
                  var vj = vi;
                  while (vj + 1 < runVals.length && Math.abs(runVals[vj + 1] - runVals[vi]) <= 1e-6) vj++;
                  flatRuns.push({ s: vi, e: vj, v: runVals[vi] });
                  vi = vj + 1;
                }
                for (var fi = 1; fi < flatRuns.length - 1; fi++) {
                  var fr = flatRuns[fi];
                  if (fr.s === 0 || fr.e === runVals.length - 1) continue;
                  var fp = flatRuns[fi - 1].v, fn = flatRuns[fi + 1].v;
                  if ((fr.v < fp - 1e-7 && fr.v < fn - 1e-7) || (fr.v > fp + 1e-7 && fr.v > fn + 1e-7)) {
                    var midr = Math.floor((fr.s + fr.e) / 2);
                    if (midr > 0 && midr < run.length - 1) addArcVertical(run[midr]);
                  }
                }
              }
            }
          }
        }
        if (s.cap) {
          add(pts.map(function (p) { return [p[0], p[1], z0 + h]; }),
            mixColor('#FDFCF8', col.hex, 0.06), 'rgba(110,107,96,0.5)', 'cap', z0);
        }
      });
    });
    // 门窗洞口按所在墙面的平面分组，交给墙面合并时一起挖掉
    list.forEach(function (f) {
      var z0 = bases[f.id] || 0;
      f.shapes.forEach(function (s) {
        if (!isOpening(s) || s.hidden) return;
        var geom = openingGeometry(s, f);
        if (!geom) return;
        var wh = wallHeight(f, geom.parent);
        if (!(wh > 0)) return;
        var zStart, zEnd;
        if (s.type === 'door') {
          var doorH = Math.max(0.1, s.height == null ? DOOR_DEFAULT_HEIGHT : s.height);
          zStart = z0;
          zEnd = z0 + Math.min(doorH, wh);
        } else {
          var sill = Math.max(0, s.sill == null ? WINDOW_DEFAULT_SILL : s.sill);
          var winH = Math.max(0.1, s.height == null ? WINDOW_DEFAULT_HEIGHT : s.height);
          zStart = z0 + Math.min(sill, wh);
          zEnd = z0 + Math.min(sill + winH, wh);
        }
        if (zEnd - zStart <= 1e-4) return;
        openingQuads.push({
          ax: geom.a[0], ay: geom.a[1], bx: geom.b[0], by: geom.b[1],
          z0: zStart, z1: zEnd
        });
      });
    });
    var wallLines = buildMergedWallGeometry(wallQuads, add, openingQuads);
    return { faces: faces, list: list, wallLines: wallLines, arcWallLines: arcWallLines };
  }

  function glGroundBounds(list) {
    var bb = null;
    list.forEach(function (f) {
      f.shapes.forEach(function (s) {
        if (s.hidden) return;
        if (isOpening(s)) return;
        var b = shapeBBox(s);
        if (!bb) bb = { x: b.x, y: b.y, x2: b.x + b.w, y2: b.y + b.h };
        else {
          bb.x = Math.min(bb.x, b.x); bb.y = Math.min(bb.y, b.y);
          bb.x2 = Math.max(bb.x2, b.x + b.w); bb.y2 = Math.max(bb.y2, b.y + b.h);
        }
      });
    });
    if (!bb) return null;
    var pad = 6;
    return { minX: bb.x - pad, minY: bb.y - pad, maxX: bb.x2 + pad, maxY: bb.y2 + pad };
  }

  function render3dGL() {
    if (!gl || !glReady || !glCanvas) return;
    var dpr = window.devicePixelRatio || 1;
    var gw = Math.max(1, Math.round(size.w * dpr)), gh = Math.max(1, Math.round(size.h * dpr));
    if (glCanvas.width !== gw || glCanvas.height !== gh) {
      glCanvas.width = gw;
      glCanvas.height = gh;
    }
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);

    var data = collect3dFacesGL();
    var faces = data.faces;
    gl.clearColor(252 / 255, 251 / 255, 248 / 255, 1);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    var lo = Infinity, hi = -Infinity, i;
    faces.forEach(function (fc) {
      if (fc.kind === 'arrow') return;
      for (i = 0; i < fc.pts.length; i++) {
        var r = rotatePlan(fc.pts[i][0], fc.pts[i][1]);
        var d = r[0] + r[1] + fc.pts[i][2];
        if (d < lo) lo = d;
        if (d > hi) hi = d;
      }
    });
    if (!(hi > lo)) { lo = 0; hi = 1; }
    lo -= 1;
    hi += 1;

    var groundFill = glPassNew(), gridPass = glPassNew();
    var opaquePass = glPassNew(), stairsPass = glPassNew(), wallPass = glPassNew();
    var linePass = glPassNew(), arrowFill = glPassNew(), arrowLines = glPassNew();
    var ground = glGroundBounds(data.list);
    if (ground) {
      var gc = glParseColor('#F7F6F1');
      var corners = [[ground.minX, ground.minY], [ground.maxX, ground.minY], [ground.maxX, ground.maxY], [ground.minX, ground.maxY]];
      var sp = corners.map(function (c) { return glProjectPoint(c[0], c[1], 0, 0, 1, true); });
      glPushVertex(groundFill, sp[0], gc);
      glPushVertex(groundFill, sp[1], gc);
      glPushVertex(groundFill, sp[2], gc);
      glPushVertex(groundFill, sp[0], gc);
      glPushVertex(groundFill, sp[2], gc);
      glPushVertex(groundFill, sp[3], gc);
      var gridColor = glParseColor('rgba(30,28,20,0.05)');
      for (var gx = Math.ceil(ground.minX); gx <= ground.maxX; gx++) {
        var ga = glProjectPoint(gx, ground.minY, 0, 0, 1, true);
        var gb = glProjectPoint(gx, ground.maxY, 0, 0, 1, true);
        glPushVertex(gridPass, ga, gridColor);
        glPushVertex(gridPass, gb, gridColor);
      }
      for (var gy = Math.ceil(ground.minY); gy <= ground.maxY; gy++) {
        var gc2 = glProjectPoint(ground.minX, gy, 0, 0, 1, true);
        var gd2 = glProjectPoint(ground.maxX, gy, 0, 0, 1, true);
        glPushVertex(gridPass, gc2, gridColor);
        glPushVertex(gridPass, gd2, gridColor);
      }
    }

    var stairsFaces = [], wallFaces = [], lineFaces = [], arrowFaces = [];
    faces.forEach(function (fc) {
      if (fc.kind === 'arrow') { arrowFaces.push(fc); return; }
      lineFaces.push(fc);
      if (fc.kind === 'stairs') stairsFaces.push(fc);
      else if (fc.kind === 'wall') wallFaces.push(fc);
      else glAddFaceTriangles(opaquePass, fc, glParseColor(fc.fill), lo, hi, false,
        fc.kind === 'floor' ? GL_FLOOR_BIAS : 0);
    });
    stairsFaces.sort(function (a, b) { return a.d - b.d; });
    wallFaces.sort(function (a, b) { return a.d - b.d; });
    lineFaces.sort(function (a, b) { return a.d - b.d; });
    stairsFaces.forEach(function (fc) { glAddFaceTriangles(stairsPass, fc, glParseColor(fc.fill), lo, hi, false, GL_STAIR_BIAS); });
    wallFaces.forEach(function (fc) { glAddFaceTriangles(wallPass, fc, glParseColor(fc.fill), lo, hi, false); });
    lineFaces.forEach(function (fc) {
      if (fc.kind === 'floor') glAddFloorLines(linePass, fc, lo, hi);
      else glAddFaceLines(linePass, fc, lo, hi, false);
    });
    var wallLineColor = glParseColor('rgba(110,107,96,0.5)');
    data.wallLines.forEach(function (seg) {
      glPushVertex(linePass, glProjectPoint(seg.a[0], seg.a[1], seg.a[2], lo, hi, false, GL_WALL_LINE_BIAS), wallLineColor);
      glPushVertex(linePass, glProjectPoint(seg.b[0], seg.b[1], seg.b[2], lo, hi, false, GL_WALL_LINE_BIAS), wallLineColor);
    });
    data.arcWallLines.forEach(function (seg) {
      glPushVertex(linePass, glProjectPoint(seg.a[0], seg.a[1], seg.a[2], lo, hi, false, GL_WALL_LINE_BIAS), wallLineColor);
      glPushVertex(linePass, glProjectPoint(seg.b[0], seg.b[1], seg.b[2], lo, hi, false, GL_WALL_LINE_BIAS), wallLineColor);
    });
    arrowFaces.forEach(function (fc) {
      glAddFaceTriangles(arrowFill, fc, glParseColor(fc.fill), 0, 1, true);
      glAddFaceLines(arrowLines, fc, 0, 1, true);
    });

    // 点位小标记：屏幕大小固定，叠在最上面
    var markerStem = glPassNew(), markerFill = glPassNew(), markerLine = glPassNew();
    if (state.showMarkers) {
      var bases = floorBaseZ();
      data.list.forEach(function (f) {
        var z0 = bases[f.id] || 0;
        var markerFade = f.id === state.currentFloorId ? 1 : OTHER_FLOOR_FADE;
        var outline = glParseColor('rgba(255,255,255,' + (0.92 * markerFade) + ')');
        f.shapes.forEach(function (s) {
          if (s.type !== 'marker' || s.hidden) return;
          var kind = markerKindOf(s.kind);
          var fill = glParseColor(rgba(kind.hex, 0.95 * markerFade));
          var stem = glParseColor(rgba(kind.hex, markerFade));
          var c = p3(s.x, s.y, z0 + 0.8);
          var fl = p3(s.x, s.y, z0);
          glPushScreenVertex(markerStem, c[0], c[1] + 8, stem);
          glPushScreenVertex(markerStem, fl[0], fl[1], stem);
          var top = [c[0], c[1] - 8], right = [c[0] + 7, c[1]], bottom = [c[0], c[1] + 8], left = [c[0] - 7, c[1]];
          [[top, right, bottom], [top, bottom, left]].forEach(function (tri) {
            tri.forEach(function (p) { glPushScreenVertex(markerFill, p[0], p[1], fill); });
          });
          [[top, right], [right, bottom], [bottom, left], [left, top]].forEach(function (e) {
            glPushScreenVertex(markerLine, e[0][0], e[0][1], outline);
            glPushScreenVertex(markerLine, e[1][0], e[1][1], outline);
          });
        });
      });
    }

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    glDrawPass(groundFill, gl.TRIANGLES);
    gl.enable(gl.BLEND);
    glDrawPass(gridPass, gl.LINES);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    glDrawPass(opaquePass, gl.TRIANGLES);
    gl.enable(gl.BLEND);
    glDrawPass(stairsPass, gl.TRIANGLES);
    glDrawPass(wallPass, gl.TRIANGLES);
    gl.depthMask(false);
    glDrawPass(linePass, gl.LINES);
    gl.disable(gl.DEPTH_TEST);
    glDrawPass(arrowFill, gl.TRIANGLES);
    glDrawPass(arrowLines, gl.LINES);
    glDrawPass(markerStem, gl.LINES);
    glDrawPass(markerFill, gl.TRIANGLES);
    glDrawPass(markerLine, gl.LINES);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  /* ---------------- 视图 ---------------- */

  function zoomAt(mx, my, factor) {
    var before = s2w(mx, my);
    state.zoom = clamp(state.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    var u = unitPx();
    state.cam.x = mx - before[0] * u;
    state.cam.y = my - before[1] * u;
    render();
  }

  function fit() {
    var list = state.project.floors.filter(shouldDraw);
    var bases = floorBaseZ();
    var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9, any = false;

    function push(x, y, z) {
      var sx, sy;
      if (state.view === '2d') { sx = x; sy = y; }
      else {
        var r = rotatePlan(x, y);
        sx = (r[0] - r[1]) * COS30;
        sy = (r[0] + r[1]) * SIN30 - z;
      }
      any = true;
      if (sx < minX) minX = sx;
      if (sy < minY) minY = sy;
      if (sx > maxX) maxX = sx;
      if (sy > maxY) maxY = sy;
    }

    list.forEach(function (f) {
      var z0 = bases[f.id] || 0;
      f.shapes.forEach(function (s) {
        if (s.hidden) return;
        if (s.type === 'marker' && !state.showMarkers) return;
        if (s.type === 'arrow' && !state.showArrows) return;
        shapePoints(s).forEach(function (p) {
          push(p[0], p[1], z0);
          if (state.view === '3d') push(p[0], p[1], z0 + f.height);
        });
      });
    });

    if (!any) {
      state.zoom = 1;
      state.cam.x = size.w / 2;
      state.cam.y = size.h / 2;
      render();
      return;
    }

    var bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
    var u = Math.min(size.w * 0.84 / bw, size.h * 0.82 / bh);
    state.zoom = clamp(u / PX, MIN_ZOOM, MAX_ZOOM);
    var uu = unitPx();
    state.cam.x = size.w / 2 - ((minX + maxX) / 2) * uu;
    state.cam.y = size.h / 2 - ((minY + maxY) / 2) * uu;
    render();
  }

  /* ---------------- 命中 ---------------- */

  function hitShape(s, w) {
    if (isOpening(s)) {
      var og = openingGeometry(s);
      if (!og) return false;
      return distToSeg(w[0], w[1], og.a[0], og.a[1], og.b[0], og.b[1]) < 0.45;
    }
    var p = toLocal(s, w);
    if (s.type === 'marker') return Math.hypot(p[0] - s.x, p[1] - s.y) < 0.45;
    if (s.type === 'arrow') return distToSeg(p[0], p[1], s.x, s.y, s.x2, s.y2) < 0.45;
    if (s.type === 'circle') {
      var rx = Math.abs(s.w / 2), ry = Math.abs(s.h / 2);
      var cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      var nx = (p[0] - cx) / rx, ny = (p[1] - cy) / ry;
      return nx * nx + ny * ny <= 1;
    }
    return pointInPoly(p[0], p[1], shapePoints(s));
  }

  // 点位在屏幕上是固定大小的徽标，用屏幕距离判定更好点
  function hitShapeAt(s, w, px, py) {
    if (s.type === 'marker') {
      var c = w2s(s.x, s.y);
      return Math.hypot(px - c[0], py - c[1]) <= 13;
    }
    if (isOpening(s)) {
      var og = openingGeometry(s);
      if (!og) return false;
      var oa = w2s(og.a[0], og.a[1]), ob = w2s(og.b[0], og.b[1]);
      var wallHitW = Math.max(2, 0.4 * unitPx());
      return distToSeg(px, py, oa[0], oa[1], ob[0], ob[1]) <= Math.max(9, wallHitW / 2 + 3);
    }
    return hitShape(s, w);
  }

  function pick(px, py) {
    var w = s2w(px, py);
    var f = curFloor();
    if (!f) return null;
    for (var layer = 5; layer >= 1; layer--) {
      for (var i = f.shapes.length - 1; i >= 0; i--) {
        var s = f.shapes[i];
        if (s.hidden || shapeLayer(s) !== layer) continue;
        if (s.type === 'marker' && !state.showMarkers) continue;
        if (s.type === 'arrow' && !state.showArrows) continue;
        if (isOpening(s) && !state.showWalls) continue;
        if (hitShapeAt(s, w, px, py)) return s;
      }
    }
    return null;
  }

  function normDeg(v) {
    v = ((v % 360) + 360) % 360;
    return v > 180 ? v - 360 : v;
  }

  /* ---------------- 撤销 / 保存 ---------------- */

  function snapshot() {
    // 底图的原图数据通常很大，快照只存位置 / 透明度等，原图放在 imageSrcById 里复用
    var floors = state.project.floors.map(function (f) {
      var o = {};
      for (var k in f) { if (Object.prototype.hasOwnProperty.call(f, k)) o[k] = f[k]; }
      if (f.image) {
        o.image = {
          id: f.image.id, name: f.image.name, imgW: f.image.imgW, imgH: f.image.imgH,
          x: f.image.x, y: f.image.y, w: f.image.w, h: f.image.h,
          opacity: f.image.opacity, visible: f.image.visible, locked: f.image.locked
        };
      }
      return o;
    });
    return JSON.stringify({
      floors: floors,
      customColors: state.project.customColors,
      customMarkers: state.project.customMarkers || []
    });
  }
  function commitUndo(str) {
    if (!str) return;
    state.undo.push(str);
    if (state.undo.length > 60) state.undo.shift();
    state.redo.length = 0;
    updateUndoButtons();
  }
  function pushUndo() { commitUndo(snapshot()); }
  function applySnapshot(str) {
    var o = JSON.parse(str);
    state.project.floors = o.floors;
    state.project.customColors = o.customColors || [];
    state.project.customMarkers = o.customMarkers || [];
    state.project.floors.forEach(function (f) {
      if (!f.image) return;
      if (!f.image.src) f.image.src = imageSrcById[f.image.id] || '';
      if (!f.image.src) f.image = null;
    });
    pivotCache = null;
    state.selectedIds = state.selectedIds.filter(function (id) { return !!findShape(id); });
    var cf = curFloor();
    if (state.selectedImageId && (!cf || !cf.image || cf.image.id !== state.selectedImageId)) {
      state.selectedImageId = null;
    }
  }
  function undo() {
    if (!state.undo.length) return;
    state.redo.push(snapshot());
    applySnapshot(state.undo.pop());
    afterChange();
  }
  function redo() {
    if (!state.redo.length) return;
    state.undo.push(snapshot());
    applySnapshot(state.redo.pop());
    afterChange();
  }
  function updateUndoButtons() {
    if (!$('undoBtn')) return;
    $('undoBtn').disabled = !state.undo.length;
    $('redoBtn').disabled = !state.redo.length;
  }

  function markDirty() {
    if (!state.project) return;
    state.dirty = true;
    state.saveState = '保存中…';
    updateSaveState();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 650);
  }
  function updateSaveState() {
    var el = $('saveState');
    if (el) el.textContent = state.saveState;
  }
  function saveNow() {
    if (!state.project || !state.dirty) return;
    state.project.updatedAt = Date.now();
    var thumb = makeThumb();
    if (thumb) state.project.thumb = thumb;
    state.dirty = false;
    Store.put(JSON.parse(JSON.stringify(state.project))).then(function (ok) {
      state.saveState = ok ? '已保存' : '保存失败';
      updateSaveState();
    });
  }

  function activeCanvas() {
    if (state.view === '3d' && glReady && glCanvas) return glCanvas;
    return canvas;
  }

  function makeThumb() {
    if (!canvas || !size.w) return '';
    try {
      var src = activeCanvas();
      var W = 480, H = 300;
      var cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      var c2 = cv.getContext('2d');
      c2.fillStyle = '#FCFBF8';
      c2.fillRect(0, 0, W, H);
      var sw = src.width, sh = src.height;
      var scale = Math.min(W / sw, H / sh);
      var dw = sw * scale, dh = sh * scale;
      c2.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
      return cv.toDataURL('image/jpeg', 0.7);
    } catch (e) { return ''; }
  }

  /* ---------------- 图层 / 属性面板 ---------------- */

  function eyeSvg(on) {
    return on
      ? '<svg viewBox="0 0 24 24"><path d="M2.6 12S6.4 5.6 12 5.6 21.4 12 21.4 12 17.6 18.4 12 18.4 2.6 12 2.6 12z"/><circle cx="12" cy="12" r="3.1"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M4.2 8.4c3 3.9 5.6 5.8 7.8 5.8s4.8-1.9 7.8-5.8"/><path d="M4.2 16.4l3-3M19.8 16.4l-3-3"/></svg>';
  }

  function lockSvg(on) {
    return on
      ? '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'
      : '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/></svg>';
  }

  function trashSvg() {
    return '<svg viewBox="0 0 24 24"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12h9l1-12M10 10.5v6M14 10.5v6"/></svg>';
  }

  function renderLayers() {
    var body = $('layerBody');
    if (!body || !state.project) return;

    var rows = state.project.floors.slice().reverse().map(function (f) {
      var isCur = f.id === state.currentFloorId;
      return '<div class="floor-row' + (isCur ? ' is-current' : '') + (f.visible ? '' : ' is-hidden') + '" data-floor="' + f.id + '">' +
          '<button class="f-eye' + (f.visible ? '' : ' is-off') + '" data-act="eye" title="显示 / 隐藏">' + eyeSvg(f.visible) + '</button>' +
          '<div class="f-name"><span class="f-cap">楼层</span><b>' + esc(f.name) + '</b></div>' +
          '<div class="stepper">' +
            '<input type="text" inputmode="numeric" data-act="height" value="' + f.height + '" aria-label="楼层高度">' +
            '<div class="stepper-btns">' +
              '<button data-act="up" title="加 1m">▲</button>' +
              '<button data-act="down" title="减 1m">▼</button>' +
            '</div>' +
          '</div>' +
          '<span class="f-unit">(m)</span>' +
          '<div class="f-acts">' +
            '<button class="f-act" data-act="insert-up" title="向上新增楼层" aria-label="向上新增楼层">+</button>' +
            '<button class="f-act" data-act="delete-floor" title="删除楼层" aria-label="删除楼层"' + (state.project.floors.length > 1 ? '' : ' disabled') + '>−</button>' +
          '</div>' +
        '</div>';
    }).join('');

    var hiddenCount = 0;
    state.project.floors.forEach(function (f) { f.shapes.forEach(function (s) { if (s.hidden) hiddenCount++; }); });

    var cf = curFloor();
    var imgBlock = '';
    if (cf && cf.image) {
      var im = cf.image;
      var imgPct = Math.round((im.opacity == null ? 0.5 : im.opacity) * 100);
      imgBlock = '<div class="img-block">' +
        '<div class="img-head"><span class="img-cap">本层底图</span>' +
          '<div class="img-tools">' +
            '<button type="button" class="img-icon' + (im.visible ? '' : ' is-off') + '" data-act="img-eye" title="显示/隐藏底图" aria-label="显示/隐藏底图">' + eyeSvg(im.visible) + '</button>' +
            '<button type="button" class="img-icon' + (im.locked ? ' is-pressed' : '') + '" data-act="img-lock" title="锁定底图" aria-label="锁定底图" aria-pressed="' + (im.locked ? 'true' : 'false') + '">' + lockSvg(im.locked) + '</button>' +
            '<button type="button" class="img-icon img-icon-danger" data-act="img-del" title="删除底图" aria-label="删除底图">' + trashSvg() + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="img-name' + (im.visible ? '' : ' is-off') + '">' + esc(im.name || '底图') + '</div>' +
        '<div class="img-opacity-row">' +
          '<input class="range img-range" type="range" min="0" max="100" step="1" value="' + imgPct + '" data-act="img-opacity" aria-label="底图透明度">' +
          '<input class="img-opacity-num" type="number" min="0" max="100" step="1" value="' + imgPct + '" data-act="img-opacity-num" aria-label="底图透明度数值">' +
          '<span class="img-opacity-unit">%</span>' +
        '</div>' +
      '</div>';
    }

    body.innerHTML =
      '<div class="layers-top">' +
        '<label class="check"><input type="checkbox" id="onlyCurrent"' + (state.onlyCurrent ? ' checked' : '') + '> <span>只看本层</span></label>' +
      '</div>' +
      '<div class="divider"></div>' +
      rows +
      imgBlock +
      '<div class="layers-bottom">' +
        (hiddenCount ? '<div class="hidden-hint">有 ' + hiddenCount + ' 个图形被隐藏<button id="showAll">全部显示</button></div>' : '') +
        '<label class="check"><input type="checkbox" id="gridToggle"' + (state.grid ? ' checked' : '') + '> <span>显示网格线</span></label>' +
        '<label class="check"><input type="checkbox" id="dimsToggle"' + (state.showDims ? ' checked' : '') + '> <span>显示尺寸标注</span></label>' +
        '<div class="divider"></div>' +
        '<label class="check"><input type="checkbox" id="wallsToggle"' + (state.showWalls ? ' checked' : '') + '> <span>显示墙体</span></label>' +
        '<label class="check"><input type="checkbox" id="arrowsToggle"' + (state.showArrows ? ' checked' : '') + '> <span>显示箭头</span></label>' +
        '<label class="check"><input type="checkbox" id="markersToggle"' + (state.showMarkers ? ' checked' : '') + '> <span>显示标记点位</span></label>' +
      '</div>';
  }

  function numFieldHTML(prop, val, disabled, step, unit, digits) {
    step = step || 0.2;
    unit = unit || 'm';
    return '<div class="num">' +
      '<div class="stepper num-stepper">' +
        '<input type="text" inputmode="decimal" data-prop="' + prop + '" value="' + (digits === 2 ? round2(val) : round1(val)) + '"' + (disabled ? ' disabled' : '') + '>' +
        '<div class="stepper-btns">' +
          '<button type="button" data-step="' + prop + ':' + step + '" title="加 ' + step + '">▲</button>' +
          '<button type="button" data-step="' + prop + ':-' + step + '" title="减 ' + step + '">▼</button>' +
        '</div>' +
      '</div>' +
      '<span class="f-unit">(' + unit + ')</span>' +
    '</div>';
  }

  function renderProps() {
    var body = $('propBody');
    if (!body || !state.project) return;

    var list = selectedShapes();
    if (!list.length) {
      body.innerHTML = '<div class="empty">请选中画布中的图形<br>以编辑属性。</div>';
      return;
    }

    if (list.length > 1) { renderPropsMulti(list); return; }

    var s = list[0];
    var f = floorOfShape(s);
    if (s.type === 'marker') { renderMarkerProps(s, f); return; }
    if (isOpening(s)) { renderOpeningProps(s); return; }
    var isArrow = s.type === 'arrow';
    var isStairs = s.type === 'stairs';

    var allCols = allColors();
    var swatches = allCols.map(function (c) {
      var custom = isCustomColor(c.id);
      return '<div class="sw' + (c.id === s.colorId ? ' is-active' : '') + '" data-color="' + c.id + '">' +
        '<i style="background:' + c.hex + '"></i>' +
        (custom
          ? '<input class="sw-name" data-colorname="' + c.id + '" value="' + esc(c.name) + '" spellcheck="false" aria-label="颜色名称">'
          : '<span>' + c.name + '</span>') +
        (custom ? '<em class="sw-del" data-delcolor="' + c.id + '" title="删除这个颜色">×</em>' : '') +
        '</div>';
    }).join('');
    var addColorTile = (!isArrow && state.project.customColors.length < 3)
      ? '<button class="sw sw-add" id="addColorBtn"><i>＋</i><span>新增颜色</span></button>' : '';

    var floorOpts = state.project.floors.slice().reverse().map(function (x) {
      return '<option value="' + x.id + '"' + (f && x.id === f.id ? ' selected' : '') + '>' + x.name + '</option>';
    }).join('');

    var nameGroup = isStairs ? '' :
      '<div class="pgroup">' +
        '<div class="plabel"><span>名称</span></div>' +
        '<input class="field" data-prop="name" placeholder="输入房间名称" value="' + esc(s.name) + '">' +
      '</div>';

    var sizeGroup = isArrow ? '' :
      '<div class="pgroup no-sep-bottom">' +
        '<div class="plabel"><span>尺寸</span>' + (isStairs ? '<span>长 / 宽</span>' : '') + '</div>' +
        '<div class="duo">' + numFieldHTML('w', s.w, false) + numFieldHTML('h', s.h, false) + '</div>' +
      '</div>';

    var rotGroup =
      '<div class="pgroup' + (isArrow ? '' : ' no-sep') + '">' +
        '<div class="plabel"><span>旋转</span></div>' +
        '<div class="duo">' + numFieldHTML('rot', s.rot || 0, false, 5, '°') + '</div>' +
      '</div>';

    var colorGroup = isArrow ? '' :
      '<div class="pgroup">' +
        '<div class="plabel"><span>颜色 · 关卡节奏</span></div>' +
        '<div class="colors">' + swatches + addColorTile + '</div>' +
      '</div>';

    var aboveFloors = [];
    var hasAbove = false;
    if (f) {
      var allAbove = state.project.floors.slice(floorIndexOf(f) + 1);
      hasAbove = allAbove.length > 0;
      aboveFloors = allAbove.slice(1);
    }
    var bases = floorBaseZ();
    var wallSelect = (isArrow || isStairs || !s.walls || !hasAbove) ? '' :
      '<div class="wall-sub">' +
        '<select class="field" data-prop="wallTo">' +
          '<option value="">到上一层</option>' +
          aboveFloors.map(function (x) {
            return '<option value="' + x.id + '"' + (s.wallTo === x.id ? ' selected' : '') + '>连到 ' +
              x.name + '（墙高' + (bases[x.id] - bases[f.id]) + 'm）</option>';
          }).join('') +
        '</select>' +
      '</div>';

    var checkGroup = (isArrow || isStairs) ?
      '<div class="pgroup"><div class="checks">' +
        '<label class="check"><input type="checkbox" data-prop="hidden"' + (s.hidden ? ' checked' : '') + '> <span>隐藏当前图形</span></label>' +
      '</div></div>' :
      '<div class="pgroup"><div class="checks">' +
        '<label class="check"><input type="checkbox" data-prop="walls"' + (s.walls ? ' checked' : '') + '> <span>生成墙体</span></label>' +
        wallSelect +
        '<label class="check"><input type="checkbox" data-prop="cap"' + (s.cap ? ' checked' : '') + '> <span>盖板（封顶）</span></label>' +
        '<label class="check"><input type="checkbox" data-prop="hidden"' + (s.hidden ? ' checked' : '') + '> <span>隐藏当前图形</span></label>' +
      '</div></div>';

    body.innerHTML =
      nameGroup + sizeGroup + rotGroup +
      '<div class="pgroup"><div class="plabel"><span>楼层</span></div>' +
        '<select class="field" data-prop="floor">' + floorOpts + '</select></div>' +
      colorGroup + checkGroup +
      '<div class="pgroup"><div class="plabel"><span>注释</span></div>' +
        '<textarea class="field" data-prop="note" rows="2" placeholder="比如：环境叙事内容为……">' + esc(s.note || '') + '</textarea></div>';
  }

  function markerKindsHTML(activeKind, single) {
    var kinds = allMarkerKinds();
    var tiles = kinds.map(function (k) {
      var custom = isCustomMarkerKind(k.id);
      var editable = custom && single;
      return '<div class="mk' + (activeKind === k.id ? ' is-active' : '') + '" data-kind="' + k.id + '">' +
        '<i style="background:' + k.hex + '">' + markerIconSvg(k) + '</i>' +
        (editable
          ? '<input class="mk-name" data-kindname="' + k.id + '" value="' + esc(k.name) + '" spellcheck="false" aria-label="点位类型名称">'
          : '<span>' + esc(k.name) + '</span>') +
        (editable ? '<em class="mk-del" data-delkind="' + k.id + '" title="删除这个点位类型">×</em>' : '') +
        '</div>';
    }).join('');
    if (single && state.project.customMarkers.length < 2) {
      tiles += '<button class="mk mk-add" id="addMarkerKindBtn" type="button"><i>＋</i><span>新增类型</span></button>';
    }
    return '<div class="mks">' + tiles + '</div>';
  }

  function renderMarkerProps(s, f) {
    var body = $('propBody');
    if (!allMarkerKinds().some(function (k) { return k.id === s.kind; })) s.kind = 'spawn';
    var floorOpts = state.project.floors.slice().reverse().map(function (x) {
      return '<option value="' + x.id + '"' + (f && x.id === f.id ? ' selected' : '') + '>' + x.name + '</option>';
    }).join('');
    body.innerHTML =
      '<div class="pgroup"><div class="plabel"><span>点位名称</span></div>' +
        '<input class="field" data-prop="name" placeholder="输入点位名称" value="' + esc(s.name) + '"></div>' +
      '<div class="pgroup"><div class="plabel"><span>类型</span></div>' +
        markerKindsHTML(s.kind, true) + '</div>' +
      '<div class="pgroup"><div class="plabel"><span>楼层</span></div>' +
        '<select class="field" data-prop="floor">' + floorOpts + '</select></div>' +
      '<div class="pgroup"><div class="plabel"><span>注释</span></div>' +
        '<textarea class="field" data-prop="note" rows="2" placeholder="比如：出生朝向、触发条件……">' + esc(s.note || '') + '</textarea></div>';
  }

  function renderOpeningProps(s) {
    var body = $('propBody');
    var isDoor = s.type === 'door';
    var wVal = openingWidth(s);
    var hVal = s.height == null ? (s.type === 'door' ? DOOR_DEFAULT_HEIGHT : WINDOW_DEFAULT_HEIGHT) : s.height;
    var sVal = s.sill == null ? WINDOW_DEFAULT_SILL : s.sill;
    body.innerHTML =
      '<div class="pgroup"><div class="opening-grid">' +
        '<div><div class="plabel"><span>' + (isDoor ? '门的宽度' : '窗户宽度') + '</span></div>' +
          numFieldHTML('width', wVal, false, 0.1, 'm', 2) + '</div>' +
        '<div><div class="plabel"><span>' + (isDoor ? '门的高度' : '窗户高度') + '</span></div>' +
          numFieldHTML('height', hVal, false, 0.1) + '</div>' +
        (isDoor ? '' :
          '<div><div class="plabel"><span>离地高度</span></div>' +
            numFieldHTML('sill', sVal, false, 0.1) + '</div>') +
      '</div></div>';
  }

  function renderPropsMulti(list) {
    var body = $('propBody');
    if (list.some(isOpening)) {
      body.innerHTML =
        '<div class="pgroup"><div class="plabel"><span>已选中</span></div>' +
          '<div class="multi-count">' + list.length + (list.every(isOpening) ? ' 个门窗' : ' 个图形') + '</div>' +
          '<div class="pnote">门 / 窗需要单独选中后修改高度，请取消多选再操作。</div></div>';
      return;
    }
    var first = list[0];
    var col = colorOf(first.colorId);
    var f = floorOfShape(first);

    var hasMarkers = list.some(function (x) { return x.type === 'marker'; });
    var markersOnly = list.every(function (x) { return x.type === 'marker'; });

    var swatches = allColors().map(function (c) {
      var allSame = list.every(function (x) { return x.colorId === c.id; });
      return '<div class="sw' + (allSame ? ' is-active' : '') + '" data-color="' + c.id + '">' +
        '<i style="background:' + c.hex + '"></i><span>' + c.name + '</span></div>';
    }).join('');

    var floorOpts = state.project.floors.slice().reverse().map(function (x) {
      return '<option value="' + x.id + '"' + (f && x.id === f.id ? ' selected' : '') + '>' + x.name + '</option>';
    }).join('');

    var kindGroup = '';
    if (markersOnly) {
      var sameKind = list.every(function (x) { return x.kind === list[0].kind; });
      kindGroup = '<div class="pgroup"><div class="plabel"><span>类型</span></div>' +
        markerKindsHTML(sameKind ? list[0].kind : '', false) + '</div>';
    }
    var colorGroup = hasMarkers ? '' :
      '<div class="pgroup"><div class="plabel"><span>颜色 · 关卡节奏</span></div>' +
        '<div class="colors">' + swatches + '</div></div>';

    var boolGroup = '';
    if (!markersOnly) {
      var canBool = list.every(isBooleanShape);
      boolGroup = '<div class="pgroup bool-group">' +
        '<div class="plabel"><span>集合运算</span></div>' +
        '<div class="bool-ops">' +
          '<button type="button" class="bool-btn" data-bool="union">合并</button>' +
          '<button type="button" class="bool-btn" data-bool="intersect">只保留相交</button>' +
          '<button type="button" class="bool-btn" data-bool="subtract">相减</button>' +
        '</div>' +
        '<div class="pnote">' + (canBool ? '相减以先选中的图形为主体。' : '楼梯、箭头、点位、门窗不参与集合运算。') + '</div>' +
      '</div>';
    }

    // 多选时一次给所有能生成墙体的图形开关墙体；不支持的图元（楼梯 / 箭头 / 点位）忽略
    var wallCapable = list.filter(function (x) {
      return x.type === 'rect' || x.type === 'circle' || x.type === 'polygon';
    });
    var allWalls = wallCapable.length ? wallCapable.every(function (x) { return x.walls; }) : false;
    var someWalls = wallCapable.length ? wallCapable.some(function (x) { return x.walls; }) : false;
    var aboveFloors = [];
    var hasAbove = false;
    if (f) {
      var allAbove = state.project.floors.slice(floorIndexOf(f) + 1);
      hasAbove = allAbove.length > 0;
      aboveFloors = allAbove.slice(1);
    }
    var bases = floorBaseZ();
    var sameWallTo = wallCapable.length ? wallCapable.every(function (x) {
      return (x.wallTo || '') === (wallCapable[0].wallTo || '');
    }) : false;
    var wallSelectMulti = (wallCapable.length && allWalls && hasAbove) ?
      '<div class="wall-sub">' +
        '<select class="field" data-prop="wallTo">' +
          '<option value="">到上一层</option>' +
          aboveFloors.map(function (x) {
            return '<option value="' + x.id + '"' +
              (sameWallTo && wallCapable[0].wallTo === x.id ? ' selected' : '') +
              '>连到 ' + x.name + '（墙高' + (bases[x.id] - bases[f.id]) + 'm）</option>';
          }).join('') +
        '</select>' +
      '</div>' : '';
    var checkItems = '';
    if (wallCapable.length) {
      checkItems += '<label class="check"><input type="checkbox" data-prop="walls"' + (allWalls ? ' checked' : '') + '> <span>批量生成墙体</span></label>';
      checkItems += wallSelectMulti;
    }
    if (!hasMarkers) {
      checkItems += '<label class="check"><input type="checkbox" data-prop="hidden"' +
        (list.every(function (x) { return x.hidden; }) ? ' checked' : '') +
        '> <span>隐藏这些图形</span></label>';
    }
    var checksGroup = checkItems
      ? '<div class="pgroup"><div class="checks">' + checkItems + '</div></div>'
      : '';

    body.innerHTML =
      boolGroup +
      '<div class="pgroup"><div class="plabel"><span>已选中</span></div>' +
        '<div class="multi-count">' + list.length + (markersOnly ? ' 个点位' : ' 个图形') + '</div></div>' +
      kindGroup + colorGroup +
      '<div class="pgroup"><div class="plabel"><span>楼层</span></div>' +
        '<select class="field" data-prop="floor">' + floorOpts + '</select></div>' +
      checksGroup;
    if (wallCapable.length) {
      var wallBox = body.querySelector('input[data-prop="walls"]');
      if (wallBox) wallBox.indeterminate = someWalls && !allWalls;
    }
  }

  function renderAll() {
    syncDoc();
    syncFloorButton();
    renderLayers();
    renderProps();
    render();
    updateSaveState();
  }

  function syncDoc() {
    var el = $('docName');
    if (el && state.project && document.activeElement !== el) el.value = state.project.name;
  }

  function syncFloorButton() {
    var f = curFloor();
    var el = $('floorBtnLabel');
    if (el) el.textContent = f ? f.name : '1F';
  }

  function afterChange() {
    pivotCache = null;
    renderAll();
    markDirty();
  }

  /* ---------------- 交互：画布 ---------------- */

  function bindCanvas() {
    var wrap = $('canvasWrap');
    var spaceDown = false;

    canvas.addEventListener('mousedown', function (e) {
      if (!state.project) return;
      var rect = canvas.getBoundingClientRect();
      var mx = e.clientX - rect.left, my = e.clientY - rect.top;

      if (state.view === '3d') {
        if (e.button === 2) {
          var pv = p3(getPivot().x, getPivot().y, 0);
          state.drag = { mode: 'rot', last: Math.atan2(my - pv[1], mx - pv[0]), az: state.azimuth, px: pv[0], py: pv[1] };
          e.preventDefault();
          return;
        }
        if (e.button === 1 || (e.button === 0 && spaceDown)) {
          state.drag = { mode: 'pan', sx: mx, sy: my, cx: state.cam.x, cy: state.cam.y };
          wrap.classList.add('is-panning');
          e.preventDefault();
        }
        return;
      }

      if (e.button === 1 || (e.button === 0 && spaceDown)) {
        e.preventDefault();
        state.drag = { mode: 'pan', sx: mx, sy: my, cx: state.cam.x, cy: state.cam.y };
        wrap.classList.add('is-panning');
        return;
      }
      if (e.button !== 0) return;

      var w = s2w(mx, my);

      if (state.tool === 'marker') {
        var mkind = state.markerKind || 'spawn';
        if (!allMarkerKinds().some(function (k) { return k.id === mkind; })) mkind = 'spawn';
        var mkBefore = snapshot();
        var mk = makeMarker(snapVal(w[0]), snapVal(w[1]), mkind);
        mk.name = nextMarkerName(mkind, curFloor());
        curFloor().shapes.push(mk);
        renumberAutoMarkers(curFloor());
        commitUndo(mkBefore);
        state.selectedIds = [mk.id];
        state.selectedImageId = null;
        switchTab('props');
        afterChange();
        return;
      }

      if (state.tool === 'vertex') {
        var vsel = selectedShapes()[0];
        if (vsel && vsel.type === 'polygon') {
          var vh = hitVertex(mx, my, vsel);
          if (vh) {
            if (vh.type === 'vertex' && (e.altKey || e.metaKey)) { deleteVertex(vsel, vh.i); return; }
            var idx = vh.i;
            if (vh.type === 'mid') {
              var pa0 = vsel.points[idx], pb0 = vsel.points[(idx + 1) % vsel.points.length];
              if (openingsSplitByVertex(vsel, idx, pa0, pb0)) {
                showToast('门窗中间不能加顶点');
                return;
              }
            }
            state.drag = { mode: 'vertex', shape: vsel, idx: idx, before: snapshot(), moved: false };
            if (vh.type === 'mid') {
              var pa = vsel.points[idx], pb = vsel.points[(idx + 1) % vsel.points.length];
              var oldPts = vsel.points.map(function (p) { return [p[0], p[1]]; });
              var hadArcMask = vsel.arcMask && vsel.arcMask.length === vsel.points.length;
              var splitArc = hadArcMask ? !!vsel.arcMask[idx] : false;
              vsel.points.splice(idx + 1, 0, [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2]);
              remapOpeningsForVertexInsert(vsel, oldPts, idx);
              if (hadArcMask) vsel.arcMask.splice(idx + 1, 0, splitArc);
              else if (vsel.arcMask) delete vsel.arcMask;
              state.drag.idx = idx + 1;
            }
            render();
            return;
          }
        }
        var vhit = pick(mx, my);
        if (vhit) enterVertexEdit(vhit);
        else { state.selectedIds = []; state.selectedImageId = null; renderProps(); render(); }
        return;
      }

      if (state.tool === 'select') {
        if (e.ctrlKey || e.metaKey) { ctrlPick(mx, my); return; }

        var hd = hitHandle(mx, my);
        if (hd) { state.selectedImageId = null; startHandleDrag(hd, mx, my); return; }

        var hit = pick(mx, my);
        if (hit) {
          state.selectedImageId = null;
          if (e.shiftKey) {
            var idx = state.selectedIds.indexOf(hit.id);
            if (idx >= 0) state.selectedIds.splice(idx, 1);
            else state.selectedIds.push(hit.id);
          } else if (state.selectedIds.indexOf(hit.id) < 0) {
            state.selectedIds = [hit.id];
          }
          if (isOpening(hit)) {
            state.drag = null;
            switchTab('props');
            renderProps();
            render();
            return;
          }
          state.drag = {
            mode: 'move', w0: w,
            anchors: selectedShapes().map(function (s) { return { s: s, a: renderAnchor(s) }; }),
            before: snapshot(), moved: false
          };
          switchTab('props');
          renderProps();
          render();
          return;
        }
        // 没点中图形，再看是否点中本层底图（未锁定时可拖动 / 缩放）
        var cf = curFloor();
        var im = cf && cf.image;
        if (im && im.visible && !im.locked) {
          if (state.selectedImageId === im.id) {
            var ih = hitImageHandle(mx, my, im);
            if (ih >= 0) {
              var imCorners = [[im.x, im.y], [im.x + im.w, im.y], [im.x + im.w, im.y + im.h], [im.x, im.y + im.h]];
              state.drag = {
                mode: 'imgResize', image: im, corner: ih,
                anchor: imCorners[(ih + 2) % 4].slice(),
                ratio: im.w / Math.max(0.001, im.h),
                before: snapshot(), moved: false
              };
              return;
            }
          }
          if (pointInImageWorld(im, w)) {
            state.selectedIds = [];
            state.selectedImageId = im.id;
            state.drag = { mode: 'imgMove', image: im, w0: w, x0: im.x, y0: im.y, before: snapshot(), moved: false };
            switchTab('layers');
            renderProps();
            render();
            return;
          }
        }
        state.selectedIds = [];
        state.selectedImageId = null;
        state.marquee = { x0: w[0], y0: w[1], x1: w[0], y1: w[1], additive: e.shiftKey };
        renderProps();
        render();
        return;
      }

      if (state.tool === 'polygon') {
        var p0 = state.poly && state.poly.points[0];
        if (p0) {
          var sp = w2s(p0[0], p0[1]);
          if (state.poly.points.length >= 3 && Math.hypot(mx - sp[0], my - sp[1]) < 12) { closePoly(); return; }
        }
        if (!state.poly) state.poly = { points: [], cursor: null, before: snapshot() };
        state.poly.points.push([snapVal(w[0]), snapVal(w[1])]);
        state.poly.cursor = [snapVal(w[0]), snapVal(w[1])];
        render();
        return;
      }

      startDraw(w);
    });

    canvas.addEventListener('mousemove', function (e) {
      var rect = canvas.getBoundingClientRect();
      var mx = e.clientX - rect.left, my = e.clientY - rect.top;
      var w = s2w(mx, my);
      var d = state.drag;

      if (!d && !state.draft && !state.poly && !state.marquee) {
        updateCursor(mx, my);
        return;
      }

      if (d) {
        if (d.mode === 'pan') {
          state.cam.x = d.cx + (mx - d.sx);
          state.cam.y = d.cy + (my - d.sy);
        } else if (d.mode === 'rot') {
          // 逐帧累加"最短角度增量"：绕过中心不跳变；太靠近中心时暂不旋转，避免瞬间甩飞
          var dist = Math.hypot(mx - d.px, my - d.py);
          var ang = Math.atan2(my - d.py, mx - d.px);
          if (dist > 30) {
            var delta = ang - d.last;
            while (delta > Math.PI) delta -= Math.PI * 2;
            while (delta < -Math.PI) delta += Math.PI * 2;
            delta = Math.max(-0.6, Math.min(0.6, delta));
            state.azimuth += delta;
          }
          d.last = ang;
        } else if (d.mode === 'move') {
          var dx = w[0] - d.w0[0], dy = w[1] - d.w0[1];
          d.anchors.forEach(function (it) {
            var tx = snapVal(it.a[0] + dx), ty = snapVal(it.a[1] + dy);
            var cur = renderAnchor(it.s);
            translateShape(it.s, tx - cur[0], ty - cur[1]);
          });
          d.moved = true;
        } else if (d.mode === 'openingEnd') {
          var os = d.shape;
          var og = openingGeometry(os);
          if (og) {
            var edx = og.edgeB[0] - og.edgeA[0], edy = og.edgeB[1] - og.edgeA[1];
            var elen = og.len || Math.hypot(edx, edy) || 1;
            var oux = edx / elen, ouy = edy / elen;
            var ot = (w[0] - og.edgeA[0]) * oux + (w[1] - og.edgeA[1]) * ouy;
            ot = snapVal(ot);
            if (d.end === 0) ot = clamp(ot, 0, Math.max(0, os.t1 - 0.1));
            else ot = clamp(ot, Math.min(elen, os.t0 + 0.1), elen);
            if (d.end === 0) os.t0 = round2(ot); else os.t1 = round2(ot);
            d.moved = true;
            var wInp = $('propBody').querySelector('input[data-prop="width"]');
            if (wInp) wInp.value = round2(openingWidth(os));
          }
        } else if (d.mode === 'rotate') {
          var cu = centerU(d.shape), cs = w2s(cu[0], cu[1]);
          var deg = d.rot0 + (Math.atan2(my - cs[1], mx - cs[0]) - d.a0) * 180 / Math.PI;
          // 平时按 5° 步进；按住 Shift 时吸到 45° 的倍数
          deg = e.shiftKey ? Math.round(deg / 45) * 45 : Math.round(deg / 5) * 5;
          d.shape.rot = normDeg(deg);
          d.moved = true;
          var ri = $('propBody').querySelector('[data-prop="rot"]');
          if (ri) ri.value = Math.round(d.shape.rot);
        } else if (d.mode === 'arrowEnd') {
          d.shape.x2 = snapVal(w[0]);
          d.shape.y2 = snapVal(w[1]);
          d.moved = true;
          pivotCache = null;
        } else if (d.mode === 'scale') {
          var sc = d.shape;
          var ang = shapeRot(sc);
          var cosA = Math.cos(ang), sinA = Math.sin(ang);
          var mwx = w[0], mwy = w[1];
          if (isAxisAligned(ang)) { mwx = snapVal(mwx); mwy = snapVal(mwy); }
          var awp = d.anchorWorld;
          var dxw = mwx - awp[0], dyw = mwy - awp[1];
          // 转到图形自身的未旋转坐标系，分别算 x / y 方向缩放比例
          var vx = dxw * cosA + dyw * sinA;
          var vy = -dxw * sinA + dyw * cosA;
          var hx = d.handleLocal[0] - d.anchorLocal[0];
          var hy = d.handleLocal[1] - d.anchorLocal[1];
          var fx = hx ? vx / hx : 1;
          var fy = hy ? vy / hy : 1;
          var minFx = 0.2 / Math.max(0.001, d.bb0.w);
          var minFy = 0.2 / Math.max(0.001, d.bb0.h);
          fx = isFinite(fx) ? Math.max(minFx, Math.min(50, fx)) : minFx;
          fy = isFinite(fy) ? Math.max(minFy, Math.min(50, fy)) : minFy;
          if (e.shiftKey) {
            var sf = Math.max(fx, fy);
            fx = sf; fy = sf;
          }
          // 固定对角顶点：旋转图形的旋转中心会随缩放移动，这里补一个平移抵消
          var c0x = d.bb0.x + d.bb0.w / 2, c0y = d.bb0.y + d.bb0.h / 2;
          var ddx = (1 - fx) * (c0x - d.anchorLocal[0]);
          var ddy = (1 - fy) * (c0y - d.anchorLocal[1]);
          var tx = ddx - (cosA * ddx - sinA * ddy);
          var ty = ddy - (sinA * ddx + cosA * ddy);
          sc.points = d.pts0.map(function (p) {
            return [
              d.anchorLocal[0] + fx * (p[0] - d.anchorLocal[0]) + tx,
              d.anchorLocal[1] + fy * (p[1] - d.anchorLocal[1]) + ty
            ];
          });
          scaleOpeningsForPolygon(sc, d.prevPts, sc.points);
          d.prevPts = sc.points.map(function (p) { return [p[0], p[1]]; });
          var nb = shapeBBox(sc);
          sc.x = nb.x; sc.y = nb.y; sc.w = nb.w; sc.h = nb.h;
          d.moved = true;
          pivotCache = null;
          var wl = $('propBody').querySelector('[data-prop="w"]');
          var hl = $('propBody').querySelector('[data-prop="h"]');
          if (wl) wl.value = round1(sc.w);
          if (hl) hl.value = round1(sc.h);
        } else if (d.mode === 'vertex') {
          var oldVPts = d.shape.points.map(function (p) { return [p[0], p[1]]; });
          d.shape.points[d.idx] = [snapVal(w[0]), snapVal(w[1])];
          scaleOpeningsForPolygon(d.shape, oldVPts, d.shape.points);
          var vb = shapeBBox(d.shape);
          d.shape.x = vb.x; d.shape.y = vb.y; d.shape.w = vb.w; d.shape.h = vb.h;
          d.moved = true;
          pivotCache = null;
        } else if (d.mode === 'edge') {
          var se = d.shape, ae = shapeRot(se);
          var A3 = d.anchorLocal, Aw3 = d.anchorWorld;
          var ux, uy;
          if (d.edge === 0) { ux = Math.sin(ae); uy = -Math.cos(ae); }
          else if (d.edge === 2) { ux = -Math.sin(ae); uy = Math.cos(ae); }
          else if (d.edge === 1) { ux = Math.cos(ae); uy = Math.sin(ae); }
          else { ux = -Math.cos(ae); uy = -Math.sin(ae); }

          var mp = [w[0], w[1]];
          if (isAxisAligned(ae)) {
            if (d.edge === 0 || d.edge === 2) mp[1] = snapVal(mp[1]);
            else mp[0] = snapVal(mp[0]);
          }
          var dist = (mp[0] - Aw3[0]) * ux + (mp[1] - Aw3[1]) * uy;
          if (isAxisAligned(ae)) dist = snapVal(dist);
          dist = Math.max(0.2, dist);

          var Ecx = Aw3[0] + ux * dist / 2, Ecy = Aw3[1] + uy * dist / 2;
          var owEdge = se.w, ohEdge = se.h;
          if (d.edge === 0 || d.edge === 2) se.h = dist;
          else se.w = dist;
          se.x = Ecx - se.w / 2;
          se.y = Ecy - se.h / 2;
          if (se.type === 'rect') scaleOpeningsForRect(se, owEdge, ohEdge, se.w, se.h);
          d.moved = true;
          pivotCache = null;
          var wj = $('propBody').querySelector('[data-prop="w"]');
          var hj = $('propBody').querySelector('[data-prop="h"]');
          if (wj) wj.value = round1(se.w);
          if (hj) hj.value = round1(se.h);
        } else if (d.mode === 'resize') {
          var s2 = d.shape, a = shapeRot(s2);
          var mw = [w[0], w[1]];
          if (isAxisAligned(a)) { mw[0] = snapVal(mw[0]); mw[1] = snapVal(mw[1]); }
          var dxw = mw[0] - d.anchorWorld[0], dyw = mw[1] - d.anchorWorld[1];
          var ca = Math.cos(-a), sa = Math.sin(-a);
          var rdx = dxw * ca - dyw * sa, rdy = dxw * sa + dyw * ca;
          var dvx = -rdx / 2, dvy = -rdy / 2;
          var nw = Math.abs(dvx) * 2, nh = Math.abs(dvy) * 2;
          nw = Math.max(0.2, nw); nh = Math.max(0.2, nh);
          if (e.shiftKey && d.w0 > 0 && d.h0 > 0) {
            // 等比：按图形创建时的长宽比缩放，并同步回 dvx/dvy，否则中心会算错 → 图形乱跑
            var sf = Math.max(nw / d.w0, nh / d.h0);
            sf = Math.max(sf, Math.max(0.2 / d.w0, 0.2 / d.h0));
            nw = d.w0 * sf; nh = d.h0 * sf;
            dvx = (dvx >= 0 ? 1 : -1) * nw / 2;
            dvy = (dvy >= 0 ? 1 : -1) * nh / 2;
          }
          var c2 = Math.cos(a), sn2 = Math.sin(a);
          var rdx2 = c2 * dvx - sn2 * dvy, rdy2 = sn2 * dvx + c2 * dvy;
          var Cx = d.anchorWorld[0] - rdx2, Cy = d.anchorWorld[1] - rdy2;
          var owR = s2.w, ohR = s2.h;
          s2.w = nw; s2.h = nh;
          s2.x = Cx - nw / 2; s2.y = Cy - nh / 2;
          if (s2.type === 'rect') scaleOpeningsForRect(s2, owR, ohR, s2.w, s2.h);
          d.moved = true;
          pivotCache = null;
          var wi = $('propBody').querySelector('[data-prop="w"]');
          var hi = $('propBody').querySelector('[data-prop="h"]');
          if (wi) wi.value = round1(s2.w);
          if (hi) hi.value = round1(s2.h);
        } else if (d.mode === 'imgMove') {
          var imd = d.image;
          var dxIm = w[0] - d.w0[0], dyIm = w[1] - d.w0[1];
          imd.x = round1(snapVal(d.x0 + dxIm));
          imd.y = round1(snapVal(d.y0 + dyIm));
          d.moved = true;
        } else if (d.mode === 'imgResize') {
          var imr = d.image;
          var inw = Math.abs(snapVal(w[0]) - d.anchor[0]);
          var inh = Math.abs(snapVal(w[1]) - d.anchor[1]);
          var iratio = d.ratio || (imr.w / Math.max(0.001, imr.h)) || 1;
          if (inw / Math.max(0.001, inh) > iratio) inh = inw / iratio;
          else inw = inh * iratio;
          inw = Math.max(0.5, inw);
          inh = inw / iratio;
          imr.w = round1(inw);
          imr.h = round1(inh);
          if (d.corner === 0) { imr.x = round1(d.anchor[0] - imr.w); imr.y = round1(d.anchor[1] - imr.h); }
          else if (d.corner === 1) { imr.x = round1(d.anchor[0]); imr.y = round1(d.anchor[1] - imr.h); }
          else if (d.corner === 2) { imr.x = round1(d.anchor[0]); imr.y = round1(d.anchor[1]); }
          else { imr.x = round1(d.anchor[0] - imr.w); imr.y = round1(d.anchor[1]); }
          d.moved = true;
        }
        render();
        return;
      }

      if (state.marquee) {
        state.marquee.x1 = w[0]; state.marquee.y1 = w[1];
        render();
        return;
      }

      if (state.poly) {
        state.poly.cursor = [snapVal(w[0]), snapVal(w[1])];
        render();
        return;
      }

      if (state.draft) {
        var s = state.draft.shape;
        var sx = state.draft.start[0], sy = state.draft.start[1];
        if (s.type === 'arrow') {
          s.x2 = snapVal(w[0]); s.y2 = snapVal(w[1]);
        } else {
          var x2 = snapVal(w[0]), y2 = snapVal(w[1]);
          if (e.shiftKey) {
            var side = Math.max(Math.abs(x2 - sx), Math.abs(y2 - sy));
            x2 = sx + (x2 >= sx ? side : -side);
            y2 = sy + (y2 >= sy ? side : -side);
          }
          s.x = Math.min(sx, x2); s.y = Math.min(sy, y2);
          s.w = Math.abs(x2 - sx); s.h = Math.abs(y2 - sy);
          // 拖出楼梯时：起点为箭尾、终点为箭头；横长取横向，竖长取竖向
          if (s.type === 'stairs') {
            if (s.w > s.h) s.dir = x2 >= sx ? 'right' : 'left';
            else s.dir = y2 >= sy ? 'down' : 'up';
          }
        }
        render();
      }
    });

    window.addEventListener('mouseup', function () {
      if (state.marquee) finishMarquee();
      else if (state.draft) finishDraw();
      else if (state.drag && state.drag.moved &&
               (state.drag.mode === 'move' || state.drag.mode === 'rotate' || state.drag.mode === 'resize' ||
                state.drag.mode === 'edge' || state.drag.mode === 'scale' || state.drag.mode === 'arrowEnd' ||
                state.drag.mode === 'vertex' || state.drag.mode === 'imgMove' || state.drag.mode === 'imgResize' ||
                state.drag.mode === 'openingEnd')) {
        if (state.drag.mode === 'rotate') normalizeAfterRotate(state.drag.shape);
        selectedShapes().forEach(tidyShape);
        if (state.drag.shape) tidyShape(state.drag.shape);
        commitUndo(state.drag.before);
        if (state.drag.mode === 'openingEnd') renderProps();
        markDirty();
      }
      state.drag = null;
      wrap.classList.remove('is-panning');
    });

    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      var rect = canvas.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });

    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    canvas.addEventListener('dblclick', function () {
      if (state.tool === 'polygon' && state.poly && state.poly.points.length >= 3) closePoly();
    });

    window.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (state.screen !== 'editor') return;

      if (e.code === 'Space') {
        if (!spaceDown) { spaceDown = true; wrap.classList.add('is-panning'); }
        e.preventDefault();
        return;
      }
      if (e.key === 'Alt') { state.alt = true; updateHint(); return; }
      if (e.key === 'Escape') { cancelDraft(); closeMenus(); return; }
      if (e.key === 'Enter' && state.poly) { closePoly(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { deleteSelected(); e.preventDefault(); return; }

      var meta = e.ctrlKey || e.metaKey;
      if (meta && (e.key === 'z' || e.key === 'Z')) {
        if (e.shiftKey) redo(); else undo();
        e.preventDefault();
        return;
      }
      if (meta && (e.key === 'c' || e.key === 'C')) { copySelected(); e.preventDefault(); return; }
      if (meta && (e.key === 'v' || e.key === 'V')) { pasteClipboard(); e.preventDefault(); return; }
      if (meta && (e.key === 'd' || e.key === 'D')) { duplicateSelected(); e.preventDefault(); return; }

      var key = e.key.toLowerCase();
      if (key === 'v') setTool('select');
      else if (key === 'r') setTool('rect');
      else if (key === 'c') setTool('circle');
      else if (key === 'p') setTool('polygon');
      else if (key === 's') setTool('stairs');
      else if (key === 'a') setTool('arrow');
      else if (key === 'd') setTool('door');
      else if (key === 'w') setTool('window');
      else if (key === 'm') setTool('marker');
    });

    window.addEventListener('keyup', function (e) {
      if (e.code === 'Space') { spaceDown = false; wrap.classList.remove('is-panning'); }
      if (e.key === 'Alt') { state.alt = false; updateHint(); }
    });
  }

  function startDraw(w) {
    var type = state.tool;
    var sx = snapVal(w[0]), sy = snapVal(w[1]);
    var s;
    if (type === 'door' || type === 'window') {
      s = makeShape('rect', sx, sy, 0, 0, 'explore');
      s.walls = false;
      state.draft = { shape: s, start: [sx, sy], before: snapshot(), openingType: type };
      render();
      return;
    }
    if (type === 'arrow') {
      s = makeShape('arrow', sx, sy, 0, 0, 'arrow', { x2: sx, y2: sy });
      s.walls = false;
    } else {
      s = makeShape(type, sx, sy, 0, 0, currentToolColor());
      if (type === 'stairs') { s.dir = 'up'; s.dims = false; }
    }
    state.draft = { shape: s, start: [sx, sy], before: snapshot() };
    render();
  }

  function currentToolColor() {
    var list = selectedShapes();
    if (list.length === 1) {
      var cid = list[0].colorId;
      if (cid && cid !== 'arrow') return cid;
    }
    return 'explore';
  }

  function autoShowPropsAfterDraw(type) {
    if (type !== 'rect' && type !== 'circle' && type !== 'polygon' && type !== 'stairs' && type !== 'arrow') return;
    var active = document.querySelector('.tab.is-active');
    if (active && active.getAttribute('data-tab') === 'layers') switchTab('props');
  }

  function finishDraw() {
    var d = state.draft;
    state.draft = null;
    if (!d) return;
    var s = d.shape;

    if (d.openingType) {
      finishOpeningDraw(s, d.openingType, d.before);
      return;
    }

    if (s.type === 'arrow') {
      if (Math.hypot(s.x2 - s.x, s.y2 - s.y) < 1) { render(); return; }
    } else if (s.w < 0.5 || s.h < 0.5) {
      render();
      return;
    }

    if (s.type !== 'stairs') s.name = nextName(s.type);
    curFloor().shapes.push(s);
    commitUndo(d.before);
    state.selectedIds = [s.id];
    state.selectedImageId = null;
    autoShowPropsAfterDraw(s.type);
    afterChange();
  }

  // 门窗工具：拖出的矩形和墙边相交的那一段，就是门窗的宽度和位置
  function finishOpeningDraw(box, type, before) {
    var f = curFloor();
    if (!f) { render(); return; }
    var x0 = Math.min(box.x, box.x + box.w), x1 = Math.max(box.x, box.x + box.w);
    var y0 = Math.min(box.y, box.y + box.h), y1 = Math.max(box.y, box.y + box.h);
    // 允许沿着墙线拖（一个方向为 0）：这时框住的墙段也能确定门窗宽度
    if (x1 - x0 < 0.05 && y1 - y0 < 0.05) {
      showToast('请拖动框住墙的一段');
      render();
      return;
    }
    var candidates = [];
    var hitArc = false;
    f.shapes.forEach(function (p) {
      if (p.hidden || !p.walls) return;
      if (wallHeight(f, p) <= 0) return;
      var isCircle = p.type === 'circle';
      if (!isCircle && p.type !== 'rect' && p.type !== 'polygon') return;
      var pts = isCircle ? booleanShapePoints(p) : rotatedPoints(p);
      if (!pts || pts.length < 3) return;
      var arcMask = (!isCircle && p.type === 'polygon' && p.arcMask && p.arcMask.length === pts.length) ? p.arcMask : null;
      for (var i = 0; i < pts.length; i++) {
        var a = pts[i], b = pts[(i + 1) % pts.length];
        var clip = clipSegmentToRect(a, b, x0, y0, x1, y1);
        if (!clip) continue;
        var t0 = clip.t0, t1 = clip.t1;
        if (t1 - t0 < 0.1) continue;
        if (isCircle || (arcMask && arcMask[i])) { hitArc = true; continue; }
        var conflict = false;
        for (var j = 0; j < f.shapes.length; j++) {
          var o = f.shapes[j];
          if (!isOpening(o) || o.parentId !== p.id || (o.edge | 0) !== i) continue;
          var o0 = Math.min(o.t0, o.t1), o1 = Math.max(o.t0, o.t1);
          if (Math.min(t1, o1) - Math.max(t0, o0) > 0.01) { conflict = true; break; }
        }
        if (conflict) continue;
        candidates.push({ parent: p, edge: i, t0: t0, t1: t1, width: t1 - t0 });
      }
    });
    if (!candidates.length) {
      showToast(hitArc ? '暂不支持在圆弧段落开门窗' : '没有框到墙体；请先给房间勾选「生成墙体」，或这张墙已有门窗');
      render();
      return;
    }
    candidates.sort(function (a, b) { return b.width - a.width; });
    var c = candidates[0];
    var s = {
      id: uid('s'), type: type, parentId: c.parent.id, edge: c.edge,
      t0: round2(c.t0), t1: round2(c.t1),
      height: type === 'door' ? DOOR_DEFAULT_HEIGHT : WINDOW_DEFAULT_HEIGHT,
      sill: type === 'window' ? WINDOW_DEFAULT_SILL : 0,
      hidden: false, note: ''
    };
    f.shapes.push(s);
    commitUndo(before);
    state.selectedIds = [s.id];
    state.selectedImageId = null;
    switchTab('props');
    afterChange();
    showToast(type === 'door' ? '已放置门，可修改宽度和高度' : '已放置窗，可修改宽度、高度和离地高度');
  }

  function nextName(type) {
    var f = curFloor();
    var n = f.shapes.filter(function (x) { return x.type === type; }).length + 1;
    var base = type === 'stairs' ? '楼梯 ' : type === 'arrow' ? '动线 ' : '房间 ';
    return base + n;
  }

  function finishMarquee() {
    var m = state.marquee;
    state.marquee = null;
    if (!m) return;
    var x0 = Math.min(m.x0, m.x1), x1 = Math.max(m.x0, m.x1);
    var y0 = Math.min(m.y0, m.y1), y1 = Math.max(m.y0, m.y1);
    if (Math.abs(x1 - x0) < 0.3 || Math.abs(y1 - y0) < 0.3) { render(); return; }

    var f = curFloor();
    var hits = f.shapes.filter(function (s) {
      if (s.hidden) return false;
      if (s.type === 'marker' && !state.showMarkers) return false;
      if (s.type === 'arrow' && !state.showArrows) return false;
      if (isOpening(s) && !state.showWalls) return false;
      var b = shapeBBox(s);
      return b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0;
    }).map(function (s) { return s.id; });

    state.selectedIds = m.additive
      ? state.selectedIds.concat(hits.filter(function (id) { return state.selectedIds.indexOf(id) < 0; }))
      : hits;
    state.selectedImageId = null;

    renderProps();
    render();
  }

  function axisCursor(ang) {
    var deg = Math.abs(((ang * 180 / Math.PI) % 180 + 180) % 180);
    if (deg < 22.5 || deg > 157.5) return 'ew-resize';
    if (deg > 67.5 && deg < 112.5) return 'ns-resize';
    return (Math.sin(ang) * Math.cos(ang) > 0) ? 'nwse-resize' : 'nesw-resize';
  }

  function handleCursor(hd) {
    var s = hd.shape, a = shapeRot(s);
    if (hd.type === 'openingEnd') {
      var og = openingGeometry(s);
      if (!og) return 'default';
      return axisCursor(Math.atan2(og.edgeB[1] - og.edgeA[1], og.edgeB[0] - og.edgeA[0]));
    }
    if (hd.type === 'edge') {
      var base = (hd.edge === 1 || hd.edge === 3) ? 0 : Math.PI / 2;
      return axisCursor(base + a);
    }
    if (hd.type === 'arrowEnd') {
      return axisCursor(Math.atan2(s.y2 - s.y, s.x2 - s.x));
    }
    if (hd.type === 'scale') {
      var hds = selectionHandles(s);
      var hc = hds.corners[hd.corner], ha = hds.corners[(hd.corner + 2) % 4];
      return axisCursor(Math.atan2(hc[1] - ha[1], hc[0] - ha[0]));
    }
    var c = centerU(s), cs = w2s(c[0], c[1]);
    var h = selectionHandles(s).corners[hd.corner];
    return axisCursor(Math.atan2(h[1] - cs[1], h[0] - cs[0]));
  }

  function updateCursor(mx, my) {
    if (!canvas) return;
    if (state.view !== '2d') { canvas.style.cursor = ''; return; }

    if (state.tool === 'vertex') {
      var vsel = selectedShapes()[0];
      if (vsel && vsel.type === 'polygon') {
        var vh = hitVertex(mx, my, vsel);
        if (vh) { canvas.style.cursor = (vh.type === 'vertex') ? 'grab' : 'copy'; return; }
      }
      canvas.style.cursor = pick(mx, my) ? 'pointer' : 'default';
      return;
    }

    if (state.tool !== 'select') { canvas.style.cursor = ''; return; }
    var hd = hitHandle(mx, my);
    if (!hd) {
      var hp = pick(mx, my);
      if (hp) { canvas.style.cursor = isOpening(hp) ? 'pointer' : 'move'; return; }
      var cf = curFloor();
      var im = cf && cf.image;
      if (im && im.visible && !im.locked) {
        if (state.selectedImageId === im.id) {
          var ih = hitImageHandle(mx, my, im);
          if (ih >= 0) {
            canvas.style.cursor = (ih === 0 || ih === 2) ? 'nwse-resize' : 'nesw-resize';
            return;
          }
        }
        if (pointInImageWorld(im, s2w(mx, my))) { canvas.style.cursor = 'move'; return; }
      }
      canvas.style.cursor = 'default';
      return;
    }
    if (hd.type === 'rotate') { canvas.style.cursor = 'grab'; return; }
    canvas.style.cursor = handleCursor(hd);
  }

  // 旋转到 90° 的整数倍时，把渲染后的包围盒对齐到网格（斜着的角度天生对不齐）
  function isAxisAligned(a) {
    return Math.abs(Math.sin(a)) < 1e-6 || Math.abs(Math.cos(a)) < 1e-6;
  }

  // 松手时再统一整理精度，拖动过程中保持原值，避免取整把锚点带偏
  function tidyShape(s) {
    if (isOpening(s)) {
      s.t0 = round2(s.t0);
      s.t1 = round2(s.t1);
      return;
    }
    if (s.type === 'marker') {
      s.x = Math.round(s.x * 100) / 100;
      s.y = Math.round(s.y * 100) / 100;
      return;
    }
    s.x = Math.round(s.x * 100) / 100;
    s.y = Math.round(s.y * 100) / 100;
    s.w = Math.round(s.w * 100) / 100;
    s.h = Math.round(s.h * 100) / 100;
    if (s.type === 'arrow') {
      s.x2 = Math.round(s.x2 * 100) / 100;
      s.y2 = Math.round(s.y2 * 100) / 100;
    }
    if (s.points) {
      s.points = s.points.map(function (p) {
        return [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];
      });
    }
  }

  function normalizeAfterRotate(s) {
    var r = ((s.rot % 90) + 90) % 90;
    if (r > 0.001 && r < 89.999) return;
    var pts = rotatedPoints(s);
    var minX = 1e9, minY = 1e9;
    pts.forEach(function (p) {
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
    });
    var dx = snapVal(minX) - minX;
    var dy = snapVal(minY) - minY;
    if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) translateShape(s, round1(dx), round1(dy));
  }

  /* ---------------- 顶点编辑 ---------------- */

  function vertexScreen(s) {
    return rotatedPoints(s).map(function (p) { return w2s(p[0], p[1]); });
  }

  function edgeMidScreen(scr) {
    var out = [];
    for (var i = 0; i < scr.length; i++) {
      var a = scr[i], b = scr[(i + 1) % scr.length];
      out.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    }
    return out;
  }

  function hitVertex(mx, my, s) {
    var scr = vertexScreen(s);
    for (var i = 0; i < scr.length; i++) {
      if (Math.hypot(mx - scr[i][0], my - scr[i][1]) < 8) return { type: 'vertex', i: i };
    }
    var mids = edgeMidScreen(scr);
    for (var j = 0; j < mids.length; j++) {
      if (Math.hypot(mx - mids[j][0], my - mids[j][1]) < 7) return { type: 'mid', i: j };
    }
    return null;
  }

  // 把矩形变成多边形（旋转也一并烘进顶点），得到一个可以自由拖顶点的新图形
  function toEditablePolygon(s) {
    var pts = rotatedPoints(s);
    var p = {
      id: s.id, type: 'polygon', name: s.name, points: pts, rot: 0,
      colorId: s.colorId, walls: s.walls, wallTo: s.wallTo,
      cap: s.cap, dims: s.dims, hidden: s.hidden, note: s.note,
      x: 0, y: 0, w: 0, h: 0
    };
    if (s.arcMask) p.arcMask = s.arcMask.slice();
    var bb = shapeBBox(p);
    p.x = bb.x; p.y = bb.y; p.w = bb.w; p.h = bb.h;
    return p;
  }

  function enterVertexEdit(s) {
    if (s.type === 'circle' || s.type === 'stairs' || s.type === 'arrow' || s.type === 'marker' || isOpening(s)) {
      showToast('圆形 / 楼梯 / 箭头 / 点位 / 门窗不支持编辑顶点');
      return;
    }
    var target = s;
    if (s.type === 'rect' || (s.type === 'polygon' && s.rot)) {
      pushUndo();
      target = toEditablePolygon(s);
      var f = floorOfShape(s);
      if (f) f.shapes[f.shapes.indexOf(s)] = target;
      pivotCache = null;
    }
    state.selectedIds = [target.id];
    state.selectedImageId = null;
    renderProps();
    render();
    showToast('拖动方块改顶点；点边上的小圆点加顶点；Alt+点击顶点删除');
  }

  function deleteVertex(s, i) {
    if (s.points.length <= 3) { showToast('三角形不能再删顶点了'); return; }
    pushUndo();
    var oldCount = s.points.length;
    var oldMask = (s.arcMask && s.arcMask.length === oldCount) ? s.arcMask.slice() : null;
    var oldPts = s.points.map(function (p) { return [p[0], p[1]]; });
    s.points.splice(i, 1);
    remapOpeningsForVertexDelete(s, oldPts, i);
    if (oldMask) {
      var n = oldMask.length, newMask = [];
      for (var k = 0; k < n - 1; k++) {
        var oldA = k < i ? k : k + 1;
        var oldB = ((k + 1) < i ? k + 1 : k + 2) % n;
        if (oldB === (oldA + 1) % n) newMask.push(!!oldMask[oldA]);
        else newMask.push(!!(oldMask[oldA] && oldMask[(oldA + 1) % n]));
      }
      if (newMask.some(Boolean)) s.arcMask = newMask;
      else delete s.arcMask;
    } else {
      delete s.arcMask;
    }
    var bb = shapeBBox(s);
    s.x = bb.x; s.y = bb.y; s.w = bb.w; s.h = bb.h;
    pivotCache = null;
    render();
    markDirty();
  }

  function startHandleDrag(hd, mx, my) {
    if (hd.type === 'openingEnd') {
      state.drag = { mode: 'openingEnd', shape: hd.shape, end: hd.end, before: snapshot(), moved: false };
      return;
    }
    var s = hd.shape, bb = shapeBBox(s);
    if (hd.type === 'rotate') {
      var c = centerU(s), cs = w2s(c[0], c[1]);
      state.drag = {
        mode: 'rotate', shape: s,
        a0: Math.atan2(my - cs[1], mx - cs[0]),
        rot0: s.rot || 0, before: snapshot(), moved: false
      };
      return;
    }
    if (hd.type === 'arrowEnd') {
      state.drag = { mode: 'arrowEnd', shape: s, before: snapshot(), moved: false };
      return;
    }
    if (hd.type === 'scale') {
      var sCorners = [[bb.x, bb.y], [bb.x + bb.w, bb.y], [bb.x + bb.w, bb.y + bb.h], [bb.x, bb.y + bb.h]];
      var anchorLocal = sCorners[(hd.corner + 2) % 4];
      var handleLocal = sCorners[hd.corner];
      var anchorWorld = rotPt(s, anchorLocal);
      state.drag = {
        mode: 'scale', shape: s,
        pts0: s.points.map(function (p) { return [p[0], p[1]]; }),
        prevPts: s.points.map(function (p) { return [p[0], p[1]]; }),
        anchorLocal: anchorLocal,
        handleLocal: handleLocal,
        anchorWorld: anchorWorld,
        bb0: { x: bb.x, y: bb.y, w: bb.w, h: bb.h },
        before: snapshot(), moved: false
      };
      return;
    }

    if (hd.type === 'edge') {
      var e = hd.edge;
      var anchors = [
        [bb.x + bb.w / 2, bb.y + bb.h],   // 0 上边：锚点=下边中点
        [bb.x, bb.y + bb.h / 2],          // 1 右边：锚点=左边中点
        [bb.x + bb.w / 2, bb.y],          // 2 下边：锚点=上边中点
        [bb.x + bb.w, bb.y + bb.h / 2]    // 3 左边：锚点=右边中点
      ];
      var A2 = anchors[e];
      state.drag = {
        mode: 'edge', shape: s, edge: e, bb0: bb,
        anchorLocal: A2, anchorWorld: rotPt(s, A2),
        before: snapshot(), moved: false
      };
      return;
    }
    var corners = [[bb.x, bb.y], [bb.x + bb.w, bb.y], [bb.x + bb.w, bb.y + bb.h], [bb.x, bb.y + bb.h]];
    state.drag = {
      mode: 'resize', shape: s,
      w0: s.w, h0: s.h,
      anchorLocal: corners[(hd.corner + 2) % 4],
      anchorWorld: rotPt(s, corners[(hd.corner + 2) % 4]),
      before: snapshot(), moved: false
    };
  }

  function ctrlPick(mx, my) {
    var w = s2w(mx, my);
    var hits = [];
    for (var fi = state.project.floors.length - 1; fi >= 0; fi--) {
      var f = state.project.floors[fi];
      if (!f.visible) continue;
      for (var layer = 5; layer >= 1; layer--) {
        for (var i = f.shapes.length - 1; i >= 0; i--) {
          var s = f.shapes[i];
          if (s.hidden || shapeLayer(s) !== layer) continue;
          if (s.type === 'marker' && !state.showMarkers) continue;
          if (s.type === 'arrow' && !state.showArrows) continue;
          if (isOpening(s) && !state.showWalls) continue;
          if (hitShapeAt(s, w, mx, my)) hits.push({ shape: s, floor: f });
        }
      }
    }
    if (!hits.length) return;
    state.selectedImageId = null;
    if (hits.length === 1) { jumpTo(hits[0]); return; }
    showFloorPicker(mx, my, hits);
  }

  function jumpTo(hit) {
    state.currentFloorId = hit.floor.id;
    state.selectedIds = [hit.shape.id];
    state.selectedImageId = null;
    syncFloorButton();
    switchTab('props');
    renderAll();
  }

  function showFloorPicker(mx, my, hits) {
    closeMenus();
    state.menuStamp = Date.now();
    var rect = canvas.getBoundingClientRect();
    var m = document.createElement('div');
    m.className = 'menu card-pop';
    m.style.position = 'fixed';
    m.style.right = 'auto';
    m.style.left = Math.round(rect.left + mx + 6) + 'px';
    m.style.top = Math.round(rect.top + my + 6) + 'px';
    m.innerHTML = hits.map(function (h, i) {
      return '<button class="menu-item" data-i="' + i + '">' +
        '<span>' + esc(h.shape.name || '未命名') + '</span>' +
        '<span class="pick-floor">' + esc(h.floor.name) + '</span></button>';
    }).join('');
    document.body.appendChild(m);
    m.addEventListener('click', function (e) {
      var b = e.target.closest('.menu-item');
      if (!b) return;
      e.stopPropagation();
      closeMenus();
      jumpTo(hits[+b.getAttribute('data-i')]);
    });
  }

  function cancelDraft() {
    if (state.poly) { state.poly = null; render(); }
    if (state.draft) { state.draft = null; render(); }
    if (state.marquee) { state.marquee = null; render(); }
    if (state.selectedIds.length || state.selectedImageId) {
      state.selectedIds = [];
      state.selectedImageId = null;
      renderProps();
      render();
    }
  }

  function closePoly() {
    var p = state.poly;
    state.poly = null;
    if (!p || p.points.length < 3) { render(); return; }
    var pts = p.points.slice();
    var b = { x: 1e9, y: 1e9, x2: -1e9, y2: -1e9 };
    pts.forEach(function (q) {
      b.x = Math.min(b.x, q[0]); b.y = Math.min(b.y, q[1]);
      b.x2 = Math.max(b.x2, q[0]); b.y2 = Math.max(b.y2, q[1]);
    });
    var s = makeShape('polygon', b.x, b.y, b.x2 - b.x, b.y2 - b.y, currentToolColor(), { points: pts });
    s.name = nextName('polygon');
    curFloor().shapes.push(s);
    commitUndo(p.before);
    state.selectedIds = [s.id];
    state.selectedImageId = null;
    autoShowPropsAfterDraw('polygon');
    afterChange();
  }

  function deleteSelected() {
    if (!state.selectedIds.length) {
      var cf = curFloor();
      if (state.selectedImageId && cf && cf.image && cf.image.id === state.selectedImageId) {
        removeFloorImage(cf);
      }
      return;
    }
    var before = snapshot();
    var delIds = state.selectedIds.slice();
    state.project.floors.forEach(function (f) {
      f.shapes = f.shapes.filter(function (s) {
        if (delIds.indexOf(s.id) >= 0) return false;
        // 墙被删掉时，挂在它上面的门窗一起删掉，避免留下孤儿
        if (isOpening(s) && delIds.indexOf(s.parentId) >= 0) return false;
        return true;
      });
    });
    state.project.floors.forEach(renumberAutoMarkers);
    state.selectedIds = [];
    state.selectedImageId = null;
    commitUndo(before);
    afterChange();
  }

  var clipboard = null;

  function copySelected() {
    var list = selectedShapes().filter(function (s) { return !isOpening(s); });
    if (!list.length) return;
    clipboard = list.map(function (s) { return JSON.parse(JSON.stringify(s)); });
    showToast('已复制 ' + clipboard.length + ' 个图形');
  }

  function pasteClipboard() {
    if (!clipboard || !clipboard.length) return;
    var before = snapshot();
    var ids = [];
    clipboard.forEach(function (src) {
      if (isOpening(src)) return;
      var s = JSON.parse(JSON.stringify(src));
      s.id = uid('s');
      translateShape(s, 1, 1);
      curFloor().shapes.push(s);
      ids.push(s.id);
    });
    renumberAutoMarkers(curFloor());
    commitUndo(before);
    state.selectedIds = ids;
    afterChange();
    showToast('已粘贴');
  }

  function duplicateSelected() {
    var list = selectedShapes().filter(function (s) { return !isOpening(s); });
    if (!list.length) return;
    var before = snapshot();
    var ids = [];
    list.forEach(function (src) {
      var s = JSON.parse(JSON.stringify(src));
      if (isOpening(s)) return;
      s.id = uid('s');
      translateShape(s, 1, 1);
      curFloor().shapes.push(s);
      ids.push(s.id);
    });
    renumberAutoMarkers(curFloor());
    commitUndo(before);
    state.selectedIds = ids;
    afterChange();
  }

  function setTool(t) {
    state.tool = t;
    if (t !== 'select' && state.selectedImageId) {
      state.selectedImageId = null;
      renderProps();
    }
    state.poly = null;
    document.querySelectorAll('.tool').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-tool') === t);
    });
    var wrap = $('canvasWrap');
    wrap.classList.toggle('is-draw', t !== 'select');
    render();
  }

  function updateHint() {
    var hint = $('adsorbHint');
    if (!hint) return;
    var slope = $('slopeHint');
    if (slope) {
      var height = null;
      if (state.view === '2d') {
        if (state.tool === 'stairs') {
          var cf = curFloor();
          if (cf) height = cf.height;
        } else {
          for (var si = 0; si < state.selectedIds.length; si++) {
            var sel = findShape(state.selectedIds[si]);
            if (sel && sel.type === 'stairs') {
              var sf = floorOfShape(sel);
              if (sf) height = sf.height;
              break;
            }
          }
        }
      }
      if (height == null) {
        slope.hidden = true;
      } else {
        slope.hidden = false;
        slope.textContent = slopeHintText(height);
      }
    }
    if (state.view === '3d') {
      hint.textContent = '按住右键拖动旋转';
      hint.classList.remove('is-alt');
      return;
    }
    if (state.tool === 'vertex') {
      hint.textContent = state.selectedIds.length
        ? '拖动方块改顶点 · 点边上的圆点加顶点 · Alt+点顶点删除'
        : '点一个房间开始编辑顶点';
      hint.classList.add('is-alt');
      return;
    }
    if (state.tool === 'polygon') {
      hint.textContent = state.poly && state.poly.points.length
        ? '继续点击加点 · 回车或双击闭合 · Esc 取消'
        : '点击画多边形 · 回车闭合';
      hint.classList.add('is-alt');
      return;
    }
    if (state.tool === 'marker') {
      hint.textContent = state.alt ? '吸附 0.2m · 精调中' : '点击放点位 · 按住 Alt 吸附更小单位';
      hint.classList.add('is-alt');
      return;
    }
    if (state.tool === 'door' || state.tool === 'window') {
      hint.textContent = state.alt
        ? '吸附 0.2m · 精调中'
        : (state.tool === 'door' ? '拖动框住墙的一段 · 松开生成门' : '拖动框住墙的一段 · 松开生成窗');
      hint.classList.add('is-alt');
      return;
    }
    if (state.alt) {
      hint.textContent = '吸附 0.2m · 精调中';
      hint.classList.add('is-alt');
    } else {
      hint.textContent = '吸附 1m ｜ 按住 Alt 吸附更小单位';
      hint.classList.remove('is-alt');
    }
  }

  function showToast(msg) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, String(msg).length > 20 ? 3600 : 1900);
  }

  /* ---------------- 面板事件 ---------------- */

  function bindPanels() {
    var layer = $('layerBody');
    var layerSnap = null;
    function layerBeginEdit() { if (layerSnap == null) layerSnap = snapshot(); }
    function layerCommitEdit() {
      if (layerSnap != null) { commitUndo(layerSnap); layerSnap = null; }
    }

    layer.addEventListener('focusin', function (e) {
      var act = e.target && e.target.getAttribute && e.target.getAttribute('data-act');
      if (act === 'img-opacity' || act === 'img-opacity-num') layerSnap = snapshot();
    });

    layer.addEventListener('input', function (e) {
      var t = e.target;
      if (!state.project || t.getAttribute('data-act') !== 'img-opacity') return;
      var cf = curFloor();
      var im = cf && cf.image;
      if (!im) return;
      var pct = parseFloat(t.value);
      if (isNaN(pct)) return;
      pct = clamp(pct, 0, 100);
      layerBeginEdit();
      im.opacity = pct / 100;
      var num = layer.querySelector('[data-act="img-opacity-num"]');
      if (num && document.activeElement !== num) num.value = Math.round(pct);
      render();
      markDirty();
    });

    layer.addEventListener('click', function (e) {
      var imgBtn = e.target.closest('.img-block [data-act]');
      if (imgBtn) {
        var cf = curFloor();
        var im = cf && cf.image;
        if (!im) return;
        var imgAct = imgBtn.getAttribute('data-act');
        if (imgAct === 'img-eye') {
          pushUndo();
          im.visible = !im.visible;
          renderLayers();
          render();
          markDirty();
          return;
        }
        if (imgAct === 'img-lock') {
          pushUndo();
          im.locked = !im.locked;
          if (im.locked && state.selectedImageId === im.id) state.selectedImageId = null;
          renderLayers();
          render();
          markDirty();
          return;
        }
        if (imgAct === 'img-del') { removeFloorImage(cf); return; }
        return;
      }
      var btn = e.target.closest('button');
      var row = e.target.closest('.floor-row');
      if (!row) {
        if (e.target.id === 'showAll') showAllShapes();
        return;
      }
      var id = row.getAttribute('data-floor');
      var f = floorById(id);
      if (!f) return;

      if (!btn) {
        if (e.target.closest('.stepper')) return;
        selectFloor(id);
        return;
      }
      var act = btn.getAttribute('data-act');
      if (act === 'eye') { f.visible = !f.visible; renderLayers(); render(); markDirty(); return; }
      if (act === 'insert-up') { insertFloorAbove(id); return; }
      if (act === 'delete-floor') { removeFloor(id); return; }
      if (act === 'up') { setHeight(f, f.height + 1); return; }
      if (act === 'down') { setHeight(f, f.height - 1); return; }
    });

    layer.addEventListener('change', function (e) {
      var t = e.target;
      var imgAct = t.getAttribute && t.getAttribute('data-act');
      if (imgAct === 'img-opacity' || imgAct === 'img-opacity-num') {
        var cfi = curFloor();
        var imi = cfi && cfi.image;
        if (!imi) return;
        var pct = parseFloat(t.value);
        if (imgAct === 'img-opacity-num') {
          if (isNaN(pct)) pct = Math.round((imi.opacity == null ? 0.5 : imi.opacity) * 100);
          pct = clamp(Math.round(pct), 0, 100);
          layerBeginEdit();
          imi.opacity = pct / 100;
          t.value = pct;
          var rng = layer.querySelector('[data-act="img-opacity"]');
          if (rng) rng.value = pct;
          render();
          markDirty();
          layerCommitEdit();
          return;
        }
        if (!isNaN(pct)) {
          pct = clamp(Math.round(pct), 0, 100);
          layerBeginEdit();
          imi.opacity = pct / 100;
          t.value = pct;
          var num = layer.querySelector('[data-act="img-opacity-num"]');
          if (num) num.value = pct;
          render();
          markDirty();
        }
        layerCommitEdit();
        return;
      }
      if (t.id === 'onlyCurrent') { state.onlyCurrent = t.checked; render(); return; }
      if (t.id === 'wallsToggle') { state.showWalls = t.checked; render(); return; }
      if (t.id === 'gridToggle') { state.grid = t.checked; render(); return; }
      if (t.id === 'dimsToggle') { state.showDims = t.checked; render(); return; }
      if (t.id === 'arrowsToggle') {
        state.showArrows = t.checked;
        if (!state.showArrows) {
          state.selectedIds = state.selectedIds.filter(function (id) {
            var s = findShape(id);
            return !(s && s.type === 'arrow');
          });
          renderProps();
        }
        render();
        return;
      }
      if (t.id === 'markersToggle') {
        state.showMarkers = t.checked;
        if (!state.showMarkers) {
          state.selectedIds = state.selectedIds.filter(function (id) {
            var s = findShape(id);
            return !(s && s.type === 'marker');
          });
          renderProps();
        }
        render();
        return;
      }
      if (t.getAttribute('data-act') === 'height') {
        var row = t.closest('.floor-row');
        var f = floorById(row.getAttribute('data-floor'));
        var v = parseInt(String(t.value).replace(/[^\d]/g, ''), 10);
        if (isNaN(v)) v = f.height;
        setHeight(f, v);
        t.value = f.height;
      }
    });

    var props = $('propBody');

    props.addEventListener('focusin', function (e) {
      var t = e.target;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') state.tfSnap = snapshot();
    });

    props.addEventListener('input', function (e) {
      var t = e.target;
      if (!state.project) return;

      var cname = t.getAttribute('data-colorname');
      if (cname) {
        var cc = state.project.customColors.filter(function (x) { return x.id === cname; })[0];
        if (cc) { cc.name = t.value; markDirty(); }
        return;
      }

      var kindName = t.getAttribute('data-kindname');
      if (kindName) {
        if (state.tfSnap) { commitUndo(state.tfSnap); state.tfSnap = null; }
        var ck = customMarkerKinds().filter(function (x) { return x.id === kindName; })[0];
        if (ck) {
          ck.name = t.value;
          state.project.floors.forEach(renumberAutoMarkers);
          markDirty();
        }
        return;
      }

      var prop = t.getAttribute('data-prop');
      if (!prop) return;
      var list = selectedShapes();
      if (!list.length) return;

      if (state.tfSnap) { commitUndo(state.tfSnap); state.tfSnap = null; }

      if (prop === 'name') {
        list.forEach(function (s) {
          s.name = t.value;
          if (s.type === 'marker') s.autoName = false;
        });
        render();
        markDirty();
        return;
      }
      if (prop === 'note') { list.forEach(function (s) { s.note = t.value; }); markDirty(); return; }
      if (prop === 'width') {
        var rawW = String(t.value).trim();
        var wv = parseFloat(rawW);
        if (isNaN(wv)) return;
        wv = Math.max(0.1, Math.round(wv * 10) / 10);
        list.forEach(function (s) { if (isOpening(s)) setOpeningWidth(s, wv); });
        var actualW = (list[0] && isOpening(list[0])) ? openingWidth(list[0]) : wv;
        if (rawW && rawW !== '-' && rawW !== '.' && !/\.$/.test(rawW) && Math.abs(parseFloat(rawW) - actualW) > 1e-9) {
          t.value = String(round2(actualW));
        }
        render();
        markDirty();
        return;
      }
      if (prop === 'height' || prop === 'sill') {
        var hv = parseFloat(t.value);
        if (isNaN(hv)) return;
        var minH = prop === 'height' ? 0.1 : 0;
        hv = Math.max(minH, Math.round(hv * 10) / 10);
        list.forEach(function (s) { if (isOpening(s)) s[prop] = hv; });
        render();
        markDirty();
        return;
      }
      if (prop === 'rot') {
        var rv = parseFloat(t.value);
        if (isNaN(rv)) return;
        rv = Math.round(rv / 5) * 5;   // 只允许 5 的倍数
        list.forEach(function (s) {
          s.rot = normDeg(rv);
          normalizeAfterRotate(s);
        });
        var rin = t;
        if (String(rin.value) !== String(rv) && document.activeElement !== rin) rin.value = rv;
        pivotCache = null;
        render();
        markDirty();
        return;
      }
      if (prop === 'w' || prop === 'h') {
        var rawDim = String(t.value).trim();
        var parsedDim = parseFloat(rawDim);
        if (isNaN(parsedDim)) return;
        var v = snapDim(parsedDim);
        list.forEach(function (s) {
          if (!setShapeSize(s, prop, v)) return;
          var other = prop === 'w' ? 'h' : 'w';
          var oi = $('propBody').querySelector('[data-prop="' + other + '"]');
          if (oi) oi.value = round1(s[other]);
        });
        if (rawDim && rawDim !== '-' && rawDim !== '.' && !/\.$/.test(rawDim) && Math.abs(parsedDim - v) > 1e-9) {
          t.value = String(v);
        }
        pivotCache = null;
        render();
        markDirty();
        return;
      }
    });

    props.addEventListener('change', function (e) {
      var t = e.target;
      if (!state.project) return;
      var prop = t.getAttribute('data-prop');
      if (!prop) return;
      var list = selectedShapes();
      if (!list.length) return;

      if (prop === 'walls') {
        pushUndo();
        list.forEach(function (s) {
          if (s.type === 'rect' || s.type === 'circle' || s.type === 'polygon') s.walls = t.checked;
        });
        renderLayers();
        renderProps();
        render();
        markDirty();
        return;
      }
      if (prop === 'cap' || prop === 'hidden' || prop === 'dims') {
        pushUndo();
        list.forEach(function (s) { s[prop] = t.checked; });
        renderLayers();
        render();
        markDirty();
        return;
      }
      if (prop === 'rot') {
        var sr = list[0];
        t.value = Math.round(sr.rot || 0);
        return;
      }
      if (prop === 'dir') {
        pushUndo();
        list.forEach(function (s) { s.dir = t.value; });
        render();
        markDirty();
        return;
      }
      if (prop === 'wallTo') {
        pushUndo();
        list.forEach(function (s) {
          if (s.type === 'rect' || s.type === 'circle' || s.type === 'polygon') s.wallTo = t.value || null;
        });
        render();
        markDirty();
        return;
      }
      if (prop === 'floor') {
        var target = floorById(t.value);
        if (!target) return;
        pushUndo();
        list.forEach(function (s) {
          var from = floorOfShape(s);
          if (!from || from.id === target.id) return;
          from.shapes.splice(from.shapes.indexOf(s), 1);
          target.shapes.push(s);
          // 依附在这面墙上的门窗跟着墙一起换层
          var dependents = from.shapes.filter(function (x) { return isOpening(x) && x.parentId === s.id; });
          dependents.forEach(function (x) {
            var ix = from.shapes.indexOf(x);
            if (ix >= 0) from.shapes.splice(ix, 1);
            target.shapes.push(x);
          });
        });
        state.project.floors.forEach(renumberAutoMarkers);
        state.currentFloorId = target.id;
        state.selectedIds = [];
        syncFloorButton();
        afterChange();
      }
    });

    props.addEventListener('click', function (e) {
      var list = selectedShapes();
      if (!list.length) return;

      var boolBtn = e.target.closest('[data-bool]');
      if (boolBtn) { applyBooleanOperation(boolBtn.getAttribute('data-bool')); return; }

      var mkDel = e.target.closest('[data-delkind]');
      if (mkDel) { removeCustomMarkerKind(mkDel.getAttribute('data-delkind')); return; }
      if (e.target.closest('#addMarkerKindBtn')) { addCustomMarkerKind(); return; }
      if (e.target.closest('.mk-name')) return;
      var mkTile = e.target.closest('.mk[data-kind]');
      if (mkTile) {
        var kid = mkTile.getAttribute('data-kind');
        var markers = list.filter(function (x) { return x.type === 'marker'; });
        if (!markers.length) return;
        if (markers.every(function (x) { return x.kind === kid; })) return;
        pushUndo();
        markers.forEach(function (x) { setMarkerKind(x, kid); });
        state.markerKind = kid;
        renderProps();
        render();
        markDirty();
        return;
      }

      var stepBtn = e.target.closest('[data-step]');
      if (stepBtn && list.length === 1) {
        var parts = stepBtn.getAttribute('data-step').split(':');
        var key = parts[0], delta = parseFloat(parts[1]);
        var s0 = list[0];
        if (isOpening(s0) && (key === 'width' || key === 'height' || key === 'sill')) {
          pushUndo();
          if (key === 'width') {
            setOpeningWidth(s0, openingWidth(s0) + delta);
            var winp = props.querySelector('input[data-prop="width"]');
            if (winp) winp.value = round2(openingWidth(s0));
          } else {
            var minO = key === 'height' ? 0.1 : 0;
            s0[key] = Math.max(minO, Math.round((s0[key] + delta) * 10) / 10);
            var oinp = props.querySelector('input[data-prop="' + key + '"]');
            if (oinp) oinp.value = round1(s0[key]);
          }
          render();
          markDirty();
          return;
        }
        pushUndo();
        if (key === 'rot') {
          s0.rot = normDeg((s0.rot || 0) + delta);
          var rinp = props.querySelector('input[data-prop="rot"]');
          if (rinp) rinp.value = Math.round(s0.rot);
        } else {
          var nv = (key === 'w' || key === 'h')
            ? snapDim(s0[key] + delta)
            : Math.max(0.2, Math.round((s0[key] + delta) * 10) / 10);
          setShapeSize(s0, key, nv);
          var inp = props.querySelector('input[data-prop="' + key + '"]');
          if (inp) inp.value = round1(s0[key]);
          var otherKey = key === 'w' ? 'h' : 'w';
          var oinp = props.querySelector('input[data-prop="' + otherKey + '"]');
          if (oinp) oinp.value = round1(s0[otherKey]);
        }
        pivotCache = null;
        render();
        markDirty();
        return;
      }

      var del = e.target.closest('[data-delcolor]');
      if (del) {
        var did = del.getAttribute('data-delcolor');
        pushUndo();
        state.project.customColors = state.project.customColors.filter(function (c) { return c.id !== did; });
        state.project.floors.forEach(function (fl) {
          fl.shapes.forEach(function (sh) { if (sh.colorId === did) sh.colorId = 'explore'; });
        });
        afterChange();
        return;
      }

      if (e.target.closest('#addColorBtn')) {
        addCustomColor();
        return;
      }

      if (e.target.closest('.sw-name')) return;

      var sw = e.target.closest('.sw[data-color]');
      if (!sw) return;
      var cid = sw.getAttribute('data-color');
      pushUndo();
      list.forEach(function (s) { s.colorId = cid; });
      renderProps();
      render();
      markDirty();
    });
  }

  function addCustomColor() {
    if (state.project.customColors.length >= 3) return;
    var i = state.project.customColors.length;
    pushUndo();
    state.project.customColors.push({
      id: 'custom' + (i + 1) + '_' + Date.now().toString(36),
      name: '自定义 ' + (i + 1),
      hex: CUSTOM_PRESETS[i % CUSTOM_PRESETS.length]
    });
    afterChange();
    showToast('已新增颜色，点名字可以改');
  }

  function addCustomMarkerKind() {
    if (!state.project || state.project.customMarkers.length >= 2) return;
    var i = state.project.customMarkers.length;
    pushUndo();
    var preset = CUSTOM_MARKER_PRESETS[i % CUSTOM_MARKER_PRESETS.length];
    var nid = 'mk_' + (i + 1) + '_' + Date.now().toString(36);
    state.project.customMarkers.push({
      id: nid,
      name: '自定义点位 ' + (i + 1),
      icon: preset.icon,
      hex: preset.hex
    });
    state.markerKind = nid;
    afterChange();
    showToast('已新增点位类型，点名字可以改');
  }

  function removeCustomMarkerKind(id) {
    if (!state.project) return;
    pushUndo();
    state.project.customMarkers = state.project.customMarkers.filter(function (k) { return k.id !== id; });
    state.project.floors.forEach(function (f) {
      f.shapes.forEach(function (s) {
        if (s.type === 'marker' && s.kind === id) setMarkerKind(s, 'spawn');
      });
    });
    if (state.markerKind === id) state.markerKind = 'spawn';
    afterChange();
  }

  function removeFloorImage(floor) {
    if (!floor || !floor.image) return;
    if (!confirm('是否确认删除底图')) return;
    pushUndo();
    floor.image = null;
    if (state.selectedImageId) state.selectedImageId = null;
    afterChange();
    showToast('已移除底图');
  }

  function setHeight(f, v) {
    pushUndo();
    f.height = clamp(Math.round(v), 1, 100);
    pivotCache = null;
    render();
    markDirty();
  }

  function selectFloor(id) {
    state.currentFloorId = id;
    state.selectedIds = [];
    state.selectedImageId = null;
    syncFloorButton();
    renderLayers();
    renderProps();
    render();
  }

  function renumberFloors() {
    state.project.floors.forEach(function (f, i) { f.name = (i + 1) + 'F'; });
  }

  function insertFloorAbove(id) {
    var f = floorById(id);
    if (!f) return;
    pushUndo();
    var idx = floorIndexOf(f);
    var nf = { id: uid('f'), name: '', height: 6, visible: true, shapes: [] };
    state.project.floors.splice(idx + 1, 0, nf);
    renumberFloors();
    state.currentFloorId = nf.id;
    state.selectedIds = [];
    state.selectedImageId = null;
    pivotCache = null;
    syncFloorButton();
    afterChange();
    showToast('已新增 ' + nf.name);
  }

  function removeFloor(id) {
    if (state.project.floors.length <= 1) return;
    var f = floorById(id);
    if (!f) return;
    if (!confirm('将删除该层所有内容，是否继续？')) return;
    pushUndo();
    state.project.floors = state.project.floors.filter(function (x) { return x.id !== id; });
    renumberFloors();
    if (state.currentFloorId === id) state.currentFloorId = state.project.floors[state.project.floors.length - 1].id;
    state.selectedIds = [];
    if (state.selectedImageId) {
      var nextF = curFloor();
      if (!nextF || !nextF.image || nextF.image.id !== state.selectedImageId) state.selectedImageId = null;
    }
    pivotCache = null;
    syncFloorButton();
    afterChange();
    showToast('已删除 ' + f.name);
  }

  function showAllShapes() {
    pushUndo();
    state.project.floors.forEach(function (f) { f.shapes.forEach(function (s) { s.hidden = false; }); });
    renderLayers();
    renderProps();
    render();
    markDirty();
    showToast('已显示全部图形');
  }

  /* ---------------- 顶部控件 ---------------- */

  function bindChrome() {
    $('backBtn').addEventListener('click', function () {
      saveNow();
      showGallery();
    });

    var docName = $('docName');
    docName.addEventListener('input', function () {
      if (!state.project) return;
      state.project.name = docName.value || '未命名关卡';
      markDirty();
    });

    $('fileBtn').addEventListener('click', function (e) { e.stopPropagation(); toggleMenu('fileMenu'); });
    $('fileMenu').addEventListener('click', function (e) {
      var b = e.target.closest('.menu-item');
      if (!b) return;
      closeMenus();
      var act = b.getAttribute('data-act');
      if (act === 'new') { saveNow(); createProject(); }
      else if (act === 'gallery') { saveNow(); showGallery(); }
      else if (act === 'export-json') exportProject(state.project);
      else if (act === 'import-json') $('fileInput2').click();
      else if (act === 'export-img') exportPng();
      else if (act === 'import-img') $('imageInput').click();
    });

    $('floorBtn').addEventListener('click', function (e) {
      e.stopPropagation();
      renderFloorMenu();
      toggleMenu('floorMenu');
    });
    $('floorMenu').addEventListener('click', function (e) {
      var b = e.target.closest('.menu-item');
      if (!b) return;
      closeMenus();
      selectFloor(b.getAttribute('data-floor'));
    });

    $('viewSeg').addEventListener('click', function (e) {
      var b = e.target.closest('.seg-btn');
      if (!b) return;
      setView(b.getAttribute('data-view'));
    });

    $('fitBtn').addEventListener('click', fit);
    $('zoomIn').addEventListener('click', function () { zoomAt(size.w / 2, size.h / 2, 1.2); });
    $('zoomOut').addEventListener('click', function () { zoomAt(size.w / 2, size.h / 2, 1 / 1.2); });

    $('rail').addEventListener('click', function (e) {
      var b = e.target.closest('.tool');
      if (!b) return;
      setTool(b.getAttribute('data-tool'));
    });

    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () { switchTab(t.getAttribute('data-tab')); });
    });

    $('undoBtn').addEventListener('click', undo);
    $('redoBtn').addEventListener('click', redo);

    $('fileInput2').addEventListener('change', function (e) { importFile(e.target.files[0]); e.target.value = ''; });
    var imageInput = $('imageInput');
    if (imageInput) {
      imageInput.addEventListener('change', function (e) {
        var file = e.target.files[0];
        e.target.value = '';
        if (file) importFloorImage(file);
      });
    }
    document.addEventListener('click', function () {
      // 刚弹出的菜单（Ctrl+点击的楼层列表）不要被同一次点击立刻关掉
      if (Date.now() - (state.menuStamp || 0) < 300) return;
      closeMenus();
    });
  }

  function switchTab(name) {
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('is-active', t.getAttribute('data-tab') === name);
    });
    $('layerBody').hidden = name !== 'layers';
    $('propBody').hidden = name !== 'props';
  }

  function setView(v) {
    if (state.view === v) return;
    state.view = v;
    document.querySelectorAll('.seg-btn').forEach(function (x) {
      x.classList.toggle('is-active', x.getAttribute('data-view') === v);
    });
    fit();
  }

  function toggleMenu(id) {
    var m = $(id);
    var open = m.hidden;
    closeMenus();
    m.hidden = !open;
  }
  function closeMenus() {
    var f = $('fileMenu'); if (f) f.hidden = true;
    var fl = $('floorMenu'); if (fl) fl.hidden = true;
    document.querySelectorAll('.card-pop').forEach(function (m) { m.remove(); });
  }

  function renderFloorMenu() {
    var m = $('floorMenu');
    m.innerHTML = state.project.floors.slice().reverse().map(function (f) {
      var cur = f.id === state.currentFloorId;
      return '<button class="menu-item' + (cur ? ' is-current' : '') + '" data-floor="' + f.id + '">' +
        '<span>' + esc(f.name) + '</span>' + (cur ? '<span class="tick">✓</span>' : '') + '</button>';
    }).join('');
  }

  /* ---------------- 项目库 ---------------- */

  function bindGallery() {
    $('newBtn').addEventListener('click', function () { createProject(); });
    $('newBtn2').addEventListener('click', function () { createProject(); });
    $('importBtn').addEventListener('click', function () { $('fileInput').click(); });
    $('fileInput').addEventListener('change', function (e) { importFile(e.target.files[0]); e.target.value = ''; });

    $('cards').addEventListener('click', function (e) {
      var menuBtn = e.target.closest('.card-menu');
      if (menuBtn) {
        e.stopPropagation();
        openCardMenu(menuBtn, menuBtn.getAttribute('data-id'));
        return;
      }
      var card = e.target.closest('.card');
      if (!card) return;
      if (e.target.closest('.card-rename')) return;
      var p = projects.filter(function (x) { return x.id === card.getAttribute('data-id'); })[0];
      if (p) openProject(p);
    });
  }

  function loadProjects() {
    Store.getAll().then(function (list) {
      projects = (list || []).filter(function (p) { return p && p.id; });
      projects.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      renderCards();
    });
  }

  function timeAgo(ts) {
    if (!ts) return '';
    var d = Date.now() - ts;
    if (d < 60000) return '刚刚';
    if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
    if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
    if (d < 86400000 * 7) return Math.floor(d / 86400000) + ' 天前';
    var dt = new Date(ts);
    return (dt.getMonth() + 1) + '月' + dt.getDate() + '日';
  }

  function renderCards() {
    var wrap = $('cards');
    $('projCount').textContent = projects.length ? projects.length + ' 个' : '';
    $('galleryEmpty').hidden = projects.length > 0;

    wrap.innerHTML = projects.map(function (p) {
      var thumb = p.thumb
        ? 'style="background-image:url(' + p.thumb + ')"'
        : '';
      return '<article class="card" data-id="' + p.id + '">' +
        '<div class="card-thumb' + (p.thumb ? '' : ' is-empty') + '" ' + thumb + '>' + (p.thumb ? '' : '空白关卡') + '</div>' +
        '<div class="card-meta">' +
          '<div class="card-name">' + esc(p.name || '未命名关卡') + '</div>' +
          '<div class="card-time">' + timeAgo(p.updatedAt) + '</div>' +
        '</div>' +
        '<button class="card-menu" data-id="' + p.id + '" title="更多">⋯</button>' +
      '</article>';
    }).join('');
  }

  function openCardMenu(btn, id) {
    closeMenus();
    var p = projects.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    var r = btn.getBoundingClientRect();
    var m = document.createElement('div');
    m.className = 'menu card-pop';
    m.style.position = 'fixed';
    m.style.right = 'auto';
    m.style.left = Math.max(12, Math.min(r.left - 150, window.innerWidth - 210)) + 'px';
    m.style.top = (r.bottom + 6) + 'px';
    m.innerHTML =
      '<button class="menu-item" data-a="open">打开</button>' +
      '<button class="menu-item" data-a="rename">重命名</button>' +
      '<button class="menu-item" data-a="dup">复制一份</button>' +
      '<div class="menu-sep"></div>' +
      '<button class="menu-item" data-a="export">导出 .json</button>' +
      '<div class="menu-sep"></div>' +
      '<button class="menu-item" data-a="del">删除</button>';
    document.body.appendChild(m);

    m.addEventListener('click', function (e) {
      var b = e.target.closest('.menu-item');
      if (!b) return;
      var a = b.getAttribute('data-a');
      closeMenus();
      if (a === 'open') openProject(p);
      else if (a === 'rename') startRename(document.querySelector('.card[data-id="' + id + '"] .card-name'));
      else if (a === 'dup') duplicateProject(p);
      else if (a === 'export') exportProject(p);
      else if (a === 'del') deleteProject(p);
      e.stopPropagation();
    });
  }

  function startRename(nameEl) {
    if (!nameEl) return;
    var card = nameEl.closest('.card');
    var id = card.getAttribute('data-id');
    var p = projects.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    var input = document.createElement('input');
    input.className = 'card-rename';
    input.value = p.name || '';
    nameEl.replaceWith(input);
    input.focus();
    input.select();

    function done() {
      var v = input.value.trim();
      if (v) p.name = v;
      p.updatedAt = Date.now();
      Store.put(p).then(function () { loadProjects(); });
    }
    input.addEventListener('blur', done);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { input.blur(); }
      if (e.key === 'Escape') { input.value = p.name; input.blur(); }
    });
  }

  function createProject() {
    var p = newProject('未命名关卡');
    Store.put(p).then(function () { openProject(p); });
  }

  function duplicateProject(p) {
    var copy = JSON.parse(JSON.stringify(p));
    copy.id = uid('p');
    copy.name = (p.name || '未命名关卡') + ' 副本';
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    Store.put(copy).then(function () { loadProjects(); showToast('已复制'); });
  }

  function deleteProject(p) {
    if (!confirm('删除「' + (p.name || '未命名关卡') + '」？这个操作不能撤销。')) return;
    Store.del(p.id).then(function () { loadProjects(); });
  }

  function safeFileName(name, fallback) {
    var s = String(name == null ? '' : name).replace(/[\\/:*?"<>|\r\n]+/g, '_').replace(/[. ]+$/g, '');
    return s || fallback || '关卡';
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function canvasBlob(cv) {
    return new Promise(function (resolve) {
      if (cv.toBlob) {
        cv.toBlob(function (blob) { resolve(blob || null); }, 'image/png');
        return;
      }
      try {
        var parts = cv.toDataURL('image/png').split(',');
        var bin = atob(parts[1]);
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        resolve(new Blob([arr], { type: 'image/png' }));
      } catch (e) { resolve(null); }
    });
  }

  function exportProject(p) {
    try {
      var blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' });
      downloadBlob(blob, safeFileName(p.name, '关卡') + '.json');
      showToast('已导出 .json');
    } catch (e) { showToast('导出失败'); }
  }

  function fallbackPngDownload(cv, filename) {
    canvasBlob(cv).then(function (blob) {
      if (!blob) { showToast('导出失败'); return; }
      try {
        downloadBlob(blob, filename);
        showToast('已导出 PNG；如 Windows 提示打不开：右键文件 → 属性 → 解除锁定');
      } catch (e) { showToast('导出失败'); }
    });
  }

  function exportPng() {
    var cv = activeCanvas();
    if (!cv || !state.project) { showToast('导出失败'); return; }
    var filename = safeFileName(state.project.name, '关卡') + '.png';
    // 优先「另存为」直接写文件：不经浏览器下载，避开 Windows 给 file:// 下载打“受限站点”标记
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: 'PNG 图片', accept: { 'image/png': ['.png'] } }]
        }).then(function (handle) {
          return canvasBlob(cv).then(function (blob) {
            if (!blob) throw new Error('no blob');
            return handle.createWritable().then(function (w) {
              return w.write(blob).then(function () { return w.close(); });
            });
          });
        }).then(function () {
          showToast('已保存 PNG；如打不开：右键文件 → 属性 → 解除锁定');
        }).catch(function (err) {
          if (err && err.name === 'AbortError') return;
          fallbackPngDownload(cv, filename);
        });
        return;
      } catch (e) { /* 走下载兜底 */ }
    }
    fallbackPngDownload(cv, filename);
  }

  function importFloorImage(file) {
    if (!file) return;
    if (!/^image\//i.test(file.type || '')) { showToast('请选择图片文件'); return; }
    var target = curFloor();
    if (!target) return;
    if (target.image && !confirm('当前楼层已有底图，替换它？')) return;
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || '');
      var img = new Image();
      img.onload = function () {
        var nw = img.naturalWidth, nh = img.naturalHeight;
        if (!nw || !nh) { showToast('图片读取失败'); return; }
        function place(src, iw, ih) {
          var f = target;
          if (!f || state.project.floors.indexOf(f) < 0) f = curFloor();
          if (!f) return;
          pushUndo();
          // 默认最长边 10m，按当前画面中心放置，保持原图比例
          var viewC = s2w(size.w / 2, size.h / 2);
          var wm, hm;
          if (iw >= ih) { wm = 10; hm = 10 * ih / iw; }
          else { hm = 10; wm = 10 * iw / ih; }
          wm = Math.max(0.2, Math.round(wm * 10) / 10);
          hm = Math.max(0.2, Math.round(hm * 10) / 10);
          var im = {
            id: uid('img'), name: file.name || '底图', src: src,
            imgW: iw, imgH: ih,
            x: Math.round((viewC[0] - wm / 2) * 10) / 10,
            y: Math.round((viewC[1] - hm / 2) * 10) / 10,
            w: wm, h: hm, opacity: 0.5, visible: true, locked: false
          };
          f.image = im;
          imageSrcById[im.id] = src;
          state.currentFloorId = f.id;
          state.selectedIds = [];
          state.selectedImageId = im.id;
          if (state.view !== '2d') setView('2d');
          switchTab('layers');
          afterChange();
          showToast('已导入底图：拖动移动，拖四角缩放');
        }
        if (file.size > 2 * 1024 * 1024) {
          var mb = (file.size / 1048576).toFixed(1);
          if (!confirm('这张图较大（' + mb + 'MB），压缩后嵌入？\n会压到最长边 1920 像素，项目文件更小。')) return;
          var sc = Math.min(1, 1920 / Math.max(nw, nh));
          var cw = Math.max(1, Math.round(nw * sc)), ch = Math.max(1, Math.round(nh * sc));
          var cv = document.createElement('canvas');
          cv.width = cw; cv.height = ch;
          var c2 = cv.getContext('2d');
          c2.fillStyle = '#FFFFFF';
          c2.fillRect(0, 0, cw, ch);
          c2.drawImage(img, 0, 0, cw, ch);
          place(cv.toDataURL('image/jpeg', 0.85), cw, ch);
        } else {
          place(dataUrl, nw, nh);
        }
      };
      img.onerror = function () { showToast('图片读取失败'); };
      img.src = dataUrl;
    };
    reader.onerror = function () { showToast('图片读取失败'); };
    reader.readAsDataURL(file);
  }

  function importFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var p = JSON.parse(String(reader.result));
        if (!p || !Array.isArray(p.floors)) throw new Error('bad');
        p.id = uid('p');
        p.name = (p.name || '导入的关卡') + '';
        p.createdAt = p.createdAt || Date.now();
        p.updatedAt = Date.now();
        if (!Array.isArray(p.customColors)) p.customColors = [];
        if (!Array.isArray(p.customMarkers)) p.customMarkers = [];
        Store.put(p).then(function () {
          showToast('已导入');
          openProject(p);
        });
      } catch (err) {
        showToast('这个文件不是有效的关卡文件');
      }
    };
    reader.readAsText(file);
  }

  /* ---------------- 屏幕切换 ---------------- */

  function showGallery() {
    state.screen = 'gallery';
    state.project = null;
    state.selectedImageId = null;
    $('editorScreen').hidden = true;
    $('galleryScreen').hidden = false;
    loadProjects();
  }

  function showEditor() {
    state.screen = 'editor';
    $('galleryScreen').hidden = true;
    $('editorScreen').hidden = false;
  }

  function openProject(p) {
    if (!Array.isArray(p.customColors)) p.customColors = [];
    if (!Array.isArray(p.customMarkers)) p.customMarkers = [];
    p.floors.forEach(function (f) {
      if (f.image && f.image.src) imageSrcById[f.image.id] = f.image.src;
    });
    state.project = p;
    state.currentFloorId = p.floors[0] ? p.floors[0].id : null;
    state.selectedIds = [];
    state.selectedImageId = null;
    state.markerKind = 'spawn';
    state.undo = [];
    state.redo = [];
    state.view = '2d';
    state.tool = 'select';
    state.zoom = 1;
    state.cam = { x: 0, y: 0 };
    state.azimuth = 0;
    state.saveState = '已保存';
    state.dirty = false;

    showEditor();
    document.querySelectorAll('.seg-btn').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-view') === '2d');
    });
    document.querySelectorAll('.tool').forEach(function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-tool') === 'select');
    });
    switchTab('layers');

    resizeCanvas();
    renderAll();
    fit();
    saveNow();
  }

  /* ---------------- 启动 ---------------- */

  function boot() {
    canvas = $('stageCanvas');
    ctx = canvas.getContext('2d');
    init3dGL();

    bindChrome();
    bindPanels();
    bindCanvas();
    bindGallery();
    showGallery();

    window.addEventListener('resize', function () {
      if (state.screen !== 'editor') return;
      pivotCache = null;
      resizeCanvas();
    });
    window.addEventListener('beforeunload', function () {
      if (state.dirty) saveNow();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.__GY = {
    state: state, fit: fit, render: render, openProject: openProject,
    projects: function () { return projects; },
    handles: function () {
      var l = selectedShapes();
      return l.length === 1 ? selectionHandles(l[0]) : null;
    },
    pivotScreen: function () { var p = getPivot(); return p3(p.x, p.y, 0); },
    ver: 'r2'
  };
})();
