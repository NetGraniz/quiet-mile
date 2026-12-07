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
    vec3 horizon = vec3(0.76, 0.68, 0.54);
    vec3 sky = mix(horizon, vec3(0.23, 0.43, 0.53), smoothstep(0.0, 0.82, altitude));
    float facingSun = max(dot(ray, sunDirection), 0.0);
    sky += vec3(0.48, 0.25, 0.08) * pow(facingSun, 12.0);
    float disc = smoothstep(0.99950, 0.99979, facingSun);
    sky += vec3(3.2, 2.25, 1.25) * disc;

    vec2 cloudUV = ray.xz / max(0.17, altitude + 0.18) * 2.8;
    cloudUV += vec2(elapsed * 0.014, -elapsed * 0.008);
    float vapor = cloudNoise(cloudUV + vec2(2.0, 5.0));
    float coverage = smoothstep(0.45, 0.67, vapor) * smoothstep(0.025, 0.17, altitude) * 0.94;
    float light = clamp((vapor - cloudNoise(cloudUV + sunDirection.xz * 0.34)) * 3.0 + 0.52, 0.0, 1.0);
    vec3 cloud = mix(vec3(0.56, 0.58, 0.62), vec3(1.03, 0.91, 0.76), light);
    gl_FragColor = vec4(mix(sky, cloud, coverage), 1.0);
  }
`;

export function createSky(scene, lightDirection) {
  const dome = CreateSphere('sky dome', { diameter: 800, segments: 16, sideOrientation: Mesh.BACKSIDE }, scene);
  dome.infiniteDistance = true;
  dome.alwaysSelectAsActiveMesh = true;
  dome.isPickable = false;
  const material = new ShaderMaterial('sun and moving clouds', scene, { vertexSource, fragmentSource }, {
    attributes: ['position'],
    uniforms: ['worldViewProjection', 'sunDirection', 'elapsed'],
  });
  material.disableDepthWrite = true;
  dome.material = material;
  material.setVector3('sunDirection', lightDirection.scale(-1).normalize());
  let elapsed = 0;
  return (dt) => {
    elapsed += dt;
    material.setFloat('elapsed', elapsed);
  };
}
