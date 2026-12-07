import { MAX_SPEED, ROAD_HALF_WIDTH, lerp, roadsideHeight } from './route.js';

export const START_DISTANCE = 64;
const START_OFFSET = 1.9;
const VERGE_LIMIT = 7.5;

export function createDrive() {
  return { distance: START_DISTANCE, offset: START_OFFSET, speed: 0, trip: 0, angle: 0 };
}

export function advanceDrive(drive, route, controls, dt) {
  const { steer, gas, brake } = controls;
  const offRoad = Math.abs(drive.offset) > ROAD_HALF_WIDTH - 0.7;
  const drag = 0.22 + drive.speed * (offRoad ? 0.20 : 0.013);
  const engine = gas ? lerp(4.5, 1.3, drive.speed / MAX_SPEED) : 0;
  const stopping = brake ? 10 : 0;
  drive.speed = Math.max(0, Math.min(MAX_SPEED, drive.speed + (engine - drag - stopping) * dt));

  // Steering is relative to the road tangent so gentle curves require only lane corrections.
  const steeringLimit = lerp(0.63, 0.145, drive.speed / MAX_SPEED);
  drive.angle = lerp(drive.angle, steer * steeringLimit, 1 - Math.exp(-5.5 * dt));

  const lateral = Math.sin(drive.angle) * drive.speed * dt;
  const previousOffset = drive.offset;
  const nextOffset = previousOffset + lateral;
  if (Math.abs(nextOffset) > VERGE_LIMIT && Math.abs(nextOffset) > Math.abs(previousOffset)) {
    drive.speed *= Math.exp(-5 * dt);
  }
  drive.offset = Math.max(-VERGE_LIMIT, Math.min(VERGE_LIMIT, nextOffset));

  const curvature = (route.headingAt(drive.distance + 1) - route.headingAt(drive.distance - 1)) / 2;
  const forward = Math.cos(drive.angle) * drive.speed * dt;
  drive.distance += forward / (1 - drive.offset * curvature);
  drive.trip += Math.hypot(forward, drive.offset - previousOffset);
}

export function carHeight(drive, route) {
  const edge = (Math.abs(drive.offset) - ROAD_HALF_WIDTH + 0.9) / 1.8;
  const blend = Math.max(0, Math.min(1, edge));
  return roadsideHeight(drive.distance, drive.offset, route.biomeAt(drive.distance).hills) * blend;
}
