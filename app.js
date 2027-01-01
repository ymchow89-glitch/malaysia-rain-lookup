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
  normalizeOpenWeatherApiKey,
  parseCoordinateTarget,
  rainIntensityBand,
  reverseGeocodeMalaysia,
  searchMalaysiaPlaces,
} from "./location.mjs";
import { createRainScene } from "./rain-animation.mjs";
import { setupFieldPlots } from "./field-ui.mjs";
import { fieldQueryPoint, formatAreaMu } from "./fields.mjs";
import { getLanguage, initLanguage, setLanguage, LANGUAGE_TITLE_HTML } from "./i18n.mjs";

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
  locationQuery: "",
  activeDaysModelKey: "best_match",
  rainScene: null,
  rainDay: null,
  rainHours: null,
  rainHour: 0,
  rainPlaying: false,
  rainTimer: null,
  openWeatherApiKey: "",
  openWeatherStatus: null,
  openWeatherRevealDiagnosis: false,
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
  destroyRainExperience();
  state.openWeatherStatus = null;
  updateOpenWeatherSettings();
  state.locationCandidates = [];
  state.locationSelectedIndex = -1;
  state.lastReport = null;
  state.activeDaysModelKey = "best_match";
  const candidates = $("location-candidates");
  candidates.hidden = true;
  candidates.innerHTML = "";
  state.locationQuery = "";
  const result = $("location-result");
  result.hidden = true;
  result.innerHTML = "";
}

function locationErrorText(error, fallback) {
  return error instanceof Error && error.message ? error.message : fallback;
}

const OPENWEATHER_STORAGE_KEY = "malaysia-rain-openweather-key";

const OPENWEATHER_GUIDANCE = {
  "key-or-access": "请按顺序排查：确认粘贴的是完整 API key；新创建的 key 最长约 2 小时后才生效；使用 One Call 3.0 时请检查该订阅是否已启用。",
  "rate-limit": "OpenWeather 的请求次数或额度已用尽。请查看 OpenWeather 控制台中的套餐与用量，稍后重试。",
  network: "无法连接 OpenWeather，请检查网络连接后重试。",
  "invalid-data": "OpenWeather 返回的内容无法解析为每日雨量，请稍后重试。",
  "http-error": "OpenWeather 暂时不可用，请稍后重试。",
  unavailable: "OpenWeather 暂时不可用，请稍后重试。",
  "invalid-key": "请检查 API key 是否完整，且没有多余空格。",
  limited: "One Call 3.0 通常需要单独订阅；当前已自动改用 Forecast 5 天接口（3 小时聚合）。",
};

function openWeatherBadgeInfo(connected, status) {
  if (!connected) return { state: "disconnected", label: "未连接" };
  if (!status || status.state === "unconfigured") return { state: "pending", label: "待验证" };
  if (status.state === "connected") return { state: "connected", label: "已连接" };
  if (status.state === "limited") return { state: "limited", label: "已连接 · 部分天数" };
  if (status.state === "failed" || status.state === "invalid-key") return { state: "error", label: "连接失败" };
  return { state: "pending", label: "待验证" };
}

function renderOpenWeatherDiagnosis() {
  const box = $("openweather-diagnosis");
  if (!box) return;
  const status = state.openWeatherStatus;
  const diagnostic = Boolean(state.openWeatherApiKey)
    && Boolean(status)
    && (status.state === "failed" || status.state === "invalid-key" || status.state === "limited");
  box.hidden = !diagnostic;
  if (!diagnostic) return;
  const detailRow = $("openweather-diagnosis-detail");
  const detailText = typeof status.detail === "string" ? status.detail.trim() : "";
  detailRow.hidden = !detailText;
  $("openweather-diagnosis-detail-text").textContent = detailText;
  $("openweather-diagnosis-guidance").textContent = status.state === "limited"
    ? OPENWEATHER_GUIDANCE.limited
    : OPENWEATHER_GUIDANCE[status.failureCode] || OPENWEATHER_GUIDANCE.unavailable;
}

function updateOpenWeatherBadge() {
  const connected = Boolean(state.openWeatherApiKey);
  const badge = $("openweather-state");
  const info = openWeatherBadgeInfo(connected, state.openWeatherStatus);
  badge.textContent = info.label;
  badge.dataset.state = info.state;
  $("openweather-remove").hidden = !connected;
  $("openweather-key-input").placeholder = connected
    ? "输入新的 API key 以替换"
    : "粘贴 OpenWeather API key";
  renderOpenWeatherDiagnosis();
}

function updateOpenWeatherSettings(message = "", tone = "") {
  updateOpenWeatherBadge();
  const status = $("openweather-status");
  status.textContent = message;
  status.dataset.tone = tone;
}

function syncOpenWeatherFromReport(report) {
  const status = report?.openWeather;
  if (!status) {
    state.openWeatherStatus = null;
    updateOpenWeatherBadge();
    return;
  }
  state.openWeatherStatus = status;
  if (!state.openWeatherApiKey) {
    updateOpenWeatherBadge();
    return;
  }
  const tone = status.state === "connected" ? "success" : status.state === "limited" ? "warning" : "error";
  updateOpenWeatherSettings(status.message || "", tone);
  const details = $("openweather-settings");
  const reveal = status.state === "failed"
    || status.state === "invalid-key"
    || (status.state === "limited" && state.openWeatherRevealDiagnosis);
  if (details && reveal) details.open = true;
  state.openWeatherRevealDiagnosis = false;
}

function loadOpenWeatherApiKey() {
  let stored = "";
  try {
    stored = window.localStorage.getItem(OPENWEATHER_STORAGE_KEY) || "";
  } catch {
    stored = "";
  }
  try {
    state.openWeatherApiKey = stored ? normalizeOpenWeatherApiKey(stored) : "";
  } catch {
    state.openWeatherApiKey = "";
  }
}

function requeryAfterOpenWeatherChange() {
  const place = state.lastReport?.place;
  if (!place) return false;
  const request = startLocationRequest();
  clearLocationOutcome();
  $("location-empty").hidden = true;
  void loadLocationOutlook(place, request);
  return true;
}

function setupOpenWeatherSettings() {
  loadOpenWeatherApiKey();
  updateOpenWeatherSettings();
  $("openweather-form").addEventListener("submit", (event) => {
    event.preventDefault();
    let key;
    try {
      key = normalizeOpenWeatherApiKey($("openweather-key-input").value);
    } catch (error) {
      updateOpenWeatherSettings(
        locationErrorText(error, "OpenWeather API key 格式不正确，请检查后重试。"),
        "error",
      );
      return;
    }
    let stored = true;
    try {
      window.localStorage.setItem(OPENWEATHER_STORAGE_KEY, key);
    } catch {
      stored = false;
    }
    state.openWeatherApiKey = key;
    state.openWeatherStatus = null;
    state.openWeatherRevealDiagnosis = Boolean(state.lastReport?.place);
    $("openweather-key-input").value = "";
    const requerying = requeryAfterOpenWeatherChange();
    updateOpenWeatherSettings(
      stored
        ? (requerying
          ? "已在本机保存 OpenWeather API key，正在验证并刷新当前地点…"
          : "已在本机保存 OpenWeather API key。请先查询一个地点，以验证能否使用。")
        : (requerying
          ? "浏览器不允许保存本地设置；正在用当前页面的 API key 验证…"
          : "浏览器不允许保存本地设置；OpenWeather API key 仅在本次打开页面有效。请先查询一个地点来验证。"),
      stored ? "success" : "warning",
    );
  });
  $("openweather-remove").addEventListener("click", () => {
    state.openWeatherApiKey = "";
    state.openWeatherStatus = null;
    state.openWeatherRevealDiagnosis = false;
    $("openweather-key-input").value = "";
    try {
      window.localStorage.removeItem(OPENWEATHER_STORAGE_KEY);
    } catch {
      // The in-memory key is still cleared below.
    }
    requeryAfterOpenWeatherChange();
    updateOpenWeatherSettings("OpenWeather API key 已移除。", "success");
  });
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
    return `未来 15 天四项少雨判据全部成立，累计约 ${formatNumber(report.total_mm)} mm。这是模型估算，请继续留意最新预报与现场雨情。`;
  }
  if (report.status === "WATCH") {
    return `已有 ${count}/4 项成立，属于少雨观察；只有四项同时成立才是少雨警报。`;
  }
  return `目前有 ${count}/4 项判据成立，没有同时出现四项少雨信号。这只是模型估算，不是正式警报。`;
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

function dailyPeakPresentation(day) {
  const peakHour = toFinite(day.peakHour);
  const peakMm = toFinite(day.peakPrecipitationMm);
  if (peakMm !== null && peakMm <= 0) {
    return { label: "无雨", aria: "逐小时雨量均为 0" };
  }
  if (peakMm !== null && peakHour !== null && Number.isInteger(peakHour) && peakHour >= 0 && peakHour <= 23) {
    const time = `${String(peakHour).padStart(2, "0")}:00`;
    return {
      label: `${day.isRainDay ? "雨峰" : "零星"} ${time}`,
      aria: `当天最大小时雨量在 ${time}，${formatNumber(peakMm)} 毫米`,
    };
  }
  return { label: "时段 —", aria: "雨峰时段缺失" };
}

function buildDailyCardsHtml(days, { isEnsembleMean = false } = {}) {
  const safeDays = Array.isArray(days) ? days : [];
  const maxMm = Math.max(1, ...safeDays.map((day) => toFinite(day.precipitationMm) ?? 0));
  return safeDays.map((day) => {
    const mm = toFinite(day.precipitationMm);
    const pop = toFinite(day.popMaxPct);
    const isRain = Boolean(day.isRainDay);
    const safeMm = mm === null ? 0 : Math.max(0, mm);
    const barHeight = Math.max(4, Math.round(4 + 34 * Math.min(1, safeMm / maxMm)));
    const popLabel = isEnsembleMean
      ? "集合均值"
      : pop === null
        ? "概率 —"
        : `概率 ${Math.round(pop)}%`;
    const popAria = isEnsembleMean
      ? "集合均值不含概率"
      : pop === null
        ? "降雨概率缺失"
        : `降雨概率 ${Math.round(pop)}%`;
    const peak = dailyPeakPresentation(day);
    const aria = [formatDateShort(day.date), formatWeekday(day.date), mm === null ? "雨量缺失" : `${formatNumber(mm)} 毫米`, peak.aria, popAria, isRain ? "雨日" : "非雨日", "点击查看当天降雨动画"].join(" · ");
    return `
      <button type="button" class="location-day ${isRain ? "is-rain" : ""}" data-rain-date="${escapeHtml(day.date)}" aria-pressed="false" aria-label="${escapeHtml(aria)}">
        <span class="location-day-date">${escapeHtml(formatDateShort(day.date))}<small>${escapeHtml(formatWeekday(day.date))}</small></span>
        <span class="location-day-bar-track" aria-hidden="true">
          <span class="location-day-bar" style="height:${barHeight}px"></span>
        </span>
        <strong>${escapeHtml(formatNumber(mm))}<small>mm</small></strong>
        <span class="location-day-peak">${escapeHtml(peak.label)}</span>
        <span class="location-day-pop">${escapeHtml(popLabel)}</span>
      </button>`;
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
      : `${model.criteria_met}/${model.comparable_criteria_total} 项`;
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
          <span>最长无雨 <b>${escapeHtml(text(model.max_dry_streak_days))} 天</b></span>`;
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
    <p class="model-consensus-note">共识是速读辅助：只统计完整覆盖 ${windowDays} 天的模型，比较各模型的少雨状态和 ${windowDays} 天累计雨量；主判定仍以上方 best_match 的四项判据为准。</p>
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
    isEnsembleMean: false,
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

const RAIN_TICK_MS = 900;
const RAIN_CAPTION_BASE = "雨丝越密、下落越快，表示该小时的雨量越大（单位 mm/h，马来西亚当地时间）。这是根据预报逐小时雨量生成的强度示意，不是实景画面或当地实测雨量。";

function padHour(hour) {
  return `${String(hour).padStart(2, "0")}:00`;
}

function formatRainRate(mm) {
  const value = toFinite(mm);
  if (value === null) return "—";
  return value > 0 && value < 1 ? value.toFixed(2) : formatNumber(value);
}

function rainModelName(model) {
  return model?.label || model?.shortLabel || "天气模型";
}

function syncRainCardSelection() {
  const panel = $("location-rain-panel");
  const activeDate = panel && !panel.hidden && state.rainDay ? state.rainDay.date : null;
  document.querySelectorAll("#location-result .location-day").forEach((card) => {
    const selected = Boolean(activeDate) && card.dataset.rainDate === activeDate;
    card.classList.toggle("is-selected", selected);
    card.setAttribute("aria-pressed", selected ? "true" : "false");
  });
}

function bindDailyCardButtons(root = $("location-result")) {
  if (!root) return;
  root.querySelectorAll(".location-day[data-rain-date]").forEach((button) => {
    button.addEventListener("click", () => handleRainCardClick(button));
  });
}

function stopRainTicker() {
  if (state.rainTimer) {
    window.clearInterval(state.rainTimer);
    state.rainTimer = null;
  }
}

function updateRainPlayButton() {
  const button = $("rain-toggle");
  if (!button) return;
  button.disabled = !Array.isArray(state.rainHours);
  button.textContent = state.rainPlaying ? "⏸ 暂停" : "▶ 播放";
  button.setAttribute("aria-label", state.rainPlaying ? "暂停降雨动画" : "播放降雨动画");
}

function paintRainHour(hour) {
  const hours = state.rainHours;
  if (!Array.isArray(hours)) return;
  const next = Math.min(23, Math.max(0, Math.round(Number(hour) || 0)));
  state.rainHour = next;
  const mm = hours[next];
  const band = rainIntensityBand(mm);
  const hourLabel = $("rain-hour-label");
  if (hourLabel) hourLabel.textContent = padHour(next);
  const mmh = $("rain-mmh");
  if (mmh) mmh.textContent = formatRainRate(mm);
  const bandLabel = $("rain-band");
  if (bandLabel) {
    bandLabel.textContent = band.label;
    bandLabel.dataset.band = band.key;
  }
  const stage = document.querySelector("#location-rain-panel .rain-stage");
  if (stage) stage.dataset.band = band.key;
  const canvas = $("rain-canvas");
  if (canvas) {
    canvas.setAttribute(
      "aria-label",
      `降雨强度示意动画：${padHour(next)}，雨强 ${formatRainRate(mm)} 毫米每小时（${band.label}）。`,
    );
  }
  const slider = $("rain-hour-slider");
  if (slider && Number(slider.value) !== next) slider.value = String(next);
  const panel = $("location-rain-panel");
  if (panel) {
    panel.querySelectorAll(".rain-hour-col").forEach((col) => {
      col.classList.toggle("is-active", Number(col.dataset.rainHour) === next);
    });
  }
  if (state.rainScene) state.rainScene.setIntensity(mm);
}

function pauseRainPlayback() {
  stopRainTicker();
  state.rainPlaying = false;
  if (state.rainScene) state.rainScene.stop();
  updateRainPlayButton();
}

function playRainPlayback() {
  if (!Array.isArray(state.rainHours)) return;
  stopRainTicker();
  state.rainPlaying = true;
  if (state.rainScene) state.rainScene.start();
  state.rainTimer = window.setInterval(() => {
    if (document.hidden || !state.rainDay || !Array.isArray(state.rainHours)) return;
    paintRainHour((state.rainHour + 1) % 24);
  }, RAIN_TICK_MS);
  updateRainPlayButton();
}

function toggleRainPlayback() {
  if (state.rainPlaying) {
    pauseRainPlayback();
  } else {
    playRainPlayback();
  }
}

function buildRainHourlyHtml(hours) {
  const maxMm = Math.max(0, ...hours);
  return hours.map((mm, hour) => {
    const height = maxMm > 0 ? Math.max(5, Math.round((mm / maxMm) * 100)) : 4;
    const band = rainIntensityBand(mm);
    return `<span class="rain-hour-col" data-rain-hour="${hour}" data-band="${band.key}"><i style="height:${height}%"></i></span>`;
  }).join("");
}

function closeRainPanel({ clearSelection = true } = {}) {
  pauseRainPlayback();
  const panel = $("location-rain-panel");
  if (panel) panel.hidden = true;
  state.rainDay = null;
  state.rainHours = null;
  state.rainHour = 0;
  if (clearSelection) syncRainCardSelection();
}

function destroyRainExperience() {
  pauseRainPlayback();
  if (state.rainScene) {
    state.rainScene.destroy();
    state.rainScene = null;
  }
  state.rainDay = null;
  state.rainHours = null;
  state.rainHour = 0;
  const panel = $("location-rain-panel");
  if (panel) panel.hidden = true;
}

function openRainPanel(day, model, { autoScroll = true } = {}) {
  const panel = $("location-rain-panel");
  if (!panel || !day) return;
  pauseRainPlayback();
  state.rainDay = day;
  const hours = Array.isArray(day.hourlyPrecipitationMm)
    && day.hourlyPrecipitationMm.length === 24
    && day.hourlyPrecipitationMm.every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0)
    ? day.hourlyPrecipitationMm.slice()
    : null;
  state.rainHours = hours;
  state.rainHour = 0;
  state.rainPlaying = false;

  $("rain-date-title").textContent = `${formatDateShort(day.date)} · ${formatWeekday(day.date)}`;
  $("rain-model-name").textContent = rainModelName(model);
  $("rain-total-mm").textContent = formatNumber(day.precipitationMm);
  const peakNote = $("rain-peak-note");
  if (peakNote) {
    if (!hours) {
      peakNote.textContent = "逐小时数据不完整";
    } else if (toFinite(day.peakHour) !== null && toFinite(day.peakPrecipitationMm) > 0) {
      peakNote.textContent = `雨峰 ${padHour(day.peakHour)} · ${formatRainRate(day.peakPrecipitationMm)} mm/h`;
    } else {
      peakNote.textContent = "当天逐小时均为无雨";
    }
  }

  const canvas = $("rain-canvas");
  const emptyNote = $("rain-stage-empty");
  const stageHud = panel.querySelector(".rain-stage-hud");
  const controls = panel.querySelector(".rain-controls");
  const hourlyStrip = $("rain-hourly");
  const slider = $("rain-hour-slider");
  panel.hidden = false;

  if (hours) {
    canvas.hidden = false;
    emptyNote.hidden = true;
    if (stageHud) stageHud.hidden = false;
    controls.hidden = false;
    hourlyStrip.hidden = false;
    slider.disabled = false;
    hourlyStrip.innerHTML = buildRainHourlyHtml(hours);
    const peakFromSeries = hours.reduce((best, mm, hour) => (mm > hours[best] ? hour : best), 0);
    const startHour = Number.isInteger(day.peakHour) && day.peakHour >= 0 && day.peakHour <= 23
      ? day.peakHour
      : peakFromSeries;
    if (!state.rainScene) {
      state.rainScene = createRainScene(canvas, { intensityMmPerHour: hours[startHour] });
    } else {
      state.rainScene.resize();
    }
    paintRainHour(startHour);
    const reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    const hasRain = hours.some((mm) => mm > 0);
    let caption = RAIN_CAPTION_BASE;
    if (!hasRain) caption += " 当天逐小时雨量均为 0 mm，画面保持无雨状态。";
    if (reducedMotion) caption = `已遵循系统的“减少动态效果”设置暂停动画；可按“播放”主动查看。${caption}`;
    $("rain-caption").textContent = caption;
    if (!reducedMotion && hasRain) {
      playRainPlayback();
    } else {
      state.rainPlaying = false;
      state.rainScene.stop();
      updateRainPlayButton();
    }
  } else {
    canvas.hidden = true;
    emptyNote.hidden = false;
    // Never leave the previous day's hour or rain rate behind the empty notice.
    if (stageHud) stageHud.hidden = true;
    controls.hidden = true;
    hourlyStrip.hidden = true;
    hourlyStrip.innerHTML = "";
    slider.disabled = true;
    $("rain-caption").textContent = "这个日期的逐小时雨量不完整，无法按小时绘制降雨动画；全天累计雨量仍以上方数值为准。";
    updateRainPlayButton();
  }
  panel.dataset.model = model?.key || "best_match";
  syncRainCardSelection();
  if (autoScroll) {
    window.requestAnimationFrame(() => {
      state.rainScene?.resize();
      const rect = panel.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight - 12) {
        const reduceMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
        panel.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      }
    });
  }
}

function handleRainCardClick(button) {
  const report = state.lastReport;
  const date = button?.dataset?.rainDate;
  const panel = $("location-rain-panel");
  if (!report || !date || !panel) return;
  const model = getActiveDaysModel(report);
  const day = (Array.isArray(model.days) ? model.days : []).find((item) => item.date === date);
  if (!day) return;
  if (!panel.hidden && state.rainDay?.date === date) {
    closeRainPanel();
    return;
  }
  openRainPanel(day, model);
}

function bindRainExperienceControls() {
  const panel = $("location-rain-panel");
  if (!panel) return;
  const closeButton = $("rain-close");
  if (closeButton) closeButton.addEventListener("click", () => closeRainPanel());
  const toggle = $("rain-toggle");
  if (toggle) toggle.addEventListener("click", toggleRainPlayback);
  const slider = $("rain-hour-slider");
  if (slider) {
    slider.addEventListener("input", (event) => {
      pauseRainPlayback();
      paintRainHour(Number(event.target.value));
    });
  }
  const hourlyStrip = $("rain-hourly");
  if (hourlyStrip) {
    hourlyStrip.addEventListener("click", (event) => {
      const col = event.target instanceof Element ? event.target.closest(".rain-hour-col") : null;
      if (!col) return;
      pauseRainPlayback();
      paintRainHour(Number(col.dataset.rainHour));
    });
  }
}

function updateActiveDaysModelView(modelKey) {
  const report = state.lastReport;
  if (!report) return;
  const models = Array.isArray(report.modelComparison?.models) ? report.modelComparison.models : [];
  const target = models.find((model) => model.key === modelKey && model.available);
  if (!target) return;
  closeRainPanel();
  state.activeDaysModelKey = modelKey;
  const result = $("location-result");
  const list = result.querySelector(".location-days-list");
  if (list) {
    list.innerHTML = buildDailyCardsHtml(target.days, { isEnsembleMean: target.isEnsembleMean });
    bindDailyCardButtons(list);
  }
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

function renderOpenWeatherDailyHtml(model, status) {
  if (!status?.configured) return "";
  const days = Array.isArray(model?.days) ? model.days.slice(0, 8) : [];
  if (!model?.available || !days.length) {
    const message = status.message || model?.notice || "OpenWeather 暂时没有可显示的每日雨量。";
    return `
      <section class="openweather-daily openweather-daily-unavailable" id="openweather-daily" aria-label="OpenWeather 每日雨量">
        <div class="openweather-daily-head">
          <div class="openweather-daily-title">
            <p class="openweather-daily-kicker">OpenWeather · 每日雨量</p>
            <h3>本次暂时没有可显示的每日雨量</h3>
          </div>
          <span class="openweather-daily-badge" data-source="unavailable">暂不可用</span>
        </div>
        <p class="openweather-daily-message">${escapeHtml(message)}</p>
      </section>`;
  }
  const source = status.source === "forecast5" ? "forecast5" : "onecall";
  const cards = days.map((day) => {
    const rain = toFinite(day.precipitationMm);
    const pop = toFinite(day.popMaxPct);
    const isRain = rain !== null && rain >= 1;
    const popText = pop === null ? "降雨概率 —" : `降雨概率 ${Math.round(pop)}%`;
    return `<li class="openweather-day ${isRain ? "is-rain" : "is-dry"}">
      <span class="openweather-day-date"><strong>${escapeHtml(formatDateShort(day.date))}</strong><em>${escapeHtml(formatWeekday(day.date))}</em></span>
      <span class="openweather-day-mm"><strong>${escapeHtml(rain === null ? "—" : formatNumber(rain))}</strong><em>mm</em></span>
      <span class="openweather-day-pop">${escapeHtml(popText)}</span>
    </li>`;
  }).join("");
  const note = source === "forecast5"
    ? "One Call 3.0 不可用，当前为 Forecast 5 天接口（3 小时聚合）的每日雨量；只覆盖较早的部分日期，不参与主判据、15 天均值与共识。"
    : "One Call 3.0 的每日雨量，最多 8 天；覆盖不足 15 天，仅作部分区间参考，不参与主判据、15 天均值与共识。";
  return `
    <section class="openweather-daily" id="openweather-daily" aria-label="OpenWeather 每日雨量">
      <div class="openweather-daily-head">
        <div class="openweather-daily-title">
          <p class="openweather-daily-kicker">OpenWeather · 每日雨量</p>
          <h3>未来 ${days.length} 天每日雨量</h3>
        </div>
        <span class="openweather-daily-badge" data-source="${source}">${source === "forecast5" ? "5 天回退" : "8 天模式"}</span>
      </div>
      <div class="openweather-daily-scroll" role="group" tabindex="0" aria-label="OpenWeather 每日雨量，可横向滚动">
        <ol class="openweather-daily-list">${cards}</ol>
      </div>
      <p class="openweather-daily-note">${escapeHtml(note)}</p>
    </section>`;
}

function renderLocationReport(report) {
  destroyRainExperience();
  state.lastReport = report;
  syncOpenWeatherFromReport(report);
  const current = report.current || {};
  const meta = statusMeta(report.status);
  const criteria = Array.isArray(report.criteria) ? report.criteria : [];
  const place = report.place || {};
  const met = toFinite(report.criteria_met) ?? criteria.filter((criterion) => criterion.passed).length;
  const total = toFinite(report.criteria_total) ?? 4;
  const temperature = toFinite(current.temperatureC);
  const humidity = toFinite(current.humidityPct);
  const wind = toFinite(current.windSpeedKmh);
  const nowRain = toFinite(current.precipitationMm);
  const placeDetail = place.detail || `${formatNumber(place.latitude, 4)}, ${formatNumber(place.longitude, 4)}`;

  const criteriaHtml = criteria.map((item, index) => {
    const passed = Boolean(item.passed);
    const stateLabel = passed ? "✓ 成立" : "○ 未成立";
    return `
      <li class="criterion ${passed ? "pass" : "fail"}">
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
  const daysHtml = buildDailyCardsHtml(activeModel.days, { isEnsembleMean: activeModel.isEnsembleMean });
  const tabsHtml = comparisonModels.filter((model) => model.available).map((model) => {
    const active = model.key === activeModel.key;
    return `<button class="days-model-tab ${active ? "is-active" : ""}" type="button" data-model-switch="${escapeHtml(model.key)}" aria-pressed="${active ? "true" : "false"}">${escapeHtml(model.shortLabel)}</button>`;
  }).join("");
  const comparisonHtml = renderModelComparisonHtml(report.modelComparison, activeModel.key);
  const openWeatherHtml = renderOpenWeatherDailyHtml(
    comparisonModels.find((model) => model.key === "openweather"),
    report.openWeather,
  );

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
        <h3>四项少雨判据</h3>
        <span>${escapeHtml(formatDateShort(report.startDate))} — ${escapeHtml(formatDateShort(report.endDate))} · 15 天（主参考 best_match）</span>
      </div>
      <ol class="criteria-grid location-criteria-list">${criteriaHtml}</ol>
      ${comparisonHtml}
      ${openWeatherHtml}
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
      <div class="location-days-scroll" id="location-days-scroll" role="region" tabindex="0" aria-label="未来 15 天逐日雨量，可横向滚动；点击某一天查看当天降雨动画">
        <div class="location-days-list" role="group" aria-label="逐日雨量，选择一天查看降雨动画">${daysHtml}</div>
      </div>
      <p class="rain-hint"><span class="rain-hint-drop" aria-hidden="true"></span>点按任意一天，查看当天逐小时降雨动画</p>
      <section class="rain-panel" id="location-rain-panel" aria-label="逐日降雨动画" hidden>
        <div class="rain-panel-head">
          <div class="rain-panel-title">
            <p class="rain-panel-kicker">逐日降雨动画 · <span id="rain-model-name">best_match</span></p>
            <h3 id="rain-date-title">—</h3>
            <p class="rain-peak-note" id="rain-peak-note">—</p>
          </div>
          <div class="rain-panel-side">
            <p class="rain-total"><strong id="rain-total-mm">—</strong><span>mm · 全天累计</span></p>
            <button class="rain-close" id="rain-close" type="button">收起</button>
          </div>
        </div>
        <div class="rain-stage" data-band="none">
          <canvas id="rain-canvas" role="img" aria-label="逐小时降雨强度示意动画"></canvas>
          <div class="rain-stage-hud">
            <div class="rain-stage-clock">
              <span>当地时间 MYT</span>
              <strong id="rain-hour-label">00:00</strong>
            </div>
            <div class="rain-stage-reading">
              <p><strong id="rain-mmh">0.0</strong><span>mm/h</span></p>
              <em id="rain-band" data-band="none">无雨</em>
            </div>
          </div>
          <p class="rain-stage-empty" id="rain-stage-empty" hidden>这个模型的逐小时雨量不完整，暂时无法生成按小时变化的动画。</p>
        </div>
        <div class="rain-hourly" id="rain-hourly" aria-hidden="true"></div>
        <div class="rain-controls">
          <button class="rain-toggle" id="rain-toggle" type="button" aria-label="暂停降雨动画">⏸ 暂停</button>
          <div class="rain-slider-wrap">
            <input id="rain-hour-slider" type="range" min="0" max="23" step="1" value="0" aria-label="选择当天的小时，查看对应雨强">
            <div class="rain-slider-scale" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
          </div>
        </div>
        <p class="rain-caption" id="rain-caption">${escapeHtml(RAIN_CAPTION_BASE)}</p>
      </section>
      <p class="location-credit">地点搜索：OpenStreetMap Nominatim（有匹配时优先），无结果时回退 Open-Meteo 地名库；坐标也可来自经纬度输入、Google Maps 链接解析或 Leaflet + OpenStreetMap 地图选点（Google 链接仅在浏览器本地提取坐标，不调用 Google API）。预报：Open-Meteo best_match（主判据）、Google DeepMind WeatherNext 3 集合均值（经 Open-Meteo Ensemble API）与 ECMWF IFS 025；OpenWeather 为可选的第三方模型，仅在本地设置 API key 后参与对比。逐日卡片中的“雨峰 / 零星 HH:00”是该模型以马来西亚当地时间计、当天逐小时雨量最大的时段（并列取较早小时；小时数据不足时显示“时段 —”）。数据为模型或格点估算，不是当地雨量计实测。生成于 ${escapeHtml(formatMYT(report.fetchedAt))} MYT。</p>
    </div>`;
  result.hidden = false;
  bindDaysScrollControls();
  bindModelSwitchControls();
  bindRainExperienceControls();
  bindDailyCardButtons(result);
}

async function loadLocationOutlook(place, request) {
  setLocationBusy(true);
  setLocationCandidatesDisabled(true);
  $("location-empty").hidden = true;
  const result = $("location-result");
  result.hidden = true;
  result.innerHTML = "";
  setLocationStatus(`正在获取「${place.name}」的 15 天预报与多模型对比数据…`, "info");
  try {
    const language = getLanguage();
    const placeName = String(place.name || "");
    const needsReverse = place.kind !== "field-plot" && (
      (place.source === "coordinates" && (placeName === "地图选点" || placeName === "坐标点"))
      || (language !== "zh" && /[\u4e00-\u9fff]/.test(placeName))
    );
    const [report, reversed] = await Promise.all([
      fetchLocationOutlook(place, { signal: request.signal, openWeatherKey: state.openWeatherApiKey }),
      needsReverse
        ? reverseGeocodeMalaysia(place.latitude, place.longitude, { signal: request.signal, language }).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (request.serial !== state.locationSerial) return;
    state.locationController = null;
    if (reversed && reversed.name) {
      const coordPart = place.detail || locationMapCoordinateLabel(place.latitude, place.longitude);
      report.place = {
        ...report.place,
        name: reversed.name,
        detail: place.source === "coordinates" ? `${reversed.detail} · ${coordPart}` : reversed.detail,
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

function checkFieldPlot(field) {
  const point = fieldQueryPoint(field?.points);
  if (!point) {
    setLocationStatus("这块地的边界数据无法用于检查，请重新绘制并保存。", "error");
    revealLocationElement($("location-status"));
    return;
  }
  const target = coordinateCandidate(point.lat, point.lng, {
    name: field.name,
    detail: `我的地块 · ${formatAreaMu(field.areaSqm)} · 地块边界内代表点`,
    kind: "field-plot",
  });
  const request = startLocationRequest();
  clearLocationOutcome();
  $("location-input").value = formatCoordinatePair(target.latitude, target.longitude);
  $("location-empty").hidden = true;
  clearLocationMapSelection({ restoreView: false });
  setLocationMapPoint(target, { center: true });
  setLocationStatus(`正在检查你的地块「${field.name}」未来 15 天的少雨信号…`, "info");
  void loadLocationOutlook(target, request);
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
    setLocationStatus("已识别坐标，正在获取 15 天预报与多模型对比数据…", "info");
    await loadLocationOutlook(target, request);
    return;
  }
  state.locationQuery = String(query || "").trim();
  clearLocationMapSelection();
  setLocationBusy(true);
  setLocationStatus("正在马来西亚范围内查找地点…", "info");
  try {
    const candidates = await searchMalaysiaPlaces(query, { signal: request.signal, language: getLanguage() });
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

function refreshLocalizedLocationPlace(language) {
  const report = state.lastReport;
  const place = report?.place;
  if (!report || !place || place.kind === "field-plot") return;
  if ($("location-result").hidden || state.locationController) return;
  const latitude = toFinite(place.latitude);
  const longitude = toFinite(place.longitude);
  if (latitude === null || longitude === null) return;
  const serial = state.locationSerial;
  const searchedFromQuery = state.locationQuery && (place.source === "openstreetmap" || place.source === "open-meteo");
  const localizedPromise = searchedFromQuery
    ? searchMalaysiaPlaces(state.locationQuery, { language }).then((candidates) => {
      const samePlace = candidates.find((candidate) => candidate.id === place.id);
      if (samePlace) return { name: samePlace.name, detail: samePlace.detail };
      const nearest = candidates
        .map((candidate) => ({
          candidate,
          distance: Math.hypot(candidate.latitude - latitude, candidate.longitude - longitude),
        }))
        .filter((item) => item.distance < 0.01)
        .sort((a, b) => a.distance - b.distance)[0];
      return nearest ? { name: nearest.candidate.name, detail: nearest.candidate.detail } : null;
    }).catch(() => null)
    : reverseGeocodeMalaysia(latitude, longitude, { language }).catch(() => null);
  localizedPromise
    .then((localized) => {
      if (!localized || serial !== state.locationSerial || getLanguage() !== language || $("location-result").hidden) return;
      const current = state.lastReport?.place;
      if (!current || current.kind === "field-plot") return;
      if (current.name === localized.name && current.detail === localized.detail) return;
      const activeModel = state.activeDaysModelKey;
      const updatedPlace = { ...current, name: localized.name, detail: localized.detail };
      renderLocationReport({ ...state.lastReport, place: updatedPlace });
      if (activeModel && activeModel !== state.activeDaysModelKey) updateActiveDaysModelView(activeModel);
      syncUrlWithPlace(updatedPlace);
    });
}

function refreshLocalizedLocationCandidates(language) {
  const box = $("location-candidates");
  if (!state.locationQuery || box.hidden || state.locationCandidates.length < 1) return;
  const serial = state.locationSerial;
  const previous = state.locationCandidates[state.locationSelectedIndex] || null;
  searchMalaysiaPlaces(state.locationQuery, { language })
    .then((candidates) => {
      if (!candidates.length || serial !== state.locationSerial || getLanguage() !== language || box.hidden) return;
      if (previous) {
        let nextIndex = candidates.findIndex((candidate) => candidate.id === previous.id);
        if (nextIndex < 0) {
          const nearest = candidates
            .map((candidate, index) => ({
              index,
              distance: Math.hypot(candidate.latitude - previous.latitude, candidate.longitude - previous.longitude),
            }))
            .filter((item) => item.distance < 0.01)
            .sort((a, b) => a.distance - b.distance)[0];
          nextIndex = nearest ? nearest.index : -1;
        }
        state.locationSelectedIndex = nextIndex;
      }
      state.locationCandidates = candidates;
      renderLocationCandidates();
    })
    .catch(() => {});
}

function applyLanguageChrome(language) {
  const title = $("location-title");
  if (title) title.innerHTML = LANGUAGE_TITLE_HTML[language] || LANGUAGE_TITLE_HTML.zh;
  document.querySelectorAll("#language-switcher [data-language]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.language === language));
  });
  refreshLocalizedLocationPlace(language);
  refreshLocalizedLocationCandidates(language);
}

function setupLanguageSwitcher() {
  const switcher = $("language-switcher");
  if (!switcher) return;
  switcher.addEventListener("click", (event) => {
    const button = event.target.closest("[data-language]");
    if (!button || !switcher.contains(button)) return;
    setLanguage(button.dataset.language);
  });
  document.addEventListener("languagechange", (event) => {
    applyLanguageChrome(event.detail.language);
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
  applyLanguageChrome(initLanguage());
  setupLanguageSwitcher();
  setupActions();
  setupOpenWeatherSettings();
  setupLocationLookup();
  setupFieldPlots({ onCheckField: checkFieldPlot });
  updateConnection(navigator.onLine);
  registerServiceWorker();
}

start();
