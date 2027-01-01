// In-place Chinese / English / Bahasa Melayu switching for the static app.
// The markup and renderers keep Chinese as their source copy; this module
// translates live DOM text and common attributes, and restores the source
// when switching back to 中文. No page reload is needed.
import { EXACT_ROWS } from "./i18n-copy.mjs";

export const LANGUAGES = ["zh", "ms", "en"];
export const LANGUAGE_STORAGE_KEY = "malaysia-rain-language";

export const LANGUAGE_META = {
  zh: { htmlLang: "zh-MY", locale: "zh_CN", label: "中文" },
  ms: { htmlLang: "ms-MY", locale: "ms_MY", label: "Bahasa Melayu" },
  en: { htmlLang: "en-MY", locale: "en_US", label: "English" },
};

export const LANGUAGE_TITLE_HTML = {
  zh: '马来西亚<span class="island-highlight">任何地点</span>',
  ms: 'Mana-mana lokasi<span class="island-highlight"> di Malaysia</span>',
  en: 'Anywhere in <span class="island-highlight">Malaysia</span>',
};

const META_COPY = {
  zh: {
    title: "全马少雨速查 · 未来 15 天",
    description: "马来西亚地点速查：输入地名、在地图上选点，或粘贴坐标 / Google Maps 完整链接，查看当地未来 15 天的四项少雨判据与逐日雨峰时段。",
    appTitle: "全马少雨速查",
    siteName: "全马少雨速查",
  },
  en: {
    title: "Malaysia Rain Check · 15-day outlook",
    description: "Malaysia place lookup: enter a place name, pick a point on the map, or paste coordinates / a full Google Maps link to see the next 15 days' four dry-spell criteria and daily rainfall peak hour.",
    appTitle: "Malaysia Rain Check",
    siteName: "Malaysia Rain Check",
  },
  ms: {
    title: "Semakan Hujan Malaysia · Tinjauan 15 hari",
    description: "Carian lokasi Malaysia: masukkan nama tempat, pilih titik pada peta, atau tampal koordinat / pautan penuh Google Maps untuk melihat empat kriteria cuaca kering bagi 15 hari akan datang dan waktu hujan paling lebat setiap hari.",
    appTitle: "Semakan Hujan Malaysia",
    siteName: "Semakan Hujan Malaysia",
  },
};

const exactByLanguage = { en: new Map(), ms: new Map() };
for (const [source, english, malay] of EXACT_ROWS) {
  if (english) exactByLanguage.en.set(source, english);
  if (malay) exactByLanguage.ms.set(source, malay);
}

const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MS_MONTHS = ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ogos", "Sep", "Okt", "Nov", "Dis"];
const EN_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MS_WEEKDAYS = ["Ahad", "Isnin", "Selasa", "Rabu", "Khamis", "Jumaat", "Sabtu"];
const ZH_WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function choose(lang, english, malay) {
  return lang === "en" ? english : malay;
}

function translateDate(lang, month, day) {
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(m) || !Number.isInteger(d) || m < 1 || m > 12) return null;
  return lang === "en" ? `${EN_MONTHS[m - 1]} ${d}` : `${d} ${MS_MONTHS[m - 1]}`;
}

// Ordered template rules for interpolated copy. Each fn returns a translated
// string; captured fragments that may be Chinese are passed through translate.
const TEMPLATE_RULES = [
  // Dates and weekdays.
  [/^(\d{1,2})月(\d{1,2})日$/, (m, lang) => translateDate(lang, m[1], m[2])],
  [/^(周[日一二三四五六])$/, (m, lang) => choose(lang, EN_WEEKDAYS[ZH_WEEKDAYS.indexOf(m[1])], MS_WEEKDAYS[ZH_WEEKDAYS.indexOf(m[1])])],
  [/^(.+?月\d{1,2}日) (周[日一二三四五六])$/, (m, lang) => `${translateText(lang, m[1])} ${translateText(lang, m[2])}`],
  [/^(.+?日) · (周[日一二三四五六])$/, (m, lang) => `${translateText(lang, m[1])} · ${translateText(lang, m[2])}`],
  [/^(.+?月\d{1,2}日)\s*[—–-]\s*(.+?月\d{1,2}日)$/, (m, lang) => `${translateText(lang, m[1])} – ${translateText(lang, m[2])}`],
  [/^([\d.,]+(?:\s*[–-]\s*[\d.,]+)?) 毫米$/, (m, lang) => `${m[1]} mm`],
  [/^(\d+) 天（主参考 (.+?)）$/, (m, lang) => choose(lang, `${m[1]} days (primary reference ${m[2]})`, `${m[1]} hari (rujukan utama ${m[2]})`)],

  // Dynamic verdict and model-difference copy.
  [/^未来 15 天四项少雨判据全部成立，累计约 (.+?) mm。这是模型估算，请继续留意最新预报与现场雨情。$/, (m, lang) => choose(lang, `All four dry-spell criteria are met for the next 15 days, with a total of about ${m[1]} mm. This is a model estimate; keep watching the latest forecast and local conditions.`, `Keempat-empat kriteria cuaca kering dipenuhi bagi 15 hari akan datang, dengan jumlah kira-kira ${m[1]} mm. Ini anggaran model; terus pantau ramalan terkini dan keadaan tempatan.`)],
  [/^已有 (\d+)\/4 项成立，属于少雨观察；只有四项同时成立才是少雨警报。$/, (m, lang) => choose(lang, `${m[1]}/4 criteria are met, which is a dry-spell watch; a dry-spell alert requires all four.`, `${m[1]}/4 kriteria dipenuhi, iaitu pantauan cuaca kering; amaran cuaca kering hanya dikeluarkan apabila keempat-empatnya dipenuhi.`)],
  [/^目前有 (\d+)\/4 项判据成立，没有同时出现四项少雨信号。这只是模型估算，不是正式警报。$/, (m, lang) => choose(lang, `${m[1]}/4 criteria are met now, so the four dry-spell signals are not all present together. This is only a model estimate, not an official warning.`, `Kini ${m[1]}/4 kriteria dipenuhi, jadi keempat-empat isyarat cuaca kering tidak hadir serentak. Ini hanya anggaran model, bukan amaran rasmi.`)],
  [/^WeatherNext 3 较主参考 ([+-]?[\d.]+) mm$/, (m, lang) => choose(lang, `WeatherNext 3 is ${m[1]} mm versus the primary reference`, `WeatherNext 3 ialah ${m[1]} mm berbanding rujukan utama`)],
  [/^(\d+) 项判据成立，共 (\d+) 项$/, (m, lang) => choose(lang, `${m[1]}/${m[2]} criteria met`, `${m[1]}/${m[2]} kriteria dipenuhi`)],
  [/^(\d+) 个天气模型的逐日雨量对比$/, (m, lang) => choose(lang, `Daily rainfall comparison across ${m[1]} weather models`, `${m[1]} model cuaca: perbandingan hujan harian`)],
  [/^天气代码 (\d+)$/, (m, lang) => choose(lang, `Weather code ${m[1]}`, `Kod cuaca ${m[1]}`)],

  // My fields.
  [/^已保存 (\d+) 块$/, (m, lang) => choose(lang, `${m[1]} saved`, `${m[1]} disimpan`)],
  [/^第 2 步 · 点选边界（已选 (\d+) 点）$/, (m, lang) => choose(lang, `Step 2 · Pick boundary points (${m[1]} selected)`, `Langkah 2 · Pilih titik sempadan (${m[1]} dipilih)`)],
  [/^正在绘制：在地图上依次点出边界拐角，至少需要 (\d+) 个点；可随时撤销上一点。$/, (m, lang) => choose(lang, `Drawing: click the field corners on the map in order; at least ${m[1]} points are needed. Undo the last point at any time.`, `Melukis: klik penjuru petak pada peta mengikut urutan; sekurang-kurangnya ${m[1]} titik diperlukan. Buat asal titik terakhir pada bila-bila masa.`)],
  [/^已选 (\d+) 个边界点$/, (m, lang) => choose(lang, `${m[1]} boundary point${m[1] === "1" ? "" : "s"} selected`, `${m[1]} titik sempadan dipilih`)],
  [/^还需 (\d+) 个点才能围成地块$/, (m, lang) => choose(lang, `${m[1]} more boundary point${m[1] === "1" ? "" : "s"} needed to close the field`, `${m[1]} titik sempadan lagi diperlukan untuk membentuk petak`)],
  [/^边界已完成 · (\d+) 个边界点$/, (m, lang) => choose(lang, `Boundary complete · ${m[1]} boundary points`, `Sempadan siap · ${m[1]} titik sempadan`)],
  [/^正在绘制 · (\d+) 个边界点$/, (m, lang) => choose(lang, `Drawing · ${m[1]} boundary points`, `Sedang dilukis · ${m[1]} titik sempadan`)],
  [/^([\d.,]+) 亩$/, (m, lang) => choose(lang, `${m[1]} mu`, `${m[1]} mu`)],
  [/^面积约 (.+)$/, (m, lang) => choose(lang, `Area about ${translateText(lang, m[1])}`, `Luas kira-kira ${translateText(lang, m[1])}`)],
  [/^(.+?) · 点击查看少雨检查$/, (m, lang) => `${translateText(lang, m[1])} · ${choose(lang, "Click to check dry-spell outlook", "Klik untuk semak cuaca kering")}`],
  [/^已保存「(.+?)」，面积约 (.+?)。$/, (m, lang) => choose(lang, `Saved “${m[1]}”, area about ${translateText(lang, m[2])}.`, `“${m[1]}” disimpan, luas kira-kira ${translateText(lang, m[2])}.`)],
  [/^已删除地块「(.+?)」。$/, (m, lang) => choose(lang, `Deleted field “${m[1]}”.`, `Petak “${m[1]}” telah dipadam.`)],
  [/^删除地块「(.+?)」？\n删除后无法恢复。$/, (m, lang) => choose(lang, `Delete field “${m[1]}”?\nThis cannot be undone.`, `Padam petak “${m[1]}”?\nTindakan ini tidak boleh dibatalkan.`)],
  [/^删除地块：(.+)$/, (m, lang) => choose(lang, `Delete field: ${m[1]}`, `Padam petak: ${m[1]}`)],
  [/^查看「(.+?)」的少雨检查$/, (m, lang) => choose(lang, `Check dry-spell outlook for “${m[1]}”`, `Semak cuaca kering bagi “${m[1]}”`)],

  // Place lookup and map selection.
  [/^已选坐标：(.+)$/, (m, lang) => choose(lang, `Selected coordinates: ${m[1]}`, `Koordinat dipilih: ${m[1]}`)],
  [/^正在获取「(.+?)」的 15 天预报与多模型对比数据…$/, (m, lang) => choose(lang, `Loading the 15-day forecast and multi-model comparison for “${m[1]}”…`, `Memuatkan ramalan 15 hari dan perbandingan berbilang model untuk “${m[1]}”…`)],
  [/^正在检查你的地块「(.+?)」未来 15 天的少雨信号…$/, (m, lang) => choose(lang, `Checking dry-spell signals for the next 15 days for your field “${m[1]}”…`, `Menyemak isyarat cuaca kering bagi 15 hari akan datang untuk petak “${m[1]}”…`)],
  [/^找到 (\d+) 个匹配地点，请选择一个具体地点。$/, (m, lang) => choose(lang, `Found ${m[1]} matching places. Please choose one.`, `Ditemui ${m[1]} lokasi sepadan. Sila pilih satu.`)],
  [/^(\d+) 个匹配地点$/, (m, lang) => choose(lang, `${m[1]} matching places`, `${m[1]} lokasi sepadan`)],
  [/^在马来西亚范围内找到 (\d+) 个匹配地点，请选择一个具体地点。$/, (m, lang) => choose(lang, `Found ${m[1]} matching places in Malaysia. Please choose one.`, `Ditemui ${m[1]} lokasi sepadan di Malaysia. Sila pilih satu.`)],
  [/^没有在马来西亚范围内找到“(.+?)”。请换一个城市、城镇或新村名，也可以尝试英文或马来文。$/, (m, lang) => choose(lang, `No places in Malaysia found for “${m[1]}”. Try another city, town or village name, in English or Malay.`, `Tiada lokasi di Malaysia ditemui bagi “${m[1]}”. Cuba nama bandar, pekan atau kampung lain, dalam bahasa Inggeris atau Melayu.`)],
  [/^地点少雨速查 · (.+)$/, (m, lang) => `${choose(lang, "Place check", "Semakan lokasi")} · ${translateText(lang, m[1])}`],
  [/^我的地块 · (.+?) · 地块边界内代表点$/, (m, lang) => `${choose(lang, "My field", "Petak saya")} · ${translateText(lang, m[1])} · ${choose(lang, "Representative point inside the field boundary", "Titik wakil di dalam sempadan petak")}`],
  [/^地点速查 · (.+)$/, (m, lang) => `${choose(lang, "Place check", "Semakan lokasi")} · ${translateText(lang, m[1])}`],
  [/^已识别坐标，正在获取「(.+?)」的 15 天预报与多模型对比数据…$/, (m, lang) => choose(lang, `Coordinates recognised. Loading the 15-day forecast and multi-model comparison for “${m[1]}”…`, `Koordinat dikenal pasti. Memuatkan ramalan 15 hari dan perbandingan berbilang model untuk “${m[1]}”…`)],

  // Status, criteria and verdict.
  [/^<(\d+) 天$/, (m, lang) => `<${m[1]} days`],
  [/^≥(\d+) 天$/, (m, lang) => `≥${m[1]} days`],
  [/^(\d+) 天$/, (m, lang) => choose(lang, `${m[1]} days`, `${m[1]} hari`)],
  [/^15\/15 天均 <(\d+)%$/, (m, lang) => choose(lang, `all 15/15 days <${m[1]}%`, `semua 15/15 hari <${m[1]}%`)],
  [/^(\d+)\/15 天 <30%；最高 (.+)%$/, (m, lang) => choose(lang, `${m[1]}/15 days <30%; highest ${m[2]}%`, `${m[1]}/15 hari <30%; tertinggi ${m[2]}%`)],
  [/^(\d+)\/15 天 <30%；概率有缺失$/, (m, lang) => choose(lang, `${m[1]}/15 days <30%; probability data missing`, `${m[1]}/15 hari <30%; data kebarangkalian tiada`)],
  [/^(?:每天)?15\/15 天 <(\d+)%；最高 (.+)%$/, (m, lang) => choose(lang, `15/15 days <${m[1]}%; highest ${m[2]}%`, `15/15 hari <${m[1]}%; tertinggi ${m[2]}%`)],
  [/^阈值：(.+)$/, (m, lang) => `${choose(lang, "Threshold", "Ambang")}: ${translateText(lang, m[1])}`],
  [/^(.+?) · (\d+)\/(\d+) 项判据成立$/, (m, lang) => `${translateText(lang, m[1])} · ${m[3] === "1" ? (lang === "en" ? `${m[2]}/${m[3]} criterion met` : `${m[2]}/${m[3]} kriteria dipenuhi`) : choose(lang, `${m[2]}/${m[3]} criteria met`, `${m[2]}/${m[3]} kriteria dipenuhi`)}`],
  [/^(\d+)\/(\d+) 项判据成立$/, (m, lang) => choose(lang, m[3] === "1" ? `${m[1]}/${m[2]} criterion met` : `${m[1]}/${m[2]} criteria met`, `${m[1]}/${m[2]} kriteria dipenuhi`)],

  // Model comparison and coverage.
  [/^(\d+)\/(\d+) 个模型完整覆盖 (\d+) 天$/, (m, lang) => choose(lang, `${m[1]}/${m[2]} models cover all ${m[3]} days`, `${m[1]}/${m[2]} model merangkumi kesemua ${m[3]} hari`)],
  [/^(\d+)\/(\d+) 个模型可用$/, (m, lang) => choose(lang, `${m[1]}/${m[2]} models available`, `${m[1]}/${m[2]} model tersedia`)],
  [/^(\d+) 天均值$/, (m, lang) => choose(lang, `${m[1]}-day mean`, `Purata ${m[1]} hari`)],
  [/^部分可用 · (\d+)\/(\d+) 天$/, (m, lang) => choose(lang, `Partially available · ${m[1]}/${m[2]} days`, `Sebahagian tersedia · ${m[1]}/${m[2]} hari`)],
  [/^(.+?) · (\d+)\/(\d+) 项$/, (m, lang) => `${translateText(lang, m[1])} · ${m[2]}/${m[3]} ${choose(lang, "criteria", "kriteria")}`],
  [/^(.+?) · (\d+)\/(\d+) 天$/, (m, lang) => `${translateText(lang, m[1])} · ${m[2]}/${m[3]} ${choose(lang, "days", "hari")}`],
  [/^仅覆盖 (\d+)\/(\d+) 天（截至 (.+?)），不参与 (\d+) 天均值与共识$/, (m, lang) => choose(lang, `Covers only ${m[1]}/${m[2]} days (through ${translateText(lang, m[3])}), excluded from the ${m[4]}-day mean and consensus`, `Hanya merangkumi ${m[1]}/${m[2]} hari (hingga ${translateText(lang, m[3])}), dikecualikan daripada purata ${m[4]} hari dan konsensus`)],
  [/^仅覆盖 (\d+)\/(\d+) 天，少于 (\d+) 天的最低对比要求$/, (m, lang) => choose(lang, `Covers only ${m[1]}/${m[2]} days, below the minimum of ${m[3]} days for comparison`, `Hanya merangkumi ${m[1]}/${m[2]} hari, kurang daripada minimum ${m[3]} hari untuk perbandingan`)],
  [/^返回日期不完整，未能对齐 (\d+) 天窗口$/, (m, lang) => choose(lang, `Returned dates are incomplete and could not be aligned to the ${m[1]}-day window`, `Tarikh yang dikembalikan tidak lengkap dan tidak dapat dijajarkan dengan tetingkap ${m[1]} hari`)],
  [/^(.+?) 仅覆盖 (\d+)\/(\d+) 天，不参与 (\d+) 天差值$/, (m, lang) => choose(lang, `${m[1]} covers only ${m[2]}/${m[3]} days; excluded from the ${m[4]}-day comparison`, `${m[1]} hanya merangkumi ${m[2]}/${m[3]} hari; dikecualikan daripada perbandingan ${m[4]} hari`)],
  [/^(.+?) 暂时不可用$/, (m, lang) => choose(lang, `${m[1]} is temporarily unavailable`, `${m[1]} tidak tersedia buat sementara`)],
  [/^(.+?) 请求失败$/, (m, lang) => choose(lang, `${m[1]} request failed`, `Permintaan ${m[1]} gagal`)],
  [/^(.+?) 暂不可用$/, (m, lang) => choose(lang, `${m[1]} is temporarily unavailable`, `${m[1]} tidak tersedia buat masa ini`)],

  // Rain animation.
  [/^雨峰 (\d{2}:\d{2})$/, (m, lang) => choose(lang, `Rain peak ${m[1]}`, `Puncak hujan ${m[1]}`)],
  [/^零星 (\d{2}:\d{2})$/, (m, lang) => choose(lang, `Scattered ${m[1]}`, `Tersebar ${m[1]}`)],
  [/^雨峰 (\d{2}:\d{2}) · (.+?) (?:mm\/h|毫米\/小时)$/, (m, lang) => choose(lang, `Rain peak ${m[1]} · ${m[2]} mm/h`, `Puncak hujan ${m[1]} · ${m[2]} mm/j`)],
  [/^当天最大小时雨量在 (\d{2}:\d{2})，(.+?) 毫米$/, (m, lang) => choose(lang, `Peak hourly rainfall at ${m[1]}, ${m[2]} mm`, `Hujan sejam tertinggi pada ${m[1]}, ${m[2]} mm`)],
  [/^降雨概率 (\d+)%$/, (m, lang) => choose(lang, `Rain chance ${m[1]}%`, `Peluang hujan ${m[1]}%`)],
  [/^概率 (\d+)%$/, (m, lang) => choose(lang, `Chance ${m[1]}%`, `Peluang ${m[1]}%`)],
  [/^降雨强度示意动画：(\d{2}:\d{2})，雨强 (.+?) (?:毫米\/小时|mm\/h)（(.+?)）。$/, (m, lang) => choose(lang, `Schematic rain-intensity animation: ${m[1]}, intensity ${m[2]} mm/h (${translateText(lang, m[3])}).`, `Animasi skematik intensiti hujan: ${m[1]}, intensiti ${m[2]} mm/j (${translateText(lang, m[3])}).`)],
  [/^(\d{2}:\d{2}) · (.+?) · (.+)$/, (m, lang) => `${m[1]} · ${translateText(lang, m[2])} · ${translateText(lang, m[3])}`],

  // Optional OpenWeather model and its daily rainfall panel.
  [/^OpenWeather 已连接（One Call 3\.0），本次提供 (\d+) 天每日雨量。$/, (m, lang) => choose(lang, `OpenWeather connected (One Call 3.0); ${m[1]} days of daily rainfall available.`, `OpenWeather disambungkan (One Call 3.0); ${m[1]} hari hujan harian tersedia.`)],
  [/^OpenWeather 已连接，但只返回了 (\d+) 天可用数据，暂不足以加入模型对比。$/, (m, lang) => choose(lang, `OpenWeather connected, but only ${m[1]} days of usable data were returned — not enough to join the model comparison.`, `OpenWeather disambungkan, tetapi hanya ${m[1]} hari data boleh guna dikembalikan — tidak cukup untuk menyertai perbandingan model.`)],
  [/^OpenWeather 已连接，但 One Call 3\.0 不可用；当前使用 Forecast 5 天接口（3 小时聚合），本次提供 (\d+) 天每日雨量。$/, (m, lang) => choose(lang, `OpenWeather connected, but One Call 3.0 is unavailable; using the Forecast 5-day endpoint (3-hour aggregation) instead, with ${m[1]} days of daily rainfall.`, `OpenWeather disambungkan, tetapi One Call 3.0 tidak tersedia; menggunakan endpoint ramalan 5 hari (agregat 3 jam) pula, dengan ${m[1]} hari hujan harian.`)],
  [/^OpenWeather 暂时不可用（HTTP (\d+)），请稍后再试。$/, (m, lang) => choose(lang, `OpenWeather is temporarily unavailable (HTTP ${m[1]}). Try again later.`, `OpenWeather tidak tersedia buat masa ini (HTTP ${m[1]}). Cuba lagi kemudian.`)],
  [/^未来 (\d+) 天每日雨量$/, (m, lang) => choose(lang, `Daily rainfall for the next ${m[1]} days`, `Hujan harian untuk ${m[1]} hari akan datang`)],

  // Errors and app furniture.
  [/^请输入至少 (\d+) 个字符的马来西亚地名。$/, (m, lang) => choose(lang, `Enter a Malaysian place name with at least ${m[1]} characters.`, `Masukkan nama tempat dengan sekurang-kurangnya ${m[1]} aksara.`)],
  [/^地点名称过长，请控制在 (\d+) 个字符以内。$/, (m, lang) => choose(lang, `Place name is too long. Keep it within ${m[1]} characters.`, `Nama tempat terlalu panjang. Hadkan kepada ${m[1]} aksara.`)],
  [/^地块名称过长，请控制在 (\d+) 个字符以内。$/, (m, lang) => choose(lang, `Field name is too long. Keep it within ${m[1]} characters.`, `Nama petak terlalu panjang. Hadkan kepada ${m[1]} aksara.`)],
  [/^边界点过多，请控制在 (\d+) 个点以内，或撤销上一点。$/, (m, lang) => choose(lang, `Too many boundary points. Stay within ${m[1]} points or undo the last point.`, `Titik sempadan terlalu banyak. Hadkan kepada ${m[1]} titik atau buat asal titik terakhir.`)],
  [/^边界点过多，请控制在 (\d+) 个点以内。$/, (m, lang) => choose(lang, `Too many boundary points. Stay within ${m[1]} points.`, `Titik sempadan terlalu banyak. Hadkan kepada ${m[1]} titik.`)],
  [/^至少需要 (\d+) 个边界点才能围成地块，请继续在地图上点选。$/, (m, lang) => choose(lang, `At least ${m[1]} boundary points are needed to enclose a field. Keep clicking on the map.`, `Sekurang-kurangnya ${m[1]} titik sempadan diperlukan untuk membentuk petak. Terus klik pada peta.`)],
  [/^至少需要 (\d+) 个边界点才能围成地块。$/, (m, lang) => choose(lang, `At least ${m[1]} boundary points are needed to enclose a field.`, `Sekurang-kurangnya ${m[1]} titik sempadan diperlukan untuk membentuk petak.`)],
  [/^(.+?)网络请求失败，请检查网络连接。$/, (m, lang) => choose(lang, `${translateText(lang, m[1])} network request failed. Check your internet connection.`, `Permintaan rangkaian ${translateText(lang, m[1])} gagal. Semak sambungan internet anda.`)],
  [/^(.+?)请求失败（HTTP (\d+)）。$/, (m, lang) => choose(lang, `${translateText(lang, m[1])} request failed (HTTP ${m[2]}).`, `Permintaan ${translateText(lang, m[1])} gagal (HTTP ${m[2]}).`)],
  [/^(.+?)返回的内容无法解析。$/, (m, lang) => choose(lang, `The ${translateText(lang, m[1])} response could not be read.`, `Respons ${translateText(lang, m[1])} tidak dapat dibaca.`)],
  [/^(.+?) 网络请求失败（HTTP (\d+)）。$/, (m, lang) => choose(lang, `${m[1]} network request failed (HTTP ${m[2]}).`, `Permintaan rangkaian ${m[1]} gagal (HTTP ${m[2]}).`)],
  [/^(.+?) (请检查网络后再试一次。|请把图钉拖回马来西亚范围内。|请在地图的马来西亚范围内重新选点。)$/, (m, lang) => `${translateText(lang, m[1])} ${translateText(lang, m[2])}`],
  [/^(.+?)。 (.+?。)$/, (m, lang) => `${translateText(lang, m[1])}. ${translateText(lang, m[2])}`],
  [/^地点搜索：(.+?)生成于 (.+?) MYT。$/, (m, lang) => choose(lang, `Place search: OpenStreetMap Nominatim · Open-Meteo; map: Leaflet · OpenStreetMap contributors; multi-model data: Open-Meteo, Google WeatherNext and optional OpenWeather (only after you set a local API key). Forecasts are model or grid estimates, not readings from a local rain gauge. Generated at ${m[2]} MYT.`, `Carian lokasi: OpenStreetMap Nominatim · Open-Meteo; peta: Leaflet · OpenStreetMap contributors; data berbilang model: Open-Meteo, Google WeatherNext dan OpenWeather pilihan (hanya selepas anda menetapkan kunci API tempatan). Ramalan ialah anggaran model atau grid, bukan bacaan tolok hujan tempatan. Dijana pada ${m[2]} MYT.`)],
];

const numberOrWord = "(?:\\d+(?:\\.\\d+)?|[零一二两三四五六七八九十百千万]+)";

/** Translate one plain string; unknown strings pass through unchanged. */
export function translateText(language, value) {
  const lang = normalizeLanguage(language);
  if (lang === "zh" || typeof value !== "string" || !value) return value;
  const match = value.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!match || !match[2]) return value;
  const lead = match[1];
  const source = match[2];
  const tail = match[3];
  const exact = exactByLanguage[lang].get(source);
  if (exact) return lead + exact + tail;
  for (const [pattern, render] of TEMPLATE_RULES) {
    const hit = pattern.exec(source);
    if (hit) {
      const result = render(hit, lang);
      if (result) return lead + result + tail;
    }
  }
  // Composite strings such as "64 members · daily rainfall only" are common
  // in the renderers. Translate each segment so partial copy never leaks
  // through just because a whole sentence has no single dictionary entry.
  const segments = source.split(" · ");
  if (segments.length > 1) {
    const translated = segments.map((segment) => translateText(lang, segment));
    if (translated.some((segment, index) => segment !== segments[index])) {
      return lead + translated.join(" · ") + tail;
    }
  }
  return value;
}

export function normalizeLanguage(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "en" || raw === "en-my" || raw === "en_us" || raw === "english") return "en";
  if (raw === "ms" || raw === "ms-my" || raw === "bm" || raw === " bahasa melayu" || raw === "malay") return "ms";
  return "zh";
}

let currentLanguage = "zh";
let observer = null;
const textSources = new WeakMap();
const appliedTexts = new WeakMap();
const attributeStates = new WeakMap();
const TRANSLATED_ATTRIBUTES = ["placeholder", "title", "aria-label"];
const SKIP_SELECTOR = "[data-i18n-skip],script,style,noscript,textarea";

export function getLanguage() {
  return currentLanguage;
}

function readSavedLanguage() {
  try {
    return normalizeLanguage(window.localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch (_) {
    return "zh";
  }
}

function saveLanguage(language) {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch (_) {
    // Private mode or disabled storage: the choice still lasts for this page view.
  }
}

function isSkipped(node) {
  const element = node.nodeType === 1 ? node : node.parentElement;
  return Boolean(element && typeof element.closest === "function" && element.closest(SKIP_SELECTOR));
}

function applyTextNode(node, language) {
  if (!node || isSkipped(node)) return;
  const value = node.nodeValue;
  if (value === null) return;
  const lastApplied = appliedTexts.get(node);
  if (value !== lastApplied) {
    textSources.set(node, value);
  }
  const source = textSources.get(node);
  if (source === undefined) return;
  const target = language === "zh" ? source : translateText(language, source);
  if (value !== target) node.nodeValue = target;
  appliedTexts.set(node, target);
}

function applyAttribute(element, name, language) {
  if (!element || isSkipped(element)) return;
  const current = element.getAttribute(name);
  let states = attributeStates.get(element);
  if (!states) {
    states = {};
    attributeStates.set(element, states);
  }
  let state = states[name];
  if (current === null) {
    if (state) delete states[name];
    return;
  }
  if (!state || current !== state.applied) {
    state = { source: current, applied: current };
    states[name] = state;
  }
  const target = language === "zh" ? state.source : translateText(language, state.source);
  if (current !== target) element.setAttribute(name, target);
  state.applied = target;
}

function applyAttributesInTree(root, language) {
  if (!root) return;
  const selector = TRANSLATED_ATTRIBUTES.map((name) => `[${name}]`).join(",");
  if (root.nodeType === 1) {
    for (const name of TRANSLATED_ATTRIBUTES) {
      if (root.hasAttribute(name)) applyAttribute(root, name, language);
    }
  }
  if (!root.querySelectorAll) return;
  for (const element of root.querySelectorAll(selector)) {
    for (const name of TRANSLATED_ATTRIBUTES) {
      if (element.hasAttribute(name)) applyAttribute(element, name, language);
    }
  }
}

function applyTextsInTree(root, language) {
  const doc = root.ownerDocument || document;
  if (root.nodeType === 3) {
    applyTextNode(root, language);
    return;
  }
  const walker = doc.createTreeWalker(root, 4); // NodeFilter.SHOW_TEXT
  let node = walker.nextNode();
  while (node) {
    applyTextNode(node, language);
    node = walker.nextNode();
  }
}

function applyMeta(language) {
  if (typeof document === "undefined") return;
  const copy = META_COPY[language];
  document.title = copy.title;
  const meta = (selector, value) => {
    const element = document.querySelector(selector);
    if (element) element.setAttribute("content", value);
  };
  meta('meta[name="description"]', copy.description);
  meta('meta[name="apple-mobile-web-app-title"]', copy.appTitle);
  meta('meta[property="og:site_name"]', copy.siteName);
  meta('meta[property="og:title"]', copy.title);
  meta('meta[property="og:description"]', copy.description);
  meta('meta[property="og:locale"]', LANGUAGE_META[language].locale);
}

/** Translate the whole body into `language` (no storage write, no event). */
export function localizeDocument(language, docFigure) {
  const lang = normalizeLanguage(language);
  const doc = docFigure || (typeof document !== "undefined" ? document : null);
  if (!doc) return;
  doc.documentElement.lang = LANGUAGE_META[lang].htmlLang;
  applyMeta(lang);
  const root = doc.body;
  if (!root) return;
  applyAttributesInTree(root, lang);
  applyTextsInTree(root, lang);
}

function startLanguageObserver() {
  if (observer || typeof window === "undefined" || typeof MutationObserver === "undefined") return;
  const root = document.body;
  if (!root) return;
  observer = new MutationObserver((records) => {
    const language = currentLanguage;
    if (language === "zh") return;
    for (const record of records) {
      if (record.type === "childList") {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1) {
            applyTextsInTree(node, language);
            applyAttributesInTree(node, language);
          } else if (node.nodeType === 3) {
            applyTextNode(node, language);
          }
        }
      } else if (record.type === "characterData") {
        applyTextNode(record.target, language);
      } else if (record.type === "attributes") {
        applyAttribute(record.target, record.attributeName, language);
      }
    }
  });
  observer.observe(root, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: TRANSLATED_ATTRIBUTES,
  });
}

/** Read the saved choice, translate the page and start observing dynamic DOM. */
export function initLanguage() {
  if (typeof document === "undefined") return currentLanguage;
  currentLanguage = readSavedLanguage();
  localizeDocument(currentLanguage);
  startLanguageObserver();
  return currentLanguage;
}

/** Switch language immediately; returns the normalized language written. */
export function setLanguage(language) {
  const next = normalizeLanguage(language);
  currentLanguage = next;
  if (typeof document !== "undefined") {
    saveLanguage(next);
    localizeDocument(next);
    startLanguageObserver();
    document.dispatchEvent(new CustomEvent("languagechange", { detail: { language: next } }));
  }
  return next;
}

/** Bound UI helper kept separate so tests can verify it without a DOM. */
export function languageButtonState(language) {
  const active = normalizeLanguage(language);
  return LANGUAGES.map((code) => ({ code, active: code === active, label: LANGUAGE_META[code].label }));
}
