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
  MALAYSIA_BOUNDS,
  coordinateCandidate,
  fetchLocationOutlook,
  formatCoordinatePair,
  parseCoordinateTarget,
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
  $("connection-text").textContent = online ? "在线" : "离线 · 需要联网";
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

function fitLocationMapToMalaysia({ animate = false } = {}) {
  const map = state.locationMap;
  if (!map) return;
  map.invalidateSize({ animate: false, pan: false });
  map.fitBounds([
    [MALAYSIA_BOUNDS.minLatitude, MALAYSIA_BOUNDS.minLongitude],
    [MALAYSIA_BOUNDS.maxLatitude, MALAYSIA_BOUNDS.maxLongitude],
  ], { padding: [18, 18], animate });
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
      <span>同名地点可能位于不同州，请按详细地址确认</span>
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
            <span class="location-candidate-source">${escapeHtml(locationCandidateSourceLabel(candidate))}</span>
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

function renderLocationReport(report) {
  const current = report.current || {};
  const meta = statusMeta(report.status);
  const criteria = Array.isArray(report.criteria) ? report.criteria : [];
  const baseline = report.baseline || {};
  const place = report.place || {};
  const byId = (id) => criteria.find((criterion) => criterion.id === id);
  const met = toFinite(report.criteria_met) ?? criteria.filter((criterion) => criterion.passed).length;
  const total = toFinite(report.criteria_total) ?? 5;
  const temperature = toFinite(current.temperatureC);
  const humidity = toFinite(current.humidityPct);
  const wind = toFinite(current.windSpeedKmh);
  const nowRain = toFinite(current.precipitationMm);
  const historyAvailable = Boolean(baseline.available);
  const placeDetail = place.detail || `${formatNumber(place.latitude, 4)}, ${formatNumber(place.longitude, 4)}`;

  const metricCard = (label, value, unit, note, criterion, unavailable = false) => {
    const tone = unavailable ? "is-unavailable" : criterion?.passed ? "is-pass" : "is-fail";
    return `
      <div class="location-metric ${tone}">
        <span>${escapeHtml(label)}</span>
        <strong>${escapeHtml(value)}<small>${escapeHtml(unit)}</small></strong>
        <p>${escapeHtml(note)}</p>
      </div>`;
  };

  const metrics = [
    metricCard("15 天累计雨量", formatNumber(report.total_mm), "mm", "少雨线 < 30 mm", byId("total_lt_30")),
    metricCard("雨日", text(report.rainy_days), "天", "日雨量 ≥ 1.0 mm", byId("rainy_days_lt_3")),
    metricCard("最长连续无雨", text(report.max_dry_streak_days), "天", "日雨量 < 1.0 mm", byId("dry_streak_ge_7")),
    metricCard(
      "历史同期百分位",
      historyAvailable ? formatNumber(report.history_percentile) : "—",
      "百分位",
      historyAvailable ? "ERA5 同期经验百分位" : "本次无历史基准",
      byId("historical_low_percentile"),
      !historyAvailable,
    ),
  ].join("");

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
        <h3>${escapeHtml(text(item.label, "未命名判据"))}</h3>
        <p class="criterion-actual">${escapeHtml(text(item.actual_text))}</p>
        <p class="criterion-threshold">阈值：${escapeHtml(text(item.threshold_text))}</p>
      </li>`;
  }).join("");

  const days = Array.isArray(report.days) ? report.days : [];
  const maxMm = Math.max(1, ...days.map((day) => toFinite(day.precipitationMm) ?? 0));
  const daysHtml = days.map((day) => {
    const mm = toFinite(day.precipitationMm);
    const pop = toFinite(day.popMaxPct);
    const isRain = Boolean(day.isRainDay);
    const safeMm = mm === null ? 0 : Math.max(0, mm);
    const barHeight = Math.max(4, Math.round(4 + 26 * Math.min(1, safeMm / maxMm)));
    const popLabel = pop === null ? "概率 —" : `概率 ${Math.round(pop)}%`;
    const aria = `${formatDateShort(day.date)} ${formatWeekday(day.date)}，${mm === null ? "雨量缺失" : `${formatNumber(mm)} 毫米`}，${pop === null ? "降雨概率缺失" : `降雨概率 ${Math.round(pop)}%`}，${isRain ? "雨日" : "非雨日"}`;
    return `
      <div class="location-day ${isRain ? "is-rain" : ""}" role="listitem" aria-label="${escapeHtml(aria)}">
        <span class="location-day-date">${escapeHtml(formatDateShort(day.date))}<small>${escapeHtml(formatWeekday(day.date))}</small></span>
        <span class="location-day-bar" style="height:${barHeight}px" aria-hidden="true"></span>
        <strong>${escapeHtml(formatNumber(mm))}<small>mm</small></strong>
        <span class="location-day-pop">${escapeHtml(popLabel)}</span>
      </div>`;
  }).join("");

  const warning = report.warning
    ? `<div class="location-warning" role="note"><strong>提示：</strong>${escapeHtml(report.warning)}</div>`
    : "";

  const result = $("location-result");
  result.innerHTML = `
    <div class="location-verdict" data-tone="${escapeHtml(meta.tone)}">
      <div class="location-verdict-main">
        <p class="location-verdict-kicker">地点速查 · ${escapeHtml(placeDetail)}</p>
        <h3>${escapeHtml(text(place.name, "所选地点"))} · ${escapeHtml(meta.title)}</h3>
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
      <div class="location-metric-grid">${metrics}</div>
      <div class="location-subhead">
        <h4>五项少雨判据</h4>
        <span>${escapeHtml(formatDateShort(report.startDate))} — ${escapeHtml(formatDateShort(report.endDate))} · 15 天</span>
      </div>
      <ol class="criteria-grid location-criteria-list">${criteriaHtml}</ol>
      <div class="location-subhead location-days-head">
        <h4>未来 15 天 · 逐日雨量</h4>
        <span>蓝色为雨日（日雨量 ≥ 1.0 mm）</span>
      </div>
      <div class="location-days-scroll" tabindex="0" aria-label="未来 15 天逐日雨量，可横向滚动">
        <div class="location-days-list" role="list">${daysHtml}</div>
      </div>
      <p class="location-history-note">${escapeHtml(locationHistoryNote(report))}</p>
      <p class="location-credit">地点搜索：OpenStreetMap Nominatim（有匹配时优先），无结果时回退 Open-Meteo 地名库；坐标也可来自经纬度输入、Google Maps 链接解析或 Leaflet + OpenStreetMap 地图选点（Google 链接仅在浏览器本地提取坐标，不调用 Google API）。预报与历史：Open-Meteo best_match 与 ERA5 再分析。数据为模型或格点估算，不是当地雨量计实测。生成于 ${escapeHtml(formatMYT(report.fetchedAt))} MYT。</p>
    </div>`;
  result.hidden = false;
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
    const report = await fetchLocationOutlook(place, { signal: request.signal });
    if (request.serial !== state.locationSerial) return;
    state.locationController = null;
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
  $("location-empty").hidden = false;
  setLocationStatus("", "info");
  setLocationBusy(false);
  updateLocationResetVisibility();
  $("location-input").focus();
}

function setupLocationLookup() {
  $("location-form").addEventListener("submit", handleLocationSubmit);
  $("location-input").addEventListener("input", updateLocationResetVisibility);
  $("location-reset").addEventListener("click", resetLocationLookup);
  $("location-candidates").addEventListener("click", handleLocationCandidateClick);
  $("location-map-apply").addEventListener("click", handleLocationMapApply);
  initializeLocationMap();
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
