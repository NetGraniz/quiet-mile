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
      // Analytic wave slopes give the sea a moving, multi-scale normal texture
      // without external images or additional texture sampling.
      vec3 wave(vec2 p, vec2 direction, float frequency, float speed, float strength, float phaseOffset) {
        float phase = dot(p, direction) * frequency - clock * speed + phaseOffset;
        return vec3(direction * (cos(phase) * strength), sin(phase));
      }
      void main() {
        vec2 p = waterUV;
        vec3 eyeOffset = eye - worldPoint;
        float range = length(eyeOffset);
        vec3 viewDir = eyeOffset / max(range, 0.001);
        float depth = smoothstep(0.0, 95.0, p.x);

        // Dark navy open water; only the immediate shallows have a lighter blue tint.
        vec3 shallow = vec3(0.045, 0.145, 0.245);
        vec3 deep = vec3(0.012, 0.045, 0.115);
        vec3 base = mix(shallow, deep, depth);

        // Long, crossing swells plus shorter wind waves and fine surface ripples.
        vec3 swellA = wave(p, vec2(0.970, 0.243), 0.38, 0.91, 0.085, 0.0);
        vec3 swellB = wave(p, vec2(0.514, -0.857), 0.67, 1.24, 0.075, 2.4);
        vec3 windA = wave(p, vec2(0.894, 0.447), 1.65, 2.02, 0.095, swellB.z * 0.55);
        vec3 windB = wave(p, vec2(-0.316, 0.949), 2.58, 2.71, 0.075, swellA.z * 0.65);
        vec3 rippleA = wave(p, vec2(0.781, -0.625), 5.4, 3.42, 0.058, windA.z * 0.5);
        vec3 rippleB = wave(p, vec2(0.196, 0.981), 8.7, 4.65, 0.038, windB.z * 0.5);

        // Fade sub-pixel waves in the distance to reduce shimmering while driving.
        float mediumDetail = 1.0 - smoothstep(75.0, 240.0, range);
        float fineDetail = 1.0 - smoothstep(35.0, 115.0, range);
        vec2 slope = swellA.xy + swellB.xy
          + (windA.xy + windB.xy) * mediumDetail
          + (rippleA.xy + rippleB.xy) * fineDetail;
        vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));
        float crest = swellA.z * 0.35 + swellB.z * 0.25
          + (windA.z * 0.24 + windB.z * 0.16) * mediumDetail;
        base *= 1.0 + crest * 0.23;

        // Schlick Fresnel reflectance for water; approximate the reflected sky
        // without an expensive reflection render pass.
        float facing = clamp(dot(viewDir, normal), 0.0, 1.0);
        float fresnel = 0.0204 + 0.9796 * pow(1.0 - facing, 5.0);
        vec3 reflected = reflect(-viewDir, normal);
        float skyHeight = clamp(reflected.y, 0.0, 1.0);
        vec3 skyReflection = mix(vec3(0.22, 0.34, 0.48), vec3(0.075, 0.19, 0.36),
          smoothstep(0.0, 0.75, skyHeight));
        vec3 color = mix(base, skyReflection, fresnel * 0.65);

        // A wide, soft highlight and smaller sun glints on individual wave slopes.
        float sunFacing = max(dot(reflect(-sun, normal), viewDir), 0.0);
        float sunVisible = smoothstep(0.0, 0.14, sun.y) * daylight;
        float sparkle = pow(sunFacing, 120.0) * 0.48 + pow(sunFacing, 24.0) * 0.09;
        float foam = smoothstep(0.64, 0.91, crest + rippleA.z * 0.12 * fineDetail)
          * (1.0 - smoothstep(2.0, 15.0, p.x));
        color *= mix(0.20, 1.0, daylight);
        color += vec3(0.93, 0.83, 0.69) * sparkle * sunVisible;
        color = mix(color, vec3(0.64, 0.75, 0.80) * mix(0.20, 1.0, daylight), foam * 0.50);

        // Preserve the dark ocean at useful viewing distances, blending the far
        // horizon into the existing atmospheric fog.
        float haze = 1.0 - exp(-pow(range * 0.0031, 2.0));
        gl_FragColor = vec4(mix(color, fog, haze), 1.0);
      }`,
  }, {
    attributes: ['position', 'uv'],
    uniforms: ['world', 'worldViewProjection', 'eye', 'fog', 'sun', 'daylight', 'clock'],
  });
  material.backFaceCulling = false;
  return material;
}
