import { escapeHtml } from "./core.mjs";
import {
  FIELD_LIMITS,
  createFieldRecord,
  fieldBoundaryError,
  formatAreaMu,
  formatAreaSquareMeters,
  loadStoredFields,
  normalizeFieldPoints,
  polygonAreaSqm,
  writeStoredFields,
} from "./fields.mjs";
import { MALAYSIA_BOUNDS, MALAYSIA_VIEW_BOUNDS } from "./location.mjs";
import { getLanguage, translateText } from "./i18n.mjs";

const FIELD_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const FIELD_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
const SAVED_STYLE = { color: "#0e9384", weight: 2.5, fillColor: "#3bcdb6", fillOpacity: 0.24 };
const SELECTED_STYLE = { color: "#e69724", weight: 3.5, fillColor: "#ffd166", fillOpacity: 0.32 };
const DRAFT_STYLE = { color: "#ee694f", weight: 3, fillColor: "#ff9278", fillOpacity: 0.24 };

const state = {
  fields: [],
  phase: "idle",
  draft: [],
  selectedId: null,
  map: null,
  savedLayer: null,
  draftLayer: null,
  els: null,
  onCheckField: null,
};

function byId(id) {
  return document.getElementById(id);
}

function getStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function prefersReducedMotion() {
  return typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function revealFieldsElement(element) {
  if (!element || typeof element.getBoundingClientRect !== "function") return;
  const rect = element.getBoundingClientRect();
  if (rect.top >= 12 && rect.bottom <= window.innerHeight - 12) return;
  element.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
}

function setFieldsStatus(message, tone = "info") {
  const box = state.els?.status;
  if (!box) return;
  box.textContent = message || "";
  box.dataset.tone = tone;
  box.hidden = !message;
}

function clearFieldsStatus() {
  const box = state.els?.status;
  if (!box) return;
  box.textContent = "";
  box.hidden = true;
}

function persistFields(nextFields) {
  try {
    const storage = getStorage();
    if (!storage) throw new Error("当前浏览器不支持本地存储。");
    writeStoredFields(storage, nextFields);
    return true;
  } catch (error) {
    console.warn("Saving field plots failed:", error);
    setFieldsStatus("无法保存到浏览器本地存储。请检查是否使用无痕模式，或站点存储空间已满。", "error");
    return false;
  }
}

function fitFieldsToMalaysia() {
  if (!state.map || !window.L) return;
  state.map.invalidateSize({ animate: false, pan: false });
  state.map.fitBounds(
    [[MALAYSIA_VIEW_BOUNDS.minLatitude, MALAYSIA_VIEW_BOUNDS.minLongitude],
      [MALAYSIA_VIEW_BOUNDS.maxLatitude, MALAYSIA_VIEW_BOUNDS.maxLongitude]],
    { padding: [8, 8], animate: false },
  );
}

function fitSavedFields({ onlyId = null, maxZoom = 15 } = {}) {
  if (!state.map || !window.L) return;
  const fields = onlyId ? state.fields.filter((field) => field.id === onlyId) : state.fields;
  if (!fields.length) {
    fitFieldsToMalaysia();
    return;
  }
  const bounds = window.L.latLngBounds([]);
  fields.forEach((field) => {
    field.points.forEach((point) => bounds.extend([point.lat, point.lng]));
  });
  if (bounds.isValid()) {
    state.map.invalidateSize({ animate: false, pan: false });
    state.map.fitBounds(bounds, { padding: [34, 34], maxZoom, animate: false });
  }
}

function syncFieldControls() {
  const els = state.els;
  if (!els) return;
  const phase = state.phase;
  const count = state.draft.length;
  const areaSqm = polygonAreaSqm(state.draft);
  const ready = phase === "ready";
  const drawing = phase === "drawing";

  els.idleActions.hidden = phase !== "idle";
  els.drawActions.hidden = phase === "idle";
  els.finish.hidden = !drawing;
  els.resume.hidden = !ready;
  els.drawStart.disabled = !state.map;
  els.finish.disabled = !drawing || count < FIELD_LIMITS.minPoints;
  els.undo.disabled = phase === "idle" || count === 0;
  els.cancel.textContent = ready ? "放弃地块" : "取消绘制";
  els.mapWrap.classList.toggle("is-drawing", drawing);
  els.mapWrap.dataset.phase = phase;
  els.modeChip.hidden = phase === "idle";
  els.modeChipText.textContent = ready ? "边界已完成 · 可命名保存" : "绘制中 · 依次点选边界拐角";

  if (phase === "idle") {
    els.step.textContent = "第 1 步 · 绘制边界";
    els.toolbarHint.textContent = "点「绘制新地块」，再在地图上依次点出地块的拐角（至少 3 个点）。双击最后一个点，或点「完成边界」即可结束。";
  } else if (drawing) {
    els.step.textContent = `第 2 步 · 点选边界（已选 ${count} 点）`;
    els.toolbarHint.textContent = count < FIELD_LIMITS.minPoints
      ? `正在绘制：在地图上依次点出边界拐角，至少需要 ${FIELD_LIMITS.minPoints} 个点；可随时撤销上一点。`
      : "继续点选边界拐角，或双击最后一个点 / 点「完成边界」结束绘制。可随时撤销上一点。";
  } else {
    els.step.textContent = "第 3 步 · 命名并保存";
    els.toolbarHint.textContent = "边界已完成，面积已自动计算。请在下方给地块起个名字并保存；也可「撤销上一点」或「继续加点」。";
  }

  if (count === 0) {
    els.draftTitle.textContent = "尚未开始绘制";
    els.draftArea.textContent = "画满 3 个点后自动计算面积";
  } else if (count < FIELD_LIMITS.minPoints) {
    els.draftTitle.textContent = `已选 ${count} 个边界点`;
    els.draftArea.textContent = `还需 ${FIELD_LIMITS.minPoints - count} 个点才能围成地块`;
  } else {
    els.draftTitle.textContent = `${ready ? "边界已完成" : "正在绘制"} · ${count} 个边界点`;
    els.draftArea.textContent = `${formatAreaMu(areaSqm)} · ${formatAreaSquareMeters(areaSqm)}`;
  }

  els.name.disabled = !ready;
  els.save.disabled = !ready;
  els.nameHint.textContent = ready
    ? "面积按亩和平方米粗略估算；确认名称后保存，可继续加点调整。"
    : "完成边界后，给这块地起个名字再保存。";
  els.list.querySelectorAll("button").forEach((button) => {
    button.disabled = phase !== "idle";
  });
}

function renderDraft() {
  const { map, draftLayer } = state;
  if (!map || !draftLayer || !window.L) return;
  const L = window.L;
  draftLayer.clearLayers();
  const latlngs = state.draft.map((point) => [point.lat, point.lng]);
  if (latlngs.length >= 3) {
    const polygonOptions = { ...DRAFT_STYLE, interactive: false };
    if (state.phase === "drawing") polygonOptions.dashArray = "10 8";
    draftLayer.addLayer(L.polygon(latlngs, polygonOptions));
  } else if (latlngs.length === 2) {
    draftLayer.addLayer(L.polyline(latlngs, {
      color: DRAFT_STYLE.color, weight: 2.5, dashArray: "6 8", interactive: false,
    }));
  }
  latlngs.forEach((latlng) => {
    draftLayer.addLayer(L.circleMarker(latlng, {
      radius: 5.5,
      color: DRAFT_STYLE.color,
      weight: 2.5,
      fillColor: "#ffffff",
      fillOpacity: 1,
      interactive: false,
    }));
  });
}

function renderSavedPolygons() {
  const { map, savedLayer } = state;
  if (!map || !savedLayer || !window.L) return;
  const L = window.L;
  savedLayer.clearLayers();
  state.fields.forEach((field) => {
    const selected = field.id === state.selectedId;
    const polygon = L.polygon(field.points.map((point) => [point.lat, point.lng]), {
      ...(selected ? SELECTED_STYLE : SAVED_STYLE),
      bubblingMouseEvents: true,
    });
    const tooltip = `<strong>${escapeHtml(field.name)}</strong><br>${escapeHtml(formatAreaMu(polygonAreaSqm(field.points)))} · 点击查看少雨检查`;
    polygon.bindTooltip(tooltip, { className: "fields-map-tooltip", sticky: true, direction: "top", opacity: 1 });
    polygon.on("click", (event) => {
      if (state.phase !== "idle") return;
      if (event.originalEvent?.stopPropagation) event.originalEvent.stopPropagation();
      checkSavedField(field.id);
    });
    polygon.addTo(savedLayer);
  });
}

function renderFieldsList() {
  const els = state.els;
  if (!els) return;
  const count = state.fields.length;
  const actionsDisabled = state.phase !== "idle";
  els.count.textContent = `已保存 ${count} 块`;
  els.empty.hidden = count > 0;
  if (count === 0) {
    els.list.innerHTML = "";
    return;
  }
  els.list.innerHTML = state.fields.map((field) => {
    const areaSqm = polygonAreaSqm(field.points);
    const selected = field.id === state.selectedId;
    const id = escapeHtml(field.id);
    const disabled = actionsDisabled ? " disabled" : "";
    return `<li class="field-item${selected ? " is-selected" : ""}">
      <button class="field-item-main" type="button" data-field-action="select" data-field-id="${id}" aria-label="查看「${escapeHtml(field.name)}」的少雨检查" aria-pressed="${selected ? "true" : "false"}" title="点击查看这块地的少雨检查"${disabled}>
        <span class="field-item-dot" aria-hidden="true"></span>
        <span class="field-item-text"><strong>${escapeHtml(field.name)}</strong><small>${escapeHtml(formatAreaMu(areaSqm))} · ${escapeHtml(formatAreaSquareMeters(areaSqm))}</small></span>
      </button>
      <button class="field-item-delete" type="button" data-field-action="delete" data-field-id="${id}" aria-label="删除地块：${escapeHtml(field.name)}"${disabled}>删除</button>
    </li>`;
  }).join("");
}

function handleFieldMapClick(event) {
  if (state.phase !== "drawing" || !event || !event.latlng) return;
  if (event.originalEvent && event.originalEvent.detail >= 2) return;
  const [point] = normalizeFieldPoints([{ lat: event.latlng.lat, lng: event.latlng.lng }]);
  if (!point) return;
  if (point.lat < MALAYSIA_BOUNDS.minLatitude || point.lat > MALAYSIA_BOUNDS.maxLatitude
    || point.lng < MALAYSIA_BOUNDS.minLongitude || point.lng > MALAYSIA_BOUNDS.maxLongitude) {
    setFieldsStatus("边界点需位于马来西亚坐标范围内，请在地图范围内重新点选。", "warning");
    return;
  }
  if (state.draft.length >= FIELD_LIMITS.maxPoints) {
    setFieldsStatus(`边界点过多，请控制在 ${FIELD_LIMITS.maxPoints} 个点以内，或撤销上一点。`, "warning");
    return;
  }
  const last = state.draft[state.draft.length - 1];
  if (last && last.lat === point.lat && last.lng === point.lng) return;
  clearFieldsStatus();
  state.draft.push(point);
  renderDraft();
  syncFieldControls();
}

function handleFieldMapDoubleClick() {
  if (state.phase !== "drawing") return;
  finishDraft();
}

function startDraft() {
  if (!state.map || state.phase !== "idle") return;
  state.phase = "drawing";
  state.draft = [];
  state.selectedId = null;
  state.els.name.value = "";
  clearFieldsStatus();
  state.savedLayer.eachLayer((layer) => layer.closeTooltip?.());
  state.map.doubleClickZoom?.disable();
  renderSavedPolygons();
  renderDraft();
  renderFieldsList();
  syncFieldControls();
}

function finishDraft() {
  if (state.phase !== "drawing") return;
  if (state.draft.length < FIELD_LIMITS.minPoints) {
    setFieldsStatus(`至少需要 ${FIELD_LIMITS.minPoints} 个边界点才能围成地块，请继续在地图上点选。`, "warning");
    return;
  }
  const boundaryProblem = fieldBoundaryError(state.draft);
  if (boundaryProblem) {
    setFieldsStatus(boundaryProblem, "warning");
    return;
  }
  state.phase = "ready";
  state.map?.doubleClickZoom?.enable();
  clearFieldsStatus();
  renderDraft();
  syncFieldControls();
  state.els.name.focus({ preventScroll: true });
  revealFieldsElement(state.els.name);
}

function resumeDraft() {
  if (state.phase !== "ready") return;
  state.phase = "drawing";
  state.map?.doubleClickZoom?.disable();
  clearFieldsStatus();
  renderDraft();
  syncFieldControls();
}

function undoDraftPoint() {
  if (state.phase === "idle" || state.draft.length === 0) return;
  state.draft.pop();
  clearFieldsStatus();
  if (state.phase === "ready" && state.draft.length < FIELD_LIMITS.minPoints) {
    state.phase = "drawing";
    state.map?.doubleClickZoom?.disable();
  }
  renderDraft();
  syncFieldControls();
}

function cancelDraft() {
  if (state.phase === "idle") return;
  state.phase = "idle";
  state.draft = [];
  state.els.name.value = "";
  clearFieldsStatus();
  state.map?.doubleClickZoom?.enable();
  renderDraft();
  renderSavedPolygons();
  renderFieldsList();
  syncFieldControls();
}

function handleSaveDraft(event) {
  if (event) event.preventDefault();
  if (state.phase !== "ready") return;
  let record;
  try {
    record = createFieldRecord({ name: state.els.name.value, points: state.draft });
  } catch (error) {
    setFieldsStatus(error instanceof Error ? error.message : "无法保存这个地块，请检查名称和边界。", "error");
    state.els.name.focus();
    return;
  }
  const nextFields = [...state.fields, record];
  if (!persistFields(nextFields)) return;
  state.fields = nextFields;
  state.phase = "idle";
  state.draft = [];
  state.selectedId = record.id;
  state.els.name.value = "";
  state.map?.doubleClickZoom?.enable();
  renderDraft();
  renderSavedPolygons();
  renderFieldsList();
  syncFieldControls();
  fitSavedFields({ onlyId: record.id, maxZoom: 17 });
  setFieldsStatus(`已保存「${record.name}」，面积约 ${formatAreaMu(record.areaSqm)}。`, "success");
}

function checkSavedField(id) {
  if (state.phase !== "idle") return;
  const field = state.fields.find((candidate) => candidate.id === id);
  if (!field) return;
  state.selectedId = id;
  clearFieldsStatus();
  renderSavedPolygons();
  renderFieldsList();
  syncFieldControls();
  const dialog = state.els?.dialog;
  if (dialog?.open) dialog.close();
  if (typeof state.onCheckField === "function") state.onCheckField({ ...field });
}

function deleteSavedField(id) {
  if (state.phase !== "idle") return;
  const field = state.fields.find((candidate) => candidate.id === id);
  if (!field) return;
  const confirmed = window.confirm(translateText(getLanguage(), `删除地块「${field.name}」？\n删除后无法恢复。`));
  if (!confirmed) return;
  const nextFields = state.fields.filter((candidate) => candidate.id !== id);
  if (!persistFields(nextFields)) return;
  state.fields = nextFields;
  if (state.selectedId === id) state.selectedId = null;
  clearFieldsStatus();
  renderSavedPolygons();
  renderFieldsList();
  syncFieldControls();
  fitSavedFields({ maxZoom: 15 });
  setFieldsStatus(`已删除地块「${field.name}」。`, "info");
}

function initializeFieldsMap() {
  const els = state.els;
  const L = window.L;
  if (!els.map || !L || typeof L.map !== "function" || typeof L.polygon !== "function") {
    els.map.hidden = true;
    els.mapFallback.hidden = false;
    setFieldsStatus("地图组件暂时无法加载，因此现在不能绘制地块。请检查网络或刷新页面后再试。", "warning");
    return;
  }
  try {
    const map = L.map(els.map, {
      scrollWheelZoom: false,
      minZoom: 4,
      maxZoom: 19,
      zoomControl: true,
      attributionControl: true,
      doubleClickZoom: true,
    });
    L.tileLayer(FIELD_TILE_URL, { maxZoom: 19, attribution: FIELD_ATTRIBUTION }).addTo(map);
    state.map = map;
    state.savedLayer = L.layerGroup().addTo(map);
    state.draftLayer = L.layerGroup().addTo(map);
    map.on("click", handleFieldMapClick);
    map.on("dblclick", handleFieldMapDoubleClick);
    renderSavedPolygons();
    renderDraft();
    fitSavedFields({ maxZoom: 15 });
    syncFieldControls();
  } catch (error) {
    console.warn("Fields map initialization failed:", error);
    state.map = null;
    state.savedLayer = null;
    state.draftLayer = null;
    els.map.hidden = true;
    els.mapFallback.hidden = false;
    setFieldsStatus("地图组件暂时无法加载，因此现在不能绘制地块。请检查网络或刷新页面后再试。", "warning");
  }
}

function handleFieldsDialogClose() {
  document.body.classList.remove("fields-modal-open");
  if (state.phase !== "idle") cancelDraft();
  state.els?.trigger?.focus({ preventScroll: true });
}

function openFieldsDialog() {
  const els = state.els;
  const dialog = els?.dialog;
  if (!dialog || dialog.open) return;
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  document.body.classList.add("fields-modal-open");
  if (!state.map) initializeFieldsMap();
  syncFieldControls();
  window.requestAnimationFrame(() => {
    if (!dialog.open) return;
    if (state.map) {
      state.map.invalidateSize({ animate: false, pan: false });
      fitSavedFields({ maxZoom: 15 });
    }
    // With no saved plots there is nothing to manage in the dialog yet, so
    // entering the drawing mode directly saves the extra click.
    if (state.map && state.phase === "idle" && state.fields.length === 0) startDraft();
  });
}

function bindFieldEvents() {
  const els = state.els;
  els.trigger?.addEventListener("click", openFieldsDialog);
  els.dialog?.addEventListener("close", handleFieldsDialogClose);
  els.dialog?.addEventListener("click", (event) => {
    if (event.target === els.dialog) els.dialog.close();
  });
  els.dialogClose?.addEventListener("click", () => els.dialog?.close());
  els.drawStart.addEventListener("click", startDraft);
  els.finish.addEventListener("click", finishDraft);
  els.resume.addEventListener("click", resumeDraft);
  els.undo.addEventListener("click", undoDraftPoint);
  els.cancel.addEventListener("click", cancelDraft);
  els.form.addEventListener("submit", handleSaveDraft);
  els.name.addEventListener("input", () => {
    if (state.phase === "ready" && !els.status.hidden && els.status.dataset.tone === "error") clearFieldsStatus();
  });
  els.list.addEventListener("click", (event) => {
    const button = event.target && typeof event.target.closest === "function"
      ? event.target.closest("button[data-field-action]")
      : null;
    if (!button || !els.list.contains(button) || button.disabled) return;
    const id = button.dataset.fieldId;
    if (button.dataset.fieldAction === "select") checkSavedField(id);
    else if (button.dataset.fieldAction === "delete") deleteSavedField(id);
  });
}

export function setupFieldPlots(options = {}) {
  const els = {
    trigger: byId("location-draw-field"),
    dialog: byId("fields-dialog"),
    dialogClose: byId("fields-dialog-close"),
    map: byId("fields-map"),
    mapWrap: byId("fields-map-wrap"),
    mapFallback: byId("fields-map-fallback"),
    modeChip: byId("fields-mode-chip"),
    modeChipText: byId("fields-mode-chip-text"),
    toolbarHint: byId("fields-toolbar-hint"),
    step: byId("fields-step"),
    idleActions: byId("fields-idle-actions"),
    drawActions: byId("fields-draw-actions"),
    drawStart: byId("fields-draw-start"),
    finish: byId("fields-finish"),
    resume: byId("fields-resume"),
    undo: byId("fields-undo"),
    cancel: byId("fields-cancel"),
    count: byId("fields-count"),
    draftTitle: byId("fields-draft-title"),
    draftArea: byId("fields-draft-area"),
    form: byId("fields-form"),
    name: byId("fields-name"),
    nameHint: byId("fields-name-hint"),
    save: byId("fields-save"),
    status: byId("fields-status"),
    list: byId("fields-list"),
    empty: byId("fields-empty"),
  };
  if (!els.map || !els.form || !els.list) return;
  state.els = els;
  state.onCheckField = typeof options.onCheckField === "function" ? options.onCheckField : null;
  const storage = getStorage();
  state.fields = storage ? loadStoredFields(storage) : [];
  bindFieldEvents();
  if (!storage) {
    setFieldsStatus("当前浏览器无法使用本地存储，地块将无法保存。请检查浏览器隐私设置或使用普通窗口。", "warning");
  }
  renderSavedPolygons();
  renderDraft();
  renderFieldsList();
  syncFieldControls();
}
