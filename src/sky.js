import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial.js';

const vertexSource = `
  precision highp float;
  attribute vec3 position;
  uniform mat4 worldViewProjection;
  varying vec3 skyRay;
  void main() {
    skyRay = position;
    gl_Position = worldViewProjection * vec4(position, 1.0);
  }
`;

const fragmentSource = `
  precision highp float;
  varying vec3 skyRay;
  uniform vec3 sunDirection;
  uniform float elapsed;
  uniform float daylight;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), u.x),
      mix(hash(cell + vec2(0.0, 1.0)), hash(cell + 1.0), u.x), u.y);
  }

  float cloudNoise(vec2 p) {
    return noise(p) * 0.52 + noise(p * 2.03) * 0.27 +
      noise(p * 4.11) * 0.14 + noise(p * 8.23) * 0.07;
  }

  void main() {
    vec3 ray = normalize(skyRay);
    float altitude = max(ray.y, 0.0);
    vec3 horizon = mix(vec3(0.055, 0.078, 0.13), vec3(0.79, 0.72, 0.56), daylight);
    vec3 zenith = mix(vec3(0.012, 0.023, 0.065), vec3(0.18, 0.43, 0.66), daylight);
    vec3 sky = mix(horizon, zenith, smoothstep(0.0, 0.82, altitude));
    vec2 stars = vec2(atan(ray.x, ray.z), asin(ray.y)) * 118.0;
    float star = step(0.988, hash(floor(stars))) *
      (1.0 - smoothstep(0.035, 0.15, length(fract(stars) - vec2(0.5))));
    sky += vec3(0.72, 0.82, 0.98) * star * (1.0 - daylight) * smoothstep(0.06, 0.26, altitude);
    float facingSun = max(dot(ray, sunDirection), 0.0);
    sky += vec3(0.56, 0.24, 0.075) * pow(facingSun, 12.0) *
      smoothstep(-0.18, 0.14, sunDirection.y);
    float disc = smoothstep(0.99950, 0.99979, facingSun);
    sky += vec3(4.7, 3.18, 1.77) * disc;
    sky += vec3(0.42, 0.23, 0.10) * pow(facingSun, 100.0) * daylight;
    float moon = smoothstep(0.99965, 0.99987, max(dot(ray, -sunDirection), 0.0));
    sky += vec3(0.76, 0.85, 0.99) * moon * (1.0 - daylight);

    vec2 cloudUV = ray.xz / max(0.17, altitude + 0.18) * 2.8;
    cloudUV += vec2(elapsed * 0.014, -elapsed * 0.008);
    float vapor = cloudNoise(cloudUV + vec2(2.0, 5.0));
    float coverage = smoothstep(0.45, 0.67, vapor) * smoothstep(0.025, 0.17, altitude) * 0.94;
    float light = clamp((vapor - cloudNoise(cloudUV + sunDirection.xz * 0.34)) * 3.0 + 0.52, 0.0, 1.0);
    vec3 cloud = mix(vec3(0.56, 0.58, 0.62), vec3(1.03, 0.91, 0.76), light);
    gl_FragColor = vec4(mix(sky, cloud * mix(vec3(0.12, 0.15, 0.24), vec3(1.0), daylight), coverage), 1.0);
  }
`;

export function createSky(scene) {
  const dome = CreateSphere('sky dome', { diameter: 800, segments: 16, sideOrientation: Mesh.BACKSIDE }, scene);
  dome.infiniteDistance = true;
  dome.alwaysSelectAsActiveMesh = true;
  dome.isPickable = false;
  const material = new ShaderMaterial('sun and moving clouds', scene, { vertexSource, fragmentSource }, {
    attributes: ['position'],
    uniforms: ['worldViewProjection', 'sunDirection', 'elapsed', 'daylight'],
  });
  material.disableDepthWrite = true;
  dome.material = material;
  return (elapsed, direction, daylight) => {
    material.setVector3('sunDirection', direction);
    material.setFloat('daylight', daylight);
    material.setFloat('elapsed', elapsed);
  };
}

const DAY_SECONDS = 10 * 60;
const NIGHT_SECONDS = 4 * 60;

export function solarAngle(elapsed) {
  const time = elapsed % (DAY_SECONDS + NIGHT_SECONDS);
  return time < DAY_SECONDS
    ? Math.PI * time / DAY_SECONDS
    : Math.PI * (1 + (time - DAY_SECONDS) / NIGHT_SECONDS);
}
