import {
  statusMeta,
  formatNumber,
  formatDateShort,
  formatWeekday,
  formatMYT,
  escapeHtml,
  trimText,
} from "./core.mjs";
import {
  MALAYSIA_VIEW_BOUNDS,
  coordinateCandidate,
  fetchLocationOutlook,
  formatCoordinatePair,
  parseCoordinateTarget,
  reverseGeocodeMalaysia,
  searchMalaysiaPlaces,
} from "./location.mjs";

const state = {
  deferredInstallPrompt: null,
  toastTimer: null,
  locationController: null,
  locationSerial: 0,
  locationCandidates: [],
  locationSelectedIndex: -1,
  locationMap: null,
  locationMarker: null,
  locationMapSelected: null,
  lastReport: null,
  activeDaysModelKey: "best_match",
};

const $ = (id) => document.getElementById(id);
const text = (value, fallback = "—") => (value === null || value === undefined || value === "" ? fallback : String(value));

function toFinite(value) {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : null;
}

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 4200);
}

function updateConnection(forceOnline) {
  const online = typeof forceOnline === "boolean" ? forceOnline : navigator.onLine;
  const chip = $("connection-chip");
  chip.classList.toggle("is-online", online);
  chip.classList.toggle("is-offline", !online);
  $("connection-text").textContent = online ? "已联网" : "离线 · 需要联网";
}

function setLocationStatus(message, tone = "info") {
  const box = $("location-status");
  box.textContent = message || "";
  box.dataset.tone = tone;
  box.hidden = !message;
}

function updateLocationResetVisibility() {
  const active = Boolean(state.locationController)
    || Boolean($("location-input").value.trim())
    || Boolean(state.locationMapSelected)
    || !$("location-candidates").hidden
    || !$("location-result").hidden;
  $("location-reset").hidden = !active;
}

function setLocationBusy(busy) {
  const submit = $("location-submit");
  submit.disabled = busy;
  submit.classList.toggle("is-loading", busy);
  submit.setAttribute("aria-busy", busy ? "true" : "false");
  $("location-submit-label").textContent = busy ? "查询中…" : "查询";
  const mapApply = $("location-map-apply");
  mapApply.disabled = busy;
  mapApply.textContent = busy ? "查询中…" : "用此坐标查询";
  updateLocationResetVisibility();
}

function setLocationCandidatesDisabled(disabled) {
  $("location-candidates").querySelectorAll("button[data-candidate-index]").forEach((button) => {
    button.disabled = disabled;
  });
}

function cancelLocationRequest() {
  if (state.locationController) state.locationController.abort();
  state.locationController = null;
  state.locationSerial += 1;
}

function startLocationRequest() {
  cancelLocationRequest();
  state.locationController = new AbortController();
  return { serial: state.locationSerial, signal: state.locationController.signal };
}

function clearLocationOutcome() {
  state.locationCandidates = [];
  state.locationSelectedIndex = -1;
  state.lastReport = null;
  state.activeDaysModelKey = "best_match";
  const candidates = $("location-candidates");
  candidates.hidden = true;
  candidates.innerHTML = "";
  const result = $("location-result");
  result.hidden = true;
  result.innerHTML = "";
}

function locationErrorText(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback;
}

const LOCATION_MAP_HINT = "放大后可点选更具体的位置；坐标保留 5 位小数（约 1 米精度）。";
const LOCATION_MAP_SELECTED_HINT = "可拖动图钉微调；点“用此坐标查询”获取 15 天少雨速查。";

function locationMapCoordinateLabel(latitude, longitude) {
  const lat = `${Math.abs(latitude).toFixed(5)}°${latitude >= 0 ? "N" : "S"}`;
  const lon = `${Math.abs(longitude).toFixed(5)}°${longitude >= 0 ? "E" : "W"}`;
  return `${lat}, ${lon}`;
}

function revealLocationElement(element) {
  if (!(element instanceof HTMLElement) || element.hidden) return;
  const rect = element.getBoundingClientRect();
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
  if (!viewportHeight) return;
  if (rect.top < 0 || rect.top > viewportHeight - 140) {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    element.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }
}

function syncUrlWithPlace(place) {
  if (!window.history?.replaceState) return;
  const lat = toFinite(place?.latitude);
  const lon = toFinite(place?.longitude);
  if (lat === null || lon === null) return;
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("lat", lat.toFixed(5));
  url.searchParams.set("lon", lon.toFixed(5));
  if (place?.name && place.name !== "地图选点" && place.name !== "坐标点") {
    url.searchParams.set("name", String(place.name));
  }
  window.history.replaceState(null, "", url.toString());
}

function syncUrlWithQuery(query) {
  if (!window.history?.replaceState) return;
  const cleaned = String(query ?? "").trim();
  if (!cleaned) return;
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("q", cleaned);
  window.history.replaceState(null, "", url.toString());
}

function clearUrlState() {
  if (!window.history?.replaceState) return;
  const url = new URL(window.location.href);
  if (!url.search && !url.hash) return;
  url.search = "";
  url.hash = "";
  window.history.replaceState(null, "", url.pathname);
}

function fitLocationMapToMalaysia({ animate = false } = {}) {
  const map = state.locationMap;
  if (!map) return;
  map.invalidateSize({ animate: false, pan: false });
  map.fitBounds([
    [MALAYSIA_VIEW_BOUNDS.minLatitude, MALAYSIA_VIEW_BOUNDS.minLongitude],
    [MALAYSIA_VIEW_BOUNDS.maxLatitude, MALAYSIA_VIEW_BOUNDS.maxLongitude],
  ], { padding: [10, 10], animate });
}

function initializeLocationMap() {
  if (state.locationMap) {
    fitLocationMapToMalaysia();
    return;
  }
  const container = $("location-map");
  const fallback = $("location-map-fallback");
  if (!container || !fallback) return;
  const L = window.L;
  if (!L || typeof L.map !== "function" || typeof L.tileLayer !== "function" || typeof L.marker !== "function") {
    container.hidden = true;
    fallback.hidden = false;
    return;
  }
  try {
    const map = L.map(container, {
      scrollWheelZoom: false,
      minZoom: 4,
      maxZoom: 19,
      zoomControl: true,
    });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);
    map.on("click", handleLocationMapClick);
    state.locationMap = map;
    fitLocationMapToMalaysia();
    if (state.locationMapSelected) setLocationMapPoint(state.locationMapSelected);
  } catch (error) {
    console.warn("Leaflet map initialization failed:", error);
    state.locationMap = null;
    container.hidden = true;
    fallback.hidden = false;
  }
}

function setLocationMapPoint(place, { updateInput = false, center = false } = {}) {
  const latitude = toFinite(place?.latitude);
  const longitude = toFinite(place?.longitude);
  if (latitude === null || longitude === null) return null;
  let candidate;
  try {
    candidate = coordinateCandidate(latitude, longitude);
  } catch {
    return null;
  }
  state.locationMapSelected = candidate;
  const map = state.locationMap;
  if (map && window.L) {
    const latlng = [candidate.latitude, candidate.longitude];
    if (!state.locationMarker) {
      const marker = window.L.marker(latlng, {
        draggable: true,
        keyboard: true,
        title: "已选位置，可拖动图钉微调",
        alt: "地图上选中的位置图钉（可拖动）",
        bubblingMouseEvents: false,
      }).addTo(map);
      marker.on("dragend", handleLocationMarkerDragEnd);
      state.locationMarker = marker;
    } else {
      state.locationMarker.setLatLng(latlng);
    }
    if (center) {
      map.setView(latlng, Math.max(map.getZoom(), 9), { animate: true });
    }
  }
  $("location-map-coordinate").textContent = `已选坐标：${locationMapCoordinateLabel(candidate.latitude, candidate.longitude)}`;
  $("location-map-hint").textContent = LOCATION_MAP_SELECTED_HINT;
  const apply = $("location-map-apply");
  apply.hidden = false;
  if (updateInput) {
    $("location-input").value = formatCoordinatePair(candidate.latitude, candidate.longitude);
  }
  updateLocationResetVisibility();
  return candidate;
}

function clearLocationMapSelection({ restoreView = true } = {}) {
  state.locationMapSelected = null;
  if (state.locationMarker) {
    state.locationMarker.remove();
    state.locationMarker = null;
  }
  $("location-map-coordinate").textContent = "尚未选点";
  $("location-map-hint").textContent = LOCATION_MAP_HINT;
  const apply = $("location-map-apply");
  apply.hidden = true;
  apply.disabled = false;
  apply.textContent = "用此坐标查询";
  if (restoreView) fitLocationMapToMalaysia();
  updateLocationResetVisibility();
}

function acceptLocationMapChoice(candidate, message) {
  cancelLocationRequest();
  clearLocationOutcome();
  $("location-empty").hidden = true;
  setLocationBusy(false);
  setLocationMapPoint(candidate, { updateInput: true });
  setLocationStatus(message, "info");
}

function handleLocationMapClick(event) {
  const latitude = toFinite(event?.latlng?.lat);
  const longitude = toFinite(event?.latlng?.lng);
  if (latitude === null || longitude === null) return;
  let candidate;
  try {
    candidate = coordinateCandidate(latitude, longitude);
  } catch (error) {
    setLocationStatus(`${locationErrorText(error, "该位置不可用。")} 请在地图的马来西亚范围内重新选点。`, "warning");
    return;
  }
  acceptLocationMapChoice(candidate, "已按地图选点更新坐标。可拖动图钉微调，再点下方“用此坐标查询”。");
}

function handleLocationMarkerDragEnd() {
  const marker = state.locationMarker;
  if (!marker) return;
  const latlng = marker.getLatLng();
  const previous = state.locationMapSelected;
  let candidate;
  try {
    candidate = coordinateCandidate(latlng?.lat, latlng?.lng);
  } catch (error) {
    if (previous) marker.setLatLng([previous.latitude, previous.longitude]);
    setLocationStatus(`${locationErrorText(error, "该位置不可用。")} 请把图钉拖回马来西亚范围内。`, "warning");
    return;
  }
  acceptLocationMapChoice(candidate, "已按图钉位置更新坐标。可继续微调，再点下方“用此坐标查询”。");
}

function handleLocationMapApply() {
  const candidate = state.locationMapSelected;
  if (!candidate) return;
  const request = startLocationRequest();
  clearLocationOutcome();
  $("location-empty").hidden = true;
  void loadLocationOutlook(candidate, request);
}

function locationCandidateSourceLabel(candidate) {
  if (candidate?.source === "open-meteo") return "Open-Meteo 地名";
  if (candidate?.source === "coordinates") return "坐标";
  if (candidate?.source === "google-maps") return "Google Maps 链接";
  return "OpenStreetMap";
}

function renderLocationCandidates() {
  const box = $("location-candidates");
  const candidates = state.locationCandidates;
  const multiple = candidates.length > 1;
  box.innerHTML = `
    <div class="location-candidates-head">
      <strong>${multiple ? `${candidates.length} 个匹配地点` : "匹配地点"}</strong>
      <span>仅显示马来西亚范围内地点；同名地点请按详细地址或坐标确认</span>
    </div>
    <div class="location-candidate-list" role="group" aria-label="马来西亚地点候选">
      ${candidates.map((candidate, index) => {
        const selected = index === state.locationSelectedIndex;
        const lat = toFinite(candidate.latitude);
        const lon = toFinite(candidate.longitude);
        const coordinates = lat === null || lon === null ? "坐标缺失" : `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
        const detail = trimText(String(candidate.detail || coordinates), 190);
        return `
          <button class="location-candidate ${selected ? "is-selected" : ""}" type="button" data-candidate-index="${index}" aria-pressed="${selected ? "true" : "false"}">
            <span class="location-candidate-dot" aria-hidden="true"></span>
            <span class="location-candidate-copy">
              <strong>${escapeHtml(candidate.name)}</strong>
              <small>${escapeHtml(detail)}</small>
            </span>
            <span class="location-candidate-meta">
              <span class="location-candidate-source">${escapeHtml(locationCandidateSourceLabel(candidate))}</span>
              <span class="location-candidate-coords">${escapeHtml(coordinates)}</span>
            </span>
          </button>`;
      }).join("")}
    </div>`;
  box.hidden = false;
}

function locationCurrentTime(value) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(value || ""));
  return match ? `${match[1]} ${match[2]}` : "当前";
}

function locationVerdictCopy(report) {
  const count = toFinite(report.criteria_met) ?? 0;
  if (report.status === "ALERT") {
    return `未来 15 天五项少雨判据全部成立，累计约 ${formatNumber(report.total_mm)} mm。这是模型估算，请继续留意最新预报与现场雨情。`;
  }
  if (report.status === "WATCH") {
    if (report.warning) {
      return `目前有 ${count}/5 项判据成立；历史同期数据未参与，本次最多只按四项评估，仍属少雨观察，不是五项齐备的少雨警报。`;
    }
    return `已有 ${count}/5 项成立，属于少雨观察；只有五项同时成立才是少雨警报。`;
  }
  return `目前有 ${count}/5 项判据成立，没有同时出现五项少雨信号。这只是模型估算，不是正式警报。`;
}

function locationHistoryNote(report) {
  const baseline = report.baseline || {};
  if (baseline.available) {
    return `历史同期：ERA5 再分析 1991–2020 年共 ${baseline.sampleCount} 个同月同日 15 天窗口（跳过 2 月 29 日）；本轮累计排在第 ${formatNumber(report.history_percentile)} 百分位。历史为格点估算，不是本站雨量计。`;
  }
  const notice = String(baseline.notice || "历史同期样本不足或暂时不可用").replace(/[。；\s]+$/g, "");
  return `历史同期：${notice}。本次只有前四项可评估，最高只能判为少雨观察，不会触发五项齐备的少雨警报。`;
}

function updateDaysScrollButtons(scroller) {
  const prevBtn = $("days-scroll-prev");
  const nextBtn = $("days-scroll-next");
  if (!scroller || !prevBtn || !nextBtn) return;
  const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
  const canScroll = maxScroll > 4;
  prevBtn.hidden = !canScroll;
  nextBtn.hidden = !canScroll;
  prevBtn.disabled = scroller.scrollLeft <= 2;
  nextBtn.disabled = scroller.scrollLeft >= maxScroll - 2;
}

function bindDaysScrollControls() {
  const scroller = $("location-days-scroll");
  const prevBtn = $("days-scroll-prev");
  const nextBtn = $("days-scroll-next");
  if (!scroller || !prevBtn || !nextBtn) return;
  const step = () => Math.max(180, Math.round(scroller.clientWidth * 0.7));
  const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  prevBtn.addEventListener("click", () => {
    scroller.scrollBy({ left: -step(), behavior: reduceMotion() ? "auto" : "smooth" });
  });
  nextBtn.addEventListener("click", () => {
    scroller.scrollBy({ left: step(), behavior: reduceMotion() ? "auto" : "smooth" });
  });
  scroller.addEventListener("scroll", () => updateDaysScrollButtons(scroller), { passive: true });
  window.requestAnimationFrame(() => updateDaysScrollButtons(scroller));
}

function buildDailyCardsHtml(days, { hasPop = true } = {}) {
  const safeDays = Array.isArray(days) ? days : [];
  const maxMm = Math.max(1, ...safeDays.map((day) => toFinite(day.precipitationMm) ?? 0));
  return safeDays.map((day) => {
    const mm = toFinite(day.precipitationMm);
    const pop = toFinite(day.popMaxPct);
    const isRain = Boolean(day.isRainDay);
    const safeMm = mm === null ? 0 : Math.max(0, mm);
    const barHeight = Math.max(4, Math.round(4 + 34 * Math.min(1, safeMm / maxMm)));
    const popLabel = !hasPop
      ? "集合均值"
      : pop === null
        ? "概率 —"
        : `概率 ${Math.round(pop)}%`;
    const popAria = !hasPop
      ? "集合均值不含概率"
      : pop === null
        ? "降雨概率缺失"
        : `降雨概率 ${Math.round(pop)}%`;
    const aria = `${formatDateShort(day.date)} ${formatWeekday(day.date)}，${mm === null ? "雨量缺失" : `${formatNumber(mm)} 毫米`}，${popAria}，${isRain ? "雨日" : "非雨日"}`;
    return `
      <div class="location-day ${isRain ? "is-rain" : ""}" role="listitem" aria-label="${escapeHtml(aria)}">
        <span class="location-day-date">${escapeHtml(formatDateShort(day.date))}<small>${escapeHtml(formatWeekday(day.date))}</small></span>
        <span class="location-day-bar-track" aria-hidden="true">
          <span class="location-day-bar" style="height:${barHeight}px"></span>
        </span>
        <strong>${escapeHtml(formatNumber(mm))}<small>mm</small></strong>
        <span class="location-day-pop">${escapeHtml(popLabel)}</span>
      </div>`;
  }).join("");
}

function renderModelComparisonHtml(modelComparison, activeKey) {
  const models = Array.isArray(modelComparison?.models) ? modelComparison.models : [];
  if (!models.length) return "";
  const consensus = modelComparison?.consensus || {};
  const windowDays = toFinite(consensus.window_days) ?? 15;
  const wn3Model = models.find((model) => model.key === "google_weathernext3_ensemble_mean");
  const availableTotals = models
    .filter((model) => model.available && typeof model.total_mm === "number")
    .map((model) => model.total_mm);
  const maxModelMm = Math.max(1, ...availableTotals);

  const delta = toFinite(consensus.primary_vs_wn3_diff_mm);
  const deltaText = wn3Model?.is_partial
    ? `WeatherNext 3 仅覆盖 ${wn3Model.coverage_days}/${wn3Model.window_days} 天，不参与 ${windowDays} 天差值`
    : delta === null
      ? "WeatherNext 3 本次暂不可用"
      : delta === 0
        ? "WeatherNext 3 与主参考持平"
        : `WeatherNext 3 较主参考 ${delta > 0 ? `+${formatNumber(delta)}` : formatNumber(delta)} mm`;

  const agreementTone = consensus.agreement_tone || "neutral";
  const rangeText = consensus.min_total_mm !== null && consensus.max_total_mm !== null
    ? `${formatNumber(consensus.min_total_mm)}–${formatNumber(consensus.max_total_mm)} mm`
    : "—";
  const comparableCount = toFinite(consensus.comparable_count) ?? availableTotals.length;
  const partialCount = toFinite(consensus.partial_count) ?? 0;
  const countText = partialCount > 0
    ? `${comparableCount}/${models.length} 个模型完整覆盖 ${windowDays} 天`
    : `${consensus.available_count || 0}/${models.length} 个模型可用`;

  const rowsHtml = models.map((model) => {
    const isWn3 = model.key === "google_weathernext3_ensemble_mean";
    const isActive = model.key === activeKey;
    const isPartial = Boolean(model.is_partial);
    const badgeClass = model.isPrimary ? "is-primary" : isWn3 ? "is-ai" : "is-nwp";
    if (!model.available) {
      return `
        <div class="model-row is-unavailable" role="listitem">
          <div class="model-row-name">
            <div class="model-row-title">
              <strong>${escapeHtml(model.label)}</strong>
              <span class="model-tag ${badgeClass}">${escapeHtml(model.badge)}</span>
            </div>
            <small>${escapeHtml(model.error || "暂时无法获取数据")}</small>
          </div>
          <div class="model-row-unavail">本次不可用（不影响主判据）</div>
        </div>`;
    }
    const meta = statusMeta(model.status);
    const totalMm = toFinite(model.total_mm) ?? 0;
    const pct = Math.max(4, Math.min(100, Math.round((totalMm / maxModelMm) * 100)));
    const coverage = `${model.coverage_days || 0}/${model.window_days || windowDays} 天`;
    const criteriaText = isPartial
      ? ""
      : model.comparable_criteria_total < 5
        ? `${model.criteria_met}/${model.comparable_criteria_total} 项`
        : `${model.criteria_met}/5 项`;
    const histText = model.history_percentile === null ? "—" : `P${formatNumber(model.history_percentile)}`;
    const subtitle = model.notice ? `${model.subtitle} · ${model.notice}` : model.subtitle;
    const statusPill = isPartial
      ? `<span class="model-status-pill" data-tone="partial">部分可用 · ${escapeHtml(coverage)}</span>`
      : `<span class="model-status-pill" data-tone="${escapeHtml(meta.tone)}">${escapeHtml(meta.title)} · ${escapeHtml(criteriaText)}</span>`;
    const stats = isPartial
      ? `
          <span>雨日 <b>${escapeHtml(text(model.rainy_days))} 天</b></span>
          <span>最长无雨 <b>${escapeHtml(text(model.max_dry_streak_days))} 天</b></span>`
      : `
          <span>雨日 <b>${escapeHtml(text(model.rainy_days))} 天</b></span>
          <span>最长无雨 <b>${escapeHtml(text(model.max_dry_streak_days))} 天</b></span>
          <span>历史分位 <b>${escapeHtml(histText)}</b></span>`;
    return `
      <button class="model-row ${isActive ? "is-active" : ""} ${isWn3 ? "is-wn3" : ""} ${isPartial ? "is-partial" : ""}" type="button" data-model-switch="${escapeHtml(model.key)}" aria-pressed="${isActive ? "true" : "false"}" title="点击切换下方逐日雨量图">
        <div class="model-row-name">
          <div class="model-row-title">
            <strong>${escapeHtml(model.label)}</strong>
            <span class="model-tag ${badgeClass}">${escapeHtml(model.badge)}</span>
          </div>
          <small>${escapeHtml(subtitle)}</small>
        </div>
        <div class="model-row-total">
          <div class="model-row-total-head">
            <strong>${escapeHtml(formatNumber(totalMm))}<small>mm</small></strong>
            ${statusPill}
          </div>
          <div class="model-compare-bar-track" aria-hidden="true">
            <span class="model-compare-bar ${badgeClass}" style="width:${pct}%"></span>
          </div>
        </div>
        <div class="model-row-stats">${stats}</div>
      </button>`;
  }).join("");

  return `
    <div class="location-subhead model-compare-head">
      <h3>多模型预报对比（含 WeatherNext 3）</h3>
      <span>点击任一模型可切换下方逐日雨量</span>
    </div>
    <div class="model-consensus" data-tone="${escapeHtml(agreementTone)}">
      <div class="model-consensus-main">
        <span class="model-consensus-pill" data-tone="${escapeHtml(agreementTone)}">${escapeHtml(consensus.agreement || "单模型")}</span>
        <strong>${escapeHtml(countText)}</strong>
        <span>${windowDays} 天均值 <b>${escapeHtml(formatNumber(consensus.avg_total_mm))} mm</b></span>
        <span>区间 <b>${escapeHtml(rangeText)}</b></span>
      </div>
      <span class="model-consensus-diff">${escapeHtml(deltaText)}</span>
    </div>
    <p class="model-consensus-note">共识是速读辅助：只统计完整覆盖 ${windowDays} 天的模型，比较各模型的少雨状态和 ${windowDays} 天累计雨量；主判定仍以上方 best_match 的五项判据为准。</p>
    <div class="model-compare-list" role="group" aria-label="${models.length} 个天气模型的逐日雨量对比">${rowsHtml}</div>`;
}

function getActiveDaysModel(report) {
  const models = Array.isArray(report?.modelComparison?.models) ? report.modelComparison.models : [];
  const chosen = models.find((model) => model.key === state.activeDaysModelKey && model.available);
  if (chosen) return chosen;
  return {
    key: "best_match",
    shortLabel: "best_match",
    label: "Open-Meteo best_match",
    hasPop: true,
    days: Array.isArray(report?.days) ? report.days : [],
  };
}

function daysModelHeading(model) {
  if (!model) return "";
  if (model.is_partial) {
    return `${model.shortLabel || model.label} · 仅 ${model.coverage_days}/${model.window_days} 天`;
  }
  return model.shortLabel || model.label || "";
}

function updateActiveDaysModelView(modelKey) {
  const report = state.lastReport;
  if (!report) return;
  const models = Array.isArray(report.modelComparison?.models) ? report.modelComparison.models : [];
  const target = models.find((model) => model.key === modelKey && model.available);
  if (!target) return;
  state.activeDaysModelKey = modelKey;
  const result = $("location-result");
  const list = result.querySelector(".location-days-list");
  if (list) list.innerHTML = buildDailyCardsHtml(target.days, { hasPop: target.hasPop });
  const heading = result.querySelector(".location-days-model-label");
  if (heading) heading.textContent = daysModelHeading(target);
  result.querySelectorAll("[data-model-switch]").forEach((button) => {
    const active = button.dataset.modelSwitch === modelKey;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
  const scroller = $("location-days-scroll");
  if (scroller) {
    scroller.scrollLeft = 0;
    window.requestAnimationFrame(() => updateDaysScrollButtons(scroller));
  }
}

function bindModelSwitchControls() {
  const result = $("location-result");
  result.querySelectorAll("[data-model-switch]").forEach((button) => {
    button.addEventListener("click", () => {
      const key = button.dataset.modelSwitch;
      if (key) updateActiveDaysModelView(key);
    });
  });
}

function renderLocationReport(report) {
  state.lastReport = report;
  const current = report.current || {};
  const meta = statusMeta(report.status);
  const criteria = Array.isArray(report.criteria) ? report.criteria : [];
  const place = report.place || {};
  const met = toFinite(report.criteria_met) ?? criteria.filter((criterion) => criterion.passed).length;
  const total = toFinite(report.criteria_total) ?? 5;
  const temperature = toFinite(current.temperatureC);
  const humidity = toFinite(current.humidityPct);
  const wind = toFinite(current.windSpeedKmh);
  const nowRain = toFinite(current.precipitationMm);
  const placeDetail = place.detail || `${formatNumber(place.latitude, 4)}, ${formatNumber(place.longitude, 4)}`;

  const criteriaHtml = criteria.map((item, index) => {
    const passed = Boolean(item.passed);
    const unavailable = item.available === false;
    const stateLabel = passed ? "✓ 成立" : unavailable ? "— 无基准" : "○ 未成立";
    return `
      <li class="criterion ${passed ? "pass" : "fail"}${unavailable ? " is-unavailable" : ""}">
        <div class="criterion-top">
          <span class="criterion-index">${String(index + 1).padStart(2, "0")}</span>
          <span class="criterion-state">${stateLabel}</span>
        </div>
        <h4>${escapeHtml(text(item.label, "未命名判据"))}</h4>
        <p class="criterion-actual">${escapeHtml(text(item.actual_text))}</p>
        <p class="criterion-threshold">阈值：${escapeHtml(text(item.threshold_text))}</p>
      </li>`;
  }).join("");

  const comparisonModels = Array.isArray(report.modelComparison?.models) ? report.modelComparison.models : [];
  const activeModel = getActiveDaysModel(report);
  state.activeDaysModelKey = activeModel.key;
  const daysHtml = buildDailyCardsHtml(activeModel.days, { hasPop: activeModel.hasPop });
  const tabsHtml = comparisonModels.filter((model) => model.available).map((model) => {
    const active = model.key === activeModel.key;
    return `<button class="days-model-tab ${active ? "is-active" : ""}" type="button" data-model-switch="${escapeHtml(model.key)}" aria-pressed="${active ? "true" : "false"}">${escapeHtml(model.shortLabel)}</button>`;
  }).join("");
  const comparisonHtml = renderModelComparisonHtml(report.modelComparison, activeModel.key);

  const warning = report.warning
    ? `<div class="location-warning" role="note"><strong>提示：</strong>${escapeHtml(report.warning)}</div>`
    : "";

  const result = $("location-result");
  result.innerHTML = `
    <div class="location-verdict" data-tone="${escapeHtml(meta.tone)}">
      <div class="location-verdict-main">
        <p class="location-verdict-kicker">地点速查 · ${escapeHtml(placeDetail)}</p>
        <h2>${escapeHtml(text(place.name, "所选地点"))} · ${escapeHtml(meta.title)}</h2>
        <p class="location-verdict-copy">${escapeHtml(locationVerdictCopy(report))}</p>
      </div>
      <div class="location-verdict-score" aria-label="${met} 项判据成立，共 ${total} 项">
        <strong>${met}<span>/${total}</span></strong>
        <span>项判据成立</span>
      </div>
    </div>
    <div class="location-result-body">
      ${warning}
      <div class="location-now">
        <div class="location-now-main">
          <span class="mini-label">${escapeHtml(current.observedAt ? `当前 · ${locationCurrentTime(current.observedAt)} MYT` : "当前")}</span>
          <strong>${escapeHtml(text(current.weatherLabel, "天气 —"))}${temperature === null ? "" : ` · ${formatNumber(temperature)}°C`}</strong>
        </div>
        <div class="location-now-facts">
          <span>湿度 <b>${humidity === null ? "—" : `${Math.round(humidity)}%`}</b></span>
          <span>风速 <b>${wind === null ? "—" : `${formatNumber(wind)} km/h`}</b></span>
          <span>当前雨量 <b>${nowRain === null ? "—" : `${formatNumber(nowRain)} mm`}</b></span>
        </div>
      </div>
      <div class="location-subhead">
        <h3>五项少雨判据</h3>
        <span>${escapeHtml(formatDateShort(report.startDate))} — ${escapeHtml(formatDateShort(report.endDate))} · 15 天（主参考 best_match）</span>
      </div>
      <ol class="criteria-grid location-criteria-list">${criteriaHtml}</ol>
      ${comparisonHtml}
      <div class="location-subhead location-days-head">
        <h3>未来 15 天 · 逐日雨量 <span class="location-days-model-label">${escapeHtml(daysModelHeading(activeModel))}</span></h3>
        <div class="location-days-tools">
          <span class="location-days-legend" aria-hidden="true">
            <span class="legend-chip"><i class="legend-swatch is-rain"></i>雨日 (≥1.0 mm)</span>
            <span class="legend-chip"><i class="legend-swatch is-dry"></i>非雨日 (&lt;1.0 mm)</span>
          </span>
          <span class="location-days-nav">
            <button class="days-scroll-btn" id="days-scroll-prev" type="button" aria-label="向前查看逐日雨量" hidden>‹</button>
            <button class="days-scroll-btn" id="days-scroll-next" type="button" aria-label="向后查看逐日雨量" hidden>›</button>
          </span>
        </div>
      </div>
      ${tabsHtml ? `<div class="days-model-tabs" role="group" aria-label="切换逐日雨量预报模型">${tabsHtml}</div>` : ""}
      <div class="location-days-scroll" id="location-days-scroll" role="region" tabindex="0" aria-label="未来 15 天逐日雨量，可横向滚动">
        <div class="location-days-list" role="list">${daysHtml}</div>
      </div>
      <p class="location-history-note">${escapeHtml(locationHistoryNote(report))}</p>
      <p class="location-credit">地点搜索：OpenStreetMap Nominatim（有匹配时优先），无结果时回退 Open-Meteo 地名库；坐标也可来自经纬度输入、Google Maps 链接解析或 Leaflet + OpenStreetMap 地图选点（Google 链接仅在浏览器本地提取坐标，不调用 Google API）。预报与历史：Open-Meteo best_match（主判据）、Google DeepMind WeatherNext 3 集合均值（经 Open-Meteo Ensemble API）、ECMWF IFS 025 与 ERA5 再分析。数据为模型或格点估算，不是当地雨量计实测。生成于 ${escapeHtml(formatMYT(report.fetchedAt))} MYT。</p>
    </div>`;
  result.hidden = false;
  bindDaysScrollControls();
  bindModelSwitchControls();
}

async function loadLocationOutlook(place, request) {
  setLocationBusy(true);
  setLocationCandidatesDisabled(true);
  $("location-empty").hidden = true;
  const result = $("location-result");
  result.hidden = true;
  result.innerHTML = "";
  setLocationStatus(`正在获取「${place.name}」的 15 天预报与历史同期数据…`, "info");
  try {
    const needsReverse = place.source === "coordinates"
      && (place.name === "地图选点" || place.name === "坐标点");
    const [report, reversed] = await Promise.all([
      fetchLocationOutlook(place, { signal: request.signal }),
      needsReverse
        ? reverseGeocodeMalaysia(place.latitude, place.longitude, { signal: request.signal }).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (request.serial !== state.locationSerial) return;
    state.locationController = null;
    if (reversed && reversed.name) {
      const coordPart = place.detail || locationMapCoordinateLabel(place.latitude, place.longitude);
      report.place = {
        ...report.place,
        name: reversed.name,
        detail: `${reversed.detail} · ${coordPart}`,
      };
    }
    const selectedIndex = state.locationCandidates.findIndex((candidate) => candidate.id === place.id && candidate.source === place.source);
    state.locationSelectedIndex = selectedIndex >= 0 ? selectedIndex : 0;
    renderLocationReport(report);
    const placeLatitude = toFinite(report.place?.latitude);
    const placeLongitude = toFinite(report.place?.longitude);
    if (placeLatitude !== null && placeLongitude !== null) {
      setLocationMapPoint({ latitude: placeLatitude, longitude: placeLongitude }, {
        center: state.locationMap ? state.locationMap.getZoom() < 9 : false,
      });
    }
    syncUrlWithPlace(report.place);
    setLocationBusy(false);
    if (state.locationCandidates.length > 1) {
      renderLocationCandidates();
      setLocationCandidatesDisabled(false);
    } else {
      const candidates = $("location-candidates");
      candidates.hidden = true;
      candidates.innerHTML = "";
    }
    setLocationStatus("", "info");
    updateLocationResetVisibility();
    revealLocationElement(result);
  } catch (error) {
    if (request.serial !== state.locationSerial || error?.name === "AbortError") return;
    state.locationController = null;
    setLocationStatus(`${locationErrorText(error, "地点预报查询失败，请稍后再试。")} 请检查网络后再试一次。`, "error");
    setLocationBusy(false);
    if (state.locationCandidates.length > 1) {
      if ($("location-candidates").hidden) renderLocationCandidates();
      setLocationCandidatesDisabled(false);
    }
    updateLocationResetVisibility();
    revealLocationElement($("location-status"));
  }
}

async function handleLocationSubmit(event) {
  event.preventDefault();
  const query = $("location-input").value;
  const request = startLocationRequest();
  clearLocationOutcome();
  $("location-empty").hidden = true;
  let target;
  try {
    target = parseCoordinateTarget(query);
  } catch (error) {
    cancelLocationRequest();
    clearLocationMapSelection();
    setLocationStatus(locationErrorText(error, "坐标格式不正确。"), "error");
    setLocationBusy(false);
    revealLocationElement($("location-status"));
    return;
  }
  if (target) {
    clearLocationMapSelection({ restoreView: false });
    $("location-input").value = formatCoordinatePair(target.latitude, target.longitude);
    setLocationMapPoint(target, { center: true });
    setLocationStatus("已识别坐标，正在获取 15 天预报与历史同期数据…", "info");
    await loadLocationOutlook(target, request);
    return;
  }
  clearLocationMapSelection();
  setLocationBusy(true);
  setLocationStatus("正在马来西亚范围内查找地点…", "info");
  try {
    const candidates = await searchMalaysiaPlaces(query, { signal: request.signal });
    if (request.serial !== state.locationSerial) return;
    state.locationCandidates = candidates;
    if (candidates.length === 0) {
      state.locationController = null;
      const shownQuery = String(query || "").trim();
      setLocationStatus(`没有在马来西亚范围内找到“${shownQuery}”。请换一个城市、城镇或新村名，也可以尝试英文或马来文，或直接在地图上选点。`, "warning");
      setLocationBusy(false);
      revealLocationElement($("location-status"));
      updateLocationResetVisibility();
      return;
    }
    if (candidates.length === 1) {
      state.locationSelectedIndex = 0;
      await loadLocationOutlook(candidates[0], request);
      return;
    }
    state.locationSelectedIndex = -1;
    renderLocationCandidates();
    syncUrlWithQuery(query);
    setLocationStatus(`找到 ${candidates.length} 个匹配地点，请选择一个具体地点。`, "info");
    setLocationBusy(false);
    revealLocationElement($("location-candidates"));
    updateLocationResetVisibility();
  } catch (error) {
    if (request.serial !== state.locationSerial || error?.name === "AbortError") return;
    state.locationController = null;
    setLocationStatus(locationErrorText(error, "地点搜索失败，请稍后再试。"), "error");
    setLocationBusy(false);
    revealLocationElement($("location-status"));
    updateLocationResetVisibility();
  }
}

function handleLocationCandidateClick(event) {
  const button = event.target instanceof Element ? event.target.closest("button[data-candidate-index]") : null;
  if (!button || button.disabled) return;
  const index = Number(button.dataset.candidateIndex);
  const candidate = state.locationCandidates[index];
  if (!candidate) return;
  const request = startLocationRequest();
  state.locationSelectedIndex = index;
  renderLocationCandidates();
  setLocationCandidatesDisabled(true);
  updateLocationResetVisibility();
  void loadLocationOutlook(candidate, request);
}

function resetLocationLookup() {
  cancelLocationRequest();
  $("location-input").value = "";
  clearLocationOutcome();
  clearLocationMapSelection();
  clearUrlState();
  $("location-empty").hidden = false;
  setLocationStatus("", "info");
  setLocationBusy(false);
  updateLocationResetVisibility();
  $("location-input").focus();
}

function hydrateFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const lat = toFinite(params.get("lat"));
  const lon = toFinite(params.get("lon"));
  const name = params.get("name")?.trim();
  const q = params.get("q")?.trim();
  if (lat !== null && lon !== null) {
    try {
      const candidate = coordinateCandidate(lat, lon, {
        name: name || "地图选点",
        kind: name ? "coordinates" : "map-pick",
      });
      $("location-input").value = name || formatCoordinatePair(candidate.latitude, candidate.longitude);
      setLocationMapPoint(candidate, { center: true });
      const request = startLocationRequest();
      void loadLocationOutlook(candidate, request);
      return;
    } catch {
      // Invalid or out-of-bounds URL params fall back to the default view.
    }
  }
  if (q) {
    $("location-input").value = q;
    const fakeEvent = { preventDefault() {} };
    void handleLocationSubmit(fakeEvent);
  }
}

function setupLocationLookup() {
  $("location-form").addEventListener("submit", handleLocationSubmit);
  $("location-input").addEventListener("input", updateLocationResetVisibility);
  $("location-reset").addEventListener("click", resetLocationLookup);
  $("location-candidates").addEventListener("click", handleLocationCandidateClick);
  $("location-map-apply").addEventListener("click", handleLocationMapApply);
  window.addEventListener("resize", () => {
    const scroller = $("location-days-scroll");
    if (scroller) updateDaysScrollButtons(scroller);
  }, { passive: true });
  initializeLocationMap();
  hydrateFromUrl();
}

function setupActions() {
  $("install-button").addEventListener("click", async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    try {
      await state.deferredInstallPrompt.userChoice;
    } finally {
      state.deferredInstallPrompt = null;
      $("install-button").hidden = true;
    }
  });

  window.addEventListener("online", () => {
    updateConnection(true);
    showToast("网络已恢复，可以继续查询地点。");
  });
  window.addEventListener("offline", () => {
    updateConnection(false);
    showToast("目前离线，查询地点需要联网。");
  });
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    $("install-button").hidden = false;
  });
  window.addEventListener("appinstalled", () => {
    state.deferredInstallPrompt = null;
    $("install-button").hidden = true;
    showToast("已安装到主屏幕，可以像 App 一样打开。");
  });
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      console.warn("Service worker registration failed:", error);
    });
  });
}

function start() {
  setupActions();
  setupLocationLookup();
  updateConnection(navigator.onLine);
  registerServiceWorker();
}

start();
