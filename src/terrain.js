import { VERGE_LIMIT } from './driving.js';
import { ROAD_HALF_WIDTH, SHOULDER_EDGE } from './route.js';

// Adjacent chunks always use this cross-section at their shared boundary.
export const TERRAIN_COLUMNS = [-900, -680, -450, -290, -160, -90, -52, -31, -25, -VERGE_LIMIT, -18, -14, -10, -7,
  -SHOULDER_EDGE, -ROAD_HALF_WIDTH, ROAD_HALF_WIDTH, SHOULDER_EDGE, 7, 8.5, 10, 12, 14, 16, 18,
  VERGE_LIMIT, 27, 31, 39, 45, 52, 64, 75, 90, 160, 290, 450, 680, 900];

// Join rows with different column counts without splitting edges along the chunk boundary.
export function stitchTerrainRows(indices, previous, current, previousStart, currentStart) {
  let left = 0;
  let right = 0;
  while (left < previous.length - 1 || right < current.length - 1) {
    const nextLeft = previous[left + 1] ?? Infinity;
    const nextRight = current[right + 1] ?? Infinity;
    const a = previousStart + left;
    const b = currentStart + right;
    if (nextLeft === nextRight) {
      if (nextLeft !== ROAD_HALF_WIDTH) indices.push(a, a + 1, b, a + 1, b + 1, b);
      left++;
      right++;
    } else if (nextLeft < nextRight) {
      indices.push(a, a + 1, b);
      left++;
    } else {
      indices.push(a, b + 1, b);
      right++;
    }
  }
}
