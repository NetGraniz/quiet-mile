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
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { CHUNK_LENGTH, ROAD_HALF_WIDTH, SHOULDER_EDGE, roadsideHeight, seededRandom } from './route.js';
import { VERGE_LIMIT, WHEELBASE } from './driving.js';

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
  vertices.applyToMesh(mesh);
  mesh.parent = parent;
  mesh.material = material;
  mesh.isPickable = false;
}

function tint(color, factor) {
  return color.map((channel) => channel * factor);
}

function addPine(data, x, y, z, radius, height, color, rotation) {
  const bark = [0.24, 0.20, 0.16];
  const sides = 5;
  for (let layer = 0; layer < 3; layer++) {
    const base = y + height * (0.19 + layer * 0.21);
    const tip = base + height * 0.53;
    const width = radius * (1 - layer * 0.22);
    for (let side = 0; side < sides; side++) {
      const a = rotation + side * 2 * Math.PI / sides;
      const b = rotation + (side + 1) * 2 * Math.PI / sides;
      const shade = tint(color, 0.88 + 0.17 * Math.cos(a - 1.3) + layer * 0.07);
      const left = point(data, x + Math.cos(a) * width, base, z + Math.sin(a) * width, shade);
      const right = point(data, x + Math.cos(b) * width, base, z + Math.sin(b) * width, shade);
      const top = point(data, x, tip, z, tint(shade, 1.14));
      data.indices.push(right, top, left);
    }
  }
  addPost(data, x, y, z, radius * 0.20, height * 0.31, bark);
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

export function createWorld(scene, route, seed) {
  const surface = new StandardMaterial('terrain and road markings', scene);
  surface.diffuseColor = Color3.White();
  surface.specularColor = Color3.Black();
  surface.backFaceCulling = false;
  surface.freeze();

  const asphalt = new StandardMaterial('asphalt', scene);
  asphalt.diffuseColor = Color3.White();
  asphalt.specularColor = new Color3(0.065, 0.065, 0.06);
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
  const chunks = new Map();
  let current = null;
  let origin = { x: 0, z: 0 };

  function makeChunk(index) {
    const start = index * CHUNK_LENGTH;
    const anchor = route.sample(start);
    const root = new TransformNode(`road chunk ${index}`, scene);
    const land = geometry();
    const road = { ...geometry(), uvs: [] };
    const roadOffsets = [-ROAD_HALF_WIDTH, -2, 0, 2, ROAD_HALF_WIDTH];
    const vegetation = geometry();
    const markings = geometry();
    const random = seededRandom(`${seed}/scenery/${index}`);
    const offsets = [-290, -160, -90, -52, -31, -VERGE_LIMIT, -18, -14, -10, -7, -SHOULDER_EDGE,
      -ROAD_HALF_WIDTH, ROAD_HALF_WIDTH, SHOULDER_EDGE, 7, 10, 14, 18, VERGE_LIMIT, 31, 52, 90, 160, 290];

    function localPoint(data, pose, offset, y, color) {
      return point(data, pose.x - anchor.x + Math.cos(pose.heading) * offset, y,
        pose.z - anchor.z - Math.sin(pose.heading) * offset, color);
    }

    function stripe(distance, length, offset, width, color) {
      const a = route.sample(distance);
      const b = route.sample(distance + length);
      const startHeight = route.heightAt(distance, offset) + 0.025;
      const endHeight = route.heightAt(distance + length, offset) + 0.025;
      quad(markings, localPoint(markings, a, offset - width / 2, startHeight, color),
        localPoint(markings, a, offset + width / 2, startHeight, color),
        localPoint(markings, b, offset - width / 2, endHeight, color),
        localPoint(markings, b, offset + width / 2, endHeight, color));
    }

    for (let row = 0; row <= CHUNK_LENGTH / STRIP_STEP; row++) {
      const distance = start + row * STRIP_STEP;
      const pose = route.sample(distance);
      const biome = route.biomeAt(distance);
      for (let column = 0; column < offsets.length; column++) {
        const offset = offsets[column];
        const color = Math.abs(offset) <= SHOULDER_EDGE ? [0.38, 0.37, 0.31] : biome.ground;
        const factor = 0.96 + Math.cos(distance * 0.15 + offset) * 0.035;
        const y = roadsideHeight(distance, offset, biome.hills);
        const vertex = localPoint(land, pose, offset, y, tint(color, factor));
        if (row > 0 && column > 0 && offset !== ROAD_HALF_WIDTH) {
          const prior = vertex - offsets.length;
          quad(land, prior - 1, prior, vertex - 1, vertex);
        }
      }
      for (let column = 0; column < roadOffsets.length; column++) {
        const offset = roadOffsets[column];
        const laneWear = Math.exp(-((Math.abs(offset) - 2) ** 2));
        const shade = 0.91 + laneWear * 0.11 + Math.sin(distance * 0.21) * 0.045;
        const y = roadsideHeight(distance, offset, biome.hills);
        const vertex = localPoint(road, pose, offset, y, [shade, shade, shade]);
        road.uvs.push(offset / 2, (distance - start) / 2);
        if (row > 0 && column > 0) {
          const prior = vertex - roadOffsets.length;
          quad(road, prior - 1, prior, vertex - 1, vertex);
        }
      }
      if (row < CHUNK_LENGTH / STRIP_STEP) {
        stripe(distance, STRIP_STEP, -3.76, 0.13, PAINT);
        stripe(distance, STRIP_STEP, 3.76, 0.13, PAINT);
      }
    }
    for (let distance = start; distance < start + CHUNK_LENGTH; distance += 16) {
      stripe(distance, 5, 0, 0.14, CENTER_PAINT);
    }

    for (let s = start; s < start + CHUNK_LENGTH; s += 6) {
      for (const side of [-1, 1]) {
        for (const row of [11, 23, 39, 61, 90, 132, 183]) {
          const distance = s + random() * Math.min(6, start + CHUNK_LENGTH - s);
          const biome = route.biomeAt(distance);
          if (random() > biome.trees * (row === 11 ? 0.66 : 1)) continue;
          const offset = side * (row + (random() - 0.5) * (row === 11 ? 4 : 11));
          const pose = route.sample(distance);
          const x = pose.x - anchor.x + Math.cos(pose.heading) * offset;
          const z = pose.z - anchor.z - Math.sin(pose.heading) * offset;
          const color = tint([0.22, 0.35, 0.27], 0.75 + random() * 0.53);
          const height = 6 + random() * 14;
          addPine(vegetation, x, roadsideHeight(distance, offset, biome.hills) - 0.35, z,
            height * (0.19 + random() * 0.10), height, color, random() * Math.PI);
        }
      }
    }

    for (let distance = start; distance < start + CHUNK_LENGTH; distance += 40) {
      const pose = route.sample(distance);
      for (const offset of [-5.2, 5.2]) {
        const x = pose.x - anchor.x + Math.cos(pose.heading) * offset;
        const z = pose.z - anchor.z - Math.sin(pose.heading) * offset;
        const height = route.heightAt(distance, offset);
        addPost(vegetation, x, height - 0.04, z, 0.15, 0.87, PAINT);
        addPost(vegetation, x, height + 0.59, z, 0.16, 0.15, [0.79, 0.25, 0.13]);
      }
    }

    toMesh('terrain', land, root, surface, scene);
    toMesh('asphalt road', road, root, asphalt, scene);
    toMesh('road markings', markings, root, surface, scene);
    toMesh('roadside scenery', vegetation, root, surface, scene);
    return { anchor, root };
  }

  function stream(distance) {
    const index = Math.floor(distance / CHUNK_LENGTH);
    if (index === current) return null;
    current = index;
    const previousOrigin = origin;
    origin = route.sample(index * CHUNK_LENGTH);
    for (const [key, chunk] of chunks) {
      if (key < index - 1 || key > index + 3) {
        chunk.root.dispose();
        chunks.delete(key);
      }
    }
    for (let key = index - 1; key <= index + 3; key++) {
      if (!chunks.has(key)) chunks.set(key, makeChunk(key));
      const { anchor, root } = chunks.get(key);
      root.position.set(anchor.x - origin.x, 0, anchor.z - origin.z);
    }
    return new Vector3(previousOrigin.x - origin.x, 0, previousOrigin.z - origin.z);
  }

  function position(x, y, z) {
    return new Vector3(x - origin.x, y, z - origin.z);
  }

  return { stream, position };
}

export function createCar(scene) {
  const car = new TransformNode('player car', scene);
  const fallback = new TransformNode('fallback body', scene);
  fallback.parent = car;
  const frontWheels = [];
  function material(name, rgb, emissive = false) {
    const result = new StandardMaterial(name, scene);
    result.diffuseColor = Color3.FromArray(rgb);
    result.specularColor = new Color3(0.12, 0.12, 0.12);
    if (emissive) result.emissiveColor = result.diffuseColor.scale(0.8);
    return result;
  }

  const body = material('copper paint', [0.76, 0.36, 0.20]);
  const roof = material('warm ivory paint', [0.81, 0.73, 0.54]);
  const trim = material('dark trim', [0.12, 0.16, 0.15]);
  const rubber = material('rubber', [0.065, 0.072, 0.067]);
  const glass = material('glazing', [0.20, 0.29, 0.29]);
  const lamps = material('tail lights', [0.90, 0.16, 0.07], true);
  const headlights = material('headlights', [0.86, 0.77, 0.57], true);
  const plate = material('plate', [0.84, 0.76, 0.56]);

  function block(name, width, height, depth, x, y, z, finish) {
    const mesh = CreateBox(name, { width, height, depth }, scene);
    mesh.position.set(x, y, z);
    mesh.parent = fallback;
    mesh.material = finish;
    mesh.isPickable = false;
    return mesh;
  }

  block('chassis', 1.84, 0.58, 4.38, 0, 0.61, 0, body);
  block('cabin base', 1.72, 0.14, 2.29, 0, 0.92, -0.24, body);
  block('cabin windows', 1.58, 0.49, 2.05, 0, 1.19, -0.23, glass);
  block('roof', 1.69, 0.14, 2.15, 0, 1.50, -0.23, roof);
  block('rear bumper', 1.93, 0.17, 0.22, 0, 0.45, -2.17, trim);
  block('front bumper', 1.93, 0.17, 0.22, 0, 0.45, 2.17, trim);
  block('rear plate', 0.43, 0.13, 0.038, 0, 0.64, -2.20, plate);
  for (const side of [-1, 1]) {
    block('rear wheel', 0.29, 0.55, 0.62, side * 0.84, 0.29, -WHEELBASE / 2, rubber);
    frontWheels.push(block('front wheel', 0.29, 0.55, 0.62, side * 0.84, 0.29, WHEELBASE / 2, rubber));
    block('tail light', 0.41, 0.15, 0.04, side * 0.63, 0.74, -2.20, lamps);
    block('headlight', 0.42, 0.18, 0.042, side * 0.63, 0.74, 2.20, headlights);
    block('window pillar', 0.035, 0.49, 0.12, side * 0.80, 1.19, -0.20, trim);
  }
  const shadow = material('contact shadow', [0.13, 0.17, 0.15]);
  shadow.alpha = 0.33;
  block('contact shadow', 2.14, 0.008, 4.71, 0, 0.013, -0.10, shadow).parent = car;

  ImportMeshAsync(impalaUrl, scene, { pluginExtension: '.glb' }).then(({ meshes, transformNodes }) => {
    meshes[0].parent = car;
    for (const mesh of meshes) mesh.isPickable = false;
    const steeringPivots = transformNodes.filter((node) => /^Steer_[LR]$/.test(node.name));
    for (const pivot of steeringPivots) pivot.rotationQuaternion = null;
    frontWheels.splice(0, frontWheels.length, ...steeringPivots);
    fallback.setEnabled(false);
  }).catch((error) => console.warn('Could not load the Chevrolet Impala model.', error));
  return { car, frontWheels };
}
