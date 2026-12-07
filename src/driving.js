import { MAX_SPEED, ROAD_HALF_WIDTH } from './route.js';

export const START_DISTANCE = 64;
export const WHEELBASE = 2.84;
export const VERGE_LIMIT = 22.5;
const MAX_STEERING = 0.54;
const MAX_CORNERING_ACCELERATION = 9.5;
const CRUISE_LANE = 1.9;

export function createDrive(route) {
  const pose = route.sample(START_DISTANCE);
  const lane = CRUISE_LANE;
  return {
    x: pose.x + Math.cos(pose.heading) * lane - Math.sin(pose.heading) * WHEELBASE / 2,
    z: pose.z - Math.sin(pose.heading) * lane - Math.cos(pose.heading) * WHEELBASE / 2,
    yaw: pose.heading,
    speed: 0,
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

export function advanceDrive(drive, route, { steer, gas, brake }, dt) {
  const heights = vehicleHeights(drive, route);
  const pitch = Math.atan2(heights.front - heights.rear, WHEELBASE);
  const onRoad = Math.abs(drive.offset) <= ROAD_HALF_WIDTH;
  const traction = onRoad ? 1 : 0.63;
  const throttle = gas && !brake ? (5.4 + 1.4 * (drive.speed / MAX_SPEED) ** 2) * traction : 0;
  const brakes = brake ? 10 * traction : 0;
  const drag = 0.19 + (onRoad ? 0.00048 : 0.0013) * drive.speed ** 2;
  const gravity = drive.speed > 0 || throttle > 0 ? 9.81 * Math.sin(pitch) : 0;
  drive.speed = Math.min(MAX_SPEED, Math.max(0, drive.speed + (throttle - brakes - drag - gravity) * dt));

  const steeringLimit = Math.min(MAX_STEERING,
    Math.atan2(MAX_CORNERING_ACCELERATION * traction * WHEELBASE, drive.speed ** 2));
  const target = steer * steeringLimit;
  drive.steering += (target - drive.steering) * (1 - Math.exp(-12 * dt));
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
  const excess = position.offset - Math.min(VERGE_LIMIT, Math.max(-VERGE_LIMIT, position.offset));

  if (excess !== 0 && travel > 0) {
    // Remove only the outward component at the world boundary.
    const retainedTravel = travel - excess * Math.sin(midYaw - position.heading);
    const retained = Math.max(0, Math.min(1, retainedTravel / travel));
    drive.speed *= retained;
    nextYaw = drive.yaw + yawChange * retained;
    const correctedCenter = vehiclePosition({ x: nextX, z: nextZ, yaw: nextYaw });
    position = route.locate(correctedCenter.x, correctedCenter.z, position.distance);
    const correction = position.offset - Math.min(VERGE_LIMIT, Math.max(-VERGE_LIMIT, position.offset));
    drive.x = nextX - correction * Math.cos(position.heading);
    drive.z = nextZ + correction * Math.sin(position.heading);
  } else {
    drive.x = nextX;
    drive.z = nextZ;
  }
  drive.yaw = nextYaw;
  drive.distance = position.distance;
  drive.offset = Math.min(VERGE_LIMIT, Math.max(-VERGE_LIMIT, position.offset));
}

export function advanceAutopilot(drive, route, dt) {
  drive.speed = Math.min(MAX_SPEED, drive.speed + 6 * dt);
  const travel = drive.speed * dt;
  drive.distance += travel;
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
