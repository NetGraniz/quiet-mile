import { Engine } from '@babylonjs/core/Engines/engine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.js';
import { SSAO2RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline.js';
import { createVehicleEffects } from './vehicleEffects.js';
import { createSky, solarAngle } from './sky.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { DEFAULT_SEED, MAX_SPEED, createRoute, smoothstep } from './route.js';
import { SUSPENSION_COMPRESSION, SUSPENSION_EXTENSION, advanceAutopilot, advanceDrive, createBodyHeave,
  createDrive, fitWheelPlane, selectGear, suspensionTravel, vehicleHeights, vehiclePosition } from './driving.js';
import { createCar, createWorld } from './world.js';
import { setupRadio } from './radio.js';
import { createGamepadReader } from './gamepad.js';
import './style.css';

const canvas = document.getElementById('road-view');
const loading = document.getElementById('loading');
const loadingStatus = document.getElementById('loading-status');
const retry = document.getElementById('loading-retry');
const speed = document.getElementById('speed');
const gearReading = document.getElementById('gear');
const autopilotButton = document.getElementById('autopilot');
const seed = new URLSearchParams(location.search).get('seed')?.trim().slice(0, 48) || DEFAULT_SEED;
const keyboard = new Set();
const pointers = new Map();
const drivingKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown',
  'ArrowLeft', 'ArrowRight', 'Space']);

retry.addEventListener('click', () => location.reload());
initialize().catch((error) => {
  console.error(error);
  loadingStatus.hidden = true;
  const message = document.getElementById('loading-error');
  message.textContent = 'The game could not finish loading. Reload to try again.';
  message.hidden = false;
  retry.hidden = false;
});

async function initialize() {
  loadingStatus.textContent = 'Loading the car and starting area…';
  // Allow a paint before geometry generation, even if animation frames are suspended in this tab.
  await new Promise((resolve) => {
    const fallback = setTimeout(resolve, 150);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(fallback);
      resolve();
    }));
  });
  const engine = new Engine(canvas, true, { alpha: true, stencil: false, premultipliedAlpha: false });
  const resize = () => {
    engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 1.5));
    engine.resize();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 0);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = Color3.FromHexString('#c2ad8a');
  scene.fogDensity = 0.0049;
  scene.skipPointerMovePicking = true;

  const skyLight = new HemisphericLight('sky light', new Vector3(0, 1, 0), scene);
  skyLight.diffuse = Color3.FromHexString('#e1e9da');
  skyLight.groundColor = Color3.FromHexString('#777e75');
  skyLight.intensity = 0.46;
  const sun = new DirectionalLight('evening light', new Vector3(-0.045, -0.18, -0.98).normalize(), scene);
  sun.diffuse = Color3.FromHexString('#ffd3a9');
  sun.intensity = 1.50;
  sun.shadowFrustumSize = 220;
  sun.shadowMinZ = 0.1;
  sun.shadowMaxZ = 310;
  const shadows = new ShadowGenerator(2048, sun);
  shadows.usePercentageCloserFiltering = engine.webGLVersion > 1;
  shadows.bias = 0.0025;
  shadows.normalBias = 0.035;
  shadows.setDarkness(0.06);
  const updateSky = createSky(scene);
  const solarDirection = new Vector3();
  const twilight = Color3.FromHexString('#df9b66');
  const dayFog = Color3.FromHexString('#a7b7b8');
  const nightFog = Color3.FromHexString('#131d35');
  const duskSun = Color3.FromHexString('#ffb472');
  const noonSun = Color3.FromHexString('#fff2dc');
  const moonlight = Color3.FromHexString('#8baadc');
  let elapsed = 0;
  function updateLight(dt) {
    elapsed += dt;
    const angle = solarAngle(elapsed);
    solarDirection.set(Math.cos(angle) * 0.82, Math.sin(angle), 0.53).normalize();
    const day = smoothstep((solarDirection.y + 0.14) / 0.41);
    const noon = smoothstep(solarDirection.y / 0.58);
    const night = solarDirection.y < -0.08;
    sun.direction.copyFrom(solarDirection).scaleInPlace(night ? 1 : -1);
    sun.direction.y = -Math.max(0.12, Math.abs(sun.direction.y));
    sun.direction.normalize();
    sun.intensity = night
      ? 0.16 * smoothstep((-solarDirection.y - 0.08) / 0.28)
      : 2.08 * smoothstep((solarDirection.y + 0.08) / 0.44);
    sun.specular.set(0.65 + 0.85 * noon, 0.68 + 0.64 * noon, 0.79 + 0.35 * noon);
    if (night) sun.diffuse.copyFrom(moonlight);
    else Color3.LerpToRef(duskSun, noonSun, noon, sun.diffuse);
    skyLight.intensity = 0.25 + 0.24 * day;
    skyLight.diffuse.set(0.47 + 0.45 * day, 0.61 + 0.32 * day, 0.91 - 0.07 * day);
    Color3.LerpToRef(nightFog, twilight, day, scene.fogColor);
    Color3.LerpToRef(scene.fogColor, dayFog, noon, scene.fogColor);
    updateSky(elapsed, solarDirection, day);
    return day;
  }

  const camera = new FreeCamera('chase camera', Vector3.Zero(), scene);
  camera.minZ = 0.21;
  camera.maxZ = 780;
  const baseFov = 0.83;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let cameraSpeed = 0;
  camera.fov = baseFov;
  camera.inputs.clear();
  scene.activeCamera = camera;

  if (SSAO2RenderingPipeline.IsSupported) {
    const ao = new SSAO2RenderingPipeline('ambient occlusion', scene, { ssaoRatio: 0.5, blurRatio: 0.5 },
      [camera], true);
    ao.samples = 12;
    ao.radius = 1.35;
    ao.maxZ = 80;
    ao.totalStrength = 0.72;
  }

  const post = new DefaultRenderingPipeline('sun bloom', true, scene, [camera]);
  post.bloomEnabled = true;
  post.bloomThreshold = 0.88;
  post.bloomWeight = 0.33;
  post.bloomKernel = 60;
  post.bloomScale = 0.5;

  const { car, wheels, bodyMotion, tiltBody, ready } = createCar(scene, shadows);
  const route = createRoute(seed);
  const world = createWorld(scene, route, seed, shadows);
  let drive = createDrive(route);
  let autopilot = false;
  let orbitYaw = 0;
  let orbitPitch = 0;
  let cameraPointer = null;
  let cameraYaw = 0;
  let cameraPitch = 0;
  let chaseHeading = drive.yaw;
  let bodyPitch = 0;
  let bodyRoll = 0;
  let terrainPitch = 0;
  let terrainRoll = 0;
  const bodyHeave = createBodyHeave();
  const suspensionBasis = Matrix.Identity();
  const wheelCenter = Vector3.Zero();
  let lastSpeed = 0;
  let lastYaw = drive.yaw;
  let gear = 1;
  let shiftTime = 1;
  let shiftDirection = 0;

  function setAutopilot(enabled) {
    autopilot = enabled;
    autopilotButton.setAttribute('aria-pressed', String(enabled));
    autopilotButton.textContent = enabled ? 'Autopilot on · P' : 'Autopilot · P';
  }

  function moveCamera(yaw, pitch) {
    orbitYaw += yaw;
    orbitPitch = Math.max(-0.15, Math.min(0.98, orbitPitch + pitch));
  }

  function centerCamera() {
    orbitYaw = 0;
    orbitPitch = 0;
  }

  let loadingTimeout;
  const prepareFirstFrame = async () => {
    await Promise.all([ready, Promise.resolve().then(() => world.preload(drive.distance))]);
    loadingStatus.textContent = 'Preparing the first frame…';
    renderCar(0);
    await scene.whenReadyAsync(true);
    scene.render();
  };

  const updateVehicleEffects = createVehicleEffects(scene, bodyMotion);
  try {
    await Promise.race([prepareFirstFrame(), new Promise((_, reject) => {
      loadingTimeout = setTimeout(() => reject(new Error('The scene did not become ready in time.')), 90_000);
    })]);
  } catch (error) {
    observer.disconnect();
    engine.dispose();
    throw error;
  } finally {
    clearTimeout(loadingTimeout);
  }
  setupRadio();
  document.getElementById('game').inert = false;
  loading.hidden = true;

  autopilotButton.addEventListener('click', () => setAutopilot(!autopilot));
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || cameraPointer !== null) return;
    cameraPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId !== cameraPointer?.id) return;
    moveCamera((event.clientX - cameraPointer.x) * 0.007, (event.clientY - cameraPointer.y) * 0.006);
    cameraPointer.x = event.clientX;
    cameraPointer.y = event.clientY;
  });
  canvas.addEventListener('lostpointercapture', (event) => {
    if (event.pointerId === cameraPointer?.id) cameraPointer = null;
  });
  canvas.addEventListener('dblclick', centerCamera);

  function renderCar(dt, braking = false, throttle = false) {
    world.stream(drive.distance);
    const daylight = updateLight(dt);
    const { x, z } = vehiclePosition(drive);
    const { rear, front } = vehicleHeights(drive, route);
    const cosine = Math.cos(drive.yaw);
    const sine = Math.sin(drive.yaw);
    const contacts = wheels.map(({ mount, lateral }) => {
      const side = mount.x * lateral;
      const axle = mount.z;
      const wheel = route.locate(x + cosine * side + sine * axle, z - sine * side + cosine * axle, drive.distance);
      return { side, axle, height: route.heightAt(wheel.distance, wheel.offset) };
    });
    const groundPose = fitWheelPlane(contacts, rear, front);
    const settle = dt > 0 ? 1 - Math.exp(-13 * dt) : 1;
    terrainPitch += (groundPose.pitch - terrainPitch) * settle;
    terrainRoll += (groundPose.roll - terrainRoll) * settle;
    const height = groundPose.height;
    car.position.copyFrom(world.position(x, height, z));
    const response = dt > 0 ? 1 - Math.exp(-4.5 * dt) : 1;
    const acceleration = dt > 0 ? (drive.speed - lastSpeed) / dt : 0;
    const cornering = dt > 0 ? drive.speed * (drive.yaw - lastYaw) / dt : 0;
    bodyPitch += (Math.max(-0.038, Math.min(0.038, -acceleration * 0.0045)) - bodyPitch) * response;
    bodyRoll += (Math.max(-0.061, Math.min(0.061, cornering * 0.007)) - bodyRoll) * response;
    lastSpeed = drive.speed;
    lastYaw = drive.yaw;
    const nextGear = selectGear(drive.speed, gear);
    if (nextGear !== gear && nextGear > 0 && gear > 0) {
      shiftTime = 0;
      shiftDirection = Math.sign(nextGear - gear);
    }
    gear = nextGear;
    const gearLabel = gear === 0 ? 'R' : String(gear);
    if (gearReading.textContent !== gearLabel) gearReading.textContent = gearLabel;
    shiftTime += dt;
    const shiftProgress = Math.min(1, shiftTime / 0.48);
    const shiftKick = shiftDirection * 0.012 * Math.sin(Math.PI * shiftProgress) ** 2;
    car.rotation.y = drive.yaw;
    const pitch = bodyPitch + terrainPitch + shiftKick;
    const roll = bodyRoll + terrainRoll;
    tiltBody(pitch, roll);
    Matrix.RotationYawPitchRollToRef(drive.yaw, pitch, roll, suspensionBasis);
    updateVehicleEffects(dt, braking, drive.speed, terrainPitch, throttle, daylight);
    const up = suspensionBasis.m;
    let minHeave = -Infinity;
    let maxHeave = Infinity;
    for (const { pivot, mount, spin, steer, radius, lateral } of wheels) {
      wheelCenter.set(mount.x * lateral, mount.y, mount.z);
      Vector3.TransformCoordinatesToRef(wheelCenter, suspensionBasis, wheelCenter);
      let travel = 0;
      for (let iteration = 0; iteration < 2; iteration++) {
        const wheel = route.locate(x + wheelCenter.x + up[4] * travel,
          z + wheelCenter.z + up[6] * travel, drive.distance);
        const ground = route.heightAt(wheel.distance, wheel.offset);
        travel = suspensionTravel(ground + radius - height - wheelCenter.y, up[5]);
      }
      pivot.position.y = mount.y + travel;
      minHeave = Math.max(minHeave, travel - SUSPENSION_COMPRESSION);
      maxHeave = Math.min(maxHeave, travel + SUSPENSION_EXTENSION);
      pivot.rotation.y = steer * drive.steering;
      spin.rotation.x = (drive.wheelTravel / radius) % (2 * Math.PI);
    }
    const ride = bodyHeave(drive.speed, drive.wheelTravel, groundPose.pitch, dt);
    const heave = Math.max(minHeave, Math.min(maxHeave, ride));
    // Move the chassis along its suspension axis and compensate at each wheel to preserve tire contact.
    car.position.addInPlaceFromFloats(up[4] * heave, up[5] * heave, up[6] * heave);
    for (const { pivot } of wheels) pivot.position.y -= heave;
    sun.position.copyFrom(car.position).addInPlaceFromFloats(-sun.direction.x * 148,
      -sun.direction.y * 148, -sun.direction.z * 148);

    const headingError = Math.atan2(Math.sin(drive.yaw - chaseHeading), Math.cos(drive.yaw - chaseHeading));
    const headingLag = dt > 0 ? headingError * Math.exp(-4.2 * dt) : 0;
    chaseHeading = drive.yaw - Math.max(-0.16, Math.min(0.16, headingLag));
    const forwardX = Math.sin(chaseHeading);
    const forwardZ = Math.cos(chaseHeading);
    const wide = canvas.clientWidth >= 720;
    const pace = Math.abs(drive.speed) / MAX_SPEED;
    const speedResponse = dt > 0 ? 1 - Math.exp(-4 * dt) : 1;
    cameraSpeed += (pace - cameraSpeed) * speedResponse;
    const vibration = reducedMotion.matches ? 0 : smoothstep((cameraSpeed - 0.06) / 0.94);
    const wind = reducedMotion.matches ? 0 : smoothstep((cameraSpeed - 0.25) / 0.75);
    // Keep subtle road vibration distinct from slower wind buffeting.
    const sideShake = 0.35 * vibration * (0.026 * Math.sin(elapsed * 30) + 0.012 * Math.sin(elapsed * 41));
    const riseShake = 0.35 * vibration * (0.036 * Math.sin(elapsed * 24) + 0.014 * Math.sin(elapsed * 37));
    const gust = 0.5 * wind * (0.056 * Math.sin(elapsed * 2.2) + 0.024 * Math.sin(elapsed * 3.7));
    camera.fov = baseFov + wind * 0.036;
    const orbitResponse = dt > 0 ? 1 - Math.exp(-19 * dt) : 1;
    cameraYaw += (orbitYaw - cameraYaw) * orbitResponse;
    cameraPitch += (orbitPitch - cameraPitch) * orbitResponse;
    const sideView = Math.abs(Math.sin(cameraYaw));
    const trailing = (wide ? 10.3 : 11.8) + pace * 1.6 - 3.4 * sideView;
    const rise = wide ? 4.2 : 4.6;
    const angle = Math.atan2(rise, trailing) + cameraPitch;
    const radius = Math.hypot(trailing, rise);
    const heading = chaseHeading + cameraYaw;
    const horizontal = radius * Math.cos(angle);
    const lookAhead = 5 * (0.5 + 0.5 * Math.cos(cameraYaw)) ** 4;
    const eyeX = x - Math.sin(heading) * horizontal + Math.cos(heading) * sideShake + forwardZ * gust;
    const eyeZ = z - Math.cos(heading) * horizontal - Math.sin(heading) * sideShake - forwardX * gust;
    const eyeGround = route.locate(eyeX, eyeZ, drive.distance);
    const clearance = route.heightAt(eyeGround.distance, eyeGround.offset) + 1.1;
    const nextEye = world.position(eyeX, Math.max(clearance, height + radius * Math.sin(angle) + riseShake), eyeZ);
    const nextTarget = world.position(x + forwardX * lookAhead, height + 0.8, z + forwardZ * lookAhead);
    camera.position.copyFrom(nextEye);
    camera.setTarget(nextTarget);
    world.update(dt, drive.distance, daylight, solarDirection, camera.position);
  }

  const held = (...codes) => codes.some((code) => keyboard.has(code) || [...pointers.values()].includes(code));

  addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target.closest?.('.radio') && (event.code === 'Space' || event.code.startsWith('Arrow'))) return;
    if (event.code === 'KeyP' && !event.repeat) {
      event.preventDefault();
      setAutopilot(!autopilot);
    }
    if (event.code === 'KeyR' && !event.repeat) {
      setAutopilot(false);
      centerCamera();
      drive = createDrive(route);
      gear = 1;
      shiftTime = 1;
      shiftDirection = 0;
      renderCar(0);
    }
    if (drivingKeys.has(event.code)) {
      event.preventDefault();
      keyboard.add(event.code);
    }
  });
  addEventListener('keyup', (event) => keyboard.delete(event.code));
  addEventListener('blur', () => {
    keyboard.clear();
    pointers.clear();
  });
  for (const button of document.querySelectorAll('[data-key]')) {
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, button.dataset.key);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, (event) => pointers.delete(event.pointerId));
    }
  }

  const readGamepad = createGamepadReader(navigator);
  engine.runRenderLoop(() => {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.25);
    const pad = readGamepad();
    if (pad.toggleAutopilot) setAutopilot(!autopilot);
    if (pad.centerCamera) centerCamera();
    else moveCamera(pad.lookX * dt * 2.6, pad.lookY * dt * 1.6);
    const controls = {
      gas: held('KeyW', 'ArrowUp') ? 1 : pad.gas,
      brake: held('Space') ? 1 : pad.brake,
      reverse: held('KeyS', 'ArrowDown') ? 1 : pad.reverse,
      steer: Number(held('KeyD', 'ArrowRight')) - Number(held('KeyA', 'ArrowLeft')) || pad.steer,
    };
    const braking = controls.brake > 0 || Math.sign(controls.gas - controls.reverse) === -Math.sign(drive.speed)
      && drive.speed !== 0;
    const steps = Math.max(1, Math.ceil(dt * 60));
    if (autopilot && (controls.brake || controls.reverse || controls.steer)) setAutopilot(false);
    for (let step = 0; step < steps; step++) {
      if (autopilot) advanceAutopilot(drive, route, dt / steps);
      else advanceDrive(drive, route, controls, dt / steps);
    }
    renderCar(dt, braking, autopilot || controls.gas || controls.reverse);
    const reading = (drive.speed < 0 ? 'R ' : '') + String(Math.round(Math.abs(drive.speed) * 3.6)).padStart(3, '0');
    if (speed.textContent !== reading) speed.textContent = reading;
    scene.render();
    world.prepare(drive.distance, drive.speed);
  });
}
