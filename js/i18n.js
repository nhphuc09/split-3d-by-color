"use strict";
/* ============================================================
   Chuyển ngữ Việt / Anh cho giao diện.
   - Text tĩnh: gắn data-i18n / data-i18n-title / data-i18n-aria
     trong HTML, hàm applyStaticI18n() điền theo ngôn ngữ.
   - Text động trong JS: dùng L("tiếng Việt", "English").
   - Đổi ngôn ngữ: nút #btnLang, lưu vào localStorage.
   ============================================================ */
(function () {
  var DICT = {
    vi: {
      brand_verb: "Tách", brand_sub: "theo màu",
      pick: "Chọn file 3D", sample: "Dùng mô hình mẫu", sample2: "Thử mô hình mẫu",
      unsaved_chip: "Chưa lưu", unsaved_chip_title: "Phần việc hiện tại chưa được xuất file",
      mode_color: "Màu thật", mode_parts: "Từng phần",
      wire: "Khung dây", reset_view: "Đưa về giữa", all_plates: "Tất cả plate",
      explode: "Kéo plug ra xem khớp",
      empty_title: "Kéo thả file vào đây",
      dropzone: "Kéo thả file .3mf / .stl / .obj", dropzone_aria: "Chọn hoặc kéo thả file 3D",
      fi_tris: "Tam giác", fi_colors: "Màu / vùng", fi_dims: "Kích thước",
      fn_split: "Tách màu", fn_paint: "Tô màu", fn_export: "Xuất file",
      split_h: "Tách màu", select_all: "Chọn tất cả vùng cùng màu",
      off: "Tắt", on: "Bật",
      cut_method: "Cách cắt", cut_patch: "Vá mặt", cut_plug: "Plug chiếu",
      proj_base: "Đáy mặt chiếu", flat: "Phẳng", inlay: "Khảm",
      proj_area: "Diện tích mặt chiếu", depth: "Độ sâu", depth_aria: "Độ sâu mặt chiếu, mm",
      clearance: "Khe hở", clearance_amt: "Độ hở",
      joint: "Khớp nối trụ tròn", peg_dia: "Đường kính trụ", peg_dia_aria: "Đường kính trụ, mm",
      peg_count: "Số trụ", auto: "Tự động",
      peg_height: "Chiều cao trụ (0 = tự động)", peg_height_aria: "Chiều cao trụ, mm, 0 là tự động",
      split_btn: "Tách", undo: "Hoàn tác", reset_plate: "Đặt lại plate",
      paint_h: "Tô màu", tool_smart: "Thông minh", tool_brush: "Cọ", tool_fill: "Vùng", tool_height: "Dải cao",
      edge_angle: "Góc cạnh", brush_size: "Cỡ cọ", band_height: "Cao dải", trim: "Tỉa mảng nhỏ",
      eraser: "Tẩy", clear_all: "Xóa hết", paint_export: "Tải 3MF đã tô",
      export_h: "Xuất file", no_split: "Chưa tách vùng nào", bed: "Bàn in [mm]",
      export_3mf_all: "Xuất 3MF Bambu — đủ plate",
      zip_pos: "ZIP dự phòng — vị trí", on_plate: "Trên plate", orig_pos: "Vị trí gốc",
      zip_fmt: "ZIP dự phòng — định dạng", export_zip: "Tải ZIP các plate",
      unsaved_title: "Chưa lưu file", unsaved_save: "Lưu file trước",
      unsaved_discard: "Bỏ thay đổi", unsaved_cancel: "Ở lại với file hiện tại"
    },
    en: {
      brand_verb: "Split", brand_sub: "by color",
      pick: "Open 3D file", sample: "Use sample model", sample2: "Try sample model",
      unsaved_chip: "Unsaved", unsaved_chip_title: "Current work hasn't been exported yet",
      mode_color: "Real color", mode_parts: "By part",
      wire: "Wireframe", reset_view: "Recenter", all_plates: "All plates",
      explode: "Drag plug to check fit",
      empty_title: "Drop a file here",
      dropzone: "Drop a .3mf / .stl / .obj file", dropzone_aria: "Choose or drop a 3D file",
      fi_tris: "Triangles", fi_colors: "Colors / regions", fi_dims: "Size",
      fn_split: "Split", fn_paint: "Paint", fn_export: "Export",
      split_h: "Split by color", select_all: "Select all same-color regions",
      off: "Off", on: "On",
      cut_method: "Cut method", cut_patch: "Patch", cut_plug: "Projected plug",
      proj_base: "Projection base", flat: "Flat", inlay: "Inlay",
      proj_area: "Projection area", depth: "Depth", depth_aria: "Projection depth, mm",
      clearance: "Clearance", clearance_amt: "Gap",
      joint: "Round peg joint", peg_dia: "Peg diameter", peg_dia_aria: "Peg diameter, mm",
      peg_count: "Peg count", auto: "Auto",
      peg_height: "Peg height (0 = auto)", peg_height_aria: "Peg height, mm, 0 is auto",
      split_btn: "Split", undo: "Undo", reset_plate: "Reset plates",
      paint_h: "Paint", tool_smart: "Smart", tool_brush: "Brush", tool_fill: "Region", tool_height: "Height band",
      edge_angle: "Edge angle", brush_size: "Brush size", band_height: "Band height", trim: "Trim specks",
      eraser: "Eraser", clear_all: "Clear all", paint_export: "Download painted 3MF",
      export_h: "Export", no_split: "No regions split yet", bed: "Print bed [mm]",
      export_3mf_all: "Export Bambu 3MF — all plates",
      zip_pos: "Backup ZIP — position", on_plate: "On plate", orig_pos: "Original position",
      zip_fmt: "Backup ZIP — format", export_zip: "Download plates ZIP",
      unsaved_title: "Unsaved file", unsaved_save: "Save file first",
      unsaved_discard: "Discard changes", unsaved_cancel: "Stay with current file"
    }
  };

  var LANG = "vi";
  try { LANG = localStorage.getItem("app.lang") || "vi"; } catch (e) {}
  if (LANG !== "vi" && LANG !== "en") LANG = "vi";

  function t(key) {
    var d = DICT[LANG] || DICT.vi;
    return d[key] != null ? d[key] : (DICT.vi[key] != null ? DICT.vi[key] : key);
  }
  /* Dùng trong JS cho text động: L("tiếng Việt", "English"). */
  function L(vi, en) { return LANG === "en" ? en : vi; }

  function applyStatic(root) {
    var r = root || document;
    r.querySelectorAll("[data-i18n]").forEach(function (el) { el.textContent = t(el.getAttribute("data-i18n")); });
    r.querySelectorAll("[data-i18n-title]").forEach(function (el) { el.title = t(el.getAttribute("data-i18n-title")); });
    r.querySelectorAll("[data-i18n-aria]").forEach(function (el) { el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria"))); });
    r.querySelectorAll("[data-i18n-ph]").forEach(function (el) { el.setAttribute("placeholder", t(el.getAttribute("data-i18n-ph"))); });
    document.documentElement.lang = LANG;
  }

  function refreshDynamic() {
    /* Vẽ lại các nhãn động luôn hiển thị khi có mô hình. */
    try { if (window.state && window.state.model) {
      if (typeof window.refreshAll === "function") window.refreshAll();
      if (typeof window.renderPlateTabs === "function") window.renderPlateTabs();
      if (typeof window.renderPlateList === "function") window.renderPlateList();
      if (typeof window.renderSplitPanel === "function") window.renderSplitPanel();
      if (typeof window.syncSplitParamInputs === "function") window.syncSplitParamInputs();
    } } catch (e) {}
  }

  function setLang(l) {
    LANG = (l === "en") ? "en" : "vi";
    window.LANG = LANG;
    try { localStorage.setItem("app.lang", LANG); } catch (e) {}
    applyStatic();
    var b = document.getElementById("btnLang");
    if (b) b.textContent = (LANG === "vi" ? "EN" : "VI");
    refreshDynamic();
  }

  window.t = t;
  window.L = L;
  window.LANG = LANG;
  window.applyStaticI18n = applyStatic;
  window.setLang = setLang;

  document.addEventListener("DOMContentLoaded", function () {
    applyStatic();
    var b = document.getElementById("btnLang");
    if (b) {
      b.textContent = (LANG === "vi" ? "EN" : "VI");
      b.addEventListener("click", function () { setLang(LANG === "vi" ? "en" : "vi"); });
    }
  });
})();
