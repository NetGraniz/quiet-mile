export const CHUNK_LENGTH = 320;
export const ROAD_HALF_WIDTH = 4;
export const SHOULDER_EDGE = 5.8;
export const MAX_SPEED = 375 / 3.6;
export const DEFAULT_SEED = 'quiet-mile';

const STEP = 2;
const ANCHOR_SPACING = 32;
const STRAIGHT_START = 160;
const BIOME_LENGTH = 3200;
const MIX_LENGTH = 280;
const STOPOVERS = [
  ['gun-shop-schneiders-gun-shop', 6.0, 8.2, 0],
  ['modular-motel', 24.5, 11, 0],
  ['old-gas-station', 13.2, 14.9, 0],
  ['vintage-gas-station', 16.4, 13.6, 0],
];

export const BIOMES = {
  forest: { label: 'Forest', ground: [0.27, 0.38, 0.29], trees: 0.94, hills: 4 },
  meadow: { label: 'Meadow', ground: [0.49, 0.51, 0.30], trees: 0.12, hills: 2 },
  highland: { label: 'Highland', ground: [0.39, 0.42, 0.38], trees: 0.45, hills: 12 },
};

export function seededRandom(key) {
  let state = 2166136261;
  for (let i = 0; i < key.length; i++) {
    state = Math.imul(state ^ key.charCodeAt(i), 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function smoothstep(value) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

export function createRoute(seed) {
  const shapes = seededRandom(`${seed}/road`);
  const firstAmplitude = seed === DEFAULT_SEED ? 0.62 : (shapes() < 0.5 ? -1 : 1) * 0.62;
  const spans = [{ start: STRAIGHT_START, length: 3400, amplitude: firstAmplitude }];
  const anchors = [{ x: 0, z: 0 }];

  function headingAt(distance) {
    if (distance <= STRAIGHT_START) return 0;
    while (distance >= spans.at(-1).start + spans.at(-1).length) {
      const previous = spans.at(-1);
      const start = previous.start + previous.length;
      if (previous.amplitude !== 0) {
        spans.push({ start, length: 520 + shapes() * 1440, amplitude: 0 });
      } else {
        const length = 3400 + shapes() * 1900;
        const amplitude = (0.38 + shapes() * 0.26) * (shapes() < 0.5 ? -1 : 1);
        spans.push({ start, length, amplitude });
      }
    }
    let lower = 0;
    let upper = spans.length - 1;
    while (lower < upper) {
      const middle = Math.ceil((lower + upper) / 2);
      if (spans[middle].start <= distance) lower = middle;
      else upper = middle - 1;
    }
    const span = spans[lower];
    const phase = Math.PI * (distance - span.start) / span.length;
    return span.amplitude * Math.sin(phase) ** 2;
  }

  function sample(distance) {
    if (distance <= 0) return { x: 0, z: distance, heading: 0 };
    const anchor = Math.floor(distance / ANCHOR_SPACING);
    while (anchors.length <= anchor) {
      const end = anchors.length * ANCHOR_SPACING;
      anchors.push(integrate(anchors.at(-1), end - ANCHOR_SPACING, end));
    }
    return {
      ...integrate(anchors[anchor], anchor * ANCHOR_SPACING, distance),
      heading: headingAt(distance),
    };
  }

  // The road never folds back along Z. Starting from a nearby sample, find the
  // point where the car lies on the centerline's perpendicular.
  function locate(x, z, distance) {
    for (let i = 0; i < 4; i++) {
      const pose = sample(distance);
      distance += (x - pose.x) * Math.sin(pose.heading) + (z - pose.z) * Math.cos(pose.heading);
    }
    const pose = sample(distance);
    const offset = (x - pose.x) * Math.cos(pose.heading) - (z - pose.z) * Math.sin(pose.heading);
    return { ...pose, distance, offset };
  }

  function integrate(anchor, start, end) {
    let { x, z } = anchor;
    let s = start;
    while (s < end) {
      const length = Math.min(STEP, end - s);
      const heading = headingAt(s + length * 0.5);
      x += Math.sin(heading) * length;
      z += Math.cos(heading) * length;
      s += length;
    }
    return { x, z };
  }

  function biomeAtIndex(index) {
    if (index <= 0) return 'forest';
    if (index === 1) return 'meadow';
    const roll = seededRandom(`${seed}/biome/${index}`)();
    return roll < 0.70 ? 'forest' : roll < 0.88 ? 'meadow' : 'highland';
  }

  function biomeAt(distance) {
    const index = Math.max(0, Math.floor((distance + MIX_LENGTH / 2) / BIOME_LENGTH));
    const current = biomeAtIndex(index);
    const previous = biomeAtIndex(index - 1);
    const start = index * BIOME_LENGTH - MIX_LENGTH / 2;
    const mix = smoothstep((distance - start) / MIX_LENGTH);
    return {
      key: mix < 0.5 ? previous : current,
      cover: {
        forest: lerp(Number(previous === 'forest'), Number(current === 'forest'), mix),
        meadow: lerp(Number(previous === 'meadow'), Number(current === 'meadow'), mix),
        highland: lerp(Number(previous === 'highland'), Number(current === 'highland'), mix),
      },
      ground: BIOMES[current].ground.map((channel, i) => lerp(BIOMES[previous].ground[i], channel, mix)),
      trees: lerp(BIOMES[previous].trees, BIOMES[current].trees, mix),
      hills: lerp(BIOMES[previous].hills, BIOMES[current].hills, mix),
    };
  }

  const sites = new Map();

  function sitesAt(index) {
    if (sites.has(index)) return sites.get(index);
    const random = seededRandom(seed + '/landmarks/' + index);
    const result = [];
    const start = index * CHUNK_LENGTH;
    // Keep every grading envelope inside its owning chunk.
    if (index >= 0 && random() < 0.57) {
      const [model, width, depth, rotation] = STOPOVERS[Math.floor(random() * STOPOVERS.length)];
      const distance = start + 100 + random() * 120;
      const side = random() < 0.5 ? -1 : 1;
      const offset = side * (11.2 + depth / 2);
      result.push({
        model, distance, offset, rotation,
        halfLength: width / 2 + 5,
        inner: ROAD_HALF_WIDTH,
        outer: Math.abs(offset) + depth / 2 + 3,
        height: roadsideHeight(distance, SHOULDER_EDGE, biomeAt(distance).hills),
        paved: true,
      });
    }

    if (index >= 0 && random() < 0.24) {
      const distance = start + 95 + random() * 130;
      const offset = (random() < 0.5 ? -1 : 1) * (60 + random() * 40);
      result.push({
        model: 'lowpoly-water-tower', distance, offset, rotation: 0,
        halfLength: 7, inner: Math.abs(offset) - 7, outer: Math.abs(offset) + 7,
        height: roadsideHeight(distance, offset, biomeAt(distance).hills),
        paved: false,
      });
    }
    sites.set(index, result);
    return result;
  }

  function heightAt(distance, offset, biome = biomeAt(distance)) {
    let height = roadsideHeight(distance, offset, biome.hills);
    const absolute = Math.abs(offset);
    for (const site of sitesAt(Math.floor(distance / CHUNK_LENGTH))) {
      if (Math.sign(offset) !== Math.sign(site.offset)) continue;
      const along = 1 - smoothstep((Math.abs(distance - site.distance) - site.halfLength) / 10);
      const outer = 1 - smoothstep((absolute - site.outer) / 10);
      const inner = site.paved
        ? smoothstep((absolute - ROAD_HALF_WIDTH) / (SHOULDER_EDGE - ROAD_HALF_WIDTH))
        : smoothstep((absolute - site.inner + 10) / 10);
      height = lerp(height, site.height, along * outer * inner);
    }
    return height;
  }

  return { sample, locate, biomeAt, headingAt, heightAt, sitesAt };
}

export function lerp(a, b, amount) {
  return a + (b - a) * amount;
}

export function roadsideHeight(distance, offset, hills) {
  const width = Math.abs(offset);
  const elevation = 22 * Math.sin(distance / 480) + 9 * (Math.sin(distance / 180 + 0.65) - Math.sin(0.65));
  const shoulder = Math.min(1, Math.max(0, (width - ROAD_HALF_WIDTH) / (SHOULDER_EDGE - ROAD_HALF_WIDTH)));
  const rise = smoothstep((width - 7) / 42);
  const wave = 0.54
    + Math.sin(distance * 0.016 + offset * 0.042) * 0.23
    + Math.cos(distance * 0.009 - offset * 0.072) * 0.22;
  const crown = 0.065 * Math.max(0, 1 - (width / ROAD_HALF_WIDTH) ** 2);
  return elevation + crown - shoulder * 0.12 + rise * wave * hills;
}
