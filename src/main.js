import { Engine } from '@babylonjs/core/Engines/engine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { DEFAULT_SEED, MAX_SPEED, createRoute } from './route.js';
import { WHEELBASE, advanceAutopilot, advanceDrive, createDrive, vehicleHeights, vehiclePosition } from './driving.js';
import { createCar, createWorld } from './world.js';
import './style.css';

const canvas = document.getElementById('road-view');
const speed = document.getElementById('speed');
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
  scene.fogColor = Color3.FromHexString('#c4b69c');
  scene.fogDensity = 0.0049;
  scene.skipPointerMovePicking = true;

  const skyLight = new HemisphericLight('sky light', new Vector3(0, 1, 0), scene);
  skyLight.diffuse = Color3.FromHexString('#e1e9da');
  skyLight.groundColor = Color3.FromHexString('#777e75');
  skyLight.intensity = 0.92;
  const sun = new DirectionalLight('evening light', new Vector3(-0.45, -0.42, -0.55), scene);
  sun.diffuse = Color3.FromHexString('#ffd3a9');
  sun.intensity = 0.72;

  const camera = new FreeCamera('chase camera', Vector3.Zero(), scene);
  camera.minZ = 0.21;
  camera.maxZ = 780;
  camera.fov = 0.83;
  camera.inputs.clear();
  scene.activeCamera = camera;

  const { car, frontWheels } = createCar(scene);
  const route = createRoute(seed);
  const world = createWorld(scene, route, seed);
  const cameraTarget = Vector3.Zero();
  let drive = createDrive(route);
  let autopilot = false;
  let orbitYaw = 0;
  let orbitPitch = 0;
  let cameraPointer = null;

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
    orbitYaw -= (event.clientX - cameraPointer.x) * 0.007;
    orbitPitch = Math.max(-0.23, Math.min(1.0, orbitPitch + (event.clientY - cameraPointer.y) * 0.006));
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

  function renderCar(dt, snap = false) {
    const shift = world.stream(drive.distance);
    if (shift) {
      camera.position.addInPlace(shift);
      cameraTarget.addInPlace(shift);
    }

    const { x, z } = vehiclePosition(drive);
    const { rear, front } = vehicleHeights(drive, route);
    const height = (rear + front) / 2;
    car.position.copyFrom(world.position(x, height, z));
    car.rotation.set(-Math.atan2(front - rear, WHEELBASE), drive.yaw, 0);
    for (const wheel of frontWheels) wheel.rotation.y = drive.steering;

    const forwardX = Math.sin(drive.yaw);
    const forwardZ = Math.cos(drive.yaw);
    const wide = canvas.clientWidth >= 720;
    const pace = drive.speed / MAX_SPEED;
    const trailing = (wide ? 10.3 : 12.2) + pace * 1.6;
    const rise = wide ? 4.2 : 4.6;
    const angle = Math.atan2(rise, trailing) + orbitPitch;
    const radius = Math.hypot(trailing, rise);
    const heading = drive.yaw + orbitYaw;
    const horizontal = radius * Math.cos(angle);
    const orbit = Math.min(1, Math.abs(Math.sin(orbitYaw / 2)) * 5 + Math.abs(orbitPitch) * 5);
    const lookAhead = (18 + pace * 16) * (1 - orbit);
    const nextEye = world.position(x - Math.sin(heading) * horizontal, height + radius * Math.sin(angle),
      z - Math.cos(heading) * horizontal);
    const nextTarget = world.position(x + forwardX * lookAhead, height + 0.55, z + forwardZ * lookAhead);
    const weight = snap ? 1 : 1 - Math.exp(-5 * dt);
    Vector3.LerpToRef(camera.position, nextEye, weight, camera.position);
    Vector3.LerpToRef(cameraTarget, nextTarget, weight, cameraTarget);
    camera.setTarget(cameraTarget);
  }

  const held = (...codes) => codes.some((code) => keyboard.has(code) || [...pointers.values()].includes(code));

  addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.code === 'KeyP' && !event.repeat) {
      event.preventDefault();
      setAutopilot(!autopilot);
    }
    if (event.code === 'KeyR' && !event.repeat) {
      setAutopilot(false);
      orbitYaw = 0;
      orbitPitch = 0;
      drive = createDrive(route);
      renderCar(0, true);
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

  renderCar(0, true);
  engine.runRenderLoop(() => {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.25);
    const controls = {
      gas: held('KeyW', 'ArrowUp'),
      brake: held('KeyS', 'ArrowDown', 'Space'),
      steer: Number(held('KeyD', 'ArrowRight')) - Number(held('KeyA', 'ArrowLeft')),
    };
    const steps = Math.max(1, Math.ceil(dt * 60));
    if (autopilot && (controls.brake || controls.steer)) setAutopilot(false);
    for (let step = 0; step < steps; step++) {
      if (autopilot) advanceAutopilot(drive, route, dt / steps);
      else advanceDrive(drive, route, controls, dt / steps);
    }
    renderCar(dt);
    const reading = String(Math.round(drive.speed * 3.6)).padStart(3, '0');
    if (speed.textContent !== reading) speed.textContent = reading;
    scene.render();
  });
}
