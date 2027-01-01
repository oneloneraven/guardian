const SEED = 7;
const COUNT = 260;
const VIEW = { x: 260, y: 140, width: 740, height: 78 };

/** The same small random generator as the website banner's, so both draw the same flock. @param {number} seed */
function mulberry32(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function squares() {
  const random = mulberry32(SEED);
  const between = (/** @type {number} */ low, /** @type {number} */ high) => low + (high - low) * random();
  const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return Array.from({ length: COUNT }, () => {
    const t = random();
    return {
      x: Math.round(t * 1000),
      y: Math.round(120 + 70 * Math.sin(3.1 * t) + 38 * gaussian() * (1 - 0.5 * t)),
      size: Math.round(between(10, 22) * (1 - 0.4 * t)),
      opacity: between(0.25, 0.9),
      angle: Math.round(between(-12, 12)),
    };
  });
}

/** The website banner's flock of squares, close up, as a backdrop for the phone's top bar. */
export function flock() {
  const near = squares().filter(({ x, y, size }) => x + size > VIEW.x && y + size > VIEW.y && y < VIEW.y + VIEW.height);
  const template = document.createElement("template");
  template.innerHTML = `<svg class="flock" viewBox="${Object.values(VIEW).join(" ")}" preserveAspectRatio="xMinYMid slice" aria-hidden="true" focusable="false">${near
    .map(
      ({ x, y, size, opacity, angle }) =>
        `<rect x="${x}" y="${y}" width="${size}" height="${size}" opacity="${opacity.toFixed(2)}" transform="rotate(${angle} ${x + size / 2} ${y + size / 2})"/>`,
    )
    .join("")}</svg>`;
  return /** @type {SVGSVGElement} */ (template.content.firstElementChild);
}
