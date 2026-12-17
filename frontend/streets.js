// Datos de OpenStreetMap, ODbL. El cálculo se ejecuta fuera del hilo del mapa.
function clean(text) {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\b(?:avda|av|ave)\b/g, "avenida")
    .replace(/\b(?:cdla|ciud)\b/g, "ciudadela")
    .replace(/\b(?:gral|gnral)\b/g, "general")
    .replace(/\bdr\b/g, "doctor")
    .replace(/\b(?:cl|cje)\b/g, "calle")
    .replace(/\bpje\b/g, "pasaje")
    .replace(/\b(?:nueve|09)(?=\s+(?:de\s+)?octubre)/g, "9")
    .replace(/\bdiez(?=\s+(?:de\s+)?agosto)/g, "10")
    .replace(/\b(?:nro|num|numero|guayaquil|ecuador)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}
const core = (s) =>
  s
    .split(" ")
    .filter(
      (w) =>
        ![
          "de",
          "del",
          "la",
          "las",
          "los",
          "el",
          "avenida",
          "boulevard",
          "calle",
          "ciudadela",
        ].includes(w),
    )
    .join(" ");
function score(label, q) {
  if (!q) return 0;
  const s = core(label),
    key = core(q);
  if (label === q) return 120;
  if (!key) return 0;
  if (s === key) return 120;
  if ((" " + s + " ").includes(" " + key + " ")) return 96;
  const words = s.split(" ");
  if (
    !key
      .split(" ")
      .every((w) =>
        words.some((v) => v === w || (!/^\d+$/.test(w) && v.startsWith(w))),
      )
  )
    return 0;
  return s.startsWith(key) ? 86 : 68;
}
function prepare({ rows, aliases }) {
  const labels = new Map();
  function names(s) {
    if (!labels.has(s))
      labels.set(
        s,
        [s, ...(Object.hasOwn(aliases, s) ? aliases[s] : [])]
          .flatMap((n) => n.split(";"))
          .map(clean),
      );
    return labels.get(s);
  }
  const index = rows.map((r) => ({
    r,
    a: names(r[1]),
    b: r[0] === 3 ? names(r[2]) : null,
    area: clean(r[5]),
    num: r[0] === 1 ? clean(r[2]) : "",
  }));
  return function search(input, lat, lng) {
    const parts = input
      .trim()
      .split(/\s+(?:y|con|esq\.?(?:\s+con)?|esquina(?:\s+con)?)\s+|[&/]/i);
    const cross = parts.length === 2 && parts.every((x) => x.trim());
    const query = clean(input),
      first = cross ? clean(parts[0]) : query,
      other = cross ? clean(parts[1]) : "";
    if (!query || query.length < 2) return [];
    const candidates = [],
      scores = new Map();
    function match(list, q) {
      if (!scores.has(q)) scores.set(q, new Map());
      const memo = scores.get(q);
      if (!memo.has(list))
        memo.set(
          list,
          Math.max(
            ...list.map((label, i) =>
              Math.max(0, score(label, q) - (i ? 12 : 0)),
            ),
          ),
        );
      return memo.get(list);
    }
    const numbered = query.match(/^(.+?)\s+(\d+[a-z]?)$/);
    const prefix = query.match(/^(\d+[a-z]?)\s+(.+)$/);
    const streetOnly =
      numbered?.[1] ||
      (!/^\d+ (?:de )?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/.test(
        query,
      )
        ? prefix?.[2]
        : null);
    for (const { r, a, b, area, num } of index) {
      const [kind, name, extra, x, y, zone] = r;
      if (!!b !== !!cross) continue;
      let weight = 0;
      if (cross) {
        const left = match(a, first),
          right = match(b, other),
          reverse = match(a, other),
          opposite = match(b, first);
        weight = Math.max(
          left && right ? left + right : 0,
          reverse && opposite ? reverse + opposite : 0,
        );
      } else if (kind === 1) {
        if (!num || !/\d/.test(num)) continue;
        const street = query.endsWith(" " + num)
          ? query.slice(0, -num.length - 1)
          : prefix?.[1] === num && streetOnly === prefix[2]
            ? prefix[2]
            : "";
        if (!core(street) || core(street).length < 2) continue;
        const value = match(a, street);
        if (value >= 96) weight = 200 + value;
      } else {
        weight = match(a, query);
        if (!weight && area) {
          const terms = query.split(" "),
            rest = terms.filter((w) => !area.split(" ").includes(w));
          if (rest.length && rest.length < terms.length && core(rest.join(" ")))
            weight = match(a, rest.join(" ")) * 0.95;
        }
        if (!weight && kind === 0 && streetOnly) {
          const street = streetOnly;
          if (
            street !== query &&
            core(street) &&
            !/^(\d+|[a-z])$/.test(core(street))
          )
            weight = match(a, street) * 0.5;
        }
      }
      if (!weight) continue;
      const distance = Math.hypot(x - lat, y - lng);
      candidates.push({
        kind,
        alias:
          kind === 0 && !score(a[0], query)
            ? a.slice(1).find((v) => score(v, query) > 0)
            : "",
        title:
          kind === 3
            ? name + " y " + extra
            : kind === 1
              ? name + " " + extra
              : name,
        zone,
        lat: x,
        lng: y,
        weight,
        distance,
      });
    }
    candidates.sort((x, y) => y.weight - x.weight || x.distance - y.distance);
    const out = [];
    for (const c of candidates) {
      if (
        out.some(
          (p) =>
            p.title === c.title &&
            (p.zone === c.zone ||
              Math.hypot(p.lat - c.lat, p.lng - c.lng) < 0.003),
        )
      )
        continue;
      out.push(c);
      if (out.length === 10) break;
    }
    return out;
  };
}
let ready;
self.onmessage = async ({ data: { id, input, lat, lng } }) => {
  try {
    ready ??= fetch("streets.bin").then(async (r) => {
      if (!r.ok) throw Error();
      return prepare(
        await new Response(
          r.body.pipeThrough(new DecompressionStream("gzip")),
        ).json(),
      );
    });
    const search = await ready;
    self.postMessage({ id, rows: search(input, lat, lng) });
  } catch {
    ready = null;
    self.postMessage({ id, error: true });
  }
};
