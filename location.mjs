// Malaysia place lookup and a lightweight, on-demand dry-spell outlook.
//
// This module deliberately keeps the new feature separate from the official
// Raub orchard report. It uses OpenStreetMap Nominatim (with Open-Meteo
// geocoding as a fallback) and Open-Meteo forecast APIs.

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
const DAY_MS = 86_400_000;
const PRIMARY_MODEL_KEY = "ecmwf_aifs025_single";
const COMPARISON_FORECAST_KEYS = Object.freeze([
  "ncep_hgefs025_ensemble_mean",
  "ukmo_global_deterministic_10km",
  "jma_gsm",
  "ncep_aigfs025",
  "cma_grapes_global",
]);
// CMA GRAPES Global currently returns only about five days. Keep shorter
// partial tracks visible, without ever treating them as a full 15-day result.
const MINIMUM_PARTIAL_COMPARISON_DAYS = 3;

export const COMPARISON_MODELS = Object.freeze([
  Object.freeze({
    key: PRIMARY_MODEL_KEY,
    label: "ECMWF AIFS Single",
    shortLabel: "AIFS Single",
    badge: "主参考",
    subtitle: "ECMWF 0.25° AI 确定性预报 · 提供逐日雨量与降雨概率",
    isPrimary: true,
    hasPop: true,
  }),
  Object.freeze({
    key: "google_weathernext3_ensemble_mean",
    label: "Google WeatherNext 3",
    shortLabel: "WeatherNext 3",
    badge: "AI 集合均值",
    subtitle: "64 成员集合均值 · 仅提供逐日雨量",
    isPrimary: false,
    hasPop: false,
    isEnsembleMean: true,
  }),
  Object.freeze({
    key: "ncep_hgefs025_ensemble_mean",
    label: "HGEFS 0.25° Ensemble Mean",
    shortLabel: "HGEFS 0.25°",
    badge: "集合平均",
    subtitle: "NCEP 集合平均 · 仅提供逐日雨量",
    isPrimary: false,
    hasPop: false,
    isEnsembleMean: true,
  }),
  Object.freeze({
    key: "ukmo_global_deterministic_10km",
    label: "UKMO Global Deterministic 10 km",
    shortLabel: "UKMO Global 10 km",
    badge: "确定性模式",
    subtitle: "英国气象局全球 10 km 确定性模式 · 提供逐日雨量及部分降雨概率",
    isPrimary: false,
    hasPop: true,
  }),
  Object.freeze({
    key: "jma_gsm",
    label: "JMA GSM",
    shortLabel: "JMA GSM",
    badge: "确定性模式",
    subtitle: "日本气象厅全球谱模式 · 仅提供逐日雨量",
    isPrimary: false,
    hasPop: false,
  }),
  Object.freeze({
    key: "ncep_aigfs025",
    label: "NCEP AIGFS 0.25°",
    shortLabel: "AIGFS 0.25°",
    badge: "AI 确定性模式",
    subtitle: "NCEP AI 全球预报系统 · 提供逐日雨量与降雨概率",
    isPrimary: false,
    hasPop: true,
  }),
  Object.freeze({
    key: "cma_grapes_global",
    label: "CMA GRAPES Global",
    shortLabel: "GRAPES Global",
    badge: "确定性模式",
    subtitle: "中国气象局全球数值预报模式 · 仅提供逐日雨量",
    isPrimary: false,
    hasPop: false,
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

function nominatimLanguageHeader(language) {
  if (language === "en") return "en,ms,zh-CN,zh";
  if (language === "ms") return "ms,en,zh-CN,zh";
  return "zh-CN,zh,en";
}

function fallbackLanguageCode(language) {
  return language === "zh" ? "zh" : "en";
}

export function buildNominatimUrl(query, language = "zh") {
  const normalized = normalizePlaceQuery(query);
  const url = new URL(NOMINATIM_SEARCH_URL);
  url.search = new URLSearchParams({
    q: normalized,
    format: "jsonv2",
    countrycodes: LOCATION_CONFIG.countryCode.toLowerCase(),
    limit: "6",
    addressdetails: "1",
    "accept-language": nominatimLanguageHeader(language),
  }).toString();
  return url.toString();
}

export function buildGeocodingFallbackUrl(query, language = "zh") {
  const normalized = normalizePlaceQuery(query);
  const url = new URL(GEOCODING_FALLBACK_URL);
  url.search = new URLSearchParams({
    name: normalized,
    count: "6",
    language: fallbackLanguageCode(language),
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
 * forecast requests use the same rounded latitude/longitude stored here.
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

export function buildNominatimReverseUrl(latitude, longitude, language = "zh") {
  const coords = placeCoordinates({ latitude, longitude });
  const url = new URL(NOMINATIM_REVERSE_URL);
  url.search = new URLSearchParams({
    lat: String(coords.latitude),
    lon: String(coords.longitude),
    format: "jsonv2",
    zoom: "14",
    addressdetails: "1",
    "accept-language": nominatimLanguageHeader(language),
  }).toString();
  return url.toString();
}

export function parseNominatimReverseResult(payload, language = "zh") {
  if (!payload || typeof payload !== "object" || payload.error) return null;
  const address = payload.address && typeof payload.address === "object" ? payload.address : {};
  if (address.country_code && String(address.country_code).toLowerCase() !== LOCATION_CONFIG.countryCode.toLowerCase()) {
    return null;
  }
  const localize = (value) => (language === "zh" ? normalizeMalaysianChinese(String(value || "")) : String(value || ""));
  const locality = localize(
    address.suburb
    || address.town
    || address.city
    || address.village
    || address.county
    || address.state_district
    || payload.name
    || "",
  ).trim();
  const state = localize(address.state || "").trim();
  const name = locality || state;
  if (!name) return null;
  const country = language === "zh" ? "马来西亚" : "Malaysia";
  const displayDetail = [locality, state && state !== locality ? state : "", country].filter(Boolean).join(", ");
  return { name, detail: displayDetail };
}

export async function reverseGeocodeMalaysia(latitude, longitude, { fetchImpl = globalThis.fetch, signal, language = "zh" } = {}) {
  try {
    const url = buildNominatimReverseUrl(latitude, longitude, language);
    const payload = await requestJson(url, {
      fetchImpl,
      signal,
      label: "反向地理编码",
      headers: { "Accept-Language": nominatimLanguageHeader(language) },
    });
    return parseNominatimReverseResult(payload, language);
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
    hourly: "precipitation",
    current: "temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m",
    models: PRIMARY_MODEL_KEY,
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
    hourly: "precipitation",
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
    hourly: "precipitation",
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

export function evaluateDrySpell({ dates, precipitation, popMax = [] }) {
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
  const hourlySeries = hourlyPrecipitationSeries(times15, payload.hourly);
  // The daily summary stays authoritative for the card, rain-day thresholds and totals.
  // Complete hourly values are reconciled to that same total for the animation.
  const days = times15.map((date, index) => buildModelDay(
    date,
    precipitation[index],
    popMax[index],
    hourlySeries.get(date) ?? null,
  ));
  return {
    startDate: times15[0],
    endDate: times15[times15.length - 1],
    days,
    current: normalizeCurrent(payload.current),
  };
}

function parseLocalHourStamp(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/.exec(value);
  if (!match || match[3] !== "00") return null;
  const date = match[1];
  if (!isDateOnly(date)) return null;
  const hour = Number(match[2]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  return { date, hour };
}

// The API's daily precipitation_sum is authoritative. When a complete 24-hour series
// is available, scale its shape to that daily total and assign the remaining cents by
// largest remainder, so the displayed hourly values add up exactly to the daily card.
export function reconcileHourlyToDaily(hours, dailyTotal) {
  if (!Array.isArray(hours) || hours.length !== 24) return null;
  const target = toFiniteNumber(dailyTotal);
  if (target === null || target < 0) return null;
  if (!hours.every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0)) return null;

  const targetCents = Math.max(0, Math.round(roundTo(target, 2) * 100));
  const sourceCents = hours.map((value) => Math.max(0, Math.round(value * 100)));
  const sourceTotal = sourceCents.reduce((sum, cents) => sum + cents, 0);
  let adjustedCents;

  if (sourceTotal === 0) {
    // A positive daily total without an hourly shape is spread evenly rather than invented
    // at one hour. Zero daily totals naturally turn every hour into zero.
    const base = Math.floor(targetCents / 24);
    const extra = targetCents % 24;
    adjustedCents = sourceCents.map((_, hour) => base + (hour < extra ? 1 : 0));
  } else {
    const numerators = sourceCents.map((cents) => cents * targetCents);
    adjustedCents = numerators.map((numerator) => Math.floor(numerator / sourceTotal));
    let remaining = targetCents - adjustedCents.reduce((sum, cents) => sum + cents, 0);
    const largestRemainders = numerators
      .map((numerator, hour) => ({ hour, remainder: numerator % sourceTotal }))
      .filter((item) => item.remainder > 0)
      .sort((a, b) => b.remainder - a.remainder || a.hour - b.hour);
    for (let index = 0; index < remaining; index += 1) {
      adjustedCents[largestRemainders[index].hour] += 1;
    }
  }

  let peakHour = null;
  let peakCents = 0;
  for (let hour = 0; hour < 24; hour += 1) {
    if (adjustedCents[hour] > peakCents) {
      peakCents = adjustedCents[hour];
      peakHour = hour;
    }
  }
  return {
    hours: adjustedCents.map((cents) => cents / 100),
    totalMm: targetCents / 100,
    peakHour,
    peakPrecipitationMm: peakCents / 100,
  };
}

function hourlyPrecipitationSeries(targetDates, hourly, modelKey = null) {
  const series = new Map();
  if (!Array.isArray(targetDates) || !hourly || !Array.isArray(hourly.time)) return series;
  // Open-Meteo omits the `_<model>` suffix when only one model is requested.
  const values = modelKey
    ? (hourly[`precipitation_${modelKey}`] ?? hourly.precipitation)
    : hourly.precipitation;
  if (!Array.isArray(values) || values.length !== hourly.time.length) return series;

  const wantedDates = new Set(targetDates);
  const buckets = new Map();
  for (let index = 0; index < hourly.time.length; index += 1) {
    const stamp = parseLocalHourStamp(hourly.time[index]);
    if (!stamp || !wantedDates.has(stamp.date)) continue;
    let bucket = buckets.get(stamp.date);
    if (!bucket) {
      bucket = new Map();
      buckets.set(stamp.date, bucket);
    }
    if (bucket.has(stamp.hour)) {
      bucket.set(stamp.hour, null);
      continue;
    }
    const mm = toFiniteNumber(values[index]);
    bucket.set(stamp.hour, mm !== null && mm >= 0 ? mm : null);
  }

  for (const date of targetDates) {
    const bucket = buckets.get(date);
    if (!bucket || bucket.size !== 24) continue;
    let complete = true;
    const hours = [];
    for (let hour = 0; hour < 24; hour += 1) {
      if (!bucket.has(hour) || bucket.get(hour) === null) {
        complete = false;
        break;
      }
      hours.push(roundTo(bucket.get(hour), 2));
    }
    if (!complete) continue;
    series.set(date, hours);
  }
  return series;
}

function buildModelDay(date, rawDailyMm, rawPop, rawHourly = null) {
  const dailyMm = roundTo(rawDailyMm, 2);
  const pop = toFiniteNumber(rawPop);
  const hourly = Array.isArray(rawHourly) ? reconcileHourlyToDaily(rawHourly, dailyMm) : null;
  return {
    date,
    precipitationMm: dailyMm,
    popMaxPct: pop === null ? null : roundTo(pop, 1),
    peakHour: hourly?.peakHour ?? null,
    peakPrecipitationMm: hourly?.peakPrecipitationMm ?? null,
    hourlyPrecipitationMm: hourly?.hours ?? null,
    isRainDay: dailyMm >= LOCATION_CONFIG.rainyDayMm,
  };
}

// Rainfall-rate bands for the schematic animation. Values are hourly rainfall
// amounts in mm/h from the forecast model, not a storm-warning classification.
export function rainIntensityBand(mmPerHour) {
  const mm = toFiniteNumber(mmPerHour);
  if (mm === null) return { key: "unknown", label: "雨量未知" };
  if (mm <= 0) return { key: "none", label: "无雨" };
  if (mm < 2.5) return { key: "light", label: "小雨" };
  if (mm < 8) return { key: "moderate", label: "中雨" };
  if (mm < 16) return { key: "heavy", label: "大雨" };
  return { key: "storm", label: "暴雨" };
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

export async function searchMalaysiaPlaces(value, { fetchImpl = globalThis.fetch, signal, language = "zh" } = {}) {
  const query = normalizePlaceQuery(value);
  let primaryError = null;
  try {
    const payload = await requestJson(buildNominatimUrl(query, language), {
      fetchImpl,
      signal,
      label: "地点搜索",
      headers: { "Accept-Language": nominatimLanguageHeader(language) },
    });
    const candidates = normalizeNominatimResults(payload);
    if (candidates.length > 0) return candidates;
  } catch (error) {
    if (isAbortError(error)) throw error;
    primaryError = error;
  }

  let fallbackError = null;
  try {
    const payload = await requestJson(buildGeocodingFallbackUrl(query, language), {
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

function alignDailySeries(targetDates, times, precipValues, popValues = null, hourlySeries = null) {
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
    const hours = hourlySeries instanceof Map ? hourlySeries.get(date) : null;
    days.push(buildModelDay(date, mm, pop, hours));
  }
  return days;
}

function alignDailySeriesPrefix(targetDates, times, precipValues, popValues = null, hourlySeries = null) {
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
    const hours = hourlySeries instanceof Map ? hourlySeries.get(date) : null;
    days.push(buildModelDay(date, mm, pop, hours));
  }
  return days;
}

function summarizeModelEvaluation(meta, days, { fallbackNotice = "", windowDays = LOCATION_CONFIG.windowDays } = {}) {
  const evaluation = evaluateDrySpell({
    dates: days.map((day) => day.date),
    precipitation: days.map((day) => day.precipitationMm),
    popMax: days.map((day) => day.popMaxPct),
  });
  const popMissing = !evaluation.pop_complete;
  const comparableCriteriaTotal = evaluation.criteria_total - (popMissing ? 1 : 0);
  const noteParts = [];
  if (fallbackNotice) noteParts.push(fallbackNotice);
  else if (!meta.hasPop) noteParts.push("该模型不提供降雨概率，最多按 3 项对比");
  else if (popMissing) noteParts.push("降雨概率有缺失，按可比项展示");
  return {
    key: meta.key,
    label: meta.label,
    shortLabel: meta.shortLabel,
    badge: meta.badge,
    subtitle: meta.subtitle,
    isPrimary: meta.isPrimary,
    isEnsembleMean: Boolean(meta.isEnsembleMean),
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
    isEnsembleMean: Boolean(meta.isEnsembleMean),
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
    criteria_met: null,
    criteria_total: 4,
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
    isEnsembleMean: Boolean(meta.isEnsembleMean),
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
    criteria_met: null,
    criteria_total: null,
    comparable_criteria_total: 0,
    status: "PARTIAL",
  };
}

export function buildModelComparison({
  targetDates,
  primaryDays,
  weatherNext3Payload = null,
  weatherNext3Error = "",
  comparisonPayload = null,
  comparisonError = "",
}) {
  const windowDays = targetDates.length;
  const models = [];

  const primaryMeta = COMPARISON_MODELS[0];
  models.push(summarizeModelEvaluation(primaryMeta, primaryDays, { windowDays }));

  const wn3Meta = COMPARISON_MODELS[1];
  if (weatherNext3Payload?.daily) {
    const wn3Days = alignDailySeriesPrefix(
      targetDates,
      weatherNext3Payload.daily.time,
      weatherNext3Payload.daily.precipitation_sum,
      null,
      hourlyPrecipitationSeries(targetDates, weatherNext3Payload.hourly, wn3Meta.key),
    );
    if (wn3Days && wn3Days.length === windowDays) {
      models.push(summarizeModelEvaluation(wn3Meta, wn3Days, { windowDays }));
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
  const minimumComparisonDays = Math.min(MINIMUM_PARTIAL_COMPARISON_DAYS, windowDays);
  for (const key of COMPARISON_FORECAST_KEYS) {
    const meta = COMPARISON_MODELS.find((item) => item.key === key);
    const daily = comparisonPayload?.daily;
    if (daily) {
      // Open-Meteo omits the `_<model>` suffix when only one model is requested.
      const precip = daily[`precipitation_sum_${key}`]
        ?? (singleComparisonModel ? daily.precipitation_sum : undefined);
      const pop = daily[`precipitation_probability_max_${key}`]
        ?? (singleComparisonModel ? daily.precipitation_probability_max : undefined);
      const hourlySeries = hourlyPrecipitationSeries(targetDates, comparisonPayload.hourly, key);
      const aligned = alignDailySeriesPrefix(targetDates, daily.time, precip, pop, hourlySeries);
      if (!aligned || aligned.length === 0) {
        models.push(unavailableModelEntry(meta, `返回日期不完整，未能对齐 ${windowDays} 天窗口`, windowDays));
      } else if (aligned.length === windowDays) {
        models.push(summarizeModelEvaluation(meta, aligned, { windowDays }));
      } else if (aligned.length >= minimumComparisonDays) {
        models.push(partialModelEntry(meta, aligned, targetDates));
      } else {
        models.push(unavailableModelEntry(meta, `仅覆盖 ${aligned.length}/${windowDays} 天，少于 ${minimumComparisonDays} 天的最低对比要求`, windowDays));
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
  const [forecastResult, wn3Result, comparisonResult] = await Promise.allSettled([
    requestJson(buildForecastUrl(place), { fetchImpl, signal, label: "天气预报" }),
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

  const evaluation = evaluateDrySpell({
    dates: forecast.days.map((day) => day.date),
    precipitation: forecast.days.map((day) => day.precipitationMm),
    popMax: forecast.days.map((day) => day.popMaxPct),
  });

  const modelComparison = buildModelComparison({
    targetDates: forecast.days.map((day) => day.date),
    primaryDays: forecast.days,
    weatherNext3Payload: wn3Result.status === "fulfilled" ? wn3Result.value : null,
    weatherNext3Error: wn3Result.status === "rejected" ? (wn3Result.reason?.message || "请求失败") : "",
    comparisonPayload: comparisonResult.status === "fulfilled" ? comparisonResult.value : null,
    comparisonError: comparisonResult.status === "rejected" ? (comparisonResult.reason?.message || "请求失败") : "",
  });

  return {
    place,
    fetchedAt: new Date().toISOString(),
    startDate: forecast.startDate,
    endDate: forecast.endDate,
    days: forecast.days,
    current: forecast.current,
    ...evaluation,
    modelComparison,
  };
}
