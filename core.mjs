// Pure display helpers shared by the location lookup and its Node tests.

export const STATUS_META = Object.freeze({
  ALERT: Object.freeze({ key: "ALERT", title: "少雨警报", tone: "alert" }),
  WATCH: Object.freeze({ key: "WATCH", title: "少雨观察", tone: "watch" }),
  NORMAL: Object.freeze({ key: "NORMAL", title: "未触发少雨预警", tone: "normal" }),
});

export function statusMeta(status) {
  return STATUS_META[status] ?? {
    key: "UNKNOWN",
    title: "状态待核对",
    tone: "unknown",
  };
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

export function formatNumber(value, digits = 1) {
  return isFiniteNumber(value) ? value.toFixed(digits) : "—";
}

function utcDateFromDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
  ) return null;
  return date;
}

export function formatDateShort(value) {
  const date = utcDateFromDateOnly(value);
  return date ? `${date.getUTCMonth() + 1}月${date.getUTCDate()}日` : "—";
}

export function formatWeekday(value) {
  const date = utcDateFromDateOnly(value);
  return date ? ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][date.getUTCDay()] : "—";
}

function mytParts(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kuala_Lumpur",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const parts = Object.fromEntries(
      formatter.formatToParts(date).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]),
    );
    return {
      year: parts.year,
      month: parts.month,
      day: parts.day,
      hour: parts.hour === "24" ? "00" : parts.hour,
      minute: parts.minute,
      second: parts.second,
    };
  } catch {
    return null;
  }
}

export function formatMYT(value, { seconds = false } = {}) {
  const parts = mytParts(value);
  if (!parts) return "—";
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}${seconds ? `:${parts.second}` : ""}`;
}

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

export function trimText(value, limit = 160) {
  const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
  if (normalized.length <= limit) return normalized;
  return `${normalized.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}
