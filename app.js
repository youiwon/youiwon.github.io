/* ============================================================
   인테리어 자동 견적 · 자재 비교 — 계산 엔진 + 화면
   - 외부 라이브러리 없음 (서버 없이 file:// 에서도 동작)
   - 서버(/api)가 있으면 견적 저장·불러오기 자동 활성화
   ============================================================ */
(function () {
  "use strict";

  /* ---------- 진단용 오류 수집 (콘솔 오류를 화면에서 확인) ---------- */
  window.__errors = [];
  window.addEventListener("error", function (e) {
    window.__errors.push(String(e.message || e.error || "error"));
  });
  window.addEventListener("unhandledrejection", function (e) {
    window.__errors.push("promise: " + String(e.reason && e.reason.message || e.reason));
  });

  var DATA = window.INTERIOR_DATA;
  if (!DATA) {
    document.body.insertAdjacentHTML("afterbegin",
      '<div style="padding:20px;background:#fde8e8;color:#8a1c1c">데이터(data.js)를 읽지 못했습니다. index.html과 data.js를 같은 폴더에 두세요.</div>');
    return;
  }

  var PYEONG = DATA.meta.pyeong;
  var RATES = DATA.rates;
  var F5 = DATA.maint5yFactor;

  /* ============================================================
     1. 계산 엔진 (엑셀·파이썬 앱과 동일 규칙)
     ============================================================ */
  function r1000(x) { return Math.floor(x / 1000 + 0.5) * 1000; }
  function r1(x) { return Math.floor(x * 10 + 0.5) / 10; }
  function r2(x) { return Math.floor(x * 100 + 0.5) / 100; }
  function find(list, key, v) {
    for (var i = 0; i < list.length; i++) if (list[i][key] === v) return list[i];
    return null;
  }
  function gradeOf(id) { return find(DATA.grades, "id", id) || DATA.grades[1]; }
  function designOf(id) { return find(DATA.designs, "id", id) || DATA.designs[0]; }
  function spaceOf(id) { return find(DATA.spaceTypes, "id", id) || DATA.spaceTypes[0]; }
  function materialOf(group, name) {
    var items = DATA.materials[group].items;
    return find(items, "name", name) || items[0];
  }

  function areaM2Of(inp) {
    var a = inp.area || {};
    if (a.m2 != null) return r2(Number(a.m2) || 0);
    var v = Number(a.value) || 0;
    return a.unit === "pyeong" ? r2(v * PYEONG) : r2(v);
  }

  function estimate(inp) {
    var areaM2 = areaM2Of(inp);
    var unit = inp.area.unit;
    var areaIn = Number(inp.area.m2 != null ? (unit === "pyeong" ? areaM2 / PYEONG : areaM2) : inp.area.value) || 0;
    var areaPy = areaM2 > 0 ? r2(areaM2 / PYEONG) : 0;
    var g = gradeOf(inp.grade), d = designOf(inp.design), sp = spaceOf(inp.space);

    var rows = [], subtotal = 0;
    DATA.processes.forEach(function (p) {
      var sel = inp.processes[p.id] !== false;
      var matF = 1, matName = null;
      if (p.group) {
        matName = inp.materials[p.group] || DATA.materials[p.group].items[0].name;
        matF = materialOf(p.group, matName).priceFactor;
      }
      var qty = r1(areaM2 * p.qty);
      var gf = p.grade[g.id];
      var amount = sel ? r1000(qty * p.base * gf * matF * sp.factor) : 0;
      subtotal += amount;
      rows.push({
        id: p.id, name: p.name, unit: p.unit, selected: sel, qty: qty, base: p.base,
        gradeFactor: gf, materialName: matName, materialFactor: matF, spaceFactor: sp.factor,
        amount: amount, note: p.note, maint: p.maint, group: p.group, qtyFactor: p.qty
      });
    });

    var designAdjusted = r1000(subtotal * d.priceFactor);
    var addonRows = [], addonTotal = 0;
    DATA.addons.forEach(function (a) {
      var q = Number(inp.addons[a.id]) || 0;
      var gf = a.grade[g.id];
      var amount = q ? r1000(q * a.price * gf * sp.factor) : 0;
      addonTotal += amount;
      addonRows.push({ id: a.id, name: a.name, unit: a.unit, qty: q, price: a.price, gradeFactor: gf, amount: amount, note: a.note });
    });

    var workTotal = designAdjusted + addonTotal;
    var overhead = r1000(workTotal * RATES.overhead);
    var reserve = r1000((workTotal + overhead) * RATES.reserve);
    var supply = workTotal + overhead + reserve;
    var vat = r1000(supply * RATES.vat);
    var total = supply + vat;

    var floorM = materialOf("floor", inp.materials.floor);
    var wallM = materialOf("wall", inp.materials.wall);
    var score = Math.round((0.40 * d.maintScore + 0.25 * g.maintScore + 0.20 * floorM.maintScore + 0.15 * wallM.maintScore) * 10) / 10;
    var label = score <= 1.8 ? "매우 쉬움" : score <= 2.6 ? "쉬움" : score <= 3.4 ? "보통" : score <= 4.2 ? "관리 필요" : "전문 관리 권장";
    var annualRate = d.annualPerM2 * g.maintCostFactor * (floorM.annualFactor + wallM.annualFactor) / 2;
    var annual = Math.floor(annualRate * areaM2 + 0.5);
    var five = Math.floor(annual * F5 + 0.5);

    return {
      areaM2: areaM2, areaPyeong: areaPy, inputUnit: unit, inputValue: areaIn,
      space: { id: sp.id, name: sp.name, factor: sp.factor },
      design: { id: d.id, name: d.name, factor: d.priceFactor, priceFactor: d.priceFactor,
                budget: d.budget, maintScore: d.maintScore },
      grade: { id: g.id, name: g.name, maintScore: g.maintScore },
      rows: rows, subtotal: subtotal, designAdjusted: designAdjusted,
      addonRows: addonRows, addonTotal: addonTotal,
      workTotal: workTotal, overhead: overhead, reserve: reserve,
      supply: supply, vat: vat, total: total,
      perPyeong: areaPy ? Math.round(total / areaPy) : 0,
      perM2: areaM2 ? Math.round(total / areaM2) : 0,
      perPyeongExVat: areaPy ? Math.round(supply / areaPy) : 0,
      maint: {
        designScore: d.maintScore, gradeScore: g.maintScore, floorScore: floorM.maintScore,
        wallScore: wallM.maintScore, score: score, label: label, annualRate: Math.round(annualRate),
        annual: annual, fiveYear: five, floor: floorM.name, wall: wallM.name
      },
      selectedProcessCount: rows.filter(function (x) { return x.selected; }).length
    };
  }

  /* ============================================================
     2. 상태
     ============================================================ */
  var STORE = "interior-estimate-v1";
  var def = JSON.parse(JSON.stringify(DATA.defaults));
  def.area = { unit: "m2", m2: 84.9 };
  var S;

  function loadState() {
    try {
      var raw = localStorage.getItem(STORE);
      if (!raw) return JSON.parse(JSON.stringify(def));
      var v = JSON.parse(raw);
      var base = JSON.parse(JSON.stringify(def));
      if (v.area) {
        base.area.unit = v.area.unit || "m2";
        base.area.m2 = v.area.m2 != null ? Number(v.area.m2)
          : (v.area.unit === "pyeong" ? r2((Number(v.area.value) || 0) * PYEONG) : r2(Number(v.area.value) || 0));
      }
      ["space", "design", "grade"].forEach(function (k) { if (v[k]) base[k] = v[k]; });
      base.processes = Object.assign(base.processes, v.processes || {});
      base.materials = Object.assign(base.materials, v.materials || {});
      base.addons = Object.assign(base.addons, v.addons || {});
      base.quote = v.quote || { customer: "", site: "", company: "", period: "" };
      return base;
    } catch (e) { return JSON.parse(JSON.stringify(def)); }
  }
  function saveState() {
    try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) {}
  }

  S = loadState();
  S.quote = S.quote || { customer: "", site: "", company: "", period: "" };

  /* ============================================================
     3. 포맷 · 유틸
     ============================================================ */
  var nf = new Intl.NumberFormat("ko-KR");
  function won(n) { return nf.format(Math.round(n)) + "원"; }
  function wonShort(n) {
    n = Math.round(n);
    if (n >= 100000000) return (n / 100000000).toFixed(2).replace(/\.?0+$/, "") + "억원";
    if (n >= 10000) return nf.format(Math.round(n / 10000)) + "만원";
    return won(n);
  }
  function num(n, d) { return nf.format(Number(Number(n).toFixed(d == null ? 1 : d))); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  var toastTimer;
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("on"); }, 2200);
  }

  /* ============================================================
     4. 화면 렌더 (구조)
     ============================================================ */
  var R = null;           // 최근 계산 결과
  var API = false;
  var matFilter = "floor";

  function renderUnit() {
    Array.prototype.forEach.call($("unitSeg").children, function (b) {
      b.classList.toggle("on", b.dataset.unit === S.area.unit);
    });
    var isM = S.area.unit === "m2";
    $("areaUnitLabel").textContent = "전용면적";
    var rg = $("areaRange");
    rg.min = isM ? 10 : 3;
    rg.max = isM ? 400 : 121;
    rg.step = 0.1;
    $("areaRangeMin").textContent = (isM ? 10 : 3) + (isM ? "㎡" : "평");
    $("areaRangeMax").textContent = (isM ? 400 : 120) + (isM ? "㎡" : "평");
    var shown = isM ? S.area.m2 : S.area.m2 / PYEONG;
    $("areaNum").value = Number(shown.toFixed(1));
    rg.value = Math.min(rg.max, Math.max(rg.min, shown));
    $("areaNum").min = rg.min;
    $("areaNum").max = rg.max;

    var presets = isM
      ? [[23.1, "원룸 23"], [49.9, "59㎡형"], [84.9, "84㎡형"], [101.0, "101㎡형"], [132.2, "132㎡형"]]
      : [[7, "원룸 7"], [15.1, "59㎡ 15"], [25.7, "84㎡ 26"], [30.6, "101㎡ 31"], [40, "132㎡ 40"]];
    var cur = isM ? S.area.m2 : S.area.m2 / PYEONG;
    $("presets").innerHTML = presets.map(function (p) {
      var on = Math.abs(p[0] - cur) < 0.05 ? " on" : "";
      return '<button class="chip' + on + '" data-preset="' + p[0] + '">' + p[1] + "</button>";
    }).join("");
  }

  function renderSpace() {
    $("spaceGrid").innerHTML = DATA.spaceTypes.map(function (s) {
      return '<button class="space' + (s.id === S.space ? " on" : "") + '" data-space="' + s.id + '" title="' + esc(s.note) + '">' +
        "<b>" + esc(s.name) + "</b><span>×" + s.factor.toFixed(2) + "</span></button>";
    }).join("");
  }

  var SWATCH = {
    modern: "linear-gradient(135deg,#f4f2ee 0%,#d9d6cf 55%,#8d8a84 100%)",
    natural: "linear-gradient(135deg,#f0e6d6 0%,#cfb08a 55%,#8a6a45 100%)",
    classic: "linear-gradient(135deg,#f7f3ea 0%,#e3d3b8 50%,#9a7b4f 100%)",
    industrial: "linear-gradient(135deg,#e7e4e0 0%,#a8a29b 45%,#3b3a38 100%)",
    hotel: "linear-gradient(135deg,#efeae2 0%,#c9b79c 45%,#5c4f3f 100%)"
  };
  function dots(score) {
    var h = "";
    for (var i = 1; i <= 5; i++) h += '<span class="dot' + (i <= Math.round(score) ? " f" : "") + '"></span>';
    return h;
  }

  function renderDesigns() {
    $("designGrid").innerHTML = DATA.designs.map(function (d) {
      return '<button class="design' + (d.id === S.design ? " on" : "") + '" data-design="' + d.id + '">' +
        '<span class="sw" style="background:' + SWATCH[d.id] + '"></span>' +
        "<b>" + esc(d.name) + "</b>" +
        '<span class="kw">' + esc(d.keywords) + "</span>" +
        '<span class="bg">' + esc(d.budget) + "</span>" +
        '<span class="dots" title="관리 난이도 ' + d.maintScore + '/5">' + dots(d.maintScore) + "</span></button>";
    }).join("");
    var d = designOf(S.design);
    $("designNote").innerHTML = "<b>" + esc(d.name) + "</b> — " + esc(d.materials) +
      " · 조명: " + esc(d.lighting) + " · 관리 난이도 " + d.maintScore + "/5" +
      '<span style="color:#a9a29a"> (예산대는 표준 등급·아파트·VAT 포함 기준)</span>';
  }

  function renderGrade() {
    $("gradeSeg").innerHTML = DATA.grades.map(function (g) {
      return '<button data-grade="' + g.id + '" class="' + (g.id === S.grade ? "on" : "") + '">' + esc(g.name) + "</button>";
    }).join("");
    $("gradeNote").textContent = gradeOf(S.grade).desc;
  }

  function renderProcesses() {
    var body = $("processBody");
    body.innerHTML = DATA.processes.map(function (p) {
      var on = S.processes[p.id] !== false;
      var gf = p.grade[gradeOf(S.grade).id];
      var matF = 1, sel = "";
      if (p.group) {
        matF = materialOf(p.group, S.materials[p.group]).priceFactor;
        sel = '<select data-mat="' + p.group + '" aria-label="' + esc(DATA.materials[p.group].name) + '">' +
          DATA.materials[p.group].items.map(function (it) {
            return '<option value="' + esc(it.name) + '"' + (it.name === S.materials[p.group] ? " selected" : "") + ">" + esc(it.name) + "</option>";
          }).join("") + "</select>" +
          '<button class="plink" data-goto="' + p.group + '">장단점 비교</button>';
      }
      return '<tr class="' + (on ? "" : "off") + '" data-proc="' + p.id + '">' +
        '<td><button class="sw-toggle ' + (on ? "on" : "") + '" data-toggle="' + p.id + '" aria-label="' + esc(p.name) + ' 포함/제외" aria-pressed="' + on + '"></button></td>' +
        '<td><span class="pname">' + esc(p.name) + "</span>" + sel + "</td>" +
        '<td class="tnum qty">' + num(p.qty * areaM2Of(S), 1) + "㎡</td>" +
        '<td class="tnum" data-u="' + p.id + '">—</td>' +
        '<td class="tnum" data-a="' + p.id + '">—</td></tr>';
    }).join("");
  }

  function renderAddons() {
    $("addonGrid").innerHTML = DATA.addons.map(function (a) {
      var q = Number(S.addons[a.id]) || 0;
      return '<div class="addon" data-addon="' + a.id + '">' +
        '<div><div class="an">' + esc(a.name) + '</div><div class="ap">' + wonShort(a.price) + " / " + esc(a.unit) + "</div></div>" +
        '<div class="stepper"><button data-add="' + a.id + '" data-d="-1" aria-label="줄이기">−</button>' +
        '<span class="v" data-v="' + a.id + '">' + q + "</span>" +
        '<button data-add="' + a.id + '" data-d="1" aria-label="늘리기">+</button></div></div>';
    }).join("");
  }

  /* ---------- 결과 렌더 ---------- */
  function update() {
    R = estimate(S);
    window.__result = R;
    saveState();

    $("sumTotal").textContent = won(R.total);
    var mb = $("mobarTotal");
    if (mb) mb.textContent = won(R.total);
    $("sumAreaLine").textContent = "전용 " + num(R.areaM2, 1) + "㎡ · " + num(R.areaPyeong, 1) + "평 · " +
      R.space.name + " · " + R.design.name + " · " + R.grade.name;
    $("sumPyeong").textContent = wonShort(R.perPyeong);
    $("sumM2").textContent = wonShort(R.perM2);
    $("sumExVat").textContent = wonShort(R.supply);

    var bd = [
      ["공정 소계 (자재·시공)", R.subtotal],
      ["디자인 컨셉 보정 (" + R.design.name + " ×" + R.design.factor.toFixed(2) + ")", R.designAdjusted - R.subtotal],
      ["추가 공사", R.addonTotal],
      ["직접공사비", R.workTotal],
      ["공과잡비·관리비 (" + Math.round(RATES.overhead * 100) + "%)", R.overhead],
      ["예비비 (" + Math.round(RATES.reserve * 100) + "%)", R.reserve],
      ["공급가액", R.supply],
      ["부가세 (" + Math.round(RATES.vat * 100) + "%)", R.vat],
      ["총 견적 (VAT 포함)", R.total]
    ];
    $("breakdown").innerHTML = bd.map(function (row, i) {
      var isTotal = i === bd.length - 1;
      var cls = "brow" + (isTotal ? " total grand" : (row[0] === "공급가액" || row[0] === "직접공사비" ? " total" : ""));
      var v = row[1];
      var txt = row[0].indexOf("보정") >= 0 && v !== 0
        ? (v > 0 ? "+" : "−") + won(Math.abs(v))
        : won(v);
      return '<div class="' + cls + '"><span>' + esc(row[0]) + "</span><b>" + txt + "</b></div>";
    }).join("");
    $("breakdownNote").textContent = "선택 공정 " + R.selectedProcessCount + "개";

    // 공정별 비중
    var max = Math.max.apply(null, R.rows.map(function (x) { return x.amount; }).concat([1]));
    $("chart").innerHTML = R.rows.filter(function (x) { return x.amount > 0; }).map(function (x) {
      var pct = max ? Math.max(2, x.amount / max * 100) : 0;
      return '<div class="cbar"><span class="cl" title="' + esc(x.name) + '">' + esc(x.name) + '</span>' +
        '<span class="ct"><span class="cf" style="width:' + pct.toFixed(1) + '%"></span></span>' +
        '<span class="cv">' + (R.subtotal ? (x.amount / R.subtotal * 100).toFixed(0) : 0) + "%</span></div>";
    }).join("") || '<div class="empty">선택된 공정이 없습니다</div>';

    // 유지보수
    $("maintLabel").textContent = R.maint.label;
    $("maintScore").textContent = R.maint.score.toFixed(1);
    $("maintMark").style.left = Math.min(100, R.maint.score / 5 * 100) + "%";
    $("maintAnnual").textContent = won(R.maint.annual);
    $("maint5y").textContent = won(R.maint.fiveYear);
    $("maintMats").textContent = R.maint.floor + " · " + R.maint.wall;

    // 공정 표 금액·단가 (수량은 선택/해제·면적 변화 시 갱신)
    R.rows.forEach(function (x) {
      var u = document.querySelector('[data-u="' + x.id + '"]');
      var a = document.querySelector('[data-a="' + x.id + '"]');
      if (u) u.textContent = won(Math.round(x.base * x.gradeFactor * x.materialFactor));
      if (a) a.textContent = x.selected ? won(x.amount) : "—";
      var q = document.querySelector('tr[data-proc="' + x.id + '"] .qty');
      if (q) q.textContent = num(x.qty, 1) + "㎡";
      var tr = document.querySelector('tr[data-proc="' + x.id + '"]');
      if (tr) tr.classList.toggle("off", !x.selected);
      var tg = document.querySelector('[data-toggle="' + x.id + '"]');
      if (tg) { tg.classList.toggle("on", x.selected); tg.setAttribute("aria-pressed", x.selected); }
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-v]"), function (n) {
      n.textContent = Number(S.addons[n.dataset.v]) || 0;
    });

    renderQuote();
    renderMaterialSelection();
  }

  /* ============================================================
     5. 자재 · 시공 비교
     ============================================================ */
  var GROUPS = [
    { id: "floor", name: "바닥재" }, { id: "wall", name: "벽마감" },
    { id: "kitchenTop", name: "주방 상판" }, { id: "window", name: "창호" },
    { id: "method", name: "시공방식" }
  ];

  function renderMatFilters() {
    $("matFilters").innerHTML = GROUPS.map(function (g) {
      return '<button class="chip' + (matFilter === g.id ? " on" : "") + '" data-filter="' + g.id + '">' + g.name + "</button>";
    }).join("");
  }

  function matCard(it, group) {
    var on = S.materials[group] === it.name;
    var lvl = it.maintScore <= 1.8 ? "매우 쉬움" : it.maintScore <= 2.6 ? "쉬움" : it.maintScore <= 3.4 ? "보통" : it.maintScore <= 4.2 ? "관리 필요" : "전문 관리";
    return '<div class="mcard' + (on ? " on" : "") + '">' +
      '<div class="mh"><b>' + esc(it.name) + "</b><span class=\"tag\">" + esc(it.grade) + "</span></div>" +
      '<div class="mstats">' +
      "<div><span>단가</span><b>" + esc(it.priceText) + "</b></div>" +
      "<div><span>내구</span><b>" + esc(it.life) + "</b></div>" +
      "<div><span>관리 난이도</span><b>" + it.maintScore.toFixed(1) + " · " + lvl + "</b></div>" +
      "<div><span>연간 관리</span><b>×" + it.annualFactor.toFixed(2) + "</b></div>" +
      "</div>" +
      '<div class="pl"><span class="t">장점</span><ul>' + it.pros.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul>" +
      '<span class="c">단점</span><ul>' + it.cons.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul></div>" +
      '<div class="mfoot"><div class="best"><b>추천:</b> ' + esc(it.bestFor) + "</div>" +
      '<button class="btn sm ' + (on ? "line" : "primary") + '" data-pick="' + group + '" data-name="' + esc(it.name) + '" style="margin-left:auto">' +
      (on ? "적용됨" : "이 자재로 견적") + "</button></div>" +
      '<p class="note">' + esc(it.care) + "</p></div>";
  }

  function methodCard(m) {
    return '<div class="mcard"><div class="mh"><b>' + esc(m.title) + "</b></div>" +
      '<div class="mstats"><div><span>방식 A</span><b>' + esc(m.a) + "</b></div><div><span>방식 B</span><b>" + esc(m.b) + "</b></div>" +
      "<div style=\"grid-column:1/-1\"><span>비용</span><b style=\"text-align:right\">" + esc(m.cost) + "</b></div>" +
      "<div style=\"grid-column:1/-1\"><span>기간</span><b style=\"text-align:right\">" + esc(m.duration) + "</b></div></div>" +
      '<div class="pl"><span class="t">' + esc(m.a) + " 장점</span><ul>" + m.proA.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul>" +
      '<span class="t">' + esc(m.b) + " 장점</span><ul>" + m.proB.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul>" +
      '<span class="c">주의</span><ul><li>' + esc(m.cons) + "</li></ul></div>" +
      '<p class="note"><b>추천:</b> ' + esc(m.pick) + "</p></div>";
  }

  function renderMaterials() {
    if (matFilter === "method") {
      $("matGrid").innerHTML = DATA.methods.map(methodCard).join("");
    } else {
      $("matGrid").innerHTML = DATA.materials[matFilter].items.map(function (it) {
        return matCard(it, matFilter);
      }).join("");
    }
  }

  function renderMaterialSelection() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-pick]"), function (b) {
      var on = S.materials[b.dataset.pick] === b.dataset.name;
      b.classList.toggle("on", on);
      b.textContent = on ? "적용됨" : "이 자재로 견적";
      b.classList.toggle("line", on);
      b.classList.toggle("primary", !on);
    });
  }

  /* ============================================================
     6. 디자인 비교 · 유지보수
     ============================================================ */
  function renderDesignTable() {
    var rows = DATA.designs.map(function (d) {
      var on = d.id === S.design;
      return "<tr" + (on ? ' style="background:#fbf4ee"' : "") + "><td>" + esc(d.name) + (on ? " ✓" : "") + "</td>" +
        "<td>" + esc(d.keywords) + "</td><td>" + esc(d.budget) + "</td>" +
        "<td>" + esc(d.materials) + "</td><td>" + d.maintScore + " / 5</td>" +
        "<td>" + esc(d.pros.slice(0, 2).join(" · ")) + "</td>" +
        "<td>" + esc(d.cons.slice(0, 2).join(" · ")) + "</td>" +
        "<td>" + esc(d.bestFor) + "</td>" +
        '<td><button class="btn sm ' + (on ? "line" : "primary") + '" data-setdesign="' + d.id + '">' + (on ? "적용됨" : "적용") + "</button></td></tr>";
    }).join("");
    $("designTable").innerHTML = "<thead><tr><th>디자인</th><th>키워드</th><th>평당 예산대</th><th>추천 자재</th><th>관리 난이도</th><th>장점</th><th>단점</th><th>추천 대상</th><th></th></tr></thead><tbody>" + rows + "</tbody>";

    $("designCards").innerHTML = DATA.designs.map(function (d) {
      return '<div class="mcard' + (d.id === S.design ? " on" : "") + '"><div class="mh"><b>' + esc(d.name) + '</b><span class="tag">' + esc(d.budget) + "</span></div>" +
        '<div class="pl"><span class="t">장점</span><ul>' + d.pros.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul>" +
        '<span class="c">단점</span><ul>' + d.cons.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul></div>" +
        '<p class="note"><b>추천:</b> ' + esc(d.bestFor) + " · <b>조명:</b> " + esc(d.lighting) + "</p>" +
        '<div class="mfoot"><span class="note">관리 난이도 ' + d.maintScore + "/5 · 연간 " + nf.format(d.annualPerM2) + "원/㎡</span>" +
        '<button class="btn sm ' + (d.id === S.design ? "line" : "primary") + '" data-setdesign="' + d.id + '" style="margin-left:auto">' +
        (d.id === S.design ? "적용됨" : "이 디자인 적용") + "</button></div></div>";
    }).join("");
  }

  function renderMaint() {
    $("maintTable").innerHTML = "<thead><tr><th>마감재</th><th>청소 주기</th><th>보수·교체 주기</th><th>하자 다발 포인트</th><th>점검 시기</th><th>5년 예상비</th><th>셀프 관리 팁</th></tr></thead><tbody>" +
      DATA.maintGuide.map(function (g) {
        return "<tr><td>" + esc(g.item) + "</td><td>" + esc(g.clean) + "</td><td>" + esc(g.cycle) + "</td><td>" + esc(g.fail) +
          "</td><td>" + esc(g.check) + "</td><td>" + esc(g.cost) + "</td><td>" + esc(g.tip) + "</td></tr>";
      }).join("") + "</tbody>";

    $("asList").innerHTML = '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px">' +
      DATA.asChecklist.map(function (a) {
        return '<div><div style="font-weight:800;font-size:12.5px;margin-bottom:4px">' + esc(a.period) + "</div>" +
          '<ul class="chk">' + a.items.map(function (i) { return "<li>" + esc(i) + "</li>"; }).join("") + "</ul></div>";
      }).join("") + "</div>";

    $("annualTable").innerHTML = "<thead><tr><th>디자인</th><th>연간 관리비(원/㎡)</th><th>관리 난이도</th><th>관리 팁</th></tr></thead><tbody>" +
      DATA.designs.map(function (d) {
        return "<tr><td>" + esc(d.name) + "</td><td class=\"num\">" + nf.format(d.annualPerM2) + "</td><td>" + d.maintScore + " / 5</td><td>" + esc(d.care) + "</td></tr>";
      }).join("") + "</tbody>";
  }

  /* ============================================================
     7. 견적서 (인쇄용)
     ============================================================ */
  function today() {
    var d = new Date();
    return d.getFullYear() + "년 " + (d.getMonth() + 1) + "월 " + d.getDate() + "일";
  }
  function quoteNo() {
    var d = new Date();
    return "EST-" + d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0") +
      "-" + String(Math.round(R.areaM2)).padStart(3, "0");
  }

  function renderQuote() {
    if (!R) return;
    var q = S.quote || {};
    var rows = R.rows.filter(function (x) { return x.selected; }).map(function (x) {
      return "<tr><td>" + esc(x.name) + (x.materialName ? " <span style=\"color:#6e7d76\">(" + esc(x.materialName) + ")</span>" : "") +
        "</td><td class=\"r\">" + num(x.qty, 1) + "㎡</td><td class=\"r\">" + nf.format(Math.round(x.base * x.gradeFactor * x.materialFactor)) +
        "</td><td class=\"r\">" + nf.format(x.amount) + "</td></tr>";
    }).join("");
    var addons = R.addonRows.filter(function (a) { return a.qty > 0; }).map(function (a) {
      return "<tr><td>" + esc(a.name) + "</td><td class=\"r\">" + a.qty + esc(a.unit) + "</td><td class=\"r\">" +
        nf.format(Math.round(a.price * a.gradeFactor)) + "</td><td class=\"r\">" + nf.format(a.amount) + "</td></tr>";
    }).join("");

    $("quote").innerHTML =
      '<div class="q-head"><div><div class="q-title">견 적 서</div>' +
      '<div style="font-size:12px;color:#6e7d76;margin-top:4px">인테리어 공사 견적 (참고용)</div></div>' +
      '<div class="q-meta">견적번호 <b>' + quoteNo() + "</b><br>견적일자 <b>" + today() + "</b><br>유효기간 <b>견적일로부터 30일</b></div></div>" +
      '<div class="q-grid">' +
      "<div><span class=\"k\">수신</span><span class=\"q-edit\" id=\"qCustomer\" contenteditable=\"true\" data-ph=\"고객명 / 회사명\">" + esc(q.customer || "") + "</span></div>" +
      "<div><span class=\"k\">현장</span><span class=\"q-edit\" id=\"qSite\" contenteditable=\"true\" data-ph=\"공사 현장 주소\">" + esc(q.site || "") + "</span></div>" +
      "<div><span class=\"k\">공간</span><b>" + esc(R.space.name) + " · 전용 " + num(R.areaM2, 1) + "㎡ (" + num(R.areaPyeong, 1) + "평)</b></div>" +
      "<div><span class=\"k\">컨셉</span><b>" + esc(R.design.name) + " / " + esc(R.grade.name) + " 등급</b></div>" +
      "<div><span class=\"k\">자재</span><b>" + esc(R.maint.floor) + " · " + esc(R.maint.wall) + " · " + esc(S.materials.kitchenTop) + " · " + esc(S.materials.window) + "</b></div>" +
      "<div><span class=\"k\">공사기간</span><span class=\"q-edit\" id=\"qPeriod\" contenteditable=\"true\" data-ph=\"예: 착공 후 45일\">" + esc(q.period || "") + "</span></div>" +
      "</div>" +
      '<table class="qtable"><thead><tr><th>공정</th><th class="r">수량</th><th class="r">단가(원)</th><th class="r">금액(원)</th></tr></thead><tbody>' +
      rows + (addons ? '<tr><td colspan="4" style="background:#faf9f7;font-weight:800;font-size:11.5px">추가 공사</td></tr>' + addons : "") +
      "</tbody></table>" +
      '<div class="qsum"><table>' +
      "<tr><td>직접공사비</td><td class=\"r\">" + nf.format(R.workTotal) + "</td></tr>" +
      "<tr><td>공과잡비·일반관리비 (" + Math.round(RATES.overhead * 100) + "%)</td><td class=\"r\">" + nf.format(R.overhead) + "</td></tr>" +
      "<tr><td>예비비 (" + Math.round(RATES.reserve * 100) + "%)</td><td class=\"r\">" + nf.format(R.reserve) + "</td></tr>" +
      "<tr><td>공급가액</td><td class=\"r\">" + nf.format(R.supply) + "</td></tr>" +
      "<tr><td>부가세 (" + Math.round(RATES.vat * 100) + "%)</td><td class=\"r\">" + nf.format(R.vat) + "</td></tr>" +
      "<tr class=\"g\"><td>총 견적 금액</td><td class=\"r\">" + nf.format(R.total) + " 원</td></tr>" +
      "</table></div>" +
      '<div class="note" style="margin-bottom:10px">평당 ' + won(R.perPyeong) + ' · ㎡당 ' + won(R.perM2) +
      ' (VAT 포함) / 유지보수 난이도 ' + R.maint.score.toFixed(1) + '점(' + esc(R.maint.label) + ') · 5년 예상 관리비 ' + won(R.maint.fiveYear) + '</div>' +
      '<div class="qnote">' +
      "<b>※ 유의사항</b><br>" +
      "1. 본 견적은 2026년 수도권 참고 단가에 기반한 <b>예상 견적</b>이며, 현장 실측·자재 브랜드·시공 범위에 따라 변동될 수 있습니다.<br>" +
      "2. 금액은 자재비·시공비·공과잡비·예비비를 포함한 부가세 포함 금액입니다(면세·간이과세 사업자는 별도).<br>" +
      "3. 철거·폐기물 처리, 보양·청소, 전기 증설, 조명기구·가전 연결 등 포함 범위는 계약 시 명시합니다.<br>" +
      "4. 하자보수 보증 기간은 준공일로부터 1~3년이며, 하자 접수 절차와 AS 연락처를 계약서에 기재합니다.<br>" +
      "5. 추가 공사 발생 시 사전 서면 합의 후 진행하며, 본 견적의 단가를 기준으로 산정합니다.<br>" +
      "6. 표시 금액은 1,000원 단위로 반올림했습니다." +
      "</div>" +
      '<div class="qsign"><div>공급자 (인)</div><div>고객 확인 (인)</div></div>';
  }

  /* ============================================================
     8. 내보내기
     ============================================================ */
  function download(name, text, mime) {
    var blob = new Blob([text], { type: (mime || "text/plain") + ";charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  }
  function stamp() {
    var d = new Date();
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0") + "-" +
      String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0");
  }
  function exportJson() {
    var payload = { app: "인테리어 자동 견적", version: DATA.meta.version, savedAt: new Date().toISOString(), inputs: S, result: R };
    download("인테리어-견적-" + stamp() + ".json", JSON.stringify(payload, null, 2), "application/json");
    toast("JSON 파일로 저장했습니다");
  }
  function csvCell(v) {
    var s = String(v == null ? "" : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function exportCsv() {
    var lines = [];
    var BOM = "\uFEFF";
    lines.push(["구분", "항목", "수량", "단위", "단가(원)", "등급계수", "자재계수", "금액(원)"].join(","));
    lines.push(["기본", "전용면적(㎡)", R.areaM2, "㎡", "", "", "", ""].join(","));
    lines.push(["기본", "전용면적(평)", R.areaPyeong, "평", "", "", "", ""].join(","));
    lines.push(["기본", "공간유형", R.space.name, "", "", "", "", ""].join(","));
    lines.push(["기본", "디자인", R.design.name, "", R.design.factor, "", "", ""].join(","));
    lines.push(["기본", "등급", R.grade.name, "", "", "", "", ""].join(","));
    R.rows.forEach(function (x) {
      lines.push(["공정", x.name + (x.materialName ? " (" + x.materialName + ")" : ""), x.qty, "㎡",
        Math.round(x.base), x.gradeFactor.toFixed(2), x.materialFactor.toFixed(2), x.selected ? x.amount : 0].map(csvCell).join(","));
    });
    R.addonRows.forEach(function (a) {
      if (a.qty > 0) lines.push(["추가공사", a.name, a.qty, a.unit, a.price, a.gradeFactor.toFixed(2), "", a.amount].map(csvCell).join(","));
    });
    [["공정 소계", R.subtotal], ["디자인 보정 후", R.designAdjusted], ["추가 공사", R.addonTotal],
     ["직접공사비", R.workTotal], ["공과잡비", R.overhead], ["예비비", R.reserve],
     ["공급가액", R.supply], ["부가세", R.vat], ["총 견적", R.total],
     ["평당 단가", R.perPyeong], ["㎡당 단가", R.perM2]].forEach(function (r) {
      lines.push(["합계", r[0], "", "원", "", "", "", r[1]].join(","));
    });
    lines.push(["유지보수", "관리 난이도(1~5)", R.maint.score, "", "", "", "", ""].join(","));
    lines.push(["유지보수", "연간 관리비", "", "원", "", "", "", R.maint.annual].join(","));
    lines.push(["유지보수", "5년 누적 관리비", "", "원", "", "", "", R.maint.fiveYear].join(","));
    download("인테리어-견적-" + stamp() + ".csv", BOM + lines.join("\r\n"), "text/csv");
    toast("CSV(엑셀) 파일로 저장했습니다");
  }

  /* ============================================================
     9. 앱 서버 연동 (있을 때만)
     ============================================================ */
  function apiInit() {
    // 앱(app.py)이 서비스할 때만 <meta name="interior-app"> 가 붙습니다 → 정적 호스팅에서는 요청조차 보내지 않음
    if (location.protocol === "file:" || !document.querySelector('meta[name="interior-app"]')) {
      showLocal(); return;
    }
    fetch("api/health", { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("no api");
      return r.json();
    }).then(function (j) {
      if (j && j.ok) {
        API = true;
        $("savePanel").style.display = "";
        $("localNote").style.display = "none";
        loadSaved();
      } else { showLocal(); }
    }).catch(showLocal);
  }
  function showLocal() {
    $("localNote").style.display = "";
    $("savePanel").style.display = "none";
  }
  function loadSaved() {
    if (!API) return;
    fetch("api/quotes", { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (j) {
      var items = (j && j.items) || [];
      if (!items.length) {
        $("savedList").innerHTML = '<div class="note">저장된 견적이 없습니다. 위에 이름을 적고 [저장]을 누르면 이 PC에 보관됩니다.</div>';
        return;
      }
      $("savedList").innerHTML = items.map(function (q) {
        return '<div class="saved-item"><b>' + esc(q.name) + '</b><span class="sm">' + esc(q.summary || "") +
          "</span><button class=\"btn sm line\" data-load=\"" + q.id + "\">불러오기</button>" +
          "<button class=\"btn sm line\" data-del=\"" + q.id + "\">삭제</button></div>";
      }).join("");
    }).catch(function () {});
  }
  function saveQuote() {
    if (!API) return;
    var name = ($("saveName").value || "").trim() || ("견적 " + stamp());
    fetch("api/quotes", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name, inputs: S, result: R })
    }).then(function (r) { return r.json(); }).then(function () {
      $("saveName").value = "";
      toast("저장했습니다: " + name);
      loadSaved();
    }).catch(function () { toast("저장에 실패했습니다"); });
  }

  /* ============================================================
     10. 이벤트
     ============================================================ */
  function setArea(v) {
    var n = Number(v);
    if (!isFinite(n)) return;
    var isM = S.area.unit === "m2";
    var min = isM ? 5 : 2, max = isM ? 400 : 121;
    n = Math.min(max, Math.max(min, n));
    S.area.m2 = isM ? r2(n) : r2(n * PYEONG);
    $("areaNum").value = Number(n.toFixed(1));
    $("areaRange").value = n;
    document.querySelectorAll("[data-preset]").forEach(function (b) {
      b.classList.toggle("on", Math.abs(Number(b.dataset.preset) - n) < 0.05);
    });
    update();
  }

  function bind() {
    // 탭
    document.querySelectorAll(".tab").forEach(function (t) {
      t.addEventListener("click", function () {
        document.querySelectorAll(".tab").forEach(function (x) { x.classList.remove("on"); });
        t.classList.add("on");
        document.querySelectorAll(".pane").forEach(function (p) { p.classList.remove("on"); });
        var pane = $("pane-" + t.dataset.tab);
        if (pane) pane.classList.add("on");
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    // 단위 / 면적
    $("unitSeg").addEventListener("click", function (e) {
      var b = e.target.closest("[data-unit]");
      if (!b) return;
      if (S.area.unit === b.dataset.unit) return;
      S.area.unit = b.dataset.unit;
      renderUnit();
      update();
    });
    $("areaNum").addEventListener("input", function (e) { setArea(e.target.value); });
    $("areaRange").addEventListener("input", function (e) { setArea(e.target.value); });
    $("presets").addEventListener("click", function (e) {
      var b = e.target.closest("[data-preset]");
      if (b) setArea(b.dataset.preset);
    });

    // 공간 · 디자인 · 등급
    $("spaceGrid").addEventListener("click", function (e) {
      var b = e.target.closest("[data-space]");
      if (!b) return;
      S.space = b.dataset.space;
      renderSpace(); renderProcesses(); update();
    });
    $("designGrid").addEventListener("click", function (e) {
      var b = e.target.closest("[data-design]");
      if (!b) return;
      S.design = b.dataset.design;
      renderDesigns(); renderGrade(); renderProcesses(); renderDesignTable(); update();
    });
    $("gradeSeg").addEventListener("click", function (e) {
      var b = e.target.closest("[data-grade]");
      if (!b) return;
      S.grade = b.dataset.grade;
      renderGrade(); renderProcesses(); update();
    });

    // 공정 토글 · 자재
    $("processBody").addEventListener("click", function (e) {
      var g = e.target.closest("[data-goto]");
      if (g) {
        matFilter = g.dataset.goto;
        renderMatFilters(); renderMaterials();
        document.querySelector('.tab[data-tab="materials"]').click();
        return;
      }
      var b = e.target.closest("[data-toggle]");
      if (!b) return;
      var id = b.dataset.toggle;
      S.processes[id] = !(S.processes[id] !== false);
      update();
    });
    $("processBody").addEventListener("change", function (e) {
      var s = e.target.closest("[data-mat]");
      if (!s) return;
      S.materials[s.dataset.mat] = s.value;
      update();
      renderMaterials();
    });

    // 추가 공사
    $("addonGrid").addEventListener("click", function (e) {
      var b = e.target.closest("[data-add]");
      if (!b) return;
      var id = b.dataset.add;
      var q = Number(S.addons[id]) || 0;
      q = Math.max(0, Math.min(10, q + Number(b.dataset.d)));
      S.addons[id] = q;
      update();
    });

    // 자재 필터 · 자재 적용
    $("matFilters").addEventListener("click", function (e) {
      var b = e.target.closest("[data-filter]");
      if (!b) return;
      matFilter = b.dataset.filter;
      renderMatFilters(); renderMaterials();
    });
    $("matGrid").addEventListener("click", function (e) {
      var b = e.target.closest("[data-pick]");
      if (!b) return;
      S.materials[b.dataset.pick] = b.dataset.name;
      renderProcesses();
      update();
      renderMaterials();
      toast(b.dataset.name + " 적용 — 견적을 다시 계산했습니다");
    });

    // 디자인 비교에서 적용
    $("pane-designs").addEventListener("click", function (e) {
      var b = e.target.closest("[data-setdesign]");
      if (!b) return;
      S.design = b.dataset.setdesign;
      renderDesigns(); renderDesignTable(); renderProcesses(); update();
      toast(designOf(S.design).name + " 적용");
    });

    // 내보내기 · 인쇄
    $("btnPrint").addEventListener("click", function () { window.print(); });
    $("btnPrint2").addEventListener("click", function () { window.print(); });
    $("btnJson").addEventListener("click", exportJson);
    $("btnJson2").addEventListener("click", exportJson);
    $("btnCsv").addEventListener("click", exportCsv);
    $("btnCsv2").addEventListener("click", exportCsv);
    $("btnGoQuote").addEventListener("click", function () {
      document.querySelector('.tab[data-tab="quote"]').click();
    });
    var mg = $("mobarGo");
    if (mg) mg.addEventListener("click", function () {
      document.querySelector('.tab[data-tab="quote"]').click();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    // 견적서 입력값 → 상태 저장
    document.addEventListener("input", function (e) {
      var t = e.target;
      if (t.id === "qCustomer") { S.quote.customer = (t.textContent || "").trim(); saveState(); }
      if (t.id === "qSite") { S.quote.site = (t.textContent || "").trim(); saveState(); }
      if (t.id === "qPeriod") { S.quote.period = (t.textContent || "").trim(); saveState(); }
    });

    // 저장/불러오기
    $("btnSaveQuote").addEventListener("click", saveQuote);
    $("savedList").addEventListener("click", function (e) {
      var l = e.target.closest("[data-load]");
      var d = e.target.closest("[data-del]");
      if (l) {
        fetch("api/quotes/" + l.dataset.load, { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (q) {
          if (q && q.inputs) {
            S = Object.assign(JSON.parse(JSON.stringify(def)), q.inputs);
            S.quote = q.inputs.quote || { customer: "", site: "", company: "", period: "" };
            renderUnit(); renderSpace(); renderDesigns(); renderGrade(); renderProcesses(); renderAddons();
            renderDesignTable(); update();
            toast("불러왔습니다: " + q.name);
            document.querySelector('.tab[data-tab="estimate"]').click();
          }
        });
      }
      if (d) {
        fetch("api/quotes/" + d.dataset.del, { method: "DELETE" }).then(function () { loadSaved(); toast("삭제했습니다"); });
      }
    });

    // 키보드: 숫자 입력 후 Enter
    $("areaNum").addEventListener("keydown", function (e) { if (e.key === "Enter") e.target.blur(); });
  }

  /* ============================================================
     11. 시작
     ============================================================ */
  function init() {
    $("dataVer").textContent = DATA.meta.version;
    $("dataRegion").textContent = DATA.meta.region;
    renderUnit(); renderSpace(); renderDesigns(); renderGrade(); renderProcesses(); renderAddons();
    renderMatFilters(); renderMaterials(); renderDesignTable(); renderMaint();
    bind();
    update();
    apiInit();
    window.__interior = { state: S, estimate: estimate, data: DATA, update: update };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
