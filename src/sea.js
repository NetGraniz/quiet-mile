import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial.js';

export function createSeaMaterial(scene) {
  const material = new ShaderMaterial('coastal sea', scene, {
    vertexSource: `
      precision highp float;
      attribute vec3 position;
      attribute vec2 uv;
      uniform mat4 world;
      uniform mat4 worldViewProjection;
      varying vec2 waterUV;
      varying vec3 worldPoint;
      void main() {
        waterUV = uv;
        worldPoint = (world * vec4(position, 1.0)).xyz;
        gl_Position = worldViewProjection * vec4(position, 1.0);
      }`,
    fragmentSource: `
      precision highp float;
      varying vec2 waterUV;
      varying vec3 worldPoint;
      uniform vec3 eye;
      uniform vec3 fog;
      uniform vec3 sun;
      uniform float daylight;
      uniform float clock;
      void main() {
        float depth = smoothstep(0.0, 70.0, waterUV.x);
        vec3 color = mix(vec3(0.13, 0.44, 0.43), vec3(0.05, 0.24, 0.38), depth);
        float a = sin(waterUV.x * 1.20 + waterUV.y * 0.12 - clock * 2.25);
        float b = cos(waterUV.x * 0.24 - waterUV.y * 0.34 + clock * 1.5);
        vec3 normal = normalize(vec3(a * 0.074, 1.0, b * 0.069));
        vec3 viewDir = normalize(eye - worldPoint);
        float fresnel = pow(1.0 - max(dot(viewDir, normal), 0.0), 3.0);
        float sparkle = pow(max(dot(reflect(-sun, normal), viewDir), 0.0), 96.0);
        float foam = smoothstep(0.92, 1.0, a * 0.65 + b * 0.35) * (1.0 - smoothstep(5.0, 22.0, waterUV.x));
        color = mix(color, vec3(0.37, 0.59, 0.66), fresnel * 0.38);
        color = color * mix(0.23, 1.0, daylight)
          + vec3(0.93, 0.83, 0.62) * (sparkle * 0.57 + foam * 0.21) * daylight;
        float haze = 1.0 - exp(-pow(length(eye - worldPoint) * 0.0044, 2.0));
        gl_FragColor = vec4(mix(color, fog, haze), 1.0);
      }`,
  }, {
    attributes: ['position', 'uv'],
    uniforms: ['world', 'worldViewProjection', 'eye', 'fog', 'sun', 'daylight', 'clock'],
  });
  material.backFaceCulling = false;
  return material;
}
