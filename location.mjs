// Malaysia place lookup and a lightweight, on-demand dry-spell outlook.
//
// This module deliberately keeps the new feature separate from the official
// Raub orchard report. It uses OpenStreetMap Nominatim (with Open-Meteo
// geocoding as a fallback), the Open-Meteo forecast API and the ERA5 archive.

export const LOCATION_CONFIG = Object.freeze({
  countryCode: "MY",
  timezone: "Asia/Kuala_Lumpur",
  minQueryLength: 2,
  maxQueryLength: 160,
  forecastDaysAvailable: 16,
  windowDays: 15,
  rainyDayMm: 1.0,
  totalLowMm: 30.0,
  rainyDaysLow: 3,
  dailyPopLowPct: 30.0,
  dryStreakMinDays: 7,
  historyLowPercentile: 20.0,
  baselineFirstYear: 1991,
  baselineLastYear: 2020,
  archiveStartDate: "1991-01-01",
  archiveEndDate: "2021-01-15",
  minimumBaselineWindows: 20,
});

export const MALAYSIA_BOUNDS = Object.freeze({
  minLatitude: 0.5,
  maxLatitude: 7.8,
  minLongitude: 99.0,
  maxLongitude: 119.8,
});

// Tighter bounding box for initial map framing so Malaysia fills the viewport
// cleanly without losing Langkawi, Sabah, or Sarawak.
export const MALAYSIA_VIEW_BOUNDS = Object.freeze({
  minLatitude: 0.85,
  maxLatitude: 7.4,
  minLongitude: 99.6,
  maxLongitude: 119.3,
});

const NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search";
const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const GEOCODING_FALLBACK_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const ENSEMBLE_URL = "https://ensemble-api.open-meteo.com/v1/ensemble";
const ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive";
const DAY_MS = 86_400_000;
const COMPARISON_FORECAST_KEYS = Object.freeze(["ecmwf_ifs025"]);
const MINIMUM_PARTIAL_COMPARISON_DAYS = 7;

export const COMPARISON_MODELS = Object.freeze([
  Object.freeze({
    key: "best_match",
    label: "Open-Meteo best_match",
    shortLabel: "best_match",
    badge: "主参考",
    subtitle: "自动优选区域高分辨率模型",
    isPrimary: true,
    hasPop: true,
  }),
  Object.freeze({
    key: "google_weathernext3_ensemble_mean",
    label: "Google WeatherNext 3",
    shortLabel: "WeatherNext 3",
    badge: "AI 集合均值",
    subtitle: "64 成员集合均值 · 仅降水四项",
    isPrimary: false,
    hasPop: false,
  }),
  Object.freeze({
    key: "ecmwf_ifs025",
    label: "ECMWF IFS 025",
    shortLabel: "ECMWF IFS",
    badge: "欧洲中心",
    subtitle: "物理数值预报模型",
    isPrimary: false,
    hasPop: true,
  }),
]);

const TRADITIONAL_TO_SIMPLIFIED_PAIRS = Object.freeze([
  ["馬來西亞", "马来西亚"],
  ["登嘉樓", "登嘉楼"],
  ["吉蘭丹", "吉兰丹"],
  ["雪蘭莪", "雪兰莪"],
  ["森美蘭", "森美兰"],
  ["馬六甲", "马六甲"],
  ["檳榔嶼", "槟榔屿"],
  ["檳城", "槟城"],
  ["霹靂", "霹雳"],
  ["納閩", "纳闽"],
  ["亞庇", "亚庇"],
  ["關丹", "关丹"],
  ["詩巫", "诗巫"],
  ["雙溪", "双溪"],
  ["峇株巴轄", "峇株巴辖"],
  ["雲頂", "云顶"],
  ["實兆遠", "实兆远"],
  ["花園", "花园"],
  ["聯邦直轄區", "联邦直辖区"],
  ["直轄區", "直辖区"],
  ["東", "东"],
  ["樓", "楼"],
  ["蘭", "兰"],
  ["區", "区"],
  ["縣", "县"],
  ["鎮", "镇"],
  ["園", "园"],
  ["號", "号"],
  ["華", "华"],
  ["門", "门"],
  ["灣", "湾"],
  ["島", "岛"],
  ["橋", "桥"],
  ["嶺", "岭"],
  ["龍", "龙"],
  ["鳳", "凤"],
  ["來", "来"],
  ["馬", "马"],
  ["國", "国"],
  ["場", "场"],
  ["路", "路"],
  ["廣", "广"],
]);

/**
 * Normalize common Traditional Chinese Malaysian place/state tokens returned
 * by Nominatim into Simplified Chinese to match the rest of the UI.
 */
export function normalizeMalaysianChinese(value) {
  let result = String(value ?? "");
  if (!result) return result;
  for (const [traditional, simplified] of TRADITIONAL_TO_SIMPLIFIED_PAIRS) {
    if (traditional !== simplified && result.includes(traditional)) {
      result = result.replaceAll(traditional, simplified);
    }
  }
  return result;
}

export function normalizePlaceQuery(value) {
  const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
  if (normalized.length < LOCATION_CONFIG.minQueryLength) {
    throw new Error(`请输入至少 ${LOCATION_CONFIG.minQueryLength} 个字符的马来西亚地名。`);
  }
  if (normalized.length > LOCATION_CONFIG.maxQueryLength) {
    throw new Error(`地点名称过长，请控制在 ${LOCATION_CONFIG.maxQueryLength} 个字符以内。`);
  }
  return normalized;
}

export function buildNominatimUrl(query) {
  const normalized = normalizePlaceQuery(query);
  const url = new URL(NOMINATIM_SEARCH_URL);
  url.search = new URLSearchParams({
    q: normalized,
    format: "jsonv2",
    countrycodes: LOCATION_CONFIG.countryCode.toLowerCase(),
    limit: "6",
    addressdetails: "1",
    "accept-language": "zh-CN,zh,en",
  }).toString();
  return url.toString();
}

export function buildGeocodingFallbackUrl(query) {
  const normalized = normalizePlaceQuery(query);
  const url = new URL(GEOCODING_FALLBACK_URL);
  url.search = new URLSearchParams({
    name: normalized,
    count: "6",
    language: "zh",
    format: "json",
    countryCode: LOCATION_CONFIG.countryCode,
  }).toString();
  return url.toString();
}

function toFiniteNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function roundTo(value, digits) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function isInMalaysia(latitude, longitude) {
  return latitude !== null
    && longitude !== null
    && latitude >= MALAYSIA_BOUNDS.minLatitude
    && latitude <= MALAYSIA_BOUNDS.maxLatitude
    && longitude >= MALAYSIA_BOUNDS.minLongitude
    && longitude <= MALAYSIA_BOUNDS.maxLongitude;
}

function placeCoordinates(place) {
  const latitude = toFiniteNumber(place?.latitude);
  const longitude = toFiniteNumber(place?.longitude);
  if (!isInMalaysia(latitude, longitude)) {
    throw new Error("该地点不在马来西亚坐标范围内。");
  }
  return {
    latitude: roundTo(latitude, 5),
    longitude: roundTo(longitude, 5),
  };
}

const SHORT_GOOGLE_MAPS_MESSAGE = "暂不支持 maps.app.goo.gl 这类短链。请先在浏览器打开链接，复制地址栏里的完整网址，或直接粘贴坐标（例如 5.41410, 103.58590）。";

/**
 * Parse a decimal latitude/longitude pair. Accepts "5.41410, 103.58590",
 * "5.4141°N 103.5859°E", "5.4141N, 103.5859E" and semicolon/Chinese-comma
 * variants. Returns null when the text is not a coordinate pair at all.
 */
export function parseCoordinateText(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const match = raw.match(/^([+-]?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])?(?:\s*[,，;；]\s*|\s+)([+-]?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])?$/i);
  if (!match) return null;
  const latitudeValue = Number(match[1]);
  const longitudeValue = Number(match[3]);
  const latitude = match[2]
    ? (match[2].toUpperCase() === "S" ? -1 : 1) * Math.abs(latitudeValue)
    : latitudeValue;
  const longitude = match[4]
    ? (match[4].toUpperCase() === "W" ? -1 : 1) * Math.abs(longitudeValue)
    : longitudeValue;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error("经纬度超出有效范围，请使用十进制经纬度（例如 5.41410, 103.58590）。");
  }
  return { latitude, longitude };
}

function extractUrl(value) {
  const text = String(value ?? "").trim();
  const withScheme = text.match(/https?:\/\/[^\s<>"']+/i);
  if (withScheme) return withScheme[0].replace(/[\s)\]}>"'，。；;、]+$/u, "");
  if (/^(?:(?:[a-z0-9-]+\.)*google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl|g\.co)(?:[/?#]|$)/i.test(text)) {
    return `https://${text}`;
  }
  return null;
}

function isShortGoogleMapsLink(url) {
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (hostname === "maps.app.goo.gl") return true;
  return (hostname === "goo.gl" || hostname === "g.co") && /^\/maps(?:\/|$)/i.test(url.pathname);
}

function isGoogleMapsUrl(url) {
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!/^(?:(?:www|m|maps|local)\.)?google\.[a-z.]{2,}$/i.test(hostname)) return false;
  return hostname.startsWith("maps.") || /\/maps(?:\/|$)/i.test(url.pathname);
}

function coordinatePairFromValues(latitudeValue, longitudeValue) {
  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

function coordinatePairFromText(text) {
  const match = String(text ?? "").match(/(-?\d{1,2}(?:\.\d+)?)\s*,\s*([+-]?\d{1,3}(?:\.\d+)?)/);
  return match ? coordinatePairFromValues(match[1], match[2]) : null;
}

function safeDecodeUrlPart(value) {
  try {
    return decodeURIComponent(String(value ?? "").replace(/\+/g, " "));
  } catch {
    return String(value ?? "");
  }
}

function coordinatesFromGoogleMapsUrl(url) {
  const decodedFullUrl = safeDecodeUrlPart(`${url.pathname}${url.search}${url.hash}`);
  // A place pin carries its exact coordinates in data=!...!3d<lat>!4d<lng>.
  // This is more precise than the @lat,lng map viewport and must win.
  for (const match of decodedFullUrl.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)) {
    const pair = coordinatePairFromValues(match[1], match[2]);
    if (pair) return pair;
  }

  for (const key of ["q", "query", "ll", "center", "destination", "daddr", "sll", "viewpoint"]) {
    const pair = coordinatePairFromText(url.searchParams.get(key));
    if (pair) return pair;
  }

  const decodedPathAndHash = safeDecodeUrlPart(`${url.pathname}${url.hash}`);
  const atMatch = decodedPathAndHash.match(/@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/);
  if (atMatch) {
    const pair = coordinatePairFromValues(atMatch[1], atMatch[2]);
    if (pair) return pair;
  }

  const searchPathMatch = decodedPathAndHash.match(/\/(?:search|place|dir)\/(?:loc:)?(-?\d{1,2}(?:\.\d+)?)\s*,\s*\+?\s*(-?\d{1,3}(?:\.\d+)?)/i);
  if (searchPathMatch) {
    const pair = coordinatePairFromValues(searchPathMatch[1], searchPathMatch[2]);
    if (pair) return pair;
  }
  return null;
}

/**
 * Extract a latitude/longitude from a full Google Maps URL. Short share links
 * cannot be followed from a static page and return null here.
 */
export function parseGoogleMapsUrl(value) {
  const candidate = extractUrl(value);
  if (!candidate) return null;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !isGoogleMapsUrl(url)) return null;
  return coordinatesFromGoogleMapsUrl(url);
}

function coordinateHeading(latitude, longitude) {
  return `${Math.abs(latitude).toFixed(5)}°${latitude >= 0 ? "N" : "S"}, ${Math.abs(longitude).toFixed(5)}°${longitude >= 0 ? "E" : "W"}`;
}

/** Canonical, rounded coordinate text used by the map readout and input. */
export function formatCoordinatePair(latitude, longitude) {
  const coordinates = placeCoordinates({ latitude, longitude });
  return `${coordinates.latitude.toFixed(5)}, ${coordinates.longitude.toFixed(5)}`;
}

/**
 * Build a place object from a precise coordinate pair. The forecast and
 * archive requests use the same rounded latitude/longitude stored here.
 */
export function coordinateCandidate(latitude, longitude, { name = "地图选点", kind = "map-pick", detail } = {}) {
  const coordinates = placeCoordinates({ latitude, longitude });
  const label = String(name ?? "").trim() || "地图选点";
  const sourceLabel = kind === "google-maps" ? "Google Maps 坐标" : kind === "coordinates" ? "经纬度坐标" : "地图选点";
  return {
    id: `coordinates-${coordinates.latitude.toFixed(5)},${coordinates.longitude.toFixed(5)}`,
    name: label,
    detail: detail === undefined
      ? `${coordinateHeading(coordinates.latitude, coordinates.longitude)} · ${sourceLabel}`
      : String(detail),
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    category: "coordinate",
    type: "point",
    source: "coordinates",
    kind,
  };
}

/**
 * Interpret free text as either a coordinate/link target or a place name.
 * Returns null for normal place names; throws with an actionable message when
 * the input looks like coordinates/a link but cannot be used.
 */
export function parseCoordinateTarget(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const direct = parseCoordinateText(raw);
  if (direct) {
    return coordinateCandidate(direct.latitude, direct.longitude, { name: "坐标点", kind: "coordinates" });
  }

  const candidate = extractUrl(raw);
  if (!candidate) return null;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("无法识别这个链接，请粘贴 Google Maps 完整链接或十进制经纬度。");
  }
  if (!/^https?:$/.test(url.protocol)) {
    throw new Error("只支持 Google Maps 链接，或直接粘贴经纬度。");
  }
  if (isShortGoogleMapsLink(url)) throw new Error(SHORT_GOOGLE_MAPS_MESSAGE);
  if (!isGoogleMapsUrl(url)) throw new Error("只支持 Google Maps 链接，或直接粘贴经纬度。");
  const pair = coordinatesFromGoogleMapsUrl(url);
  if (!pair) {
    throw new Error("无法从这个 Google Maps 链接读取坐标。请先在浏览器打开链接并复制完整网址（应含 @纬度,经度 或 !3d...!4d...），或直接粘贴坐标。");
  }
  return coordinateCandidate(pair.latitude, pair.longitude, { name: "地图选点", kind: "google-maps" });
}

export function normalizeNominatimResults(payload) {
  if (!Array.isArray(payload)) return [];
  const seenIds = new Set();
  const candidates = [];
  for (const item of payload) {
    if (!item || typeof item !== "object") continue;
    const address = item.address && typeof item.address === "object" ? item.address : {};
    if (address.country_code && String(address.country_code).toLowerCase() !== LOCATION_CONFIG.countryCode.toLowerCase()) continue;
    const latitude = toFiniteNumber(item.lat);
    const longitude = toFiniteNumber(item.lon);
    if (!isInMalaysia(latitude, longitude)) continue;
    const displayName = normalizeMalaysianChinese(String(item.display_name ?? "").replace(/\s+/g, " ").trim());
    const rawName = String(item.name ?? "").trim() || displayName.split(",")[0]?.trim() || "未命名地点";
    const name = normalizeMalaysianChinese(rawName);
    const detail = displayName || normalizeMalaysianChinese([name, address.state, address.country].filter(Boolean).join(", "));
    const id = item.place_id !== undefined
      ? `osm-place-${item.place_id}`
      : `${item.osm_type ?? "osm"}/${item.osm_id ?? `${latitude},${longitude}`}`;
    if (seenIds.has(id)) continue;
    // Deduplicate identical-label OSM duplicates sitting right on top of each other.
    const isNearDuplicate = candidates.some((existing) => (
      existing.name === name
      && existing.detail === detail
      && Math.abs(existing.latitude - latitude) < 0.002
      && Math.abs(existing.longitude - longitude) < 0.002
    ));
    if (isNearDuplicate) continue;
    seenIds.add(id);
    candidates.push({
      id,
      name,
      detail,
      latitude,
      longitude,
      category: String(item.category ?? ""),
      type: String(item.type ?? ""),
      source: "openstreetmap",
    });
    if (candidates.length >= 6) break;
  }
  return candidates;
}

export function normalizeOpenMeteoGeocodingResults(payload) {
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const seen = new Set();
  const candidates = [];
  for (const item of results) {
    if (!item || typeof item !== "object") continue;
    const countryCode = String(item.country_code ?? "").toUpperCase();
    if (countryCode && countryCode !== LOCATION_CONFIG.countryCode) continue;
    const latitude = toFiniteNumber(item.latitude);
    const longitude = toFiniteNumber(item.longitude);
    if (!isInMalaysia(latitude, longitude)) continue;
    const name = normalizeMalaysianChinese(String(item.name ?? "").trim() || "未命名地点");
    const detailParts = [
      name,
      item.admin2,
      item.admin1,
      item.country || "马来西亚",
    ].filter(Boolean).map((part) => normalizeMalaysianChinese(String(part)));
    const key = `${roundTo(latitude, 4)},${roundTo(longitude, 4)},${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      id: `openmeteo-${item.id ?? key}`,
      name,
      detail: detailParts.join(", "),
      latitude,
      longitude,
      category: "place",
      type: String(item.feature_code ?? "").toLowerCase(),
      source: "open-meteo",
    });
    if (candidates.length >= 6) break;
  }
  return candidates;
}

export function buildNominatimReverseUrl(latitude, longitude) {
  const coords = placeCoordinates({ latitude, longitude });
  const url = new URL(NOMINATIM_REVERSE_URL);
  url.search = new URLSearchParams({
    lat: String(coords.latitude),
    lon: String(coords.longitude),
    format: "jsonv2",
    zoom: "14",
    addressdetails: "1",
    "accept-language": "zh-CN,zh,en",
  }).toString();
  return url.toString();
}

export function parseNominatimReverseResult(payload) {
  if (!payload || typeof payload !== "object" || payload.error) return null;
  const address = payload.address && typeof payload.address === "object" ? payload.address : {};
  if (address.country_code && String(address.country_code).toLowerCase() !== LOCATION_CONFIG.countryCode.toLowerCase()) {
    return null;
  }
  const locality = normalizeMalaysianChinese(
    address.suburb
    || address.town
    || address.city
    || address.village
    || address.county
    || address.state_district
    || payload.name
    || "",
  ).trim();
  const state = normalizeMalaysianChinese(address.state || "").trim();
  const name = locality || state;
  if (!name) return null;
  const displayDetail = normalizeMalaysianChinese(
    [locality, state && state !== locality ? state : "", "马来西亚"].filter(Boolean).join(", "),
  );
  return { name, detail: displayDetail };
}

export async function reverseGeocodeMalaysia(latitude, longitude, { fetchImpl = globalThis.fetch, signal } = {}) {
  try {
    const url = buildNominatimReverseUrl(latitude, longitude);
    const payload = await requestJson(url, {
      fetchImpl,
      signal,
      label: "反向地理编码",
      headers: { "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" },
    });
    return parseNominatimReverseResult(payload);
  } catch (error) {
    if (isAbortError(error)) throw error;
    return null;
  }
}

export function buildForecastUrl(place) {
  const { latitude, longitude } = placeCoordinates(place);
  const url = new URL(FORECAST_URL);
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    timezone: LOCATION_CONFIG.timezone,
    forecast_days: String(LOCATION_CONFIG.forecastDaysAvailable),
    daily: "precipitation_sum,precipitation_probability_max",
    current: "temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m",
    models: "best_match",
  }).toString();
  return url.toString();
}

export function buildArchiveUrl(place) {
  const { latitude, longitude } = placeCoordinates(place);
  const url = new URL(ARCHIVE_URL);
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    start_date: LOCATION_CONFIG.archiveStartDate,
    end_date: LOCATION_CONFIG.archiveEndDate,
    daily: "precipitation_sum",
    timezone: LOCATION_CONFIG.timezone,
    models: "era5",
  }).toString();
  return url.toString();
}

export function buildWeatherNext3Url(place) {
  const { latitude, longitude } = placeCoordinates(place);
  const url = new URL(ENSEMBLE_URL);
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    timezone: LOCATION_CONFIG.timezone,
    forecast_days: String(LOCATION_CONFIG.forecastDaysAvailable),
    daily: "precipitation_sum",
    models: "google_weathernext3_ensemble_mean",
  }).toString();
  return url.toString();
}

export function buildComparisonForecastUrl(place) {
  const { latitude, longitude } = placeCoordinates(place);
  const url = new URL(FORECAST_URL);
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    timezone: LOCATION_CONFIG.timezone,
    forecast_days: String(LOCATION_CONFIG.forecastDaysAvailable),
    daily: "precipitation_sum,precipitation_probability_max",
    models: COMPARISON_FORECAST_KEYS.join(","),
  }).toString();
  return url.toString();
}

export function weatherCodeZh(code) {
  const value = toFiniteNumber(code);
  if (value === null) return "—";
  const labels = {
    0: "晴朗",
    1: "大部晴朗",
    2: "局部多云",
    3: "阴天",
    45: "有雾",
    48: "雾凇",
    51: "小毛毛雨",
    53: "毛毛雨",
    55: "较强毛毛雨",
    56: "冻毛毛雨",
    57: "强冻毛毛雨",
    61: "小雨",
    63: "中雨",
    65: "大雨",
    66: "冻雨",
    67: "强冻雨",
    71: "小雪",
    73: "中雪",
    75: "大雪",
    77: "米雪",
    80: "阵雨",
    81: "中等阵雨",
    82: "强阵雨",
    85: "阵雪",
    86: "强阵雪",
    95: "雷暴",
    96: "雷暴伴冰雹",
    99: "强雷暴伴冰雹",
  };
  return labels[Math.round(value)] ?? `天气代码 ${Math.round(value)}`;
}

function isDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function addDays(dateOnly, days) {
  if (!isDateOnly(dateOnly)) return null;
  const [year, month, day] = dateOnly.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day) + days * DAY_MS);
  return date.toISOString().slice(0, 10);
}

function longestRun(flags) {
  let best = 0;
  let run = 0;
  for (const flag of flags) {
    if (flag) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 0;
    }
  }
  return best;
}

export function percentileRank(values, value) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const less = values.filter((candidate) => candidate < value).length;
  const equal = values.filter((candidate) => candidate === value).length;
  return 100.0 * (less + 0.5 * equal) / values.length;
}

function quantile(values, pct) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const ordered = [...values].sort((a, b) => a - b);
  if (ordered.length === 1) return ordered[0];
  const position = ((ordered.length - 1) * pct) / 100.0;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return ordered[lower];
  const fraction = position - lower;
  return ordered[lower] * (1.0 - fraction) + ordered[upper] * fraction;
}

export function evaluateDrySpell({ dates, precipitation, popMax = [], baselineTotals = [] }) {
  const required = LOCATION_CONFIG.windowDays;
  if (!Array.isArray(dates) || dates.length !== required) {
    throw new Error(`预报窗口应为 ${required} 天。`);
  }
  if (!Array.isArray(precipitation) || precipitation.length !== required) {
    throw new Error("逐日雨量数组长度不是 15 天。");
  }
  const precip = precipitation.map((value) => toFiniteNumber(value));
  if (precip.some((value) => value === null)) {
    throw new Error("逐日雨量有缺失，本轮无法计算。");
  }
  const pops = dates.map((_, index) => toFiniteNumber(popMax?.[index]));
  const total = roundTo(precip.reduce((sum, value) => sum + value, 0), 2);
  const rainyDays = precip.filter((value) => value >= LOCATION_CONFIG.rainyDayMm).length;
  const maxDryStreak = longestRun(precip.map((value) => value < LOCATION_CONFIG.rainyDayMm));
  const popComplete = pops.every((value) => value !== null);
  const popBelowDays = pops.filter((value) => value !== null && value < LOCATION_CONFIG.dailyPopLowPct).length;
  const allDaysPopLow = popComplete && popBelowDays === required;
  const popMaxPct = popComplete ? roundTo(Math.max(...pops), 1) : null;
  const validBaseline = Array.isArray(baselineTotals)
    ? baselineTotals.map((value) => toFiniteNumber(value)).filter((value) => value !== null)
    : [];
  const baselineUsable = validBaseline.length >= LOCATION_CONFIG.minimumBaselineWindows;
  const percentile = baselineUsable ? percentileRank(validBaseline, total) : null;

  const highestPop = popComplete
    ? `${Number.isInteger(popMaxPct) ? popMaxPct : popMaxPct.toFixed(1)}%`
    : null;
  const criteria = [
    {
      id: "total_lt_30",
      label: "15 天累计雨量",
      threshold_text: `<${LOCATION_CONFIG.totalLowMm} mm`,
      actual_text: `${roundTo(total, 1).toFixed(1)} mm`,
      passed: total < LOCATION_CONFIG.totalLowMm,
    },
    {
      id: "rainy_days_lt_3",
      label: "雨日数（日雨量 ≥1.0 mm）",
      threshold_text: `<${LOCATION_CONFIG.rainyDaysLow} 天`,
      actual_text: `${rainyDays} 天`,
      passed: rainyDays < LOCATION_CONFIG.rainyDaysLow,
    },
    {
      id: "every_day_pop_lt_30",
      label: "每日最高降雨概率均 <30%",
      threshold_text: `15/15 天均 <${LOCATION_CONFIG.dailyPopLowPct}%`,
      actual_text: `${popBelowDays}/15 天 <${LOCATION_CONFIG.dailyPopLowPct}%；${popComplete ? `最高 ${highestPop}` : "概率有缺失"}`,
      passed: allDaysPopLow,
    },
    {
      id: "dry_streak_ge_7",
      label: "最长连续无雨（日雨量 <1.0 mm）",
      threshold_text: `≥${LOCATION_CONFIG.dryStreakMinDays} 天`,
      actual_text: `${maxDryStreak} 天`,
      passed: maxDryStreak >= LOCATION_CONFIG.dryStreakMinDays,
    },
    {
      id: "historical_low_percentile",
      label: "历史同期处于较低分位",
      threshold_text: `经验百分位 ≤${LOCATION_CONFIG.historyLowPercentile}`,
      actual_text: percentile !== null ? `第 ${percentile.toFixed(1)} 百分位` : "无历史基准",
      passed: percentile !== null && percentile <= LOCATION_CONFIG.historyLowPercentile,
      available: percentile !== null,
    },
  ];
  const criteriaMet = criteria.filter((criterion) => criterion.passed).length;
  const status = criteriaMet === criteria.length ? "ALERT" : criteriaMet >= 3 ? "WATCH" : "NORMAL";
  return {
    total_mm: total,
    rainy_days: rainyDays,
    dry_days: required - rainyDays,
    max_dry_streak_days: maxDryStreak,
    pop_complete: popComplete,
    pop_below_30_days: popBelowDays,
    pop_max_pct: popMaxPct,
    history_percentile: percentile === null ? null : roundTo(percentile, 1),
    criteria,
    criteria_total: criteria.length,
    criteria_met: criteriaMet,
    status,
  };
}

function normalizeCurrent(current) {
  if (!current || typeof current !== "object") {
    return {
      observedAt: null,
      temperatureC: null,
      humidityPct: null,
      precipitationMm: null,
      windSpeedKmh: null,
      weatherCode: null,
      weatherLabel: "—",
    };
  }
  const weatherCode = toFiniteNumber(current.weather_code);
  return {
    observedAt: typeof current.time === "string" ? current.time : null,
    temperatureC: toFiniteNumber(current.temperature_2m),
    humidityPct: toFiniteNumber(current.relative_humidity_2m),
    precipitationMm: toFiniteNumber(current.precipitation),
    windSpeedKmh: toFiniteNumber(current.wind_speed_10m),
    weatherCode,
    weatherLabel: weatherCodeZh(weatherCode),
  };
}

export function buildForecastOutlook(payload) {
  const daily = payload?.daily;
  if (!daily || typeof daily !== "object") throw new Error("daily 数据缺失。");
  const times = daily.time;
  const precipValues = daily.precipitation_sum;
  if (!Array.isArray(times) || !Array.isArray(precipValues) || times.length !== precipValues.length) {
    throw new Error("逐日日期与雨量数据不完整。");
  }
  const times15 = times.slice(0, LOCATION_CONFIG.windowDays);
  if (times15.length !== LOCATION_CONFIG.windowDays || !times15.every(isDateOnly)) {
    throw new Error("未来 15 天日期数据不完整。");
  }
  for (let index = 1; index < times15.length; index += 1) {
    if (addDays(times15[index - 1], 1) !== times15[index]) {
      throw new Error("预报窗口日期不连续。");
    }
  }
  const precipitation = precipValues.slice(0, LOCATION_CONFIG.windowDays).map((value) => toFiniteNumber(value));
  if (precipitation.some((value) => value === null)) {
    throw new Error("逐日雨量数据不完整。");
  }
  const popValues = Array.isArray(daily.precipitation_probability_max)
    ? daily.precipitation_probability_max
    : [];
  const popMax = times15.map((_, index) => toFiniteNumber(popValues[index]));
  const days = times15.map((date, index) => ({
    date,
    precipitationMm: roundTo(precipitation[index], 2),
    popMaxPct: popMax[index] === null ? null : roundTo(popMax[index], 1),
    isRainDay: precipitation[index] >= LOCATION_CONFIG.rainyDayMm,
  }));
  return {
    startDate: times15[0],
    endDate: times15[times15.length - 1],
    days,
    current: normalizeCurrent(payload.current),
  };
}

function archiveValueMap(payload) {
  const daily = payload?.daily;
  const times = daily?.time;
  const values = daily?.precipitation_sum;
  if (!Array.isArray(times) || !Array.isArray(values) || times.length !== values.length) {
    throw new Error("历史日雨量数据结构不完整。");
  }
  const mapping = new Map();
  for (let index = 0; index < times.length; index += 1) {
    if (!isDateOnly(times[index])) continue;
    const value = toFiniteNumber(values[index]);
    if (value !== null) mapping.set(times[index], value);
  }
  return mapping;
}

export function buildHistoricalBaseline(payload, windowStart) {
  if (!isDateOnly(windowStart)) throw new Error("历史基准的起日无效。");
  const mapping = archiveValueMap(payload);
  const [startYear, startMonth, startDay] = windowStart.split("-").map(Number);
  const windows = [];
  for (let year = LOCATION_CONFIG.baselineFirstYear; year <= LOCATION_CONFIG.baselineLastYear; year += 1) {
    const probe = new Date(Date.UTC(year, startMonth - 1, startDay));
    if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== startMonth - 1 || probe.getUTCDate() !== startDay) continue;
    let total = 0;
    let complete = true;
    for (let offset = 0; offset < LOCATION_CONFIG.windowDays; offset += 1) {
      const day = addDays(probe.toISOString().slice(0, 10), offset);
      const value = mapping.get(day);
      if (value === undefined) {
        complete = false;
        break;
      }
      total += value;
    }
    if (complete) windows.push({ year, totalMm: roundTo(total, 2) });
  }
  const totals = windows.map((window) => window.totalMm).sort((a, b) => a - b);
  const sampleCount = totals.length;
  if (sampleCount < LOCATION_CONFIG.minimumBaselineWindows) {
    return {
      available: false,
      sampleCount,
      required: LOCATION_CONFIG.minimumBaselineWindows,
      totals: [],
      medianMm: null,
      p20Mm: null,
      minMm: null,
      maxMm: null,
      notice: `历史同期完整样本仅 ${sampleCount} 个（至少需要 ${LOCATION_CONFIG.minimumBaselineWindows} 个），未计算历史百分位。`,
    };
  }
  return {
    available: true,
    sampleCount,
    required: LOCATION_CONFIG.minimumBaselineWindows,
    totals,
    medianMm: roundTo(quantile(totals, 50), 1),
    p20Mm: roundTo(quantile(totals, 20), 1),
    minMm: roundTo(totals[0], 1),
    maxMm: roundTo(totals[totals.length - 1], 1),
    notice: "",
  };
}

function emptyBaseline(notice = "") {
  return {
    available: false,
    sampleCount: 0,
    required: LOCATION_CONFIG.minimumBaselineWindows,
    totals: [],
    medianMm: null,
    p20Mm: null,
    minMm: null,
    maxMm: null,
    notice,
  };
}

function isAbortError(error) {
  return error?.name === "AbortError";
}

async function requestJson(url, { fetchImpl = globalThis.fetch, signal, label, headers } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("当前环境不支持网络请求。");
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      signal,
      headers: { Accept: "application/json", ...(headers || {}) },
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new Error(`${label}网络请求失败，请检查网络连接。`);
  }
  if (!response.ok) throw new Error(`${label}请求失败（HTTP ${response.status}）。`);
  try {
    return await response.json();
  } catch {
    throw new Error(`${label}返回的内容无法解析。`);
  }
}

export async function searchMalaysiaPlaces(value, { fetchImpl = globalThis.fetch, signal } = {}) {
  const query = normalizePlaceQuery(value);
  let primaryError = null;
  try {
    const payload = await requestJson(buildNominatimUrl(query), {
      fetchImpl,
      signal,
      label: "地点搜索",
      headers: { "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" },
    });
    const candidates = normalizeNominatimResults(payload);
    if (candidates.length > 0) return candidates;
  } catch (error) {
    if (isAbortError(error)) throw error;
    primaryError = error;
  }

  let fallbackError = null;
  try {
    const payload = await requestJson(buildGeocodingFallbackUrl(query), {
      fetchImpl,
      signal,
      label: "备用地点搜索",
    });
    const candidates = normalizeOpenMeteoGeocodingResults(payload);
    if (candidates.length > 0) return candidates;
  } catch (error) {
    if (isAbortError(error)) throw error;
    fallbackError = error;
  }
  if (primaryError) throw primaryError;
  if (fallbackError) throw fallbackError;
  return [];
}

function alignDailySeries(targetDates, times, precipValues, popValues = null) {
  if (!Array.isArray(times) || !Array.isArray(precipValues) || times.length !== precipValues.length) {
    return null;
  }
  const indexByDate = new Map();
  for (let i = 0; i < times.length; i += 1) {
    if (isDateOnly(times[i])) indexByDate.set(times[i], i);
  }
  const days = [];
  for (const date of targetDates) {
    const idx = indexByDate.get(date);
    if (idx === undefined) return null;
    const mm = toFiniteNumber(precipValues[idx]);
    if (mm === null) return null;
    const pop = Array.isArray(popValues) ? toFiniteNumber(popValues[idx]) : null;
    days.push({
      date,
      precipitationMm: roundTo(mm, 2),
      popMaxPct: pop === null ? null : roundTo(pop, 1),
      isRainDay: mm >= LOCATION_CONFIG.rainyDayMm,
    });
  }
  return days;
}

function alignDailySeriesPrefix(targetDates, times, precipValues, popValues = null) {
  if (!Array.isArray(times) || !Array.isArray(precipValues) || times.length !== precipValues.length) {
    return null;
  }
  const indexByDate = new Map();
  for (let i = 0; i < times.length; i += 1) {
    if (isDateOnly(times[i])) indexByDate.set(times[i], i);
  }
  const days = [];
  for (const date of targetDates) {
    const idx = indexByDate.get(date);
    if (idx === undefined) break;
    const mm = toFiniteNumber(precipValues[idx]);
    if (mm === null) break;
    const pop = Array.isArray(popValues) ? toFiniteNumber(popValues[idx]) : null;
    days.push({
      date,
      precipitationMm: roundTo(mm, 2),
      popMaxPct: pop === null ? null : roundTo(pop, 1),
      isRainDay: mm >= LOCATION_CONFIG.rainyDayMm,
    });
  }
  return days;
}

function summarizeModelEvaluation(meta, days, baselineTotals, { fallbackNotice = "", windowDays = LOCATION_CONFIG.windowDays } = {}) {
  const evaluation = evaluateDrySpell({
    dates: days.map((day) => day.date),
    precipitation: days.map((day) => day.precipitationMm),
    popMax: days.map((day) => day.popMaxPct),
    baselineTotals,
  });
  const popMissing = !evaluation.pop_complete;
  const baselineMissing = baselineTotals.length < LOCATION_CONFIG.minimumBaselineWindows;
  const comparableCriteriaTotal = evaluation.criteria_total - (popMissing ? 1 : 0) - (baselineMissing ? 1 : 0);
  const noteParts = [];
  if (fallbackNotice) noteParts.push(fallbackNotice);
  else if (!meta.hasPop) noteParts.push("该模型不提供降雨概率，最多按 4 项对比");
  else if (popMissing) noteParts.push("降雨概率有缺失，按可比项展示");
  return {
    key: meta.key,
    label: meta.label,
    shortLabel: meta.shortLabel,
    badge: meta.badge,
    subtitle: meta.subtitle,
    isPrimary: meta.isPrimary,
    hasPop: meta.hasPop && !popMissing,
    available: true,
    is_partial: false,
    coverage_days: days.length,
    window_days: windowDays,
    error: "",
    notice: noteParts.join("；"),
    days,
    total_mm: evaluation.total_mm,
    rainy_days: evaluation.rainy_days,
    max_dry_streak_days: evaluation.max_dry_streak_days,
    pop_max_pct: evaluation.pop_max_pct,
    history_percentile: evaluation.history_percentile,
    criteria_met: evaluation.criteria_met,
    criteria_total: evaluation.criteria_total,
    comparable_criteria_total: Math.max(0, comparableCriteriaTotal),
    status: evaluation.status,
  };
}

function unavailableModelEntry(meta, errorMessage, windowDays = LOCATION_CONFIG.windowDays) {
  return {
    key: meta.key,
    label: meta.label,
    shortLabel: meta.shortLabel,
    badge: meta.badge,
    subtitle: meta.subtitle,
    isPrimary: meta.isPrimary,
    hasPop: false,
    available: false,
    is_partial: false,
    coverage_days: 0,
    window_days: windowDays,
    error: errorMessage || "本次未获取到数据",
    notice: "",
    days: [],
    total_mm: null,
    rainy_days: null,
    max_dry_streak_days: null,
    pop_max_pct: null,
    history_percentile: null,
    criteria_met: null,
    criteria_total: 5,
    comparable_criteria_total: 0,
    status: "UNKNOWN",
  };
}

function partialModelEntry(meta, days, targetDates) {
  const windowDays = targetDates.length;
  const coverageDays = days.length;
  const lastDate = days[days.length - 1].date;
  const totalMm = roundTo(days.reduce((sum, day) => sum + day.precipitationMm, 0), 2);
  const rainyDays = days.filter((day) => day.isRainDay).length;
  const maxDryStreak = longestRun(days.map((day) => !day.isRainDay));
  return {
    key: meta.key,
    label: meta.label,
    shortLabel: meta.shortLabel,
    badge: meta.badge,
    subtitle: meta.subtitle,
    isPrimary: meta.isPrimary,
    hasPop: false,
    available: true,
    is_partial: true,
    coverage_days: coverageDays,
    window_days: windowDays,
    error: "",
    notice: `仅覆盖 ${coverageDays}/${windowDays} 天（截至 ${lastDate}），不参与 ${windowDays} 天均值与共识`,
    days,
    total_mm: totalMm,
    rainy_days: rainyDays,
    max_dry_streak_days: maxDryStreak,
    pop_max_pct: null,
    history_percentile: null,
    criteria_met: null,
    criteria_total: null,
    comparable_criteria_total: 0,
    status: "PARTIAL",
  };
}

export function buildModelComparison({
  targetDates,
  bestMatchDays,
  weatherNext3Payload = null,
  weatherNext3Error = "",
  comparisonPayload = null,
  comparisonError = "",
  baselineTotals = [],
}) {
  const validBaseline = Array.isArray(baselineTotals) ? baselineTotals : [];
  const windowDays = targetDates.length;
  const models = [];

  const primaryMeta = COMPARISON_MODELS[0];
  models.push(summarizeModelEvaluation(primaryMeta, bestMatchDays, validBaseline, { windowDays }));

  const wn3Meta = COMPARISON_MODELS[1];
  if (weatherNext3Payload?.daily) {
    const wn3Days = alignDailySeriesPrefix(
      targetDates,
      weatherNext3Payload.daily.time,
      weatherNext3Payload.daily.precipitation_sum,
      null,
    );
    if (wn3Days && wn3Days.length === windowDays) {
      models.push(summarizeModelEvaluation(wn3Meta, wn3Days, validBaseline, { windowDays }));
    } else if (wn3Days && wn3Days.length >= Math.min(MINIMUM_PARTIAL_COMPARISON_DAYS, windowDays)) {
      models.push(partialModelEntry(wn3Meta, wn3Days, targetDates));
    } else if (wn3Days) {
      models.push(unavailableModelEntry(
        wn3Meta,
        `仅覆盖 ${wn3Days.length}/${windowDays} 天，少于 ${Math.min(MINIMUM_PARTIAL_COMPARISON_DAYS, windowDays)} 天的最低对比要求`,
        windowDays,
      ));
    } else {
      models.push(unavailableModelEntry(wn3Meta, `返回日期不完整，未能对齐 ${windowDays} 天窗口`, windowDays));
    }
  } else {
    models.push(unavailableModelEntry(wn3Meta, weatherNext3Error || "WeatherNext 3 暂时不可用", windowDays));
  }

  const singleComparisonModel = COMPARISON_FORECAST_KEYS.length === 1;
  for (const key of COMPARISON_FORECAST_KEYS) {
    const meta = COMPARISON_MODELS.find((item) => item.key === key);
    const daily = comparisonPayload?.daily;
    if (daily) {
      // Open-Meteo omits the `_<model>` suffix when only one model is requested.
      const precip = daily[`precipitation_sum_${key}`]
        ?? (singleComparisonModel ? daily.precipitation_sum : undefined);
      const pop = daily[`precipitation_probability_max_${key}`]
        ?? (singleComparisonModel ? daily.precipitation_probability_max : undefined);
      const aligned = alignDailySeries(targetDates, daily.time, precip, pop);
      if (aligned) {
        models.push(summarizeModelEvaluation(meta, aligned, validBaseline, { windowDays }));
      } else {
        models.push(unavailableModelEntry(meta, `返回日期不完整，未能对齐 ${windowDays} 天窗口`, windowDays));
      }
    } else {
      models.push(unavailableModelEntry(meta, comparisonError || `${meta.shortLabel} 暂时不可用`, windowDays));
    }
  }

  const available = models.filter((model) => model.available && typeof model.total_mm === "number");
  const comparable = available.filter((model) => !model.is_partial);
  const partial = available.filter((model) => model.is_partial);
  const totals = comparable.map((model) => model.total_mm);
  const minTotal = totals.length ? roundTo(Math.min(...totals), 1) : null;
  const maxTotal = totals.length ? roundTo(Math.max(...totals), 1) : null;
  const avgTotal = totals.length ? roundTo(totals.reduce((sum, v) => sum + v, 0) / totals.length, 1) : null;
  const spreadMm = totals.length >= 2 ? roundTo(maxTotal - minTotal, 1) : 0;
  const spreadRatio = avgTotal !== null && avgTotal > 0 ? spreadMm / avgTotal : 0;

  const statusSet = new Set(comparable.map((model) => model.status));
  const alertCount = comparable.filter((model) => model.status === "ALERT").length;
  const watchCount = comparable.filter((model) => model.status === "WATCH").length;
  const normalCount = comparable.filter((model) => model.status === "NORMAL").length;

  const primary = models[0];
  const wn3 = models.find((model) => model.key === "google_weathernext3_ensemble_mean");
  const primaryVsWn3DiffMm = wn3?.available && !wn3.is_partial && typeof primary.total_mm === "number"
    ? roundTo(wn3.total_mm - primary.total_mm, 1)
    : null;

  let agreement = "单模型";
  let agreementTone = "neutral";
  if (comparable.length >= 2) {
    const sameStatus = statusSet.size === 1;
    if (sameStatus && spreadMm <= 25 && spreadRatio <= 0.45) {
      agreement = "高度一致";
      agreementTone = "high";
    } else if (sameStatus && (spreadMm <= 45 || spreadRatio <= 0.45)) {
      agreement = "大致一致";
      agreementTone = "medium";
    } else if (sameStatus) {
      agreement = "状态一致，但雨量有分歧";
      agreementTone = "low";
    } else if (spreadMm <= 45 || spreadRatio <= 0.45) {
      agreement = "雨量接近，但状态有分歧";
      agreementTone = "low";
    } else {
      agreement = "存在较大分歧";
      agreementTone = "low";
    }
  }

  return {
    models,
    consensus: {
      available_count: available.length,
      comparable_count: comparable.length,
      partial_count: partial.length,
      window_days: windowDays,
      total_models: models.length,
      min_total_mm: minTotal,
      max_total_mm: maxTotal,
      avg_total_mm: avgTotal,
      spread_mm: spreadMm,
      primary_vs_wn3_diff_mm: primaryVsWn3DiffMm,
      alert_count: alertCount,
      watch_count: watchCount,
      normal_count: normalCount,
      agreement,
      agreement_tone: agreementTone,
    },
  };
}

export async function fetchLocationOutlook(place, { fetchImpl = globalThis.fetch, signal } = {}) {
  if (!place || !String(place.name ?? "").trim()) throw new Error("地点信息不完整。");
  const [forecastResult, archiveResult, wn3Result, comparisonResult] = await Promise.allSettled([
    requestJson(buildForecastUrl(place), { fetchImpl, signal, label: "天气预报" }),
    requestJson(buildArchiveUrl(place), { fetchImpl, signal, label: "历史同期数据" }),
    requestJson(buildWeatherNext3Url(place), { fetchImpl, signal, label: "WeatherNext 3 集合均值" }),
    requestJson(buildComparisonForecastUrl(place), { fetchImpl, signal, label: "多模型对比预报" }),
  ]);
  if (forecastResult.status === "rejected") throw forecastResult.reason;
  if (wn3Result.status === "rejected" && isAbortError(wn3Result.reason)) throw wn3Result.reason;
  if (comparisonResult.status === "rejected" && isAbortError(comparisonResult.reason)) throw comparisonResult.reason;

  let forecast;
  try {
    forecast = buildForecastOutlook(forecastResult.value);
  } catch (error) {
    throw new Error(`天气预报数据格式异常：${error.message}`);
  }

  let baseline;
  let warning = "";
  if (archiveResult.status === "fulfilled") {
    try {
      baseline = buildHistoricalBaseline(archiveResult.value, forecast.startDate);
      if (!baseline.available) warning = baseline.notice;
    } catch (error) {
      baseline = emptyBaseline();
      warning = `历史同期数据格式异常，本次只计算前四项判据。（${error.message}）`;
    }
  } else if (isAbortError(archiveResult.reason)) {
    throw archiveResult.reason;
  } else {
    baseline = emptyBaseline();
    warning = `历史同期数据暂时不可用（${archiveResult.reason?.message || "请求失败"}），本次只计算前四项判据。`;
  }

  const baselineTotals = baseline.available ? baseline.totals : [];
  const evaluation = evaluateDrySpell({
    dates: forecast.days.map((day) => day.date),
    precipitation: forecast.days.map((day) => day.precipitationMm),
    popMax: forecast.days.map((day) => day.popMaxPct),
    baselineTotals,
  });

  const modelComparison = buildModelComparison({
    targetDates: forecast.days.map((day) => day.date),
    bestMatchDays: forecast.days,
    weatherNext3Payload: wn3Result.status === "fulfilled" ? wn3Result.value : null,
    weatherNext3Error: wn3Result.status === "rejected" ? (wn3Result.reason?.message || "请求失败") : "",
    comparisonPayload: comparisonResult.status === "fulfilled" ? comparisonResult.value : null,
    comparisonError: comparisonResult.status === "rejected" ? (comparisonResult.reason?.message || "请求失败") : "",
    baselineTotals,
  });

  return {
    place,
    fetchedAt: new Date().toISOString(),
    startDate: forecast.startDate,
    endDate: forecast.endDate,
    days: forecast.days,
    current: forecast.current,
    ...evaluation,
    baseline,
    modelComparison,
    warning,
  };
}
