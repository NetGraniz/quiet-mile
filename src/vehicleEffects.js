import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { SpotLight } from '@babylonjs/core/Lights/spotLight.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

export function createVehicleEffects(scene, body) {
  function lampMaterial(name, color) {
    const material = new StandardMaterial(name, scene);
    material.disableLighting = true;
    material.emissiveColor = color;
    return material;
  }

  const head = lampMaterial('warm headlamp', new Color3(1.24, 1.10, 0.78));
  const tail = lampMaterial('tail and stop lamps', new Color3(0.68, 0.035, 0.014));
  const backup = lampMaterial('reverse lights', new Color3(0.98, 0.94, 0.78));
  const reverseLamps = [];
  const headlights = [];
  const lenses = [];
  for (const side of [-1, 1]) {
    for (const [x, width] of [[0.708, 0.154], [0.548, 0.128]]) {
      const lens = CreateSphere('headlamp lens', { diameterX: width, diameterY: 0.112, diameterZ: 0.032, segments: 8 }, scene);
      lens.position.set(side * x, 0.563, 2.23);
      lens.parent = body;
      lens.material = head;
      lens.isPickable = false;
      lens.setEnabled(false);
      lenses.push(lens);
    }

    const beam = new SpotLight('wide low beam', new Vector3(side * 0.70, 0.57, 2.28),
      new Vector3(side * 0.045, -0.075, 1).normalize(), 0.92, 26, scene);
    beam.parent = body;
    beam.diffuse = new Color3(1, 0.86, 0.66);
    beam.specular = new Color3(0.28, 0.23, 0.17);
    beam.range = 95;
    beam.intensity = 0;
    headlights.push(beam);

    for (const [index, x] of [0.49, 0.64, 0.79].entries()) {
      const lens = CreateBox('rear lamp segment', { width: 0.119, height: 0.055, depth: 0.016 }, scene);
      lens.position.set(side * x, 0.715, -2.706);
      lens.parent = body;
      lens.material = tail;
      lens.isPickable = false;
      lens.setEnabled(false);
      lenses.push(lens);
      if (index === 0) reverseLamps.push(lens);
    }
  }

  const exhaust = new TransformNode('exhaust outlet', scene);
  exhaust.parent = body;
  exhaust.position.set(-0.72, 0.40, -2.53);
  const smoke = new ParticleSystem('exhaust vapor', 100, scene);
  const size = 32;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size * 2 - 1;
      const v = (y + 0.5) / size * 2 - 1;
      const fade = Math.max(0, 1 - Math.hypot(u, v));
      pixels.set([255, 255, 255, Math.round(255 * fade ** 2)], (y * size + x) * 4);
    }
  }
  smoke.particleTexture = RawTexture.CreateRGBATexture(pixels, size, size, scene, false, false,
    Texture.BILINEAR_SAMPLINGMODE);
  smoke.emitter = exhaust;
  smoke.updateSpeed = 1 / 60;
  smoke.isLocal = true;
  const direction = new Vector3(0, 0, -1);
  smoke.startPositionFunction = (_matrix, position) => position.set(0, 0, 0);
  smoke.startDirectionFunction = (_matrix, target) => target.copyFrom(direction);
  smoke.blendMode = ParticleSystem.BLENDMODE_STANDARD;
  smoke.color1 = new Color4(0.72, 0.74, 0.75, 0.19);
  smoke.color2 = new Color4(0.80, 0.79, 0.77, 0.12);
  smoke.colorDead = new Color4(0.76, 0.77, 0.78, 0);
  smoke.minLifeTime = 0.34;
  smoke.maxLifeTime = 0.68;
  smoke.minEmitPower = smoke.maxEmitPower = 1;
  smoke.addSizeGradient(0, 0.22, 0.29);
  smoke.addSizeGradient(1, 0.55, 0.82);
  smoke.start();
  smoke.emitRate = 0;
  let activated = false;
  return (dt, braking, speed, roadPitch, throttle, daylight, ready) => {
    if (!ready) return;
    if (!activated) {
      for (const lens of lenses) lens.setEnabled(true);
      activated = true;
    }
    for (const beam of headlights) beam.intensity = 0.30 + 10 * (1 - daylight);
    tail.emissiveColor.set(braking ? 2.25 : 0.68, braking ? 0.14 : 0.035, braking ? 0.059 : 0.014);
    for (const lens of reverseLamps) lens.material = speed < 0 ? backup : tail;
    if (dt === 0) smoke.reset();
    // Align the emitter with the road tangent and cancel chassis roll and shift motion.
    exhaust.rotation.set(roadPitch - body.rotation.x, 0, -body.rotation.z);
    const pace = Math.min(1, Math.abs(speed) / 100);
    direction.set(0, 0.055, -(1.1 + pace * 8));
    const brightness = 0.29 + daylight * 0.71;
    const opacity = 0.53 + daylight * 0.47;
    smoke.color1.set(0.72 * brightness, 0.74 * brightness, 0.75 * brightness, (0.15 - pace * 0.08) * opacity);
    smoke.color2.set(0.80 * brightness, 0.79 * brightness, 0.77 * brightness, (0.10 - pace * 0.05) * opacity);
    smoke.colorDead.set(0.76 * brightness, 0.77 * brightness, 0.78 * brightness, 0);
    smoke.emitRate = (throttle ? 20 : 13) + pace * 72;
  };
}
