import { MALAYSIA_BOUNDS } from "./location.mjs";

export const FIELDS_STORAGE_KEY = "malaysia-rain-lookup:fields:v1";
export const FIELD_LIMITS = Object.freeze({
  minPoints: 3,
  maxPoints: 300,
  maxNameLength: 60,
  minAreaSqm: 1,
});

const EARTH_RADIUS_METERS = 6378137;
const MAX_STORED_FIELDS = 200;

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

function roundCoordinate(value) {
  return Math.round(value * 1e7) / 1e7;
}

function cleanPoint(point) {
  const latitude = Number(Array.isArray(point) ? point[0] : point?.lat);
  const longitude = Number(Array.isArray(point) ? point[1] : point?.lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { lat: roundCoordinate(latitude), lng: roundCoordinate(longitude) };
}

export function normalizeFieldPoints(points) {
  if (!Array.isArray(points)) return [];
  return points.map(cleanPoint).filter(Boolean);
}

export function polygonAreaSqm(points) {
  if (!Array.isArray(points) || points.length < FIELD_LIMITS.minPoints) return 0;
  let total = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = cleanPoint(points[index]);
    const next = cleanPoint(points[(index + 1) % points.length]);
    if (!current || !next) return 0;
    total += toRadians(next.lng - current.lng)
      * (2 + Math.sin(toRadians(current.lat)) + Math.sin(toRadians(next.lat)));
  }
  return Math.abs((total * EARTH_RADIUS_METERS * EARTH_RADIUS_METERS) / 2);
}

function orientation(a, b, c) {
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (Math.abs(cross) < 1e-18) return 0;
  return cross > 0 ? 1 : -1;
}

export function polygonSelfIntersects(points) {
  if (!Array.isArray(points) || points.length < 4) return false;
  const meanLat = points.reduce((sum, point) => sum + point.lat, 0) / points.length;
  const cosLat = Math.cos(toRadians(meanLat));
  const projected = points.map((point) => ({ x: point.lng * cosLat, y: point.lat }));
  const count = projected.length;
  for (let first = 0; first < count; first += 1) {
    const a = projected[first];
    const b = projected[(first + 1) % count];
    for (let second = first + 1; second < count; second += 1) {
      if (second === first || second === (first + 1) % count || (second + 1) % count === first) continue;
      const c = projected[second];
      const d = projected[(second + 1) % count];
      const firstSide = orientation(a, b, c) * orientation(a, b, d);
      const secondSide = orientation(c, d, a) * orientation(c, d, b);
      if (firstSide < 0 && secondSide < 0) return true;
    }
  }
  return false;
}

function isInsideMalaysiaBounds(point) {
  return point.lat >= MALAYSIA_BOUNDS.minLatitude
    && point.lat <= MALAYSIA_BOUNDS.maxLatitude
    && point.lng >= MALAYSIA_BOUNDS.minLongitude
    && point.lng <= MALAYSIA_BOUNDS.maxLongitude;
}

export function fieldNameError(name) {
  const cleaned = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  if (!cleaned) return "请先为地块起一个名称。";
  if (cleaned.length > FIELD_LIMITS.maxNameLength) {
    return `地块名称过长，请控制在 ${FIELD_LIMITS.maxNameLength} 个字符以内。`;
  }
  return null;
}

export function fieldBoundaryError(points) {
  if (!Array.isArray(points) || points.length < FIELD_LIMITS.minPoints) {
    return `至少需要 ${FIELD_LIMITS.minPoints} 个边界点才能围成地块。`;
  }
  if (points.length > FIELD_LIMITS.maxPoints) {
    return `边界点过多，请控制在 ${FIELD_LIMITS.maxPoints} 个点以内。`;
  }
  const cleaned = points.map(cleanPoint);
  if (cleaned.some((point) => !point)) return "边界点坐标无效，请撤销后重新点选。";
  if (cleaned.some((point) => !isInsideMalaysiaBounds(point))) {
    return "地块边界点需位于马来西亚坐标范围内。";
  }
  if (cleaned.some((point, index) => point.lat === cleaned[(index + 1) % cleaned.length].lat
    && point.lng === cleaned[(index + 1) % cleaned.length].lng)) {
    return "相邻边界点不能重合，请撤销后重新点选。";
  }
  if (polygonSelfIntersects(cleaned)) return "地块边界不能交叉，请撤销交叉的点后重新绘制。";
  if (polygonAreaSqm(cleaned) < FIELD_LIMITS.minAreaSqm) {
    return "地块面积太小，请放大后重新绘制清晰的边界。";
  }
  return null;
}

function defaultId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `field-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createFieldRecord({ name, points, id, now } = {}) {
  const nameProblem = fieldNameError(name);
  if (nameProblem) throw new Error(nameProblem);
  if (!Array.isArray(points)) throw new Error("地块边界格式无效。");
  const normalized = normalizeFieldPoints(points);
  if (normalized.length !== points.length) throw new Error("边界点坐标无效，请撤销后重新点选。");
  const boundaryProblem = fieldBoundaryError(normalized);
  if (boundaryProblem) throw new Error(boundaryProblem);
  const timestamp = now ? new Date(now).toISOString() : new Date().toISOString();
  const cleanedName = name.trim().replace(/\s+/g, " ");
  return {
    id: typeof id === "string" && id.trim() ? id.trim() : defaultId(),
    name: cleanedName,
    points: normalized,
    areaSqm: polygonAreaSqm(normalized),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function formatAreaMu(areaSqm) {
  const area = Number(areaSqm);
  if (!Number.isFinite(area) || area <= 0) return "—";
  // 1 亩 = 666 2/3 m², so one hectare (10,000 m²) is 15 亩.
  const mu = area / (2000 / 3);
  const digits = mu >= 1 ? 2 : mu >= 0.1 ? 3 : 4;
  return `${mu.toFixed(digits)} 亩`;
}

export function formatAreaSquareMeters(areaSqm) {
  const area = Number(areaSqm);
  if (!Number.isFinite(area) || area <= 0) return "";
  return `${Math.round(area).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")} m²`;
}

function projectedPointInsidePolygon(x, y, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[previous];
    const b = polygon[index];
    const cross = (x - a.x) * (b.y - a.y) - (y - a.y) * (b.x - a.x);
    if (Math.abs(cross) < 1e-12 && x >= Math.min(a.x, b.x) - 1e-12 && x <= Math.max(a.x, b.x) + 1e-12
      && y >= Math.min(a.y, b.y) - 1e-12 && y <= Math.max(a.y, b.y) + 1e-12) return true;
    if ((a.y > y) !== (b.y > y)) {
      const crossingX = ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x;
      if (x < crossingX) inside = !inside;
    }
  }
  return inside;
}

/**
 * Pick a representative point for weather lookups. It uses the area-weighted
 * centroid, or a point inside the boundary when that centroid falls outside a
 * concave plot. Coordinates are returned in the same shape as boundary points.
 */
export function fieldQueryPoint(points) {
  if (!Array.isArray(points) || points.length < FIELD_LIMITS.minPoints) return null;
  const normalized = normalizeFieldPoints(points);
  if (normalized.length !== points.length || fieldBoundaryError(normalized)) return null;
  const meanLatitude = normalized.reduce((sum, point) => sum + point.lat, 0) / normalized.length;
  const cosLatitude = Math.cos(toRadians(meanLatitude));
  const projected = normalized.map((point) => ({ x: point.lng * cosLatitude, y: point.lat }));
  let twiceArea = 0;
  let weightedX = 0;
  let weightedY = 0;
  for (let index = 0; index < projected.length; index += 1) {
    const a = projected[index];
    const b = projected[(index + 1) % projected.length];
    const cross = a.x * b.y - b.x * a.y;
    twiceArea += cross;
    weightedX += (a.x + b.x) * cross;
    weightedY += (a.y + b.y) * cross;
  }
  const candidates = [];
  if (Math.abs(twiceArea) > 1e-18) {
    candidates.push({ x: weightedX / (3 * twiceArea), y: weightedY / (3 * twiceArea) });
  }
  if (!candidates.length || !projectedPointInsidePolygon(candidates[0].x, candidates[0].y, projected)) {
    // For concave plots the centroid can lie outside the boundary. Try the
    // centroids of triangles formed by consecutive vertices until one is inside.
    for (let index = 0; index < projected.length; index += 1) {
      const previous = projected[(index + projected.length - 1) % projected.length];
      const current = projected[index];
      const next = projected[(index + 1) % projected.length];
      candidates.push({
        x: (previous.x + current.x + next.x) / 3,
        y: (previous.y + current.y + next.y) / 3,
      });
    }
    candidates.push({
      x: projected.reduce((sum, point) => sum + point.x, 0) / projected.length,
      y: projected.reduce((sum, point) => sum + point.y, 0) / projected.length,
    });
  }
  for (const candidate of candidates) {
    if (!projectedPointInsidePolygon(candidate.x, candidate.y, projected)) continue;
    return { lat: roundCoordinate(candidate.y), lng: roundCoordinate(candidate.x / cosLatitude) };
  }
  return null;
}

export function parseStoredFields(rawText) {
  let raw;
  try {
    raw = JSON.parse(rawText);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const fields = [];
  const seenIds = new Set();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || typeof entry.id !== "string") continue;
    if (!entry.id.trim() || seenIds.has(entry.id.trim()) || !Array.isArray(entry.points)) continue;
    if (fieldNameError(entry.name)) continue;
    const points = normalizeFieldPoints(entry.points);
    if (points.length !== entry.points.length || fieldBoundaryError(points)) continue;
    const createdAt = Number.isFinite(Date.parse(entry.createdAt)) ? entry.createdAt : null;
    const updatedAt = Number.isFinite(Date.parse(entry.updatedAt)) ? entry.updatedAt : createdAt;
    fields.push({
      id: entry.id.trim(),
      name: entry.name.trim().replace(/\s+/g, " "),
      points,
      areaSqm: polygonAreaSqm(points),
      createdAt,
      updatedAt,
    });
    seenIds.add(entry.id.trim());
    if (fields.length >= MAX_STORED_FIELDS) break;
  }
  return fields;
}

export function loadStoredFields(storage) {
  if (!storage || typeof storage.getItem !== "function") return [];
  try {
    return parseStoredFields(storage.getItem(FIELDS_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function writeStoredFields(storage, fields) {
  if (!storage || typeof storage.setItem !== "function") {
    throw new Error("当前浏览器不支持本地存储。");
  }
  storage.setItem(FIELDS_STORAGE_KEY, JSON.stringify(fields));
}
