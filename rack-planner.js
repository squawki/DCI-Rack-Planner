/* ==========================================================================
   Rack Planner — the whole tool runs in this file.

   No network calls, no storage beyond localStorage for the working copy, and
   no user uploads: import reads a JSON file with FileReader and never sends it
   anywhere. The plan object is the file format, so what is on screen is what
   gets exported.
   ========================================================================== */
(function () {
  'use strict';

  var LS_KEY = 'dc-rack-planner-v1';
  var FORMAT = 'dc-rack-planner';
  var VERSION = 2;
  var ROW = 20;                 /* pixels per rack unit */
  var CONT = 0.8;               /* continuous rating as a share of the circuit */

  var TYPES = {
    'server-1u':  { label: '1U server',            u: 1, w: 350,  kg: 14, cat: 'servers',  fed: 'ab' },
    'server-2u':  { label: '2U server',            u: 2, w: 550,  kg: 22, cat: 'servers',  fed: 'ab' },
    'server-4u':  { label: '4U server',            u: 4, w: 900,  kg: 38, cat: 'servers',  fed: 'ab' },
    'gpu-4u':     { label: '4U GPU node',          u: 4, w: 2800, kg: 55, cat: 'servers',  fed: 'ab' },
    'storage-2u': { label: '2U storage',           u: 2, w: 450,  kg: 26, cat: 'storage',  fed: 'ab' },
    'storage-4u': { label: '4U storage',           u: 4, w: 800,  kg: 45, cat: 'storage',  fed: 'ab' },
    'switch-1u':  { label: '1U switch',            u: 1, w: 150,  kg: 6,  cat: 'network',  fed: 'ab' },
    'router-1u':  { label: '1U router',            u: 1, w: 250,  kg: 8,  cat: 'network',  fed: 'ab' },
    'firewall-1u':{ label: '1U firewall',          u: 1, w: 120,  kg: 6,  cat: 'network',  fed: 'ab' },
    'patch-1u':   { label: '1U patch panel',       u: 1, w: 0,    kg: 3,  cat: 'network',  fed: 'none' },
    'kvm-1u':     { label: '1U KVM console',       u: 1, w: 30,   kg: 5,  cat: 'network',  fed: 'a' },
    'pdu-1u':     { label: '1U PDU',               u: 1, w: 0,    kg: 4,  cat: 'power',    fed: 'a' },
    'ups-2u':     { label: '2U UPS',               u: 2, w: 0,    kg: 32, cat: 'power',    fed: 'none' },
    'battery-2u': { label: '2U battery pack',      u: 2, w: 0,    kg: 40, cat: 'power',    fed: 'none' },
    'blank-1u':   { label: '1U blank',    u: 1, w: 0,    kg: 1,  cat: 'access',   fed: 'none' },
    'blank-2u':   { label: '2U blank',    u: 2, w: 0,    kg: 2,  cat: 'access',   fed: 'none' },
    'shelf-1u':   { label: '1U shelf',             u: 1, w: 0,    kg: 4,  cat: 'access',   fed: 'none' },
    'shelf-2u':   { label: '2U shelf',             u: 2, w: 0,    kg: 6,  cat: 'access',   fed: 'none' }
  };
  var CATS = [
    ['servers', 'Servers'], ['storage', 'Storage'], ['network', 'Network'],
    ['power', 'Power'], ['access', 'Accessories']
  ];
  /* Colour is identity, not decoration: each category has a hue, a device can override it, and the
     tint/border/ink are all derived from the one pick so text stays legible on any choice. */
  var CATCOL = { servers: '#3d7fbf', storage: '#2f8f77', network: '#c08a2e', power: '#b4544a', access: '#8a97a3' };
  var FACE = {
    'server-1u': 'server', 'server-2u': 'server', 'server-4u': 'server', 'gpu-4u': 'gpu',
    'storage-2u': 'storage', 'storage-4u': 'storage',
    'switch-1u': 'switch', 'router-1u': 'switch', 'firewall-1u': 'switch', 'kvm-1u': 'switch',
    'patch-1u': 'patch', 'pdu-1u': 'pdu', 'ups-2u': 'ups', 'battery-2u': 'ups',
    'blank-1u': 'blank', 'blank-2u': 'blank', 'shelf-1u': 'shelf', 'shelf-2u': 'shelf'
  };

  var root = document.getElementById('rp');
  if (!root) { return; }

  var el = {
    palette: document.getElementById('rp-palette-list'),
    tabs: document.getElementById('rp-tabs'),
    rack: document.getElementById('rp-rack'),
    ulabels: document.getElementById('rp-ulabels'),
    meters: document.getElementById('rp-meters'),
    inspector: document.getElementById('rp-inspector-body'),
    rackName: document.getElementById('rp-rack-name'),
    rackU: document.getElementById('rp-rack-u'),
    rackAmps: document.getElementById('rp-rack-amps'),
    tip: document.getElementById('rp-tip'),
    undo: document.getElementById('rp-undo'),
    redo: document.getElementById('rp-redo'),
    empty: document.getElementById('rp-empty')
  };

  var plan, ui, undoStack, redoStack, drag = null;

  /* ---------------------------------------------------------------- model */

  function uid() { return Math.random().toString(36).slice(2, 9); }

  function newRack(name) {
    return { id: uid(), name: name || 'Rack', u: 42, amps: 16, phases: 1, volts: 230, devices: [] };
  }

  function newPlan() {
    var r = newRack('Rack A1');
    return { format: FORMAT, version: 2, racks: [r], active: r.id, links: [], types: {} };
  }

  function rack() {
    for (var i = 0; i < plan.racks.length; i++) { if (plan.racks[i].id === plan.active) { return plan.racks[i]; } }
    plan.active = plan.racks[0].id;
    return plan.racks[0];
  }

  function device(id) {
    var d = rack().devices;
    for (var i = 0; i < d.length; i++) { if (d[i].id === id) { return d[i]; } }
    return null;
  }

  function makeDevice(typeKey, u) {
    var t = TYPES[typeKey];
    var dev = {
      id: uid(), type: typeKey, u: u, size: t.u, name: t.label, make: '', model: '',
      fn: '', serial: '', watts: t.w, kg: t.kg, feeds: t.fed,
      ports: makePorts(PTEMPL[typeKey] || [], [])
    };
    syncPowerName(dev);
    return dev;
  }


  /* ------------------------------------------------------------ colour */

  function hexToRgb(h) {
    h = String(h || '').replace('#', '');
    if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
    if (!/^[0-9a-f]{6}$/i.test(h)) { return [61, 127, 191]; }
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function toHex(rgb) {
    return '#' + rgb.map(function (v) {
      var c = Math.max(0, Math.min(255, Math.round(v))).toString(16);
      return c.length === 1 ? '0' + c : c;
    }).join('');
  }

  function mix(hex, toward, t) {
    var a = hexToRgb(hex), b = hexToRgb(toward);
    return toHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
  }

  function luminance(hex) {
    var c = hexToRgb(hex).map(function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  /* the colour a device is drawn with: its own choice, else its category */
  function baseColour(d) {
    if (d.colour) { return d.colour; }
    if (d.type.indexOf('blank') === 0 || d.type.indexOf('shelf') === 0) { return '#8a97a3'; }
    return CATCOL[TYPES[d.type].cat] || '#3d7fbf';
  }

  /* one pick becomes a readable triple: pale tint for the face, mid for the rule, deep for the text */
  function palette(col) {
    var bg = mix(col, '#ffffff', 0.84);
    var ink = luminance(bg) > 0.55 ? mix(col, '#000000', 0.74) : '#ffffff';
    return { bg: bg, line: mix(col, '#ffffff', 0.42), ink: ink, sub: mix(ink, bg, 0.3), accent: col };
  }

  /* ------------------------------------------------------------ placement */

  function occupied(r, ignoreId) {
    var map = {};
    r.devices.forEach(function (d) {
      if (d.id === ignoreId || !inRack(d)) { return; }
      for (var i = 0; i < d.size; i++) { map[d.u + i] = d.id; }
    });
    return map;
  }

  function canPlace(r, u, size, ignoreId) {
    if (u < 1 || u + size - 1 > r.u) { return false; }
    var map = occupied(r, ignoreId);
    for (var i = 0; i < size; i++) { if (map[u + i]) { return false; } }
    return true;
  }

  function nextFreeSlot(size) {
    var r = rack();
    for (var u = 1; u + size - 1 <= r.u; u++) { if (canPlace(r, u, size, null)) { return u; } }
    return 0;
  }

  function unitFromPointer(clientY) {
    var box = el.rack.getBoundingClientRect();
    var u = Math.floor((box.bottom - clientY) / ROW) + 1;
    return Math.max(1, Math.min(rack().u, u));
  }

  /* --------------------------------------------------------------- render */

  function render() {
    renderTabs();
    renderRack();
    renderMeters();
    renderCables();
    renderRackNotes();
    renderInspector();
    el.rackName.value = rack().name;
    el.rackU.value = String(rack().u);
    el.rackAmps.value = rack().amps + ':' + (rack().phases || 1);
    el.undo.disabled = undoStack.length === 0;
    el.redo.disabled = redoStack.length === 0;
  }

  function renderTabs() {
    el.tabs.innerHTML = '';
    plan.racks.forEach(function (r) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'rp-tab';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', r.id === plan.active ? 'true' : 'false');
      b.textContent = r.name;
      b.addEventListener('click', function () {
        plan.active = r.id; ui.selected = null; render(); save();
      });
      if (plan.racks.length > 1) {
        var x = document.createElement('span');
        x.className = 'rp-tab-x';
        x.textContent = '\u00d7';
        x.title = 'Remove rack';
        x.addEventListener('click', function (ev) {
          ev.stopPropagation();
          ask({
            title: 'Remove ' + r.name + '?',
            body: 'The rack and its ' + r.devices.length + ' item' + (r.devices.length === 1 ? '' : 's') +
              ' are removed from the plan. You can put it back with Undo until you reload the page.',
            label: 'Remove rack',
            danger: true,
            onOk: function () {
              snapshot();
              dropLinksFor(r.devices.map(function (q) { return q.id; }));
              plan.racks = plan.racks.filter(function (q) { return q.id !== r.id; });
              if (plan.active === r.id) { plan.active = plan.racks[0].id; }
              ui.selected = null; render(); save();
            }
          });
        });
        b.appendChild(x);
      }
      el.tabs.appendChild(b);
    });
    var add = document.createElement('button');
    add.type = 'button';
    add.className = 'rp-tab-add';
    add.textContent = '+ Add rack';
    add.addEventListener('click', function () {
      snapshot();
      var n = plan.racks.length + 1;
      var r = newRack('Rack ' + String.fromCharCode(64 + n) + '1');
      r.u = rack().u;
      r.amps = rack().amps;
      r.phases = rack().phases || 1;
      plan.racks.push(r); plan.active = r.id; ui.selected = null; render(); save();
    });
    el.tabs.appendChild(add);
  }

  function renderRack() {
    var r = rack();
    el.rack.innerHTML = '';
    el.rack.style.height = (r.u * ROW) + 'px';

    el.ulabels.innerHTML = '';
    for (var u = 1; u <= r.u; u++) {
      var s = document.createElement('span');
      s.textContent = String(u);
      s.style.height = ROW + 'px';
      if (u % 5 === 0) { s.className = 'mark'; }
      el.ulabels.appendChild(s);
    }

    renderSides(r);
    renderZeroU(r);

    if (!r.devices.filter(inRack).length) {
      var e = document.createElement('div');
      e.className = 'rp-empty';
      e.textContent = 'Drag equipment here, or press Enter on an item in the palette';
      el.rack.appendChild(e);
    }

    r.devices.filter(inRack).slice().sort(function (a, b) { return b.u - a.u; }).forEach(function (d) {
      el.rack.appendChild(deviceEl(d));
    });
    applyFind();
  }

  function renderZeroU(r) {
    var box = document.getElementById('rp-0u');
    if (!box) { return; }
    var list = r.devices.filter(function (d) { return !inRack(d); });
    box.innerHTML = '';
    if (!list.length) { return; }
    var label = document.createElement('span');
    label.className = 'rp-0u-label';
    label.textContent = 'Outside the units';
    box.appendChild(label);
    list.forEach(function (d) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'rp-0u-chip' + (d.id === ui.selected ? ' sel' : '');
      var c = palette(baseColour(d));
      chip.style.background = c.bg;
      chip.style.borderColor = c.line;
      chip.style.color = c.ink;
      chip.innerHTML = '<span>' + esc(d.name) + '</span><em>' + (mountOf(d) === 'left' ? 'left' : 'right') + '</em>';
      chip.title = d.name + ' is mounted on the ' + mountOf(d) + ' of the frame. Click to edit it.';
      chip.addEventListener('click', function () {
        ui.selected = d.id;
        renderInspector(); renderRack(); renderCables();
      });
      var back = document.createElement('button');
      back.type = 'button';
      back.className = 'rp-0u-back';
      back.textContent = '↵';
      back.title = 'Put it back in the rack';
      back.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var spot = nextFreeSlot(d.size);
        if (!spot) { tip('No free ' + d.size + 'U gap to put ' + d.name + ' back into'); return; }
        snapshot();
        d.mount = 'rack';
        d.u = spot;
        ui.selected = d.id;
        renderInspector(); renderRack(); renderMeters(); renderCables(); save();
      });
      chip.appendChild(back);
      box.appendChild(chip);
    });
  }

  function renderSides(r) {
    ['left', 'right'].forEach(function (side) {
      var box = document.getElementById('rp-side-' + (side === 'left' ? 'l' : 'r'));
      if (!box) { return; }
      box.innerHTML = '';
      r.devices.filter(function (d) { return mountOf(d) === side; }).forEach(function (d) {
        var n = document.createElement('button');
        n.type = 'button';
        n.className = 'rp-vdev' + (d.id === ui.selected ? ' sel' : '');
        var c = palette(baseColour(d));
        n.style.background = c.bg;
        n.style.borderColor = c.line;
        n.style.color = c.ink;
        n.textContent = d.name;
        n.title = d.name + ' (vertical, ' + side + ')';
        n.addEventListener('pointerdown', function (ev) {
          ev.stopPropagation();
          ui.selected = d.id;
          renderInspector();
          renderRack();
        });
        box.appendChild(n);
      });
    });
  }

  function deviceEl(d) {
    var node = document.createElement('div');
    node.className = 'rp-dev u' + d.size + (d.id === ui.selected ? ' sel' : '') +
      (d.type.indexOf('blank') === 0 ? ' blank' : '');
    node.dataset.id = d.id;
    node.style.bottom = ((d.u - 1) * ROW + 1) + 'px';
    node.style.height = (d.size * ROW - 2) + 'px';
    node.setAttribute('tabindex', '0');
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', d.name + ', ' + d.size + 'U at unit ' + d.u);

    var col = palette(baseColour(d));
    node.style.setProperty('--dev-accent', col.accent);
    node.style.setProperty('--dev-bg', col.bg);
    node.style.setProperty('--dev-line', col.line);
    node.style.setProperty('--dev-ink', col.ink);
    node.style.setProperty('--dev-sub', col.sub);

    var face = document.createElement('div');
    face.className = 'rp-face';
    face.dataset.face = FACE[d.type] || 'server';
    node.appendChild(face);

    /* a blanking plate is a blanking plate: no label, no rails, just the hatch. Sixteen rows of
       the word "Blank" is noise, and it hides the devices that matter. */
    if (d.type.indexOf('blank') !== 0) {
      var meta = document.createElement('div');
      meta.className = 'rp-meta';
      var nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = d.name;
      var sub = document.createElement('span'); sub.className = 'sub';
      var detail = d.model || d.fn || '';
      sub.textContent = (detail ? detail + (d.watts ? ' \u00b7 ' : '') : '') + (d.watts ? d.watts + ' W' : '');
      meta.appendChild(nm); meta.appendChild(sub);
      node.appendChild(meta);
    }

    if ((d.ports || []).length) {
      var badge = document.createElement('span');
      badge.className = 'rp-pbadge';
      badge.textContent = usedPorts(d) + '/' + d.ports.length + 'p';
      badge.title = usedPorts(d) + ' of ' + d.ports.length + ' ports linked';
      node.appendChild(badge);
    }

    if (d.feeds !== 'none') {
      ['a', 'b'].forEach(function (k) {
        var led = document.createElement('span');
        var on = d.feeds === 'ab' || d.feeds === k;
        led.className = 'rp-led ' + k + (on ? '' : ' off');
        led.title = 'Feed ' + k.toUpperCase() + (on ? ' connected' : ' not connected');
        node.appendChild(led);
      });
    }
    return node;
  }

  function renderMeters() {
    var r = rack();
    var m = powerOf(r);
    el.meters.innerHTML = '';

    [['a', 'Feed A', m.a, m.aFail], ['b', 'Feed B', m.b, m.bFail]].forEach(function (row) {
      var amps = r.volts * m.phases;
      var now = row[2], fail = Math.max(row[3], row[2]);
      var pctNow = m.cap ? now / m.cap : 0;
      var pctFail = m.cap ? fail / m.cap : 0;
      var cls = pctFail > 1 ? 'over' : (pctFail > CONT ? 'warn' : '');
      var box = document.createElement('div');
      box.className = 'rp-meter';
      box.innerHTML =
        '<h3><span class="rp-dot ' + row[0] + '"></span>' + row[1] + '</h3>' +
        '<div class="rp-bar ' + cls + '"><i style="width:' + Math.min(100, pctFail * 100).toFixed(1) + '%"></i></div>' +
        '<div class="rp-nums"><span><b>' + Math.round(now) + ' W</b> \u00b7 ' +
          (now / amps).toFixed(1) + ' A' + (m.phases === 3 ? '/ph' : '') + '</span>' +
        '<span class="muted">' + (pctNow * 100).toFixed(0) + '% of ' + r.amps + ' A' +
          (m.phases === 3 ? ' 3-ph' : '') + '</span></div>' +
        (fail > now + 1
          ? '<div class="rp-fail">' + Math.round(fail) + ' W \u00b7 ' + (fail / amps).toFixed(1) +
            ' A if ' + (row[0] === 'a' ? 'B' : 'A') + ' fails \u00b7 ' + (pctFail * 100).toFixed(0) + '%</div>'
          : '');
      el.meters.appendChild(box);
    });

    var status = document.getElementById('rp-status');
    if (status) {
      status.innerHTML =
        '<span class="rp-chip a"><i></i>' + (m.a / (r.volts * m.phases)).toFixed(1) + ' A</span>' +
        '<span class="rp-chip b"><i></i>' + (m.b / (r.volts * m.phases)).toFixed(1) + ' A</span>' +
        '<span class="rp-chip">' + (m.tot / 1000).toFixed(2) + ' kW</span>' +
        '<span class="rp-chip">' + freeUnits(r) + 'U free</span>';
    }

    var sum = document.createElement('div');
    sum.className = 'rp-summary';
    sum.innerHTML =
      '<span>Rack load <b>' + (m.tot / 1000).toFixed(2) + ' kW</b></span>' +

      '<span>Weight <b>' + Math.round(m.kg) + ' kg</b> \u00b7 <b>' + Math.round(m.kg / 0.72) + ' kg/m\u00b2</b></span>' +
      '<span><b>' + r.devices.length + '</b> items \u00b7 <b>' + freeUnits(r) + 'U</b> free</span>';
    el.meters.appendChild(sum);

    if (m.patchedW > 0 && m.unpatchedN > 0) {
      var note = document.createElement('p');
      note.className = 'rp-hint rp-meter-note';
      note.textContent = 'Outlet links account for ' + Math.round(m.patchedW) + ' W. ' +
        m.unpatchedN + (m.unpatchedN === 1 ? ' device drawing ' : ' devices drawing ') +
        Math.round(m.unpatchedW) + ' W ' + (m.unpatchedN === 1 ? 'has' : 'have') +
        ' no outlet recorded.';
      el.meters.appendChild(note);
    }

    var alerts = [];
    var feedText = r.amps + ' A ' + (m.phases === 3 ? 'three-phase' : 'single-phase') + ' feed';
    if (m.aFail / m.cap > CONT) { alerts.push('Feed A is above the 80% rating of a ' + feedText + ' if B fails.'); }
    if (m.bFail / m.cap > CONT) { alerts.push('Feed B is above the 80% rating of a ' + feedText + ' if A fails.'); }
    var w = weightSplit(r);
    if (w.hi > w.lo && w.hi > 0) {
      alerts.push('More weight sits above the middle of the rack (' + Math.round(w.hi) + ' kg) than below it (' +
        Math.round(w.lo) + ' kg); heavy equipment belongs at the bottom.');
    }
    if (m.single) {
      alerts.push('Some devices draw from one feed only, so they stop if that side fails.');
    }
    if (alerts.length) {
      var a = document.createElement('div');
      a.className = 'rp-alert';
      a.textContent = alerts.join(' ');
      el.meters.appendChild(a);
    }
  }

  /* weight above and below the mid-point: a rack that is top-heavy is a two-person lift and a
     handling risk long before it is a floor-loading problem */
  function weightSplit(r) {
    var lo = 0, hi = 0, mid = r.u / 2;
    r.devices.forEach(function (d) {
      if (!inRack(d)) { return; }
      var k = Number(d.kg) || 0;
      if (d.u > mid) { hi += k; } else { lo += k; }
    });
    return { lo: lo, hi: hi };
  }

  function duplicateRack() {
    var src = rack();
    if (plan.racks.length >= 24) { tip('That is enough racks for one plan'); return; }
    snapshot();
    var copy = JSON.parse(JSON.stringify(src));
    copy.id = uid();
    var base = src.name.replace(/ copy( \d+)?$/, '');
    var name = base + ' copy', n = 2;
    while (plan.racks.some(function (q) { return q.name === name; })) { name = base + ' copy ' + n; n++; }
    copy.name = name;
    copy.devices.forEach(function (d) { d.id = uid(); });
    plan.racks.push(copy);
    plan.active = copy.id;
    ui.selected = null;
    render(); save();
    tip('Copied ' + src.name);
  }

  function applyFind() {
    var box = document.getElementById('rp-find');
    var count = document.getElementById('rp-find-n');
    if (!box) { return; }
    var q = (box.value || '').trim().toLowerCase();
    var hits = 0;
    Array.prototype.forEach.call(el.rack.querySelectorAll('.rp-dev'), function (n) {
      var d = device(n.dataset.id);
      if (!d) { return; }
      var hay = [d.name, d.fn, d.make, d.model, d.serial].join(' ').toLowerCase();
      var hit = q !== '' && hay.indexOf(q) >= 0;
      n.classList.toggle('hit', hit);
      n.classList.toggle('dim', q !== '' && !hit);
      if (hit) { hits++; }
    });
    Array.prototype.forEach.call(document.querySelectorAll('#rp-0u .rp-0u-chip'), function (chip) {
      if (q === '') { chip.classList.remove('dim'); return; }
      var hit = chip.textContent.toLowerCase().indexOf(q) >= 0;
      chip.classList.toggle('dim', !hit);
      if (hit) { hits++; }
    });
    if (count) {
      count.textContent = q === '' ? '' : (hits + (hits === 1 ? ' match' : ' matches'));
    }
  }

  function freeUnits(r) {
    var used = 0;
    r.devices.forEach(function (d) { if (inRack(d)) { used += d.size; } });
    return r.u - used;
  }

  /* Two numbers describe a feed and they are not the same. What the outlets carry now is the share on
     each lead, which is what the PDU table lists. What the feed must survive is the whole draw of
     everything plugged into it, because the other side may be the one that has failed. A device with
     no outlet recorded still draws its stated load, so it counts by its feed setting and is named in
     the meter rather than merged silently into the patched figure. */
  function powerOf(r) {
    var a = 0, b = 0, aFail = 0, bFail = 0, tot = 0, kg = 0;
    var patchedW = 0, unpatchedW = 0, unpatchedN = 0, single = false;
    var links = plan.links || [];

    r.devices.forEach(function (d) {
      var w = Number(d.watts) || 0;
      tot += w; kg += Number(d.kg) || 0;

      if (isPowerDevice(d)) {
        if (d.feeds === 'a' || d.feeds === 'ab') { a += w; aFail += w; }
        if (d.feeds === 'b' || d.feeds === 'ab') { b += w; bFail += w; }
        return;
      }

      var sides = { a: 0, b: 0 };
      links.forEach(function (l) {
        var end = l.a && l.a.d === d.id ? l.a : (l.b && l.b.d === d.id ? l.b : null);
        if (!end) { return; }
        var other = otherEnd(l, end.p);
        if (!other) { return; }
        var f = findDevice(other.d);
        if (!f || !isPdu(f.dev)) { return; }
        if (f.dev.feeds === 'b') { sides.b++; } else { sides.a++; }
      });

      var n = sides.a + sides.b;
      if (n) {
        var share = w / n;
        a += sides.a * share; b += sides.b * share;
        aFail += sides.a ? w : 0; bFail += sides.b ? w : 0;
        patchedW += w;
        if (!sides.a || !sides.b) { single = true; }
      } else {
        if (d.feeds === 'a' || d.feeds === 'ab') { a += w; aFail += w; }
        if (d.feeds === 'b' || d.feeds === 'ab') { b += w; bFail += w; }
        if (w > 0) { unpatchedW += w; unpatchedN++; }
        if (d.feeds === 'a' || d.feeds === 'b') { single = true; }
      }
    });

    var phases = r.phases === 3 ? 3 : 1;
    return { a: a, b: b, aFail: aFail, bFail: bFail, tot: tot, kg: kg, phases: phases,
      cap: r.amps * r.volts * phases,
      patchedW: patchedW, unpatchedW: unpatchedW, unpatchedN: unpatchedN, single: single };
  }

  /* ------------------------------------------------------------ inspector */

  /* What a device can actually do decides which fields are worth showing. A blanking plate has no
     supply to place and nothing to patch, so it does not get offered them. */
  var PASSIVE = ['blank-1u', 'blank-2u', 'shelf-1u', 'shelf-2u'];
  /* a UPS and a PDU usually carry a management card, so they keep a port list; a battery pack does not */
  var NO_PORTS = PASSIVE.concat(['battery-2u']);
  var MINIMAL = ['blank-1u', 'blank-2u'];

  function renderInspector() {
    var d = ui.selected ? device(ui.selected) : null;
    if (!d) {
      el.inspector.innerHTML = '<p class="rp-hint">Nothing selected. Click a device, or drag one in from the left.</p>';
      return;
    }
    var minimal = MINIMAL.indexOf(d.type) >= 0;
    var hasPower = PASSIVE.indexOf(d.type) < 0;
    var hasPorts = NO_PORTS.indexOf(d.type) < 0;
    var h = '';

    h += '<div class="rp-field"><label for="i-name">Name</label><input type="text" id="i-name" value="' + esc(d.name) + '"></div>';
    if (minimal) {
      h += '<p class="rp-hint">A blanking plate closes an unused unit so air cannot bypass the equipment. It has no power feed and no ports.</p>';
    } else {
      h += '<div class="rp-field"><label for="i-fn">Function</label><input type="text" id="i-fn" placeholder="What it does" value="' + esc(d.fn) + '"></div>' +
        '<div class="rp-igrid">' +
        '<div class="rp-field"><label for="i-make">Make</label><input type="text" id="i-make" value="' + esc(d.make) + '"></div>' +
        '<div class="rp-field"><label for="i-model">Model</label><input type="text" id="i-model" value="' + esc(d.model) + '"></div>' +
        '</div>' +
        '<div class="rp-field"><label for="i-serial">Serial</label><input type="text" id="i-serial" value="' + esc(d.serial) + '"></div>';
    }

    h += '<div class="rp-igrid">' +
      (hasPower ? '<div class="rp-field"><label for="i-watts">Power W</label><input type="number" id="i-watts" min="0" step="10" value="' + (Number(d.watts) || 0) + '"></div>' : '') +
      '<div class="rp-field"><label for="i-kg">Weight kg</label><input type="number" id="i-kg" min="0" step="0.5" value="' + (Number(d.kg) || 0) + '"></div>' +
      '</div>' +
      '<div class="rp-field"><span>Colour</span><div class="rp-colour">' +
      '<input type="color" id="i-colour" value="' + baseColour(d) + '" aria-label="Device colour">' +
      '<button type="button" class="rp-btn" id="i-colour-auto">Category colour</button></div></div>';

    if (hasPower && isPowerDevice(d)) {
      var fv = d.feeds === 'b' ? 'b' : 'a';
      h += '<div class="rp-field"><span>Rack feed</span><div class="rp-feedpick">' +
        '<label class="k-a"><input type="radio" name="i-feeds" value="a"' + (fv === 'a' ? ' checked' : '') + '>A</label>' +
        '<label class="k-b"><input type="radio" name="i-feeds" value="b"' + (fv === 'b' ? ' checked' : '') + '>B</label>' +
        '</div></div>';
    } else if (hasPower) {
      h += '<div class="rp-field"><span>Power feeds</span><div class="rp-feedpick">' +
        '<label class="k-a"><input type="radio" name="i-feeds" value="a"' + (d.feeds === 'a' ? ' checked' : '') + '>A</label>' +
        '<label class="k-b"><input type="radio" name="i-feeds" value="b"' + (d.feeds === 'b' ? ' checked' : '') + '>B</label>' +
        '<label><input type="radio" name="i-feeds" value="ab"' + (d.feeds === 'ab' ? ' checked' : '') + '>A+B</label>' +
        '<label><input type="radio" name="i-feeds" value="none"' + (d.feeds === 'none' ? ' checked' : '') + '>None</label>' +
        '</div></div>' + suppliesBlock(d);
    }

    if (isPdu(d)) {
      h += '<div class="rp-field"><label for="i-mount">Mounting</label><select id="i-mount">' +
        '<option value="rack"' + (mountOf(d) === 'rack' ? ' selected' : '') + '>In the rack</option>' +
        '<option value="left"' + (mountOf(d) === 'left' ? ' selected' : '') + '>Vertical, left side</option>' +
        '<option value="right"' + (mountOf(d) === 'right' ? ' selected' : '') + '>Vertical, right side</option>' +
        '</select></div>';
    }

    if (mountOf(d) === 'rack') {
    h += '<div class="rp-igrid">' +
      '<div class="rp-field"><label for="i-u">Bottom unit</label><input type="number" id="i-u" min="1" max="' + (rack().u - d.size + 1) + '" value="' + d.u + '"></div>' +
      '<div class="rp-field"><label for="i-size">Height U</label><input type="number" id="i-size" min="1" max="8" value="' + d.size + '"></div>' +
      '</div>';
    } else {
      h += '<p class="rp-hint">Mounted vertically on the ' + mountOf(d) + ' of the rack, so it takes no units.</p>';
    }
    h += '<div class="rp-irow"><button type="button" class="rp-btn" id="i-dup">Duplicate</button>' +
      '<button type="button" class="rp-btn rp-danger" id="i-del">Delete</button></div>';

    if (hasPorts) { h += portsBlock(d); }
    d.notes = d.notes || [];
    h += '<div class="rp-notes-h">Notes</div>' + notesHTML(d.notes);
    el.inspector.innerHTML = h;

    var mountSel = document.getElementById('i-mount');
    if (mountSel) {
      mountSel.addEventListener('change', function () {
        snapshot();
        d.mount = mountSel.value;
        if (d.mount !== 'rack' && !canPlace(rack(), d.u, d.size, d.id)) { d.u = 1; }
        renderInspector(); renderRack(); renderMeters(); renderCables(); save();
      });
    }

    bind('i-name', function (v) { d.name = v; });
    var nameField = document.getElementById('i-name');
    if (nameField && isPdu(d)) {
      nameField.addEventListener('change', function () {
        d.name = nameField.value;
        syncPowerName(d);
        nameField.value = d.name;
        renderTabs(); renderRack(); renderCables(); save();
      });
    }
    bind('i-fn', function (v) { d.fn = v; });
    bind('i-make', function (v) { d.make = v; });
    bind('i-model', function (v) { d.model = v; });
    bind('i-serial', function (v) { d.serial = v; });
    bind('i-watts', function (v) { d.watts = Number(v) || 0; });
    bind('i-kg', function (v) { d.kg = Number(v) || 0; });
    bind('i-u', function (v) {
      var t = Math.max(1, Math.min(rack().u - d.size + 1, Number(v) || 1));
      if (canPlace(rack(), t, d.size, d.id)) { d.u = t; }
      renderRack(); renderMeters(); save();
    });
    bind('i-size', function (v) {
      var s = Math.max(1, Math.min(8, Number(v) || 1));
      if (canPlace(rack(), d.u, s, d.id)) { d.size = s; }
      renderRack(); renderMeters(); save();
    });

    bindPorts(d);
    bindNotes(el.inspector, d.notes, renderInspector);

    document.getElementById('i-colour').addEventListener('input', function () {
      d.colour = this.value;
      renderRack(); save();
      var again = el.rack.querySelector('.rp-dev[data-id="' + d.id + '"]');
      if (again) { again.classList.add('sel'); }
    });
    document.getElementById('i-colour-auto').addEventListener('click', function () {
      delete d.colour;
      document.getElementById('i-colour').value = baseColour(d);
      renderRack(); save();
    });

    Array.prototype.forEach.call(el.inspector.querySelectorAll('input[name=i-feeds]'), function (r) {
      r.addEventListener('change', function () {
        d.feeds = r.value;
        syncPowerName(d);
        renderRack();
        if (isPdu(d)) { renderInspector(); }
        renderMeters(); renderCables(); save();
      });
    });

    document.getElementById('i-del').addEventListener('click', function () {
      snapshot();
      rack().devices = rack().devices.filter(function (q) { return q.id !== d.id; });
      dropLinksFor([d.id]);
      ui.selected = null; render(); save();
    });
    document.getElementById('i-dup').addEventListener('click', function () {
      var spot = nextFreeSlot(d.size);
      if (!spot) { tip('No free space for a copy of ' + d.name); return; }
      snapshot();
      var c = JSON.parse(JSON.stringify(d));
      c.id = uid(); c.u = spot;
      rack().devices.push(c);
      ui.selected = c.id; render(); save();
    });
  }

  function bind(id, fn) {
    var node = document.getElementById(id);
    if (!node) { return; }
    node.addEventListener('input', function () {
      fn(node.value);
      renderRack(); renderMeters(); save();
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function tip(msg) {
    el.tip.textContent = msg;
    window.clearTimeout(tip.t);
    tip.t = window.setTimeout(function () { el.tip.textContent = ''; }, 2600);
  }

  /* -------------------------------------------------------------- palette */

  function paletteItem(key) {
    var t = TYPES[key];
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'rp-item';
    b.dataset.type = key;
    var c = palette(CATCOL[t.cat] || '#8a97a3');
    b.innerHTML = '<span class="rp-mini"><span class="rp-face" data-face="' + FACE[key] +
      '" style="background:' + c.bg + ';border-top:2px solid ' + c.accent + '"></span></span>' +
      '<span class="rp-item-lbl">' + esc(t.label) + '</span><span class="rp-item-u">' + t.u + 'U</span>';
    b.addEventListener('pointerdown', startPaletteDrag);
    b.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        placeAt(key, nextFreeSlot(TYPES[key].u), true);
      }
    });
    return b;
  }

  function renderPalette() {
    el.palette.innerHTML = '';
    CATS.forEach(function (cat) {
      var h = document.createElement('div');
      h.className = 'rp-cat';
      h.textContent = cat[1];
      el.palette.appendChild(h);
      Object.keys(TYPES).forEach(function (key) {
        if (TYPES[key].cat !== cat[0] || key.indexOf('custom-') === 0) { return; }
        el.palette.appendChild(paletteItem(key));
      });
    });

    var customs = Object.keys(plan.types || {});
    if (customs.length) {
      var ch = document.createElement('div');
      ch.className = 'rp-cat';
      ch.textContent = 'Custom';
      el.palette.appendChild(ch);
      customs.forEach(function (key) {
        if (TYPES[key]) { el.palette.appendChild(paletteItem(key)); }
      });
    }

    var add = document.createElement('button');
    add.type = 'button';
    add.className = 'rp-item rp-item-add';
    add.innerHTML = '<span class="rp-item-lbl">+ New device</span>';
    add.title = 'Add something that is not in the palette';
    add.addEventListener('click', openCustom);
    el.palette.appendChild(add);
  }


  /* ---------------------------------------------------------------- drag */

  function startPaletteDrag(ev) {
    ev.preventDefault();
    var typeKey = ev.currentTarget.dataset.type;
    var t = TYPES[typeKey];
    drag = {
      kind: 'new', type: typeKey, size: t.u, startX: ev.clientX, startY: ev.clientY,
      ghost: null, lastU: 0
    };
    document.addEventListener('pointermove', onDragMove);
    document.addEventListener('pointerup', onDragEnd);
  }

  function onDragMove(ev) {
    if (!drag) { return; }
    if (!drag.ghost) {
      var g = document.createElement('div');
      g.className = 'rp-ghost';
      g.innerHTML = '<div class="rp-meta"><span class="nm">' + TYPES[drag.type].label + '</span></div>';
      g.style.height = (drag.size * ROW - 2) + 'px';
      g.style.width = el.rack.getBoundingClientRect().width + 'px';
      document.body.appendChild(g);
      drag.ghost = g;
    }
    drag.ghost.style.left = el.rack.getBoundingClientRect().left + 'px';
    drag.ghost.style.top = (ev.clientY - (drag.size * ROW) / 2) + 'px';

    var u = unitFromPointer(ev.clientY);
    drag.lastU = u;
    previewDrop(u, drag.size);
  }

  function previewDrop(u, size) {
    clearPreview();
    var box = el.rack.getBoundingClientRect();
    var ph = document.createElement('div');
    ph.className = 'rp-dev dropzone';
    ph.id = 'rp-preview';
    var start = Math.max(1, Math.min(rack().u - size + 1, u - Math.floor((size - 1) / 2)));
    ph.style.bottom = ((start - 1) * ROW + 1) + 'px';
    ph.style.height = (size * ROW - 2) + 'px';
    ph.style.left = '0'; ph.style.right = '0';
    ph.style.width = box.width + 'px';
    ph.dataset.u = String(start);
    el.rack.appendChild(ph);
  }

  function clearPreview() {
    var p = document.getElementById('rp-preview');
    if (p) { p.remove(); }
  }

  function onDragEnd(ev) {
    document.removeEventListener('pointermove', onDragMove);
    document.removeEventListener('pointerup', onDragEnd);
    if (!drag) { return; }
    var d = drag; drag = null;
    if (d.ghost) { d.ghost.remove(); }
    var preview = document.getElementById('rp-preview');
    var u = preview ? Number(preview.dataset.u) : unitFromPointer(ev.clientY);
    clearPreview();
    if (d.kind === 'new') { placeAt(d.type, u, false); }
  }

  function placeAt(typeKey, u, announce) {
    var t = TYPES[typeKey];
    if (!u || !canPlace(rack(), u, t.u, null)) {
      tip('No room for a ' + t.label + ' at ' + u + 'U');
      return;
    }
    snapshot();
    var dev = makeDevice(typeKey, u);
    rack().devices.push(dev);
    ui.selected = dev.id;
    render(); save();
    if (announce) { tip('Placed ' + dev.name + ' at ' + u + 'U'); }
  }

  function bindRackDrag() {
    el.rack.addEventListener('pointerdown', function (ev) {
      var node = ev.target.closest('.rp-dev');
      if (!node || node.id === 'rp-preview') { return; }
      var d = device(node.dataset.id);
      if (!d) { return; }
      ui.selected = d.id;
      renderInspector();
      Array.prototype.forEach.call(el.rack.querySelectorAll('.rp-dev'), function (n) {
        n.classList.toggle('sel', n.dataset.id === d.id);
      });

      var startUnit = unitFromPointer(ev.clientY);
      var offset = d.u - startUnit;
      var moved = false;

      function move(e2) {
        if (Math.abs(e2.clientY - ev.clientY) > 3) { moved = true; }
        if (!moved) { return; }
        var u = Math.max(1, Math.min(rack().u - d.size + 1, unitFromPointer(e2.clientY) + offset));
        if (u !== d.u && canPlace(rack(), u, d.size, d.id)) {
          d.u = u;
          renderRack(); renderMeters(); save();
          var again = el.rack.querySelector('.rp-dev[data-id="' + d.id + '"]');
          if (again) { again.classList.add('sel'); }
        }
      }
      function up() {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        if (moved) { renderInspector(); }
      }
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    });

    el.rack.addEventListener('keydown', function (ev) {
      var d = ui.selected ? device(ui.selected) : null;
      if (!d) { return; }
      var step = 0;
      if (ev.key === 'ArrowUp') { step = 1; }
      if (ev.key === 'ArrowDown') { step = -1; }
      if (step) {
        ev.preventDefault();
        var u = d.u + step;
        if (canPlace(rack(), u, d.size, d.id)) {
          d.u = u; renderRack(); renderMeters(); save(); renderInspector();
        }
      }
      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        ev.preventDefault();
        snapshot();
        rack().devices = rack().devices.filter(function (q) { return q.id !== d.id; });
        dropLinksFor([d.id]);
        ui.selected = null; render(); save();
      }
      if (ev.key === 'Escape') { ui.selected = null; render(); }
    });
  }

  /* ------------------------------------------------------- undo and state */

  function snapshot() {
    undoStack.push(JSON.stringify(plan));
    if (undoStack.length > 40) { undoStack.shift(); }
    redoStack = [];
  }

  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(plan)); } catch (e) { /* private mode */ }
  }

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(LS_KEY); } catch (e) { raw = null; }
    if (!raw) { return false; }
    try {
      var p = JSON.parse(raw);
      if (!normalise(p)) { return false; }
      plan = p;
      return true;
    } catch (e) { return false; }
  }

  function normalise(p) {
    if (!p || p.format !== FORMAT || !Array.isArray(p.racks) || !p.racks.length) { return false; }
    p.types = (p.types && typeof p.types === 'object') ? p.types : {};
    Object.keys(p.types).forEach(function (k) {
      var t = p.types[k];
      if (t && t.label) {
        registerType(k, {
          label: String(t.label), u: Math.max(1, Math.min(10, Number(t.u) || 1)),
          w: Number(t.w) || 0, kg: Number(t.kg) || 0,
          cat: CATS.some(function (c) { return c[0] === t.cat; }) ? t.cat : 'servers',
          fed: ['a', 'b', 'ab', 'none'].indexOf(t.fed) >= 0 ? t.fed : 'ab',
          ports: Array.isArray(t.ports) ? t.ports : [], face: t.face
        });
      }
    });
    p.racks.forEach(function (r) {
      r.id = r.id || uid();
      r.name = r.name || 'Rack';
      r.u = Math.max(4, Math.min(60, Number(r.u) || 42));
      r.amps = Number(r.amps) || 16;
      r.phases = Number(r.phases) === 3 ? 3 : 1;
      r.volts = Number(r.volts) || 230;
      r.devices = Array.isArray(r.devices) ? r.devices : [];
      r.notes = Array.isArray(r.notes) ? r.notes.filter(function (n) { return n && n.id; }) : [];
      r.devices.forEach(function (d) {
        d.id = d.id || uid();
        d.ports = Array.isArray(d.ports) ? d.ports.filter(function (p) { return p && p.id; }) : [];
        d.notes = Array.isArray(d.notes) ? d.notes.filter(function (n) { return n && n.id; }) : [];
        d.ports.forEach(function (p) {
          p.name = String(p.name || '');
          p.type = PORT_TYPES.indexOf(p.type) >= 0 ? p.type : 'RJ45 1G';
          p.face = p.face === 'rear' ? 'rear' : 'front';
          p.pair = p.pair || null;
          p.prefix = p.prefix || PORT_PREFIX[p.type] || '';
        });
        if (!TYPES[d.type] && String(d.type).indexOf('custom-') === 0) {
          registerType(d.type, { label: d.name || 'Custom device', u: Number(d.size) || 1,
            w: Number(d.watts) || 0, kg: Number(d.kg) || 0, cat: 'servers', fed: d.feeds || 'ab', ports: [] });
        }
        d.type = TYPES[d.type] ? d.type : 'server-1u';
        d.size = Math.max(1, Math.min(8, Number(d.size) || TYPES[d.type].u));
        d.u = Math.max(1, Math.min(r.u - d.size + 1, Number(d.u) || 1));
        d.watts = Number(d.watts) || 0;
        d.kg = Number(d.kg) || 0;
        d.feeds = ['a', 'b', 'ab', 'none'].indexOf(d.feeds) >= 0 ? d.feeds : 'ab';
        d.mount = (d.mount === 'left' || d.mount === 'right') ? d.mount : 'rack';
        if (isPdu(d) && d.feeds !== 'a' && d.feeds !== 'b') { d.feeds = 'a'; }
        syncPowerName(d);
      });
    });
    if (!p.racks.some(function (r) { return r.id === p.active; })) { p.active = p.racks[0].id; }
    /* a file can name a device that is no longer in it; a cable to nothing is worse than none */
    var known = {};
    p.racks.forEach(function (r) {
      r.devices.forEach(function (d) { known[d.id] = 1; });
    });
    p.links = Array.isArray(p.links) ? p.links.filter(function (l) {
      return l && l.a && l.a.d && l.a.p && known[l.a.d] && (!l.b || known[l.b.d]);
    }) : [];
    p.links.forEach(function (l) {
      l.type = String(l.type || '');
      l.label = String(l.label || '');
      l.length = Number(l.length) || 0;
      l.ext = String(l.ext || '');
      l.b = l.b && l.b.d && l.b.p ? { d: l.b.d, p: l.b.p } : null;
    });
    return true;
  }

  /* -------------------------------------------------------- file in / out */

  function exportJson() {
    var out = {
      format: FORMAT, version: VERSION, exported: new Date().toISOString(),
      active: plan.active,
      racks: plan.racks, links: plan.links || [], types: plan.types || {}
    };
    var blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rack-plan-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    tip('Exported ' + a.download);
  }

  function importJson(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var p = JSON.parse(String(reader.result));
        if (!normalise(p)) { tip('That file is not a rack plan'); return; }
        snapshot();
        plan = p; ui.selected = null;
        render(); save();
        tip('Loaded ' + plan.racks.length + ' rack' + (plan.racks.length === 1 ? '' : 's'));
      } catch (e) {
        tip('Could not read that file');
      }
    };
    reader.readAsText(file);
  }

  function exportCsv() {
    var rows = [['Rack', 'Unit', 'Height U', 'Name', 'Function', 'Make', 'Model', 'Serial', 'Power W', 'Feeds', 'Weight kg']];
    plan.racks.forEach(function (r) {
      r.devices.slice().sort(function (a, b) { return b.u - a.u; }).forEach(function (d) {
        rows.push([r.name, d.u, d.size, d.name, d.fn, d.make, d.model, d.serial, d.watts, d.feeds, d.kg]);
      });
    });
    var csv = rows.map(function (row) {
      return row.map(function (c) {
        var s = String(c == null ? '' : c);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',');
    }).join('\r\n');
    var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rack-plan-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    tip('Exported ' + a.download);
  }

  function exportCablesCsv() {
    var rows = [['Rack', 'Label', 'From device', 'From port', 'To device', 'To port', 'Destination', 'Cable', 'Length m']];
    (plan.links || []).forEach(function (l) {
      var a = findDevice(l.a.d);
      var b = l.b ? findDevice(l.b.d) : null;
      var pa = a ? portById(a.dev, l.a.p) : null;
      var pb = b ? portById(b.dev, l.b.p) : null;
      rows.push([
        a ? a.rack.name : '', l.label || '', a ? a.dev.name : '', pa ? pa.name : '',
        b ? b.dev.name : '', pb ? pb.name : '', l.b ? '' : (l.ext || 'outside'),
        l.type || '', l.length || ''
      ]);
    });
    var csv = rows.map(function (row) {
      return row.map(function (c) {
        var v = String(c == null ? '' : c);
        return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(',');
    }).join('\r\n');
    var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    var a2 = document.createElement('a');
    a2.href = URL.createObjectURL(blob);
    a2.download = 'rack-cables-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a2); a2.click(); a2.remove();
    window.setTimeout(function () { URL.revokeObjectURL(a2.href); }, 2000);
    tip('Exported ' + a2.download);
  }

  function elevationFor(r) {
    var frame = document.createElement('div');
    frame.className = 'rp-frame';
    var labels = document.createElement('div');
    labels.className = 'rp-ulabels';
    labels.setAttribute('aria-hidden', 'true');
    for (var u = 1; u <= r.u; u++) {
      var sp = document.createElement('span');
      sp.textContent = u;
      sp.style.height = ROW + 'px';
      if (u % 5 === 0) { sp.className = 'mark'; }
      labels.appendChild(sp);
    }
    var box = document.createElement('div');
    box.className = 'rp-rack';
    box.style.height = (r.u * ROW) + 'px';
    var keep = ui.selected;
    ui.selected = null;
    r.devices.filter(inRack).slice().sort(function (a, b) { return b.u - a.u; }).forEach(function (d) {
      box.appendChild(deviceEl(d));
    });
    ui.selected = keep;

    function strip(side) {
      var list = r.devices.filter(function (d) { return mountOf(d) === side; });
      if (!list.length) { return null; }
      var el2 = document.createElement('div');
      el2.className = 'rp-side';
      list.forEach(function (d) {
        var n = document.createElement('div');
        n.className = 'rp-vdev';
        var c = palette(baseColour(d));
        n.style.background = c.bg;
        n.style.borderColor = c.line;
        n.style.color = c.ink;
        n.textContent = d.name;
        el2.appendChild(n);
      });
      return el2;
    }
    var l = strip('left'), rgt = strip('right');
    if (l) { frame.appendChild(l); }
    frame.appendChild(labels);
    frame.appendChild(box);
    if (rgt) { frame.appendChild(rgt); }
    return frame;
  }

  function deviceTableFor(r) {
    var t = document.createElement('table');
    t.className = 'rp-print-table';
    var html = '<thead><tr><th>U</th><th>Height</th><th>Name</th><th>Function</th><th>Make / model</th>' +
      '<th>Serial</th><th>Power</th><th>Feeds</th></tr></thead><tbody>';
    var blanks = 0;
    r.devices.slice().sort(function (a, b) { return b.u - a.u; }).forEach(function (d) {
      if (d.type.indexOf('blank') === 0) { blanks++; return; }
      html += '<tr><td>' + (inRack(d) ? d.u : (mountOf(d) === 'left' ? 'side L' : 'side R')) + '</td><td>' +
        (inRack(d) ? d.size + 'U' : '0U') + '</td><td>' + esc(d.name) + '</td><td>' +
        esc(d.fn) + '</td><td>' + esc((d.make + ' ' + d.model).trim()) + '</td><td>' + esc(d.serial) +
        '</td><td>' + (d.watts ? d.watts + ' W' : '') + '</td><td>' + d.feeds + '</td></tr>';
    });
    html += '</tbody>';
    if (blanks) {
      html += '<tfoot><tr><td colspan="8" class="rp-print-note">' + blanks +
        ' blanking plate' + (blanks === 1 ? '' : 's') + ' omitted from this list.</td></tr></tfoot>';
    }
    t.innerHTML = html;
    return t;
  }

  function cableTableFor(r) {
    var ids = r.devices.map(function (q) { return q.id; });
    var cables = (plan.links || []).filter(function (l) {
      return ids.indexOf(l.a.d) >= 0 || (l.b && ids.indexOf(l.b.d) >= 0);
    });
    if (!cables.length) { return null; }
    var t = document.createElement('table');
    t.className = 'rp-print-table';
    var html = '<thead><tr><th>Label</th><th>From</th><th>To</th><th>Cable</th><th>m</th></tr></thead><tbody>';
    cables.forEach(function (l) {
      html += '<tr><td>' + esc(l.label || '') + '</td><td>' + esc(endLabel(l.a)) + '</td><td>' +
        esc(l.b ? traceText(l.b, l.id) : (l.ext || 'outside')) + '</td><td>' + esc(l.type || '') + '</td><td>' +
        (l.length || '') + '</td></tr>';
    });
    t.innerHTML = html + '</tbody>';
    return t;
  }

  function notesFor(r) {
    if (!(r.notes || []).length) { return null; }
    var d = document.createElement('div');
    d.className = 'rp-print-notes';
    d.innerHTML = '<h3>Rack notes</h3>' + r.notes.map(function (n) {
      return '<p><strong>' + esc(n.who || 'Note') + '</strong> \u00b7 ' + esc(fmtWhen(n.at)) +
        '<br>' + esc(n.text) + '</p>';
    }).join('');
    return d;
  }

  /* A printed plan is every rack, each starting a page, behind an index page. */
  function printSheet() {
    Array.prototype.forEach.call(document.querySelectorAll('.rp-print-only'), function (n) { n.remove(); });

    var items = 0;
    var tail = '';
    plan.racks.forEach(function (r) {
      var m = powerOf(r);
      items += r.devices.length;
      tail += '<tr><td>' + esc(r.name) + '</td><td>' + r.u + 'U</td><td>' + r.amps + ' A ' +
        (r.phases === 3 ? '3-ph' : '1-ph') + '</td><td>' + r.devices.length + '</td><td>' +
        (m.tot / 1000).toFixed(2) + ' kW</td><td>' + Math.round(m.kg) + ' kg</td></tr>';
    });

    var cover = document.createElement('div');
    cover.className = 'rp-print-only rp-print-cover';
    cover.innerHTML = '<h1>Rack plan</h1>' +
      '<p class="rp-print-sub">Printed ' + new Date().toISOString().slice(0, 10) + ' \u00b7 ' +
      plan.racks.length + ' rack' + (plan.racks.length === 1 ? '' : 's') + ' \u00b7 ' + items +
      ' items \u00b7 datacentreinfo.com/tools/rack-planner/</p>' +
      '<table class="rp-print-table"><thead><tr><th>Rack</th><th>Height</th><th>Feed</th><th>Items</th>' +
      '<th>Load</th><th>Weight</th></tr></thead><tbody>' + tail + '</tbody></table>';
    root.insertBefore(cover, root.firstChild);

    plan.racks.forEach(function (r) {
      var m = powerOf(r);
      var block = document.createElement('div');
      block.className = 'rp-print-only rp-print-rack';
      var head = document.createElement('div');
      head.className = 'rp-print-head';
      var phaseLoad = function (w) { return (w / (r.volts * m.phases)).toFixed(1); };
      var feedLine = function (side, now, fail, other) {
        var s = 'Feed ' + side + ' ' + phaseLoad(now) + ' A now';
        if (fail > now + 1) {
          s += ', ' + phaseLoad(fail) + ' A if ' + other + ' fails (' + Math.round(fail / m.cap * 100) + '%)';
        } else {
          s += ' (' + Math.round(now / m.cap * 100) + '%)';
        }
        return s;
      };
      head.innerHTML = '<h2>' + esc(r.name) + '</h2><p>' + r.u + 'U \u00b7 ' + r.amps + ' A ' +
        (r.phases === 3 ? 'three-phase' : 'single-phase') + ' \u00b7 ' + (m.tot / 1000).toFixed(2) +
        ' kW \u00b7 ' + Math.round(m.kg) + ' kg<br>' +
        feedLine('A', m.a, m.aFail, 'B') + ' \u00b7 ' + feedLine('B', m.b, m.bFail, 'A') +
        ' of ' + r.amps + ' A</p>';
      block.appendChild(head);
      block.appendChild(elevationFor(r));
      block.appendChild(deviceTableFor(r));
      var ct = cableTableFor(r);
      if (ct) { block.appendChild(ct); }
      var nt = notesFor(r);
      if (nt) { block.appendChild(nt); }
      root.appendChild(block);
    });

    window.print();
  }

  function example() {
    snapshot();
    var r = newRack('Rack A1');
    r.u = 42;
    r.amps = 32;

    /* a small but ordinary build: dual-corded servers and a GPU node on a 32 A pair,
       with the top of the rack blanked so hot air cannot short-circuit back to the front */
    var build = [
      ['ups-2u', 1, 'ups-01', 'Rack UPS'],
      ['battery-2u', 3, 'ups-batt', 'UPS battery pack'],
      ['pdu-1u', 5, 'pdu-a', 'Metered PDU, feed A'],
      ['patch-1u', 7, 'pp-01', 'Copper patching'],
      ['switch-1u', 8, 'leaf-01', 'Top of rack fabric'],
      ['switch-1u', 9, 'leaf-02', 'Top of rack fabric'],
      ['firewall-1u', 10, 'fw-01', 'Perimeter firewall'],
      ['kvm-1u', 11, 'kvm', 'Console access'],
      ['server-2u', 13, 'esx-01', 'Virtualisation host'],
      ['server-2u', 15, 'esx-02', 'Virtualisation host'],
      ['server-1u', 17, 'util-01', 'Build and monitoring'],
      ['storage-2u', 19, 'san-01', 'Block storage'],
      ['gpu-4u', 21, 'gpu-01', 'Inference node'],
      ['shelf-1u', 25, 'Cable shelf', 'Patch leads'],
      ['blank-1u', 27, 'Blank', ''], ['blank-1u', 28, 'Blank', ''],
      ['blank-1u', 29, 'Blank', ''], ['blank-1u', 30, 'Blank', ''],
      ['blank-1u', 31, 'Blank', ''], ['blank-1u', 32, 'Blank', ''],
      ['blank-1u', 33, 'Blank', ''], ['blank-1u', 34, 'Blank', ''],
      ['blank-1u', 35, 'Blank', ''], ['blank-1u', 36, 'Blank', ''],
      ['blank-1u', 37, 'Blank', ''], ['blank-1u', 38, 'Blank', ''],
      ['blank-1u', 39, 'Blank', ''], ['blank-1u', 40, 'Blank', ''],
      ['blank-1u', 41, 'Blank', ''], ['blank-1u', 42, 'Blank', '']
    ];
    build.forEach(function (b) {
      var d = makeDevice(b[0], b[1]);
      d.name = b[2];
      d.fn = b[3];
      syncPowerName(d);
      r.devices.push(d);
    });
    plan.racks = [r]; plan.active = r.id; ui.selected = null;
    plan.links = [];
    render(); save();
    tip('Loaded an example 42U build');
  }


  /* ------------------------------------------------------------ ports */

  var PORT_TYPES = ['RJ45 1G', 'RJ45 2.5G', 'RJ45 10G', 'SFP+ 10G', 'SFP28 25G', 'QSFP28 100G',
    'QSFP-DD 400G', 'LC fibre', 'MPO fibre', 'IEC C13', 'IEC C19', 'IEC C14', 'IEC C20',
    'UK BS1363', 'Schuko', 'NEMA 5-15', 'NEMA L6-30', 'IEC 60309', 'Other'];
  var PORT_PREFIX = { 'SFP+ 10G': 'SFP*', 'SFP28 25G': 'SFP*', 'QSFP28 100G': 'QSFP*',
    'QSFP-DD 400G': 'QSFP*', 'LC fibre': 'LC*', 'MPO fibre': 'MPO*',
    'IEC C14': 'PSU*', 'IEC C20': 'PSU*',
    'IEC C13': '', 'IEC C19': '', 'UK BS1363': '', 'Schuko': '', 'NEMA 5-15': '', 'NEMA L6-30': '',
    'IEC 60309': '' };
  /* what a device of each kind is shipped with, as [count, type, pairing] */
  var PTEMPL = {
    'server-1u': [[2, 'SFP28 25G'], [2, 'IEC C14']],
    'server-2u': [[2, 'SFP28 25G'], [2, 'IEC C14']],
    'server-4u': [[4, 'SFP28 25G'], [2, 'IEC C14']],
    'gpu-4u': [[8, 'QSFP-DD 400G'], [4, 'IEC C14']],
    'storage-2u': [[4, 'SFP28 25G'], [2, 'IEC C14']],
    'storage-4u': [[8, 'SFP28 25G'], [2, 'IEC C14']],
    'switch-1u': [[48, 'RJ45 1G'], [4, 'SFP28 25G'], [2, 'IEC C14']],
    'router-1u': [[16, 'SFP+ 10G'], [2, 'IEC C14']],
    'firewall-1u': [[8, 'RJ45 1G'], [2, 'IEC C14']],
    'patch-1u': [[24, 'RJ45 1G', 'pair']],
    'kvm-1u': [[1, 'RJ45 1G'], [2, 'IEC C14']],
    /* a PDU arrives with its management NIC only: outlets are added as they are used */
    'pdu-1u': [[1, 'RJ45 1G', '', 'eth0']],
    'ups-2u': [[1, 'RJ45 1G', '', 'eth0']]
  };
  /* the configurations rack PDUs actually ship in: horizontal 1U strips of 8 to 16, and vertical
     0U strips of 20 to 42 mixing C13 for general kit with C19 for high-draw supplies */
  var OUTLET_PRESETS = [
    ['8 x C13', [[8, 'IEC C13']]],
    ['12 x C13', [[12, 'IEC C13']]],
    ['16 x C13', [[16, 'IEC C13']]],
    ['8 x C13 + 1 x C19', [[8, 'IEC C13'], [1, 'IEC C19']]],
    ['20 x C13 + 4 x C19', [[20, 'IEC C13'], [4, 'IEC C19']]],
    ['24 x C13 + 6 x C19', [[24, 'IEC C13'], [6, 'IEC C19']]],
    ['30 x C13 + 6 x C19', [[30, 'IEC C13'], [6, 'IEC C19']]],
    ['36 x C13 + 6 x C19', [[36, 'IEC C13'], [6, 'IEC C19']]],
    ['42 x C13 + 6 x C19', [[42, 'IEC C13'], [6, 'IEC C19']]],
    ['6 x C19', [[6, 'IEC C19']]],
    ['8 x UK 13 A', [[8, 'UK BS1363']]],
    ['8 x Schuko', [[8, 'Schuko']]],
    ['10 x NEMA 5-15', [[10, 'NEMA 5-15']]]
  ];

  var PORT_PRESETS = [
    ['48 x RJ45 + 4 x SFP28', [[48, 'RJ45 1G'], [4, 'SFP28 25G']]],
    ['24 x RJ45', [[24, 'RJ45 1G']]],
    ['24 pair patch panel', [[24, 'RJ45 1G', 'pair']]],
    ['4 x SFP+ 10G', [[4, 'SFP+ 10G']]],
    ['2 x SFP28 25G', [[2, 'SFP28 25G']]],
    ['8 x QSFP-DD 400G', [[8, 'QSFP-DD 400G']]],
    ['2 x LC fibre', [[2, 'LC fibre']]],
    ['1 x RJ45', [[1, 'RJ45 1G']]]
  ];

  function makePorts(spec, existing) {
    var ports = [], all = (existing || []).slice();
    spec.forEach(function (g) {
      var n = g[0], type = g[1], pair = g[2] === 'pair';
      var prefix = g.length > 3 ? g[3] : (PORT_PREFIX[type] || '');
      var used = all.concat(ports).filter(function (p) { return (p.prefix || '') === prefix; }).length;
      for (var i = 1; i <= n; i++) {
        var name;
        if (prefix === '') { name = String(used + i); }
        else if (prefix.indexOf('*') >= 0) { name = prefix.replace('*', used + i); }
        else { name = (n === 1) ? prefix : prefix + (used + i); }
        var front = { id: uid(), name: name, type: type, face: 'front', prefix: prefix, pair: null };
        if (pair) {
          var rear = { id: uid(), name: name + 'R', type: type, face: 'rear', prefix: prefix, pair: front.id };
          front.pair = rear.id;
          ports.push(front, rear);
        } else {
          ports.push(front);
        }
      }
    });
    return ports;
  }

  function findDevice(id) {
    for (var i = 0; i < plan.racks.length; i++) {
      var ds = plan.racks[i].devices;
      for (var j = 0; j < ds.length; j++) {
        if (ds[j].id === id) { return { rack: plan.racks[i], dev: ds[j] }; }
      }
    }
    return null;
  }

  function portById(dev, pid) {
    if (!dev || !dev.ports) { return null; }
    for (var i = 0; i < dev.ports.length; i++) { if (dev.ports[i].id === pid) { return dev.ports[i]; } }
    return null;
  }

  function linkFor(pid) {
    var list = plan.links || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].a.p === pid || (list[i].b && list[i].b.p === pid)) { return list[i]; }
    }
    return null;
  }

  function otherEnd(l, pid) { return l.a.p === pid ? l.b : l.a; }

  function endLabel(end) {
    if (!end) { return 'outside'; }
    var f = findDevice(end.d);
    if (!f) { return 'removed'; }
    var p = portById(f.dev, end.p);
    return f.dev.name + (p ? ' ' + p.name : '');
  }

  /* follow a run out of a port: through the panel's rear face, along the next cable, until it ends
     at a device or leaves the plan */
  function tracePath(end, skipLink) {
    var steps = [], cur = end, guard = 0, skip = skipLink || null, viaPair = false;
    while (cur && guard++ < 12) {
      var f = findDevice(cur.d);
      if (!f) { steps.push('removed'); break; }
      var port = portById(f.dev, cur.p);
      if (!port) { break; }
      steps.push(f.dev.name + ' ' + port.name);
      /* cross a panel's front and rear once. The pair points both ways, so crossing it on the
         return hop would step back and forth until the guard stops the walk. */
      if (port.pair && !viaPair) {
        var mate = portById(f.dev, port.pair);
        if (mate) {
          cur = { d: cur.d, p: mate.id };
          viaPair = true;
          continue;
        }
      }
      viaPair = false;
      var l = linkFor(port.id);
      if (!l || l.id === skip) { break; }
      skip = null;
      var other = otherEnd(l, port.id);
      if (!other) { steps.push(l.ext || 'outside'); break; }
      cur = { d: other.d, p: other.p };
    }
    return steps;
  }

  function traceText(end, skipLink) {
    var steps = tracePath(end, skipLink);
    return steps.length ? steps.join(' \u2192 ') : 'outside';
  }

  function isPowerDevice(d) { return /^(pdu|ups)/.test(d.type); }
  function isPdu(d) { return /^pdu/.test(d.type); }

  /* the feed is part of a PDU's identity, so it lives in the name: 'PDU 1 [A]' */
  function syncPowerName(d) {
    if (!isPdu(d)) { return; }
    var base = String(d.name || '').replace(/\s*\[[AB]\]\s*$/i, '').trim() || 'PDU';
    d.name = base + ' [' + (d.feeds === 'b' ? 'B' : 'A') + ']';
  }
  function mountOf(d) { return d.mount === 'left' || d.mount === 'right' ? d.mount : 'rack'; }
  function inRack(d) { return mountOf(d) === 'rack'; }

  var INLET_TYPES = ['IEC C14', 'IEC C20'];
  var OUTLET_TYPES = ['IEC C13', 'IEC C19', 'UK BS1363', 'Schuko', 'NEMA 5-15', 'NEMA L6-30', 'IEC 60309'];
  function isInlet(p) { return INLET_TYPES.indexOf(p.type) >= 0; }
  function isOutlet(p) { return OUTLET_TYPES.indexOf(p.type) >= 0; }

  /* what one outlet is actually carrying: a dual-corded device splits its draw across its supplies */
  function outletLoad(d, outlet) {
    var l = linkFor(outlet.id);
    if (!l) { return 0; }
    var end = otherEnd(l, outlet.id);
    if (!end) { return 0; }
    var f = findDevice(end.d);
    if (!f) { return 0; }
    var supplied = (f.dev.ports || []).filter(function (p) {
      return isInlet(p) && !!linkFor(p.id);
    }).length;
    return (Number(f.dev.watts) || 0) / Math.max(1, supplied);
  }

  function usedPorts(d) {
    if (!d.ports) { return 0; }
    return d.ports.filter(function (p) { return !!linkFor(p.id); }).length;
  }

  function dropLinksFor(devIds) {
    plan.links = (plan.links || []).filter(function (l) {
      return devIds.indexOf(l.a.d) < 0 && (!l.b || devIds.indexOf(l.b.d) < 0);
    });
  }

  function family(type) {
    if (!type) { return 'other'; }
    if (type.indexOf('RJ45') === 0) { return 'copper'; }
    if (type.indexOf('SFP') === 0 || type.indexOf('QSFP') === 0) { return 'optic'; }
    if (type.indexOf('LC') === 0 || type.indexOf('MPO') === 0) { return 'fibre'; }
    if (type.indexOf('IEC') === 0) { return 'power'; }
    return 'other';
  }

  function cableClash(a, b) {
    if (!a || !b) { return false; }
    var fa = family(a), fb = family(b);
    return fa !== fb && fa !== 'other' && fb !== 'other';
  }

  function defaultCable(type) {
    if (!type) { return ''; }
    if (type.indexOf('RJ45') === 0) { return 'Cat6A'; }
    if (type.indexOf('SFP') === 0 || type.indexOf('QSFP') === 0) { return 'DAC'; }
    if (type.indexOf('LC') === 0) { return 'LC-LC OM4'; }
    if (type.indexOf('MPO') === 0) { return 'MPO-12 OM4'; }
    if (type === 'IEC C13') { return 'C13-C14'; }
    if (type === 'IEC C19') { return 'C19-C20'; }
    if (type === 'IEC C14' || type === 'IEC C20') { return 'C13-C14'; }
    if (type === 'UK BS1363') { return 'UK-C13'; }
    if (type === 'Schuko') { return 'Schuko-C13'; }
    if (type === 'NEMA 5-15') { return '5-15-C13'; }
    if (type === 'NEMA L6-30') { return 'L6-30-C19'; }
    if (type === 'IEC 60309') { return '60309-C19'; }
    return '';
  }

  /* every outlet in the plan, grouped by the PDU it belongs to: this is the picker a PSU uses */
  function outletOptions(d, p) {
    var cur = linkFor(p.id);
    /* an inlet sits at the b end, so the outlet it is fed from is the other end */
    var other = cur ? otherEnd(cur, p.id) : null;
    var curKey = other ? other.d + ':' + other.p : '';
    var html = '<option value="">not assigned</option>';
    plan.racks.forEach(function (r) {
      r.devices.forEach(function (pd) {
        if (pd.id === d.id || !isPowerDevice(pd)) { return; }
        var opts = '';
        (pd.ports || []).forEach(function (op) {
          if (!isOutlet(op)) { return; }
          var key = pd.id + ':' + op.id;
          var l = linkFor(op.id);
          var free = !l || (cur && l.id === cur.id);
          opts += '<option value="' + key + '"' + (key === curKey ? ' selected' : '') +
            (free ? '' : ' disabled') + '>' + esc(pd.name + ' outlet ' + op.name) +
            (op.type === 'IEC C13' ? '' : ' (' + op.type + ')') + (free ? '' : ' (used)') + '</option>';
        });
        if (opts) {
          html += '<optgroup label="' + esc(r.name + ' \u00b7 ' + pd.name +
            (pd.feeds === 'a' ? ' (feed A)' : pd.feeds === 'b' ? ' (feed B)' : '')) + '">' + opts + '</optgroup>';
        }
      });
    });
    return html;
  }

  function powerSummary(d) {
    var outlets = (d.ports || []).filter(isOutlet);
    var total = 0, used = 0, rows = '';
    outlets.forEach(function (o) {
      var l = linkFor(o.id);
      var w = outletLoad(d, o);
      if (l) { used++; }
      total += w;
      var to = l ? (l.b ? endLabel(otherEnd(l, o.id)) : (l.ext || 'outside')) : 'free';
      rows += '<tr><td>' + esc(o.name) +
        (o.type === 'IEC C13' ? '' : ' <em>' + esc(o.type) + '</em>') + '</td><td>' + esc(to) + '</td><td>' +
        (w ? Math.round(w) + ' W' : '') + '</td><td><button type="button" class="rp-out-del" data-p="' +
        o.id + '" title="Remove this outlet">\u00d7</button></td></tr>';
    });
    var r = rack();
    var cap = r.amps * r.volts * (r.phases === 3 ? 3 : 1);
    return '<div class="rp-ports-h">Outlets <span>' + used + ' of ' + outlets.length + ' used, ' +
      Math.round(total) + ' W</span></div>' +
      '<div class="rp-outadd">' +
      '<select id="rp-out-type" aria-label="Outlet type">' +
        OUTLET_TYPES.map(function (t) { return '<option' + (t === 'IEC C13' ? ' selected' : '') + '>' + t + '</option>'; }).join('') +
      '</select>' +
      '<input id="rp-out-qty" type="number" min="1" max="60" value="8" aria-label="How many">' +
      '<button type="button" class="rp-btn" id="rp-out-add">Add</button></div>' +
      '<div class="rp-outadd">' +
      '<select id="rp-out-preset" aria-label="Outlet configuration">' +
        OUTLET_PRESETS.map(function (x, i) { return '<option value="' + i + '">' + x[0] + '</option>'; }).join('') +
      '</select>' +
      '<button type="button" class="rp-btn" id="rp-out-set">Add set</button></div>' +
      (outlets.length
        ? '<table class="rp-outlet-table"><thead><tr><th>Outlet</th><th>Feeds</th><th>Load</th><th></th></tr></thead>' +
          '<tbody>' + rows + '</tbody><tfoot><tr><td>Total</td><td>' + Math.round(total / Math.max(cap, 1) * 100) +
          '% of the ' + Math.round(cap) + ' W feed</td><td>' + Math.round(total) + ' W</td><td></td></tr></tfoot></table>'
        : '<p class="rp-hint">No outlets yet. Add eight C13 outlets, or one at a time.</p>');
  }

  /* the supplies of a server, switch or storage array, with the outlet feeding each */
  function suppliesBlock(d) {
    var inlets = (d.ports || []).filter(isInlet);
    var rows = '';
    inlets.forEach(function (p) {
      rows += '<div class="rp-supply">' +
        '<input class="rp-pname" data-p="' + p.id + '" value="' + esc(p.name) + '" aria-label="Supply name">' +
        '<select class="rp-psrc" data-p="' + p.id + '" aria-label="Fed from">' + outletOptions(d, p) + '</select>' +
        '<button type="button" class="rp-pdrop" data-p="' + p.id + '" title="Remove this supply">\u00d7</button>' +
        '</div>';
    });
    return '<div class="rp-ports-h">Power supplies <span>' + inlets.length + '</span></div>' +
      '<div class="rp-supplies">' + (rows || '<p class="rp-hint">No supplies yet. Add one to record which PDU feeds it.</p>') + '</div>' +
      '<div class="rp-portadd"><button type="button" class="rp-btn" id="i-psu-add">+ PSU</button></div>';
  }

  function portsBlock(d) {
    var rows = '';
    (d.ports || []).forEach(function (p) {
      if (isInlet(p) || isOutlet(p)) { return; }
      var l = linkFor(p.id);
      var to = l ? (l.b ? endLabel(otherEnd(l, p.id)) : (l.ext || 'outside')) : '';
      var middle;
      if (isInlet(p)) {
        middle = '<select class="rp-psrc" data-p="' + p.id + '" aria-label="Fed from">' +
          outletOptions(d, p) + '</select>';
      } else {
        middle = '<button type="button" class="rp-plink" data-p="' + p.id + '" title="' +
          (l ? 'Linked to ' + esc(to) : 'Not linked') + '">' + (l ? esc(to) : 'link') + '</button>';
      }
      rows += '<div class="rp-port' + (l ? ' on' : '') + (isInlet(p) ? ' inlet' : '') + '">' +
        '<input class="rp-pname" data-p="' + p.id + '" value="' + esc(p.name) + '" aria-label="Port name">' +
        '<select class="rp-ptype" data-p="' + p.id + '" aria-label="Port type">' +
          PORT_TYPES.map(function (t) {
            return '<option' + (t === p.type ? ' selected' : '') + '>' + t + '</option>';
          }).join('') + '</select>' +
        middle +
        '<button type="button" class="rp-pdrop" data-p="' + p.id + '" title="Remove port">\u00d7</button>' +
        '</div>';
    });
    var list = isPowerDevice(d) ? [['1 x RJ45', [[1, 'RJ45 1G']]]] : PORT_PRESETS;
    var opts = list.map(function (x, i) { return '<option value="' + i + '">' + x[0] + '</option>'; }).join('');
    var dataCount = (d.ports || []).filter(function (p) { return !isInlet(p) && !isOutlet(p); }).length;
    var linked = (d.ports || []).filter(function (p) {
      return !isInlet(p) && !isOutlet(p) && !!linkFor(p.id);
    }).length;
    return '<div class="rp-ports-h">Ports <span>' + linked + ' of ' + dataCount + ' used</span></div>' +
      '<div class="rp-ports">' + (rows || '<p class="rp-hint">No ports yet. Pick a template below.</p>') + '</div>' +
      '<div class="rp-portadd"><select id="i-port-preset" aria-label="Port template">' + opts + '</select>' +
      '<button type="button" class="rp-btn" id="i-port-add">Add</button></div>' +
      (isPowerDevice(d) ? powerSummary(d) : '');
  }

  function bindPorts(d) {
    Array.prototype.forEach.call(el.inspector.querySelectorAll('.rp-pname'), function (n) {
      n.addEventListener('input', function () {
        var p = portById(d, n.dataset.p); if (!p) { return; }
        p.name = n.value; renderRack(); renderCables(); save();
      });
    });
    Array.prototype.forEach.call(el.inspector.querySelectorAll('.rp-ptype'), function (n) {
      n.addEventListener('change', function () {
        var p = portById(d, n.dataset.p); if (!p) { return; }
        p.type = n.value; renderRack(); save();
      });
    });
    Array.prototype.forEach.call(el.inspector.querySelectorAll('.rp-psrc'), function (sel) {
      sel.addEventListener('change', function () {
        var p = portById(d, sel.dataset.p);
        if (!p) { return; }
        var val = sel.value;
        snapshot();
        plan.links = (plan.links || []).filter(function (l) {
          return l.a.p !== p.id && (!l.b || l.b.p !== p.id);
        });
        if (val) {
          var parts = val.split(':');
          plan.links.push({
            id: uid(), a: { d: parts[0], p: parts[1] }, b: { d: d.id, p: p.id }, ext: '',
            type: defaultCable(p.type), length: 0, label: suggestLabel(d, p)
          });
        }
        renderInspector(); renderRack(); renderMeters(); renderCables(); save();
      });
    });

    Array.prototype.forEach.call(el.inspector.querySelectorAll('.rp-plink'), function (n) {
      n.addEventListener('click', function () {
        var p = portById(d, n.dataset.p); if (!p) { return; }
        openLink(d, p);
      });
    });
    Array.prototype.forEach.call(el.inspector.querySelectorAll('.rp-pdrop'), function (n) {
      n.addEventListener('click', function () {
        var p = portById(d, n.dataset.p); if (!p) { return; }
        snapshot();
        d.ports = d.ports.filter(function (q) { return q.id !== p.id; });
        plan.links = (plan.links || []).filter(function (l) { return l.a.p !== p.id && (!l.b || l.b.p !== p.id); });
        renderInspector(); renderRack(); renderMeters(); renderCables(); save();
      });
    });
    function addOutlets(spec) {
      snapshot();
      d.ports = (d.ports || []).concat(makePorts(spec, d.ports));
      renderInspector(); renderRack(); renderCables(); save();
    }
    var outAdd = document.getElementById('rp-out-add');
    if (outAdd) {
      outAdd.addEventListener('click', function () {
        var type = document.getElementById('rp-out-type').value;
        var qty = Math.max(1, Math.min(60, Number(document.getElementById('rp-out-qty').value) || 1));
        addOutlets([[qty, type]]);
      });
    }
    var outSet = document.getElementById('rp-out-set');
    if (outSet) {
      outSet.addEventListener('click', function () {
        var i = Number(document.getElementById('rp-out-preset').value) || 0;
        addOutlets(OUTLET_PRESETS[i][1]);
      });
    }

    Array.prototype.forEach.call(el.inspector.querySelectorAll('.rp-out-del'), function (n) {
      n.addEventListener('click', function () {
        var p = portById(d, n.dataset.p);
        if (!p) { return; }
        snapshot();
        d.ports = d.ports.filter(function (q) { return q.id !== p.id; });
        plan.links = (plan.links || []).filter(function (l) { return l.a.p !== p.id && (!l.b || l.b.p !== p.id); });
        renderInspector(); renderRack(); renderMeters(); renderCables(); save();
      });
    });

    var psuAdd = document.getElementById('i-psu-add');
    if (psuAdd) {
      psuAdd.addEventListener('click', function () {
        if (!d.ports) { d.ports = []; }
        if (d.ports.length >= 40) { tip('That is a lot of ports for one device'); return; }
        snapshot();
        d.ports = d.ports.concat(makePorts([[1, 'IEC C14']], d.ports));
        renderInspector(); renderRack(); renderCables(); save();
      });
    }
    var add = document.getElementById('i-port-add');
    var sel = document.getElementById('i-port-preset');
    if (add && sel) {
      add.addEventListener('click', function () {
        var list = isPowerDevice(d) ? [['1 x RJ45', [[1, 'RJ45 1G']]]] : PORT_PRESETS;
        var spec = list[Number(sel.value)][1];
        snapshot();
        d.ports = (d.ports || []).concat(makePorts(spec, d.ports));
        renderInspector(); renderRack(); renderMeters(); renderCables(); save();
      });
    }
  }



  /* ------------------------------------------------------------- notes */

  function fmtWhen(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) { return ''; }
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' +
      d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  function notesHTML(list) {
    var rows = (list || []).map(function (n) {
      return '<div class="rp-note"><div class="rp-note-h"><strong>' + esc(n.who || 'Note') + '</strong>' +
        '<span>' + esc(fmtWhen(n.at)) + '</span>' +
        '<button type="button" class="rp-note-x" data-n="' + n.id + '" title="Remove this note">\u00d7</button>' +
        '</div><p>' + esc(n.text) + '</p></div>';
    }).join('');
    return '<div class="rp-notelist">' + (rows || '<p class="rp-hint">No notes yet.</p>') + '</div>' +
      '<div class="rp-noteadd">' +
      '<input class="rp-note-who" placeholder="Name or contact" aria-label="Name or contact">' +
      '<textarea class="rp-note-text" rows="2" placeholder="Note" aria-label="Note"></textarea>' +
      '<button type="button" class="rp-btn rp-note-add">Add note</button></div>';
  }

  function bindNotes(root, list, after) {
    if (!list) { return; }
    Array.prototype.forEach.call(root.querySelectorAll('.rp-note-x'), function (b) {
      b.addEventListener('click', function () {
        snapshot();
        var i = list.map(function (n) { return n.id; }).indexOf(b.dataset.n);
        if (i >= 0) { list.splice(i, 1); }
        after(); save();
      });
    });
    var add = root.querySelector('.rp-note-add');
    if (add) {
      add.addEventListener('click', function () {
        var who = root.querySelector('.rp-note-who').value.trim();
        var text = root.querySelector('.rp-note-text').value.trim();
        if (!text) { tip('A note needs some text'); return; }
        snapshot();
        list.push({ id: uid(), text: text, who: who, at: new Date().toISOString() });
        after(); save();
      });
    }
  }

  function renderRackNotes() {
    var box = document.getElementById('rp-racknotes');
    if (!box) { return; }
    var r = rack();
    r.notes = r.notes || [];
    box.innerHTML = '<h3>Rack notes</h3>' + notesHTML(r.notes);
    bindNotes(box, r.notes, renderRackNotes);
  }

  /* ------------------------------------------------------ custom devices */

  var FACEBY = { servers: 'server', storage: 'storage', network: 'switch', power: 'ups', access: 'shelf' };

  function registerType(key, def) {
    TYPES[key] = { label: def.label, u: def.u, w: def.w, kg: def.kg, cat: def.cat, fed: def.fed };
    FACE[key] = def.face || FACEBY[def.cat] || 'server';
    PTEMPL[key] = def.ports || [];
  }

  function openCustom() {
    document.getElementById('c-name').value = '';
    document.getElementById('c-u').value = '4';
    document.getElementById('c-cat').value = 'servers';
    document.getElementById('c-fed').value = 'ab';
    document.getElementById('c-w').value = '0';
    document.getElementById('c-kg').value = '0';
    document.getElementById('c-ports').value = '';
    document.getElementById('rp-custom').hidden = false;
    document.getElementById('c-name').focus();
  }

  function closeCustom() {
    document.getElementById('rp-custom').hidden = true;
  }

  function createCustom() {
    var name = document.getElementById('c-name').value.trim() || 'Custom device';
    var u = Math.max(1, Math.min(10, Number(document.getElementById('c-u').value) || 1));
    var cat = document.getElementById('c-cat').value;
    var w = Math.max(0, Number(document.getElementById('c-w').value) || 0);
    var kg = Math.max(0, Number(document.getElementById('c-kg').value) || 0);
    var fed = document.getElementById('c-fed').value;
    var portIdx = document.getElementById('c-ports').value;
    var spec = portIdx === '' ? [] : PORT_PRESETS[Number(portIdx)][1];
    var key = 'custom-' + uid();

    snapshot();
    plan.types = plan.types || {};
    plan.types[key] = { label: name, u: u, w: w, kg: kg, cat: cat, fed: fed, ports: spec,
      face: FACEBY[cat] || 'server' };
    registerType(key, plan.types[key]);
    closeCustom();
    renderPalette();

    var spot = nextFreeSlot(u);
    if (spot) {
      placeAt(key, spot, false);
      tip(name + ' added at ' + spot + 'U');
    } else {
      tip(name + ' added to the palette; no ' + u + 'U gap in this rack');
    }
    render(); save();
  }

  /* ------------------------------------------------------ cable linking */

  var linkCtx = null;

  function suggestLabel(d, p) {
    var f = findDevice(d.id);
    var short = (f ? f.rack.name : 'Rack').replace(/^rack\s+/i, '').replace(/\s+/g, '');
    return short + '-U' + d.u + '-' + p.name;
  }

  function openLink(d, p) {
    var l = linkFor(p.id);
    /* editing an existing cable keeps its far end unless another is chosen */
    linkCtx = { d: d.id, p: p.id, target: l && l.b ? { d: l.b.d, p: l.b.p } : null, existing: l };
    document.getElementById('rp-link-from').textContent =
      d.name + ' \u00b7 ' + p.name + ' \u00b7 ' + p.type;
    document.getElementById('rp-link-search').value = '';
    document.getElementById('rp-cable-type').value = l ? (l.type || '') : defaultCable(p.type);
    document.getElementById('rp-cable-len').value = l && l.length ? l.length : '';
    document.getElementById('rp-cable-label').value = l ? (l.label || '') : suggestLabel(d, p);
    document.getElementById('rp-link-unlink').hidden = !l;
    document.getElementById('rp-link-ext').value = l && !l.b ? (l.ext || '') : '';
    document.getElementById('rp-link-title').textContent = l ? 'Edit cable' : 'Link a port';
    document.getElementById('rp-link-ok').textContent = l ? 'Save cable' : 'Link';
    document.getElementById('rp-link-ok').disabled = !l;
    renderLinkList('');
    document.getElementById('rp-link').hidden = false;
    document.getElementById('rp-link-search').focus();
  }

  function closeLink() {
    document.getElementById('rp-link').hidden = true;
    linkCtx = null;
  }

  function renderLinkList(q) {
    var box = document.getElementById('rp-link-list');
    q = (q || '').trim().toLowerCase();
    var html = '';
    plan.racks.forEach(function (r) {
      var rows = '';
      r.devices.forEach(function (d) {
        (d.ports || []).forEach(function (p) {
          if (linkCtx && d.id === linkCtx.d && p.id === linkCtx.p) { return; }
          var hay = (r.name + ' ' + d.name + ' ' + p.name + ' ' + p.type + ' ' + (d.model || '')).toLowerCase();
          if (q && hay.indexOf(q) < 0) { return; }
          var l = linkFor(p.id);
          rows += '<button type="button" class="rp-lrow' + (l ? ' used' : '') + '" data-d="' + d.id +
            '" data-p="' + p.id + '"><span class="rp-lname">' + esc(d.name) + ' <em>' + esc(p.name) + '</em></span>' +
            '<span class="rp-ltype">' + esc(p.type) + '</span>' +
            '<span class="rp-lused">' + (l ? esc(l.b ? endLabel(otherEnd(l, p.id)) : (l.ext || 'outside')) : 'free') +
            '</span></button>';
        });
      });
      if (rows) { html += '<div class="rp-lgroup"><h4>' + esc(r.name) + '</h4>' + rows + '</div>'; }
    });
    box.innerHTML = html || '<p class="rp-hint">No ports match.</p>';
    Array.prototype.forEach.call(box.querySelectorAll('.rp-lrow'), function (b) {
      b.addEventListener('click', function () {
        if (b.classList.contains('used')) { return; }
        Array.prototype.forEach.call(box.querySelectorAll('.rp-lrow'), function (x) { x.classList.remove('sel'); });
        b.classList.add('sel');
        linkCtx.target = { d: b.dataset.d, p: b.dataset.p };
        document.getElementById('rp-link-ext').value = '';
        document.getElementById('rp-link-ok').disabled = false;
      });
    });
  }

  function commitLink() {
    if (!linkCtx) { return; }
    var ext = document.getElementById('rp-link-ext').value.trim();
    var tgt = linkCtx.target;
    if (!tgt && !ext) { return; }
    var taken = tgt ? linkFor(tgt.p) : null;
    /* a cable being edited is already linked to its own far end; only a different cable blocks */
    if (taken && (!linkCtx.existing || taken.id !== linkCtx.existing.id)) {
      tip('That port is already linked');
      return;
    }
    snapshot();
    if (linkCtx.existing) {
      plan.links = plan.links.filter(function (x) { return x.id !== linkCtx.existing.id; });
    }
    plan.links.push({
      id: uid(), a: { d: linkCtx.d, p: linkCtx.p },
      b: tgt ? { d: tgt.d, p: tgt.p } : null,
      ext: tgt ? '' : ext,
      type: document.getElementById('rp-cable-type').value.trim(),
      length: Number(document.getElementById('rp-cable-len').value) || 0,
      label: document.getElementById('rp-cable-label').value.trim()
    });
    closeLink();
    renderInspector(); renderRack(); renderMeters(); renderCables(); save();
  }


  /* ---------------------------------------------------------- csv import */

  function parseCsv(text) {
    var rows = [], row = [], field = '', quoted = false;
    text = text.replace(/^\ufeff/, '');
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') { quoted = false; }
        else { field += c; }
      } else if (c === '"') { quoted = true; }
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (c !== '\r') { field += c; }
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) {
      return r.some(function (x) { return String(x).trim() !== ''; });
    });
  }

  function importDevicesCsv(text) {
    var rows = parseCsv(text);
    if (rows.length < 2) { tip('That file has no device rows'); return; }
    var head = rows[0].map(function (h) { return String(h).trim().toLowerCase(); });
    function col(name, fallback) {
      var i = head.indexOf(name);
      return i >= 0 ? i : fallback;
    }
    var cRack = col('rack', 0), cUnit = col('unit', 1), cHeight = col('height u', col('height', 2));
    var cName = col('name', 3), cType = col('type', -1), cFn = col('function', 4);
    var cMake = col('make', 5), cModel = col('model', 6), cSerial = col('serial', 7);
    var cWatts = col('power w', col('power', 8)), cFeeds = col('feeds', 9);
    var cKg = col('weight kg', col('weight', 10));

    snapshot();
    var imported = 0, skipped = 0;
    rows.slice(1).forEach(function (r) {
      var rackName = String(r[cRack] || '').trim();
      var target = plan.racks.filter(function (x) { return x.name === rackName; })[0];
      if (!target) {
        if (!rackName) { target = rack(); }
        else {
          target = newRack(rackName);
          target.u = rack().u;
          target.amps = rack().amps;
          target.phases = rack().phases || 1;
          plan.racks.push(target);
        }
      }
      var u = Number(r[cUnit]) || 0;
      var size = Math.max(1, Math.min(10, Number(r[cHeight]) || 1));
      if (!u || !canPlace(target, u, size, null)) { skipped++; return; }
      var typeKey = cType >= 0 ? String(r[cType] || '').trim() : '';
      if (!TYPES[typeKey]) {
        typeKey = size === 2 ? 'server-2u' : (size === 4 ? 'server-4u' : 'server-1u');
      }
      var d = makeDevice(typeKey, u);
      d.size = size;
      d.name = String(r[cName] || '').trim() || d.name;
      d.fn = String(r[cFn] || '').trim();
      d.make = String(r[cMake] || '').trim();
      d.model = String(r[cModel] || '').trim();
      d.serial = String(r[cSerial] || '').trim();
      d.watts = Number(r[cWatts]) || 0;
      d.kg = Number(r[cKg]) || 0;
      var fed = String(r[cFeeds] || '').trim().toLowerCase();
      if (['a', 'b', 'ab', 'none'].indexOf(fed) >= 0) { d.feeds = fed; }
      target.devices.push(d);
      imported++;
    });
    ui.selected = null;
    renderPalette(); render(); save();
    tip(imported + ' device' + (imported === 1 ? '' : 's') + ' imported' +
      (skipped ? ', ' + skipped + ' skipped where the space was taken' : ''));
  }

  /* ---------------------------------------------------------- cable list */

  function renderCables() {
    var box = document.getElementById('rp-cables');
    if (!box) { return; }
    var r = rack();
    var ids = r.devices.map(function (d) { return d.id; });
    var rows = (plan.links || []).filter(function (l) {
      return ids.indexOf(l.a.d) >= 0 || (l.b && ids.indexOf(l.b.d) >= 0);
    });
    var unlinked = 0;
    r.devices.forEach(function (d) { unlinked += (d.ports || []).filter(function (p) { return !linkFor(p.id); }).length; });

    if (!rows.length) {
      box.innerHTML = '<h3>Cables</h3><p class="rp-hint">No cables yet. Open a device and press the port ' +
        'you want to patch.</p>';
      return;
    }
    var html = '<h3>Cables <span>' + rows.length + '</span></h3><table class="rp-cabletable"><thead><tr>' +
      '<th>Label</th><th>From</th><th>To</th><th>Cable</th><th>m</th><th></th></tr></thead><tbody>';
    var clashes = 0;
    rows.forEach(function (l) {
      var ra = rackNameOf(l.a.d), rb = l.b ? rackNameOf(l.b.d) : '';
      var cross = l.b && ra !== rb;
      var from = (cross ? '<em>' + esc(ra) + '</em> ' : '') + esc(endLabel(l.a));
      var to = l.b ? ((cross ? '<em>' + esc(rb) + '</em> ' : '') + esc(traceText(l.b, l.id))) : esc(l.ext || 'outside');
      var pa = portOfEnd(l.a), pb = l.b ? portOfEnd(l.b) : null;
      var clash = cableClash(pa && pa.type, pb && pb.type);
      if (clash) { clashes++; }
      html += '<tr class="rp-cable-row' + (clash ? ' clash' : '') + '" data-l="' + l.id +
        '" title="Edit this cable"><td>' + esc(l.label || '') + '</td><td>' + from +
        '</td><td>' + to + '</td><td>' + esc(l.type || '') + (clash ? ' \u26a0' : '') + '</td><td>' +
        (l.length ? l.length : '') + '</td><td class="rp-cable-edit">Edit</td></tr>';
    });
    html += '</tbody></table>';
    if (clashes) {
      html += '<p class="rp-hint">' + clashes + ' link' + (clashes === 1 ? '' : 's') +
        ' join different port types, which usually means a break-out or a mistake.</p>';
    }
    if (unlinked) {
      html += '<p class="rp-hint">' + unlinked + ' port' + (unlinked === 1 ? '' : 's') + ' not patched in this rack.</p>';
    }
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('.rp-cable-row'), function (tr) {
      tr.addEventListener('click', function () {
        var l = (plan.links || []).filter(function (x) { return x.id === tr.dataset.l; })[0];
        if (!l) { return; }
        var f = findDevice(l.a.d);
        var p = f ? portById(f.dev, l.a.p) : null;
        if (p) { openLink(f.dev, p); }
      });
    });
  }

  function portOfEnd(end) {
    var f = findDevice(end.d);
    return f ? portById(f.dev, end.p) : null;
  }

  function rackNameOf(devId) {
    var f = findDevice(devId);
    return f ? f.rack.name : '?';
  }

  /* --------------------------------------------------------------- asking */

  var modal = { open: false, onOk: null };

  function ask(opts) {
    var box = document.getElementById('rp-modal');
    if (!box) {                                   /* no markup: fall back to the browser's own guard */
      if (window.confirm(opts.title + '\n\n' + opts.body)) { opts.onOk(); }
      return;
    }
    document.getElementById('rp-modal-title').textContent = opts.title;
    document.getElementById('rp-modal-body').textContent = opts.body;
    var ok = document.getElementById('rp-modal-ok');
    ok.textContent = opts.label || 'Confirm';
    ok.className = 'rp-btn ' + (opts.danger ? 'rp-btn-danger' : 'rp-btn-primary');
    modal.onOk = opts.onOk;
    modal.open = true;
    box.hidden = false;
    document.getElementById('rp-modal-cancel').focus();
  }

  function closeAsk() {
    var box = document.getElementById('rp-modal');
    if (box) { box.hidden = true; }
    modal.open = false;
    modal.onOk = null;
  }

  /* ------------------------------------------------------------- wiring */

  function init() {
    undoStack = []; redoStack = [];
    ui = { selected: null };
    plan = newPlan();
    load();
    if (!plan.racks.some(function (r) { return r.id === plan.active; })) { plan.active = plan.racks[0].id; }
    renderPalette();
    bindRackDrag();
    render();

    document.getElementById('rp-export').addEventListener('click', exportJson);
    document.getElementById('rp-csv').addEventListener('click', exportCsv);
    document.getElementById('rp-print').addEventListener('click', printSheet);
    document.getElementById('rp-example').addEventListener('click', function () {
      var devices = plan.racks.reduce(function (n, r) { return n + r.devices.length; }, 0);
      if (!devices) { example(); return; }
      ask({
        title: 'Load the example?',
        body: 'This replaces the current plan, ' + devices + ' item' + (devices === 1 ? '' : 's') +
          ' across ' + plan.racks.length + ' rack' + (plan.racks.length === 1 ? '' : 's') + ', with a 42U example build.',
        label: 'Load example',
        onOk: example
      });
    });
    document.getElementById('rp-import-btn').addEventListener('click', function () {
      document.getElementById('rp-import').click();
    });
    document.getElementById('rp-import').addEventListener('change', function (ev) {
      if (ev.target.files && ev.target.files[0]) { importJson(ev.target.files[0]); }
      ev.target.value = '';
    });
    document.getElementById('rp-import-csv-btn').addEventListener('click', function () {
      document.getElementById('rp-import-csv').click();
    });
    document.getElementById('rp-import-csv').addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (f) {
        var rd = new FileReader();
        rd.onload = function () { importDevicesCsv(String(rd.result)); };
        rd.readAsText(f);
      }
      ev.target.value = '';
    });
    document.getElementById('rp-new').addEventListener('click', function () {
      var racks = plan.racks.length;
      var devices = plan.racks.reduce(function (n, r) { return n + r.devices.length; }, 0);
      ask({
        title: 'Reset the plan?',
        body: 'This clears ' + racks + ' rack' + (racks === 1 ? '' : 's') + ' and ' + devices + ' item' +
          (devices === 1 ? '' : 's') + ' from this browser and starts a blank 42U rack. Export the plan ' +
          'first if you want to keep it: a reset cannot be undone with the Undo button.',
        label: 'Reset everything',
        danger: true,
        onOk: function () {
          plan = newPlan();
          ui.selected = null;
          undoStack = []; redoStack = [];
          render(); save();
          tip('Plan reset');
        }
      });
    });
    document.getElementById('rp-undo').addEventListener('click', function () {
      if (!undoStack.length) { return; }
      redoStack.push(JSON.stringify(plan));
      plan = JSON.parse(undoStack.pop());
      ui.selected = null; render(); save();
    });
    document.getElementById('rp-redo').addEventListener('click', function () {
      if (!redoStack.length) { return; }
      undoStack.push(JSON.stringify(plan));
      plan = JSON.parse(redoStack.pop());
      ui.selected = null; render(); save();
    });
    var ps = document.getElementById('c-ports');
    if (ps) {
      PORT_PRESETS.forEach(function (x, i) {
        var o = document.createElement('option');
        o.value = String(i);
        o.textContent = x[0];
        ps.appendChild(o);
      });
    }
    document.getElementById('rp-custom-ok').addEventListener('click', createCustom);
    document.getElementById('rp-custom-cancel').addEventListener('click', closeCustom);
    document.getElementById('rp-custom').addEventListener('click', function (ev) {
      if (ev.target === this) { closeCustom(); }
    });

    document.getElementById('rp-link-search').addEventListener('input', function () {
      renderLinkList(this.value);
    });
    document.getElementById('rp-link-cancel').addEventListener('click', closeLink);
    document.getElementById('rp-link-ok').addEventListener('click', commitLink);
    document.getElementById('rp-link-unlink').addEventListener('click', function () {
      if (!linkCtx || !linkCtx.existing) { return; }
      snapshot();
      plan.links = plan.links.filter(function (x) { return x.id !== linkCtx.existing.id; });
      closeLink();
      renderInspector(); renderRack(); renderMeters(); renderCables(); save();
      tip('Cable removed');
    });
    document.getElementById('rp-link').addEventListener('click', function (ev) {
      if (ev.target === this) { closeLink(); }
    });
    document.getElementById('rp-link-ext').addEventListener('input', function () {
      var ok = document.getElementById('rp-link-ok');
      if (this.value.trim()) {
        if (linkCtx) { linkCtx.target = null; }
        Array.prototype.forEach.call(document.querySelectorAll('.rp-lrow.sel'), function (x) {
          x.classList.remove('sel');
        });
        ok.disabled = false;
      } else {
        ok.disabled = !(linkCtx && linkCtx.target);
      }
    });
    document.getElementById('rp-csv-cables').addEventListener('click', exportCablesCsv);

    document.getElementById('rp-modal-cancel').addEventListener('click', closeAsk);
    document.getElementById('rp-modal-ok').addEventListener('click', function () {
      var fn = modal.onOk;
      closeAsk();
      if (fn) { fn(); }
    });
    document.getElementById('rp-modal').addEventListener('click', function (ev) {
      if (ev.target === this) { closeAsk(); }
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        var cu = document.getElementById('rp-custom');
        if (cu && !cu.hidden) { closeCustom(); return; }
        var lk = document.getElementById('rp-link');
        if (lk && !lk.hidden) { closeLink(); return; }
        if (modal.open) { closeAsk(); return; }
      }
      if (!(ev.ctrlKey || ev.metaKey)) { return; }
      if (ev.key === 'z' && !ev.shiftKey) { ev.preventDefault(); document.getElementById('rp-undo').click(); }
      if ((ev.key === 'z' && ev.shiftKey) || ev.key === 'y') { ev.preventDefault(); document.getElementById('rp-redo').click(); }
    });

    document.getElementById('rp-dup-rack').addEventListener('click', duplicateRack);
    var find = document.getElementById('rp-find');
    if (find) {
      find.addEventListener('input', applyFind);
      find.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape') { find.value = ''; applyFind(); find.blur(); }
      });
    }

    el.rackName.addEventListener('input', function () { rack().name = el.rackName.value || 'Rack'; renderTabs(); save(); });
    el.rackU.addEventListener('change', function () {
      var u = Number(el.rackU.value);
      var tooBig = rack().devices.some(function (d) { return d.u + d.size - 1 > u; });
      if (tooBig) { tip('Some devices sit above unit ' + u + '; move them first.'); el.rackU.value = String(rack().u); return; }
      snapshot(); rack().u = u; render(); save();
    });
    el.rackAmps.addEventListener('change', function () {
      var parts = el.rackAmps.value.split(':');
      snapshot();
      rack().amps = Number(parts[0]) || 16;
      rack().phases = Number(parts[1]) === 3 ? 3 : 1;
      render(); save();
    });
  }

  init();
})();
