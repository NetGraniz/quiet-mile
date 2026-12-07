export const CHUNK_LENGTH = 320;
export const ROAD_HALF_WIDTH = 4;
export const SHOULDER_EDGE = 5.8;
export const MAX_SPEED = 375 / 3.6;
export const DEFAULT_SEED = 'quiet-mile';

const STEP = 2;
const ANCHOR_SPACING = 32;
const STRAIGHT_START = 160;
const BIOME_LENGTH = 3200;
const MIX_LENGTH = 520;
const SITE_BLEND = 24;
const PAVED_APPROACH = 240;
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
  desert: { label: 'Desert', ground: [0.67, 0.48, 0.29], trees: 0, hills: 4 },
  coast: { label: 'Coast', ground: [0.61, 0.53, 0.36], trees: 0.18, hills: 3 },
  serpent: { label: 'Serpentine', ground: [0.43, 0.39, 0.34], trees: 0.20, hills: 7 },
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
  const biomeKeys = new Map();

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
    const bend = span.amplitude * Math.sin(phase) ** 2;
    const { current, previous, mix } = biomeMix(distance);
    const serpentine = lerp(Number(previous === 'serpent'), Number(current === 'serpent'), mix);
    return bend * (1 - serpentine * 0.55) + serpentine * 0.54 * Math.sin(distance * Math.PI / 430);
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
    const introduction = ['forest', 'meadow', 'desert', 'coast', 'serpent', 'highland'];
    if (index < introduction.length) return introduction[index];
    if (!biomeKeys.has(index)) {
      const roll = seededRandom(seed + '/biome/' + index)();
      biomeKeys.set(index, roll < 0.53 ? 'forest' : roll < 0.65 ? 'meadow'
        : roll < 0.75 ? 'highland' : roll < 0.84 ? 'desert' : roll < 0.92 ? 'coast' : 'serpent');
    }
    return biomeKeys.get(index);
  }

  function biomeMix(distance) {
    const index = Math.max(0, Math.floor((distance + MIX_LENGTH / 2) / BIOME_LENGTH));
    const start = index * BIOME_LENGTH - MIX_LENGTH / 2;
    return { current: biomeAtIndex(index), previous: biomeAtIndex(index - 1),
      mix: smoothstep((distance - start) / MIX_LENGTH) };
  }

  function biomeAt(distance) {
    const { current, previous, mix } = biomeMix(distance);
    const a = BIOMES[previous];
    const b = BIOMES[current];
    return {
      key: mix < 0.5 ? previous : current,
      previous, current, mix,
      cover: {
        forest: lerp(Number(previous === 'forest'), Number(current === 'forest'), mix),
        meadow: lerp(Number(previous === 'meadow'), Number(current === 'meadow'), mix),
        highland: lerp(Number(previous === 'highland'), Number(current === 'highland'), mix),
        desert: lerp(Number(previous === 'desert'), Number(current === 'desert'), mix),
        coast: lerp(Number(previous === 'coast'), Number(current === 'coast'), mix),
        serpent: lerp(Number(previous === 'serpent'), Number(current === 'serpent'), mix),
      },
      ground: b.ground.map((channel, i) => lerp(a.ground[i], channel, mix)),
      trees: lerp(a.trees, b.trees, mix),
      hills: lerp(a.hills, b.hills, mix),
    };
  }

  const sites = new Map();

  function sitesAt(index) {
    if (sites.has(index)) return sites.get(index);
    const random = seededRandom(seed + '/landmarks/' + index);
    const result = [];
    const start = index * CHUNK_LENGTH;
    // Keep each building and its paved lot inside its owning chunk.
    if (index >= 0 && random() < 0.57) {
      const [model, width, depth, rotation] = STOPOVERS[Math.floor(random() * STOPOVERS.length)];
      const distance = start + 100 + random() * 120;
      const biome = biomeAt(distance);
      const randomSide = random() < 0.5 ? -1 : 1;
      const side = biome.cover.coast > 0.25 || biome.cover.serpent > 0.25 ? -1 : randomSide;
      const offset = side * (11.2 + depth / 2);
      result.push({
        model, distance, offset, rotation,
        halfLength: width / 2 + 5,
        inner: ROAD_HALF_WIDTH,
        outer: Math.abs(offset) + depth / 2 + 3,
        height: baseTerrain(distance, side * SHOULDER_EDGE, biome),
        approach: PAVED_APPROACH,
        paved: true,
      });
    }

    if (index >= 0 && random() < 0.24) {
      const distance = start + 95 + random() * 130;
      const biome = biomeAt(distance);
      const randomSide = random() < 0.5 ? -1 : 1;
      const side = biome.cover.coast > 0.25 || biome.cover.serpent > 0.25 ? -1 : randomSide;
      const offset = side * (60 + random() * 40);
      result.push({
        model: 'lowpoly-water-tower', distance, offset, rotation: 0,
        halfLength: 7, inner: Math.abs(offset) - 7, outer: Math.abs(offset) + 7,
        height: baseTerrain(distance, offset, biome),
        paved: false,
      });
    }
    sites.set(index, result);
    return result;
  }

  const approaches = new Map();

  function approachesAt(index) {
    if (!approaches.has(index)) {
      const start = index * CHUNK_LENGTH;
      const end = start + CHUNK_LENGTH;
      const nearby = [index - 1, index, index + 1].flatMap(sitesAt).filter((site) => {
        const reach = site.halfLength + (site.approach ?? SITE_BLEND);
        return site.distance + reach > start && site.distance - reach < end;
      });
      approaches.set(index, nearby);
    }
    return approaches.get(index);
  }

  function heightAt(distance, offset, biome = biomeAt(distance)) {
    let height = baseTerrain(distance, offset, biome);
    const absolute = Math.abs(offset);
    let remaining = 1;
    let weightedHeight = 0;
    let weights = 0;
    for (const site of approachesAt(Math.floor(distance / CHUNK_LENGTH))) {
      const beyond = Math.abs(distance - site.distance) - site.halfLength;
      const sameSide = Math.sign(offset) === Math.sign(site.offset);
      if (site.paved) {
        const edge = sameSide ? site.outer : SHOULDER_EDGE;
        const t = Math.max(0, Math.min(1, beyond / site.approach));
        const along = 1 - t ** 3 * (10 + t * (-15 + 6 * t));
        const crossBlend = offset > 0 && !sameSide ? lerp(SITE_BLEND, 4, biome.cover.coast) : SITE_BLEND;
        const influence = along * (1 - smoothstep((absolute - edge) / crossBlend));
        if (influence >= 1) return site.height;
        // Temper overlapping approaches while keeping the grade flat where either lot begins.
        const weight = influence / ((1 - influence) * (1 + 3 * influence));
        weightedHeight += site.height * weight;
        weights += weight;
        remaining *= 1 - influence;
      } else if (sameSide) {
        const along = 1 - smoothstep(beyond / SITE_BLEND);
        const outer = 1 - smoothstep((absolute - site.outer) / SITE_BLEND);
        const inner = smoothstep((absolute - site.inner + SITE_BLEND) / SITE_BLEND);
        height = lerp(height, site.height, along * outer * inner);
      }
    }
    return weights > 0 ? lerp(height, weightedHeight / weights, 1 - remaining) : height;
  }

  return { sample, locate, biomeAt, headingAt, heightAt, sitesAt, approachesAt };
}

export function lerp(a, b, amount) {
  return a + (b - a) * amount;
}

export function roadsideHeight(distance, offset, hills) {
  const width = Math.abs(offset);
  const elevation = 16.5 * Math.sin(distance / 600) + 4.5 * (Math.sin(distance / 245 + 0.65) - Math.sin(0.65));
  const shoulder = Math.min(1, Math.max(0, (width - ROAD_HALF_WIDTH) / (SHOULDER_EDGE - ROAD_HALF_WIDTH)));
  const rise = smoothstep((width - 7) / 42);
  const wave = 0.54
    + Math.sin(distance * 0.016 + offset * 0.042) * 0.23
    + Math.cos(distance * 0.009 - offset * 0.072) * 0.22;
  const crown = 0.065 * Math.max(0, 1 - (width / ROAD_HALF_WIDTH) ** 2);
  return elevation + crown - shoulder * 0.12 + rise * wave * hills;
}

export function coastEdge(coast) {
  return 8.5 + (1 - coast) ** 2 * 711.5;
}

function baseTerrain(distance, offset, biome) {
  let height = roadsideHeight(distance, offset, biome.hills);
  const { coast, desert, serpent } = biome.cover;
  const dryDunes = (2.1 + Math.sin(distance * 0.022 + offset * 0.11) * 1.9)
    * smoothstep((Math.abs(offset) - 9) / 40);
  height += dryDunes * desert;
  const roadElevation = roadsideHeight(distance, 0, biome.hills);
  height += coast * (8 + Math.sin(distance / 310) * 1.35 - roadElevation);
  if (coast > 0 && offset > coastEdge(coast)) {
    height = lerp(height, -11, smoothstep((offset - coastEdge(coast)) / 9));
  }
  const rock = 0.86 + Math.sin(distance / 130) * 0.14;
  const cliff = offset < 0
    ? (23 * smoothstep((-offset - 10) / 15) + 64 * smoothstep((-offset - 28) / 130)) * rock
    : -24 * smoothstep((offset - 10) / 13) - 9 * smoothstep((offset - 30) / 75);
  return height + serpent * (cliff + 2.6 * Math.sin(distance / 180));
}
