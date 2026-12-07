import { MAX_SPEED, ROAD_HALF_WIDTH, coastEdge } from './route.js';

export const START_DISTANCE = 64;
export const WHEELBASE = 2.84;
export const VERGE_LIMIT = 22.5;
export const SUSPENSION_EXTENSION = 0.14;
export const SUSPENSION_COMPRESSION = 0.10;
const MAX_STEERING = 0.54;
const LOW_SPEED_CORNERING = 9.5;
const HIGH_SPEED_CORNERING = 32;
const SERPENTINE_CORNERING = 64;
const SHIFT_SPEEDS = [48, 92, 146, 215, 292].map((speed) => speed / 3.6);
const REVERSE_LIMIT = 35 / 3.6;
const CRUISE_LANE = 1.9;

export function createDrive(route) {
  const pose = route.sample(START_DISTANCE);
  const lane = CRUISE_LANE;
  return {
    x: pose.x + Math.cos(pose.heading) * lane - Math.sin(pose.heading) * WHEELBASE / 2,
    z: pose.z - Math.sin(pose.heading) * lane - Math.cos(pose.heading) * WHEELBASE / 2,
    yaw: pose.heading,
    speed: 0,
    wheelTravel: 0,
    steering: 0,
    distance: START_DISTANCE,
    offset: lane,
  };
}

export function vehiclePosition(drive) {
  return {
    x: drive.x + Math.sin(drive.yaw) * WHEELBASE / 2,
    z: drive.z + Math.cos(drive.yaw) * WHEELBASE / 2,
  };
}

export function vehicleHeights(drive, route) {
  const frontX = drive.x + Math.sin(drive.yaw) * WHEELBASE;
  const frontZ = drive.z + Math.cos(drive.yaw) * WHEELBASE;
  const rear = route.locate(drive.x, drive.z, drive.distance);
  const front = route.locate(frontX, frontZ, drive.distance);
  return {
    rear: route.heightAt(rear.distance, rear.offset),
    front: route.heightAt(front.distance, front.offset),
  };
}

export function advanceDrive(drive, route, { steer, gas, brake, reverse = false }, dt) {
  const heights = vehicleHeights(drive, route);
  const pitch = Math.atan2(heights.front - heights.rear, WHEELBASE);
  const onRoad = Math.abs(drive.offset) <= ROAD_HALF_WIDTH;
  const traction = onRoad ? 1 : 0.63;
  const direction = Number(gas) - Number(reverse);
  const moving = Math.sign(drive.speed);
  const oppositePower = Math.sign(direction) === -moving ? Math.abs(direction) : 0;
  const braking = Math.max(Number(brake), oppositePower);
  const drag = 0.19 + (onRoad ? 0.00048 : 0.0013) * drive.speed ** 2;
  if (braking) {
    drive.speed = moving * Math.max(0, Math.abs(drive.speed) - (10 * braking * traction + drag) * dt);
  } else {
    const desired = moving || direction;
    const power = desired < 0 ? 3.8 : 5.4 + 1.4 * (drive.speed / MAX_SPEED) ** 2;
    const gravity = desired * 9.81 * Math.sin(pitch);
    const speed = Math.abs(drive.speed) + (Math.abs(direction) * power * traction - drag - gravity) * dt;
    drive.speed = desired * Math.min(desired < 0 ? REVERSE_LIMIT : MAX_SPEED, Math.max(0, speed));
  }

  const agility = Math.min(1, Math.max(0, (Math.abs(drive.speed) - 22) / 64));
  const serpent = route.biomeAt(drive.distance).cover.serpent;
  const highSpeedGrip = HIGH_SPEED_CORNERING + (SERPENTINE_CORNERING - HIGH_SPEED_CORNERING) * serpent;
  const lateralGrip = LOW_SPEED_CORNERING + (highSpeedGrip - LOW_SPEED_CORNERING) * agility;
  const steeringLimit = Math.min(MAX_STEERING, Math.atan2(lateralGrip * traction * WHEELBASE, drive.speed ** 2));
  const target = steer * steeringLimit;
  drive.steering += (target - drive.steering) * (1 - Math.exp(-(12 + 12 * agility) * dt));
  drive.steering = Math.max(-steeringLimit, Math.min(steeringLimit, drive.steering));

  const travel = drive.speed * Math.cos(pitch) * dt;
  // The rear axle moves tangent to the chassis. The steered front axle sets
  // the turning radius, so yaw can only change when the car moves.
  const yawChange = travel * Math.tan(drive.steering) / WHEELBASE;
  const midYaw = drive.yaw + yawChange / 2;
  const nextX = drive.x + Math.sin(midYaw) * travel;
  const nextZ = drive.z + Math.cos(midYaw) * travel;
  let nextYaw = drive.yaw + yawChange;
  const center = vehiclePosition({ x: nextX, z: nextZ, yaw: nextYaw });
  let position = route.locate(center.x, center.z, drive.distance);
  function vergeOffset(location) {
    const coast = route.biomeAt(location.distance).cover.coast;
    const seawardLimit = Math.min(VERGE_LIMIT, coastEdge(coast) + 1);
    return Math.max(-VERGE_LIMIT, Math.min(seawardLimit, location.offset));
  }
  const excess = position.offset - vergeOffset(position);

  let retained = 1;
  if (excess !== 0 && travel !== 0) {
    // Remove only the outward component at the world boundary.
    const retainedTravel = travel - excess * Math.sin(midYaw - position.heading);
    retained = Math.max(0, Math.min(1, retainedTravel / travel));
    drive.speed *= retained;
    nextYaw = drive.yaw + yawChange * retained;
    const correctedCenter = vehiclePosition({ x: nextX, z: nextZ, yaw: nextYaw });
    position = route.locate(correctedCenter.x, correctedCenter.z, position.distance);
    const correction = position.offset - vergeOffset(position);
    drive.x = nextX - correction * Math.cos(position.heading);
    drive.z = nextZ + correction * Math.sin(position.heading);
  } else {
    drive.x = nextX;
    drive.z = nextZ;
  }
  drive.wheelTravel += travel * retained;
  drive.yaw = nextYaw;
  drive.distance = position.distance;
  drive.offset = vergeOffset(position);
}

export function advanceAutopilot(drive, route, dt) {
  if (drive.speed < 0) {
    advanceDrive(drive, route, { steer: 0, gas: false, brake: true }, dt);
    return;
  }
  drive.speed = Math.min(MAX_SPEED, drive.speed + 6 * dt);
  const travel = drive.speed * dt;
  drive.distance += travel;
  drive.wheelTravel += travel;
  const lateral = (CRUISE_LANE - drive.offset) * (1 - Math.exp(-travel / 85));
  drive.offset += lateral;
  const pose = route.sample(drive.distance);
  const heading = pose.heading + Math.atan2(lateral, travel);
  const turn = Math.atan2(Math.sin(heading - drive.yaw), Math.cos(heading - drive.yaw));
  drive.yaw += turn * (1 - Math.exp(-8 * dt));
  const curvature = (route.headingAt(drive.distance + 2) - route.headingAt(drive.distance - 2)) / 4;
  drive.steering = Math.atan(WHEELBASE * curvature);
  drive.x = pose.x + Math.cos(pose.heading) * drive.offset - Math.sin(drive.yaw) * WHEELBASE / 2;
  drive.z = pose.z - Math.sin(pose.heading) * drive.offset - Math.cos(drive.yaw) * WHEELBASE / 2;
}

export function selectGear(speed, current) {
  if (speed < 0) return 0;
  let gear = Math.max(1, current);
  while (gear < 6 && speed >= SHIFT_SPEEDS[gear - 1]) gear++;
  while (gear > 1 && speed < SHIFT_SPEEDS[gear - 2] - 6 / 3.6) gear--;
  return gear;
}

export function fitWheelPlane(contacts, rear, front) {
  if (contacts.length !== 4) {
    return { height: (rear + front) / 2, pitch: -Math.atan2(front - rear, WHEELBASE), roll: 0 };
  }
  const mean = contacts.reduce((sum, wheel) => sum + wheel.height, 0) / 4;
  const axles = contacts.reduce((sum, wheel) => sum + Math.sign(wheel.axle) * wheel.height, 0) / 2;
  const sides = contacts.reduce((sum, wheel) => sum + Math.sign(wheel.side) * wheel.height, 0) / 2;
  const width = Math.max(...contacts.map((wheel) => wheel.side)) - Math.min(...contacts.map((wheel) => wheel.side));
  const length = Math.max(...contacts.map((wheel) => wheel.axle)) - Math.min(...contacts.map((wheel) => wheel.axle));
  return { height: mean, pitch: -Math.atan2(axles, length), roll: Math.atan2(sides, width) };
}

export function suspensionTravel(verticalGap, verticalAxis) {
  return Math.max(-SUSPENSION_EXTENSION,
    Math.min(SUSPENSION_COMPRESSION, verticalGap / Math.max(0.1, verticalAxis)));
}

export function createBodyHeave() {
  let height = 0;
  let velocity = 0;
  let lastPitch = 0;

  return (speed, distanceTravelled, roadPitch, dt) => {
    if (dt === 0) {
      height = velocity = 0;
      lastPitch = roadPitch;
      return 0;
    }
    const pace = Math.min(1, Math.abs(speed) / MAX_SPEED);
    const verticalAcceleration = -speed * (roadPitch - lastPitch) / dt;
    lastPitch = roadPitch;
    // A dip increases the normal load, while a crest briefly unloads the suspension.
    const slopeLoad = verticalAcceleration < 0
      ? Math.min(0.036, -verticalAcceleration * 0.016)
      : Math.max(-0.044, -verticalAcceleration * 0.012);
    // Longer road waves retain the same excitation amplitude but move the body more gently.
    const roughness = pace * (0.015 * Math.sin(distanceTravelled / 8.1) + 0.008 * Math.sin(distanceTravelled / 4.05));
    const target = Math.max(-0.05, Math.min(0.042, roughness + slopeLoad));
    // Critically damped suspension, integrated without a frame-rate dependent spring step.
    const rate = 10;
    const displacement = height - target;
    const drift = velocity + rate * displacement;
    const decay = Math.exp(-rate * dt);
    height = target + (displacement + drift * dt) * decay;
    velocity = (velocity - rate * drift * dt) * decay;
    return height;
  };
}
