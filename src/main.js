import { Engine } from '@babylonjs/core/Engines/engine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.js';
import { SSAO2RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline.js';
import { createVehicleEffects } from './vehicleEffects.js';
import { createSky } from './sky.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { DEFAULT_SEED, MAX_SPEED, createRoute } from './route.js';
import { WHEELBASE, advanceAutopilot, advanceDrive, createDrive, selectGear, vehicleHeights, vehiclePosition } from './driving.js';
import { createCar, createWorld } from './world.js';
import { setupRadio } from './radio.js';
import './style.css';

setupRadio();

const canvas = document.getElementById('road-view');
const speed = document.getElementById('speed');
const gearReading = document.getElementById('gear');
const autopilotButton = document.getElementById('autopilot');
const seed = new URLSearchParams(location.search).get('seed')?.trim().slice(0, 48) || DEFAULT_SEED;
const keyboard = new Set();
const pointers = new Map();
const drivingKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown',
  'ArrowLeft', 'ArrowRight', 'Space']);

try {
  initialize();
} catch (error) {
  console.error(error);
  const message = document.getElementById('error');
  message.textContent = 'The 3D scene could not start. Check that your browser supports WebGL and reload.';
  message.hidden = false;
}

function initialize() {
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
  skyLight.intensity = 0.77;
  const sun = new DirectionalLight('evening light', new Vector3(-0.045, -0.18, -0.98).normalize(), scene);
  sun.diffuse = Color3.FromHexString('#ffd3a9');
  sun.intensity = 1.12;
  sun.shadowFrustumSize = 110;
  sun.shadowMinZ = 0.1;
  sun.shadowMaxZ = 155;
  const shadows = new ShadowGenerator(1536, sun);
  shadows.usePercentageCloserFiltering = engine.webGLVersion > 1;
  shadows.bias = 0.0025;
  shadows.normalBias = 0.035;
  shadows.setDarkness(0.22);
  const updateSky = createSky(scene, sun.direction);

  const camera = new FreeCamera('chase camera', Vector3.Zero(), scene);
  camera.minZ = 0.21;
  camera.maxZ = 780;
  camera.fov = 0.83;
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
  post.bloomThreshold = 0.82;
  post.bloomWeight = 0.22;
  post.bloomKernel = 52;
  post.bloomScale = 0.5;

  const { car, wheels, bodyMotion, tiltBody, ready } = createCar(scene, shadows);
  let updateVehicleEffects;
  ready.then(() => {
    updateVehicleEffects = createVehicleEffects(scene, bodyMotion);
  }).catch((error) => {
    console.error(error);
    const message = document.getElementById('error');
    message.textContent = 'The Impala could not load. Reload to try again.';
    message.hidden = false;
  });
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

  autopilotButton.addEventListener('click', () => setAutopilot(!autopilot));
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || cameraPointer !== null) return;
    cameraPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId !== cameraPointer?.id) return;
    orbitYaw += (event.clientX - cameraPointer.x) * 0.007;
    orbitPitch = Math.max(-0.15, Math.min(0.98, orbitPitch + (event.clientY - cameraPointer.y) * 0.006));
    cameraPointer.x = event.clientX;
    cameraPointer.y = event.clientY;
  });
  canvas.addEventListener('lostpointercapture', (event) => {
    if (event.pointerId === cameraPointer?.id) cameraPointer = null;
  });
  canvas.addEventListener('dblclick', () => {
    orbitYaw = 0;
    orbitPitch = 0;
  });

  function renderCar(dt, braking = false, throttle = false) {
    world.stream(drive.distance);
    world.update(dt, drive.distance);
    updateSky(dt);

    const { x, z } = vehiclePosition(drive);
    const { rear, front } = vehicleHeights(drive, route);
    const height = (rear + front) / 2;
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
    const roadPitch = -Math.atan2(front - rear, WHEELBASE);
    tiltBody(bodyPitch + roadPitch + shiftKick, bodyRoll);
    updateVehicleEffects?.(dt, braking, drive.speed, roadPitch, throttle);
    sun.position.copyFrom(car.position).addInPlaceFromFloats(-sun.direction.x * 74,
      -sun.direction.y * 74, -sun.direction.z * 74);
    const cosine = Math.cos(drive.yaw);
    const sine = Math.sin(drive.yaw);
    for (const { pivot, spin, steer, radius, lateral } of wheels) {
      const side = pivot.position.x * lateral;
      const axle = pivot.position.z;
      const wheel = route.locate(x + cosine * side + sine * axle, z - sine * side + cosine * axle, drive.distance);
      pivot.position.y = route.heightAt(wheel.distance, wheel.offset) - height + radius;
      pivot.rotation.y = steer * drive.steering;
      spin.rotation.x = (drive.wheelTravel / radius) % (2 * Math.PI);
    }

    const headingError = Math.atan2(Math.sin(drive.yaw - chaseHeading), Math.cos(drive.yaw - chaseHeading));
    const headingLag = dt > 0 ? headingError * Math.exp(-4.2 * dt) : 0;
    chaseHeading = drive.yaw - Math.max(-0.16, Math.min(0.16, headingLag));
    const forwardX = Math.sin(chaseHeading);
    const forwardZ = Math.cos(chaseHeading);
    const wide = canvas.clientWidth >= 720;
    const pace = Math.abs(drive.speed) / MAX_SPEED;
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
    const eyeX = x - Math.sin(heading) * horizontal;
    const eyeZ = z - Math.cos(heading) * horizontal;
    const eyeGround = route.locate(eyeX, eyeZ, drive.distance);
    const clearance = route.heightAt(eyeGround.distance, eyeGround.offset) + 1.1;
    const nextEye = world.position(eyeX, Math.max(clearance, height + radius * Math.sin(angle)), eyeZ);
    const nextTarget = world.position(x + forwardX * lookAhead, height + 0.8, z + forwardZ * lookAhead);
    camera.position.copyFrom(nextEye);
    camera.setTarget(nextTarget);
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
      orbitYaw = 0;
      orbitPitch = 0;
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

  renderCar(0);
  engine.runRenderLoop(() => {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.25);
    const controls = {
      gas: held('KeyW', 'ArrowUp'),
      brake: held('Space'),
      reverse: held('KeyS', 'ArrowDown'),
      steer: Number(held('KeyD', 'ArrowRight')) - Number(held('KeyA', 'ArrowLeft')),
    };
    const braking = controls.brake || (controls.reverse && !controls.gas && drive.speed > 0)
      || (controls.gas && !controls.reverse && drive.speed < 0);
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
  });
}
