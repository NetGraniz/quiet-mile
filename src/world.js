import { createSeaMaterial } from './sea.js';
import { createLandmarkLoader } from './landmarkModels.js';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase.js';
import { ImportMeshAsync } from '@babylonjs/core/Loading/sceneLoader.js';
import '@babylonjs/loaders/glTF/index.js';
import impalaUrl from './chevrolet-impala-1967.glb?url';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { CHUNK_LENGTH, ROAD_HALF_WIDTH, SHOULDER_EDGE, coastEdge, seededRandom, smoothstep } from './route.js';
import { TERRAIN_COLUMNS, stitchTerrainRows } from './terrain.js';

const STRIP_STEP = 4;
const PAINT = [0.84, 0.80, 0.65];
const CENTER_PAINT = [0.83, 0.60, 0.29];

function geometry() {
  return { positions: [], indices: [], colors: [] };
}

function point(data, x, y, z, color) {
  const index = data.positions.length / 3;
  data.positions.push(x, y, z);
  data.colors.push(...color, 1);
  return index;
}

function quad(data, ...indices) {
  const [a, b, c, d] = indices;
  data.indices.push(a, b, c, b, d, c);
}

function toMesh(name, data, parent, material, scene) {
  const mesh = new Mesh(name, scene);
  const vertices = new VertexData();
  vertices.positions = data.positions;
  vertices.indices = data.indices;
  vertices.colors = data.colors;
  if (data.uvs) vertices.uvs = data.uvs;
  vertices.normals = [];
  VertexData.ComputeNormals(data.positions, data.indices, vertices.normals);
  if (data.seamNormals) {
    for (const [index, normal] of data.seamNormals) normal.toArray(vertices.normals, index * 3);
  }
  vertices.applyToMesh(mesh);
  mesh.parent = parent;
  mesh.material = material;
  mesh.isPickable = false;
  if (data.wind) mesh.setVerticesData('foliageWind', data.wind, false, 2);
  return mesh;
}

function tint(color, factor) {
  return color.map((channel) => channel * factor);
}

class FoliageWind extends MaterialPluginBase {
  constructor(material) {
    super(material, 'FoliageWind', 200);
    this.time = 0;
    this._enable(true);
  }

  getAttributes(attributes) {
    attributes.push('foliageWind');
  }

  getUniforms() {
    return { ubo: [{ name: 'foliageTime', size: 1, type: 'float' }], vertex: 'uniform float foliageTime;' };
  }

  bindForSubMesh(buffer) {
    buffer.updateFloat('foliageTime', this.time);
  }

  getCustomCode(shaderType) {
    if (shaderType !== 'vertex') return null;
    return {
      CUSTOM_VERTEX_DEFINITIONS: 'attribute vec2 foliageWind;',
      CUSTOM_VERTEX_UPDATE_POSITION: `
        float gust = sin(foliageTime * 1.35 + foliageWind.y);
        positionUpdated.x += foliageWind.x * (gust + sin(foliageTime * 2.9 + foliageWind.y) * 0.23);
        positionUpdated.z += foliageWind.x * cos(foliageTime * 1.1 + foliageWind.y) * 0.4;
      `,
    };
  }
}

function foliageLobe(data, x, y, z, width, height, color, phase, sway, narrow = false) {
  const sides = 7;
  const rings = [[-0.33, 0.53], [-0.02, 1], [0.32, narrow ? 0.44 : 0.76]];
  const base = data.positions.length / 3;
  function leaf(px, py, pz, shade, motion) {
    data.wind.push(sway * motion, phase);
    return point(data, px, py, pz, tint(color, shade));
  }
  for (const [level, size] of rings) {
    for (let side = 0; side < sides; side++) {
      const angle = side * 2 * Math.PI / sides + phase;
      const radius = width * size * (1 + 0.18 * Math.sin(side * 2.7 + phase));
      leaf(x + Math.cos(angle) * radius, y + level * height, z + Math.sin(angle) * radius,
        0.83 + level * 0.42 + 0.15 * Math.cos(angle - 1.1), 1 + level * 0.35);
    }
  }
  const bottom = leaf(x, y - height * 0.5, z, 0.64, 0.84);
  const top = leaf(x + width * 0.17, y + height * 0.62, z, 1.22, 1.28);
  for (let side = 0; side < sides; side++) {
    const next = (side + 1) % sides;
    data.indices.push(bottom, base + next, base + side);
    for (let row = 0; row < rings.length - 1; row++) {
      const lower = base + row * sides;
      quad(data, lower + side, lower + next, lower + sides + side, lower + sides + next);
    }
    data.indices.push(base + 2 * sides + side, base + 2 * sides + next, top);
  }
}

const PLANTS = {
  forest: { trees: [[0.17, 0.33, 0.22], [0.25, 0.40, 0.20]], bush: [0.25, 0.43, 0.22], grass: [0.31, 0.46, 0.22] },
  meadow: { trees: [[0.34, 0.49, 0.22], [0.43, 0.53, 0.25]], bush: [0.39, 0.49, 0.24], grass: [0.56, 0.55, 0.26] },
  highland: { trees: [[0.25, 0.39, 0.34], [0.32, 0.42, 0.27]], bush: [0.43, 0.41, 0.27], grass: [0.51, 0.49, 0.35] },
  desert: { trees: [], bush: [0.38, 0.37, 0.20], grass: [0.50, 0.43, 0.24] },
  coast: { trees: [[0.29, 0.41, 0.30], [0.33, 0.48, 0.31]], bush: [0.37, 0.46, 0.31], grass: [0.57, 0.54, 0.35] },
  serpent: { trees: [[0.23, 0.33, 0.28], [0.34, 0.43, 0.26]], bush: [0.36, 0.39, 0.25], grass: [0.44, 0.44, 0.31] },
};

function addCactus(data, x, y, z, height, phase) {
  const green = [0.24, 0.38, 0.25];
  addPost(data, x, y, z, height * 0.17, height, green);
  for (const side of [-1, 1]) {
    const arm = height * (side < 0 ? 0.45 : 0.62);
    const dx = Math.cos(phase) * side * height * 0.18;
    const dz = Math.sin(phase) * side * height * 0.18;
    addPost(data, x + dx, y + arm, z + dz, height * 0.11, height * 0.33, green);
    for (let segment = 1; segment <= 3; segment++) {
      addPost(data, x + dx * segment / 3, y + arm, z + dz * segment / 3, height * 0.105, height * 0.13, green);
    }
  }
}

function addTree(trunks, foliage, x, y, z, height, color, phase, conifer, detailed) {
  const width = height * (conifer ? 0.22 : 0.27);
  const bark = [0.25, 0.18, 0.13];
  const radius = height * 0.035;
  for (let side = 0; side < 6; side++) {
    const a = phase + side * Math.PI / 3;
    const b = a + Math.PI / 3;
    const shade = tint(bark, 0.78 + 0.30 * Math.abs(Math.cos(a)));
    const top = y + height * 0.72;
    quad(trunks, point(trunks, x + Math.cos(a) * radius, y, z + Math.sin(a) * radius, shade),
      point(trunks, x + Math.cos(b) * radius, y, z + Math.sin(b) * radius, shade),
      point(trunks, x + Math.cos(a) * radius * 0.43, top, z + Math.sin(a) * radius * 0.43, shade),
      point(trunks, x + Math.cos(b) * radius * 0.43, top, z + Math.sin(b) * radius * 0.43, shade));
  }
  if (!detailed) {
    foliageLobe(foliage, x, y + height * 0.69, z, width, height * 0.6, color, phase, width * 0.07, conifer);
    return;
  }
  const count = conifer ? 4 : 6;
  for (let i = 0; i < count; i++) {
    const angle = phase + i * 2.4;
    const rise = conifer ? 0.44 + i * 0.15 : 0.62 + i * 0.06;
    const spread = conifer ? width * 0.21 : width * 0.65;
    foliageLobe(foliage, x + Math.cos(angle) * spread, y + height * rise,
      z + Math.sin(angle) * spread, width * (conifer ? 1.25 - i * 0.23 : 0.74),
      height * (conifer ? 0.34 : 0.36), color, angle, width * (0.035 + rise * 0.06), conifer);
  }
}

function addGrass(data, x, y, z, height, color, phase) {
  for (let blade = 0; blade < 4; blade++) {
    const angle = phase + blade * 2.4;
    const dx = Math.cos(angle) * height * 0.14;
    const dz = Math.sin(angle) * height * 0.14;
    data.wind.push(0, phase, 0, phase, height * 0.36, phase);
    data.indices.push(point(data, x - dx, y, z - dz, tint(color, 0.72)),
      point(data, x + dx, y, z + dz, tint(color, 0.78)),
      point(data, x - dz * 2, y + height * (0.72 + blade * 0.10), z + dx * 2, color));
  }
}

function addPost(data, x, y, z, width, height, color) {
  const radius = width / 2;
  const corners = [[-radius, -radius], [radius, -radius], [radius, radius], [-radius, radius]];
  for (let side = 0; side < 4; side++) {
    const [ax, az] = corners[side];
    const [bx, bz] = corners[(side + 1) % 4];
    const shade = tint(color, 0.85 + 0.06 * side);
    quad(data, point(data, x + ax, y, z + az, shade), point(data, x + bx, y, z + bz, shade),
      point(data, x + ax, y + height, z + az, shade), point(data, x + bx, y + height, z + bz, shade));
  }
}

export function createWorld(scene, route, seed, shadows) {
  const surface = new StandardMaterial('terrain and road markings', scene);
  surface.diffuseColor = Color3.White();
  surface.specularColor = Color3.Black();
  surface.backFaceCulling = false;
  surface.freeze();

  const vegetationMaterial = surface.clone('wind-blown foliage');
  const wind = new FoliageWind(vegetationMaterial);
  const ground = surface.clone('textured ground');
  const groundSize = 128;
  const groundNoise = seededRandom(seed + '/ground');
  const groundPixels = new Uint8Array(groundSize * groundSize * 4);
  const patches = Array.from({ length: 64 }, groundNoise);
  const patchAt = (x, y) => patches[(y % 8) * 8 + (x % 8)];
  function patchNoise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const u = x - ix;
    const v = y - iy;
    const top = patchAt(ix, iy) * (1 - u) + patchAt(ix + 1, iy) * u;
    const bottom = patchAt(ix, iy + 1) * (1 - u) + patchAt(ix + 1, iy + 1) * u;
    return top * (1 - v) + bottom * v;
  }
  for (let y = 0; y < groundSize; y++) {
    for (let x = 0; x < groundSize; x++) {
      const patch = patchNoise(x / 16, y / 16);
      const value = Math.round(163 + patch * 57 + groundNoise() * 35);
      groundPixels.set([value, value, value, 255], (y * groundSize + x) * 4);
    }
  }
  ground.diffuseTexture = RawTexture.CreateRGBATexture(groundPixels, groundSize, groundSize, scene, true, false,
    Texture.TRILINEAR_SAMPLINGMODE);
  ground.diffuseTexture.wrapU = Texture.WRAP_ADDRESSMODE;
  ground.diffuseTexture.wrapV = Texture.WRAP_ADDRESSMODE;
  ground.diffuseTexture.anisotropicFilteringLevel = 8;
  ground.freeze();

  const asphalt = new StandardMaterial('asphalt', scene);
  asphalt.diffuseColor = Color3.White();
  asphalt.specularColor = new Color3(0.105, 0.100, 0.087);
  const grain = seededRandom(seed + '/asphalt');
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const stone = grain();
    const value = Math.round(52 + stone * 43 + (stone > 0.93 ? 25 : 0));
    pixels.set([value, value - 2, value - 5, 255], i);
  }
  asphalt.diffuseTexture = RawTexture.CreateRGBATexture(pixels, size, size, scene, true, false,
    Texture.TRILINEAR_SAMPLINGMODE);
  asphalt.diffuseTexture.wrapU = Texture.WRAP_ADDRESSMODE;
  asphalt.diffuseTexture.wrapV = Texture.WRAP_ADDRESSMODE;
  asphalt.diffuseTexture.anisotropicFilteringLevel = 8;
  asphalt.freeze();
  const seaMaterial = createSeaMaterial(scene);
  const chunks = new Map();
  const placeLandmark = createLandmarkLoader(scene, shadows);
  const vegetationCasters = new Map();
  let shadowCell = null;
  let current = null;
  let origin = { x: 0, z: 0 };
  let prepared = null;
  let preparationScheduled = false;

  function startChunk(index) {
    const root = new TransformNode(`road chunk ${index}`, scene);
    root.setEnabled(false);
    return { index, root, steps: buildChunk(index, root), chunk: null };
  }

  function* buildChunk(index, root) {
    const start = index * CHUNK_LENGTH;
    const anchor = route.sample(start);
    const land = { ...geometry(), uvs: [], seamNormals: new Map() };
    const road = { ...geometry(), uvs: [], seamNormals: new Map() };
    const roadOffsets = [-ROAD_HALF_WIDTH, -2, 0, 2, ROAD_HALF_WIDTH];
    const lot = { ...geometry(), uvs: [] };
    const sea = { ...geometry(), uvs: [] };
    const sectors = new Map();
    const sites = route.sitesAt(index);
    const roadside = sites.find((site) => site.paved);
    function sectorAt(distance, offset) {
      const row = Math.floor((distance - start) / 80);
      const key = row + '/' + Math.sign(offset);
      if (!sectors.has(key)) sectors.set(key, {
        center: start + (row + 0.5) * 80,
        vegetation: geometry(),
        foliage: { ...geometry(), wind: [] },
      });
      return sectors.get(key);
    }

    function occupied(distance, offset, margin) {
      return sites.some((site) => Math.sign(offset) === Math.sign(site.offset)
        && Math.abs(distance - site.distance) < site.halfLength + margin
        && Math.abs(offset) >= site.inner - margin && Math.abs(offset) <= site.outer + margin);
    }

    function paved(distance, offset) {
      return roadside && Math.sign(offset) === Math.sign(roadside.offset)
        && Math.abs(distance - roadside.distance) <= roadside.halfLength
        && Math.abs(offset) >= roadside.inner && Math.abs(offset) <= roadside.outer;
    }
    const markings = geometry();
    const random = seededRandom(`${seed}/scenery/${index}`);
    const offsets = [...TERRAIN_COLUMNS];
    const rows = Array.from({ length: CHUNK_LENGTH / STRIP_STEP + 1 }, (_, row) => start + row * STRIP_STEP);
    for (const site of sites) {
      const side = Math.sign(site.offset);
      for (const offset of [site.inner, site.outer, site.outer + 8, site.outer + 16, site.outer + 24]) offsets.push(side * offset);
      if (!site.paved) offsets.push(side * (site.inner - 24), side * (site.inner - 12));
    }
    for (const site of route.approachesAt(index)) {
      const blend = site.approach ?? 24;
      for (const edge of [-1, 1]) {
        for (const radius of [site.halfLength, site.halfLength + blend]) {
          const distance = site.distance + edge * radius;
          if (distance > start && distance < start + CHUNK_LENGTH) rows.push(distance);
        }
      }
    }
    const interiorColumns = Array.from(new Set(offsets)).sort((a, b) => a - b);
    const distances = Array.from(new Set(rows)).sort((a, b) => a - b);

    function terrainHeading(pose, offset) {
      return pose.heading * (1 - smoothstep((Math.abs(offset) - 190) / 220));
    }

    function localPoint(data, pose, offset, y, color) {
      const heading = terrainHeading(pose, offset);
      return point(data, pose.x - anchor.x + Math.cos(heading) * offset, y,
        pose.z - anchor.z - Math.sin(heading) * offset, color);
    }

    function seamNormal(distance, offset) {
      function sampleSurface(along, across) {
        const pose = route.sample(along);
        const heading = terrainHeading(pose, across);
        return new Vector3(pose.x + Math.cos(heading) * across, route.heightAt(along, across),
          pose.z - Math.sin(heading) * across);
      }
      const along = sampleSurface(distance + 1, offset).subtractInPlace(sampleSurface(distance - 1, offset));
      const across = sampleSurface(distance, offset + 0.5).subtractInPlace(sampleSurface(distance, offset - 0.5));
      return Vector3.Cross(along, across).normalize();
    }

    function stripe(distance, length, offset, width, color) {
      const end = distance + length;
      const cuts = [distance, ...distances.filter((row) => row > distance && row < end), end];
      for (let index = 1; index < cuts.length; index++) {
        const left = offset - width / 2;
        const right = offset + width / 2;
        const start = cuts[index - 1];
        const finish = cuts[index];
        const a = route.sample(start);
        const b = route.sample(finish);
        quad(markings, localPoint(markings, a, left, route.heightAt(start, left) + 0.025, color),
          localPoint(markings, a, right, route.heightAt(start, right) + 0.025, color),
          localPoint(markings, b, left, route.heightAt(finish, left) + 0.025, color),
          localPoint(markings, b, right, route.heightAt(finish, right) + 0.025, color));
      }
    }

    let lastWaterRow = null;
    let previousColumns;
    let previousStart;
    for (let row = 0; row < distances.length; row++) {
      if (row > 0 && row % 12 === 0) yield;
      const distance = distances[row];
      const pose = route.sample(distance);
      const biome = route.biomeAt(distance);
      const shore = coastEdge(biome.cover.coast);
      // Extend the hidden water row through transitions so the visible shoreline never ends at a chunk edge.
      if (biome.cover.coast > 0 || lastWaterRow || route.biomeAt(distance + STRIP_STEP).cover.coast > 0) {
        const waterRow = [0, 0.035, 0.14, 0.40, 1].map((fraction) => {
          const span = (900 - shore) * fraction;
          sea.uvs.push(span, distance % 100000);
          return localPoint(sea, pose, shore + span, 0, [1, 1, 1]);
        });
        if (lastWaterRow) {
          for (let column = 1; column < waterRow.length; column++) {
            quad(sea, lastWaterRow[column - 1], lastWaterRow[column], waterRow[column - 1], waterRow[column]);
          }
        }
        lastWaterRow = biome.cover.coast > 0 ? waterRow : null;
      }
      const onSeam = row === 0 || row === distances.length - 1;
      const columns = onSeam ? TERRAIN_COLUMNS : interiorColumns;
      const rowStart = land.positions.length / 3;
      // Lots are wholly inside the chunk, away from strips with unequal column counts.
      const stitch = row > 0 && columns !== previousColumns;
      for (let column = 0; column < columns.length; column++) {
        const offset = columns[column];
        const color = Math.abs(offset) <= SHOULDER_EDGE ? [0.38, 0.37, 0.31] : biome.ground;
        const moss = Math.sin(distance * 0.24 + offset * 0.56) * Math.cos(offset * 0.82);
        const grass = Math.sin(distance * 0.21 + offset * 0.33) * Math.cos(distance * 0.096);
        const stone = Math.abs(Math.sin(distance * 0.16 + offset * 0.71)) * 2 - 1;
        const factor = 1.05 + (moss * biome.cover.forest + grass * biome.cover.meadow
          + stone * biome.cover.highland) * 0.16;
        const y = route.heightAt(distance, offset, biome);
        const vertex = localPoint(land, pose, offset, y, tint(color, factor));
        land.uvs.push(offset / 5, (distance - start) / 5);
        if (onSeam) land.seamNormals.set(vertex, seamNormal(distance, offset));
        if (row > 0 && !stitch && column > 0 && offset !== ROAD_HALF_WIDTH) {
          const prior = previousStart + column;
          const midDistance = (distances[row - 1] + distance) / 2;
          const midOffset = (columns[column - 1] + offset) / 2;
          if (paved(midDistance, midOffset)) {
            const corners = [prior - 1, prior, vertex - 1, vertex].map((source) => {
              const base = source * 3;
              lot.uvs.push(land.uvs[source * 2] * 2.5, land.uvs[source * 2 + 1] * 2.5);
              return point(lot, land.positions[base], land.positions[base + 1], land.positions[base + 2], [0.96, 0.96, 0.96]);
            });
            quad(lot, ...corners);
          } else {
            quad(land, prior - 1, prior, vertex - 1, vertex);
          }
        }
      }
      if (stitch) stitchTerrainRows(land.indices, previousColumns, columns, previousStart, rowStart);
      previousColumns = columns;
      previousStart = rowStart;
      for (let column = 0; column < roadOffsets.length; column++) {
        const offset = roadOffsets[column];
        const laneWear = Math.exp(-((Math.abs(offset) - 2) ** 2));
        const shade = 0.91 + laneWear * 0.11 + Math.sin(distance * 0.21) * 0.045;
        const y = route.heightAt(distance, offset, biome);
        const vertex = localPoint(road, pose, offset, y, [shade, shade, shade]);
        road.uvs.push(offset / 2, (distance - start) / 2);
        if (onSeam) road.seamNormals.set(vertex, seamNormal(distance, offset));
        if (row > 0 && column > 0) {
          const prior = vertex - roadOffsets.length;
          quad(road, prior - 1, prior, vertex - 1, vertex);
        }
      }
    }
    for (let distance = start; distance < start + CHUNK_LENGTH; distance += STRIP_STEP) {
      stripe(distance, STRIP_STEP, -3.76, 0.13, PAINT);
      stripe(distance, STRIP_STEP, 3.76, 0.13, PAINT);
    }
    for (let distance = start; distance < start + CHUNK_LENGTH; distance += 16) {
      stripe(distance, 5, 0, 0.14, CENTER_PAINT);
    }

    for (let s = start; s < start + CHUNK_LENGTH; s += 5) {
      if (s > start && (s - start) % 20 === 0) yield;
      for (const side of [-1, 1]) {
        for (const row of [11, 23, 39, 61, 90, 132, 183]) {
          const distance = s + random() * Math.min(5, start + CHUNK_LENGTH - s);
          const biome = route.biomeAt(distance);
          if (random() > biome.trees * (row === 11 ? 0.66 : 1)) continue;
          const kind = random() < biome.mix ? biome.current : biome.previous;
          if (kind === 'desert') continue;
          const offset = side * (row + (random() - 0.5) * (row === 11 ? 4 : 11));
          if (occupied(distance, offset, 8) || offset > coastEdge(biome.cover.coast)) continue;
          if (biome.cover.serpent > 0.45 && (offset > 10 || offset < -10 && offset > -28)) continue;
          const { vegetation, foliage } = sectorAt(distance, offset);
          const pose = route.sample(distance);
          const x = pose.x - anchor.x + Math.cos(pose.heading) * offset;
          const z = pose.z - anchor.z - Math.sin(pose.heading) * offset;
          const palette = PLANTS[kind];
          const conifer = random() < (biome.key === 'forest' ? 0.78 : biome.key === 'highland' ? 0.65 : 0.15);
          const color = tint(palette.trees[conifer ? 0 : 1], 0.85 + random() * 0.34);
          const height = (biome.key === 'highland' ? 4 : 6) + random() * (biome.key === 'forest' ? 14 : 9);
          addTree(vegetation, foliage, x, route.heightAt(distance, offset, biome) - 0.25, z,
            height, color, random() * 6.28, conifer, row <= 61);
        }

        const distance = Math.min(s + random() * 5, start + CHUNK_LENGTH);
        const biome = route.biomeAt(distance);
        const pose = route.sample(distance);
        for (let plant = 0; plant < 8; plant++) {
          const offset = side * (5.9 + random() * 23);
          if (occupied(distance, offset, 5) || offset > coastEdge(biome.cover.coast)) continue;
          if (biome.cover.serpent > 0.55 && (offset > 10 || offset < -10 && offset > -28)) continue;
          const kind = random() < biome.mix ? biome.current : biome.previous;
          if (kind === 'desert' && random() > 0.21) continue;
          const palette = PLANTS[kind];
          const { vegetation, foliage } = sectorAt(distance, offset);
          const x = pose.x - anchor.x + Math.cos(pose.heading) * offset;
          const z = pose.z - anchor.z - Math.sin(pose.heading) * offset;
          const y = route.heightAt(distance, offset, biome);
          const phase = random() * 6.28;
          const form = random();
          if (kind === 'desert' && form < 0.045 && Math.abs(offset) > 9) {
            addCactus(vegetation, x, y, z, 0.85 + random() * 1.6, phase);
          } else if (kind !== 'desert' && form < 0.125 && Math.abs(offset) > 10) {
            const height = 1.6 + random() * (biome.key === 'forest' ? 3.7 : 2.5);
            const conifer = random() < (biome.key === 'meadow' ? 0.18 : 0.56);
            addTree(vegetation, foliage, x, y - 0.12, z, height,
              tint(palette.trees[conifer ? 0 : 1], 0.84 + random() * 0.32), phase, conifer, true);
          } else if (kind === 'desert' || form < 0.32) {
            const width = 0.38 + random() * 0.67;
            for (let lobe = 0; lobe < 3; lobe++) {
              const angle = phase + lobe * 2.4;
              foliageLobe(foliage, x + Math.cos(angle) * width * 0.58, y + width * 0.64,
                z + Math.sin(angle) * width * 0.58, width, width * (0.8 + random() * 0.55),
                tint(palette.bush, 0.87 + random() * 0.29), angle, width * 0.12);
            }
          } else {
            const color = biome.key === 'meadow' && random() < 0.18 ? [0.84, 0.69, 0.32] : palette.grass;
            addGrass(foliage, x, y, z, 0.28 + random() * 0.52, color, phase);
          }
        }
      }
    }

    for (let distance = start; distance < start + CHUNK_LENGTH; distance += 40) {
      const pose = route.sample(distance);
      for (const offset of [-5.2, 5.2]) {
        if (paved(distance, offset)) continue;
        const { vegetation } = sectorAt(distance, offset);
        const x = pose.x - anchor.x + Math.cos(pose.heading) * offset;
        const z = pose.z - anchor.z - Math.sin(pose.heading) * offset;
        const height = route.heightAt(distance, offset);
        addPost(vegetation, x, height - 0.04, z, 0.15, 0.87, PAINT);
        addPost(vegetation, x, height + 0.59, z, 0.16, 0.15, [0.79, 0.25, 0.13]);
      }
    }

    toMesh('terrain', land, root, ground, scene).receiveShadows = true;
    toMesh('asphalt road', road, root, asphalt, scene).receiveShadows = true;
    toMesh('road markings', markings, root, surface, scene).receiveShadows = true;
    if (sea.indices.length) toMesh('sea', sea, root, seaMaterial, scene);
    if (lot.indices.length) toMesh('paved forecourt', lot, root, asphalt, scene).receiveShadows = true;
    yield;
    for (const { center, vegetation, foliage } of sectors.values()) {
      for (const [name, data, material] of [
        ['roadside props', vegetation, surface], ['trees and undergrowth', foliage, vegetationMaterial],
      ]) {
        if (!data.indices.length) continue;
        const mesh = toMesh(name, data, root, material, scene);
        mesh.receiveShadows = true;
        vegetationCasters.set(mesh, { center, active: false });
        mesh.onDisposeObservable.addOnce(() => {
          shadows.removeShadowCaster(mesh, false);
          vegetationCasters.delete(mesh);
        });
      }
      yield;
    }
    const landmarks = Promise.all(sites.map((site) => placeLandmark(site, route, anchor, root)));
    landmarks.catch((error) => console.warn(error));
    return { anchor, root, landmarks };
  }

  function advanceChunk(work) {
    const step = work.steps.next();
    if (step.done) work.chunk = step.value;
  }

  function takeChunk(index) {
    const work = prepared?.index === index ? prepared : startChunk(index);
    if (work === prepared) prepared = null;
    while (!work.chunk) advanceChunk(work);
    return work.chunk;
  }

  function prepare(distance, speed) {
    const index = Math.floor(distance / CHUNK_LENGTH);
    const key = speed < -0.5 ? index - 3 : index + 4;
    if (prepared?.index !== key) {
      prepared?.root.dispose();
      prepared = startChunk(key);
    }
    if (preparationScheduled || prepared.chunk) return;
    preparationScheduled = true;
    const work = prepared;
    const run = (deadline) => {
      preparationScheduled = false;
      if (prepared !== work) return;
      const stop = performance.now() + 3;
      do {
        advanceChunk(work);
      } while (!work.chunk && deadline?.timeRemaining() > 1 && performance.now() < stop);
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 80 });
    else setTimeout(run, 0);
  }

  function stream(distance) {
    const index = Math.floor(distance / CHUNK_LENGTH);
    if (index === current) return null;
    current = index;
    origin = route.sample(index * CHUNK_LENGTH);
    for (const [key, chunk] of chunks) {
      if (key < index - 2 || key > index + 3) {
        chunk.root.dispose();
        chunks.delete(key);
      }
    }
    for (let key = index - 2; key <= index + 3; key++) {
      if (!chunks.has(key)) chunks.set(key, takeChunk(key));
      const { anchor, root } = chunks.get(key);
      root.position.set(anchor.x - origin.x, 0, anchor.z - origin.z);
      root.setEnabled(true);
    }
    shadowCell = null;
  }

  function preload(distance) {
    stream(distance);
    return Promise.all(Array.from(chunks.values(), (chunk) => chunk.landmarks));
  }

  function position(x, y, z) {
    return new Vector3(x - origin.x, y, z - origin.z);
  }

  function update(dt, distance, daylight, sunDirection, eye) {
    wind.time += dt;
    seaMaterial.setFloat('clock', wind.time);
    seaMaterial.setFloat('daylight', daylight);
    seaMaterial.setVector3('sun', sunDirection);
    seaMaterial.setVector3('eye', eye);
    seaMaterial.setColor3('fog', scene.fogColor);
    const cell = Math.floor(distance / 20);
    if (cell === shadowCell) return;
    shadowCell = cell;
    // Render the full scene, but skip shadow casters too far to reach the local shadow map.
    for (const [mesh, state] of vegetationCasters) {
      const active = Math.abs(state.center - cell * 20) < 500;
      if (active === state.active) continue;
      state.active = active;
      if (active) shadows.addShadowCaster(mesh, false);
      else shadows.removeShadowCaster(mesh, false);
    }
  }

  return { stream, preload, prepare, position, update };
}

export function createCar(scene, shadows) {
  const car = new TransformNode('player car', scene);
  const bodyMotion = new TransformNode('suspension travel', scene);
  bodyMotion.parent = car;
  let modelBody;
  const wheels = [];

  const ready = ImportMeshAsync(impalaUrl, scene, { pluginExtension: '.glb' }).then(({ meshes, transformNodes }) => {
    const root = meshes[0];
    const pivots = transformNodes.filter((node) => /^(Steer|Rear)_[LR]$/.test(node.name));
    const wheelNames = new Set(pivots.map((node) => node.name));
    if (!root || !meshes.some((mesh) => mesh.getTotalVertices() > 0) || pivots.length !== 4 || wheelNames.size !== 4) {
      throw new Error('The Impala model is missing geometry or wheel pivots.');
    }
    root.parent = car;
    for (const mesh of meshes) {
      mesh.isPickable = false;
      if (mesh.getTotalVertices() === 0) continue;
      mesh.receiveShadows = true;
      shadows.addShadowCaster(mesh, false);
    }
    const sprung = new TransformNode('Impala sprung body', scene);
    const bodyParts = root.getChildren().filter((node) => !pivots.includes(node));
    sprung.parent = root;
    for (const part of bodyParts) part.parent = sprung;
    modelBody = sprung;
    const modelWheels = pivots.map((pivot) => {
      pivot.rotationQuaternion = null;
      const mount = pivot.position.clone();
      pivot.parent = sprung;
      const spin = new TransformNode(pivot.name + ' roll', scene);
      for (const child of pivot.getChildren()) child.parent = spin;
      spin.parent = pivot;
      // The glTF root mirrors the lateral axis when converting to Babylon's handedness.
      return { pivot, mount, spin, steer: pivot.name.startsWith('Steer') ? -1 : 0, radius: 0.31935, lateral: -1 };
    });
    wheels.splice(0, wheels.length, ...modelWheels);
  });
  function tiltBody(pitch, roll) {
    bodyMotion.rotation.set(pitch, 0, roll);
    if (modelBody) modelBody.rotation.set(pitch, 0, -roll);
  }

  return { car, wheels, bodyMotion, tiltBody, ready };
}
