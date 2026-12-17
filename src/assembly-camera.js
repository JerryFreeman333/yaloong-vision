import {MathUtils, Raycaster, Vector3} from 'three';

const up = new Vector3(0, 1, 0);
const defaultDirection = new Vector3(-1, .6, .75).normalize();

// The eight corners include both ends of the travel. Fit them in perspective,
// leaving the actual toolbar and the pick/place label out of the working area.
function fitDirection(center, corners, direction, tanY, aspect, area, minimum, near) {
  const right = new Vector3().crossVectors(up, direction).normalize();
  const vertical = new Vector3().crossVectors(direction, right);
  const middleY = (area.top + area.bottom) / 2;
  const halfHeight = (area.top - area.bottom) / 2;
  let radius = minimum;
  for (const delta of corners) {
    const z = delta.dot(direction);
    const x = delta.dot(right);
    const y = delta.dot(vertical) / tanY;
    radius = Math.max(radius, z + 2 * near, z + Math.abs(x) / (tanY * aspect * area.halfWidth),
      (y + area.top * z) / halfHeight, (-y - area.bottom * z) / halfHeight);
  }
  const to = center.clone().addScaledVector(vertical, -middleY * radius * tanY);
  return {to, pos: to.clone().addScaledVector(direction, radius)};
}

function viewpoints(current, axis, pickup) {
  const directions = [current];
  if (axis) {
    // Looking obliquely shows insertion travel. Shallow angles also let us
    // see into a counterbore when the surrounding plate blocks a side view.
    const side = new Vector3().crossVectors(Math.abs(axis.y) > .98 ? defaultDirection : up, axis).normalize();
    const other = new Vector3().crossVectors(axis, side).normalize();
    for (const angle of [44, 8]) {
      const radians = MathUtils.degToRad(angle);
      for (const v of [side, other]) for (const sign of [-1, 1]) {
        directions.push(axis.clone().multiplyScalar(Math.cos(radians)).addScaledVector(v, sign * Math.sin(radians)));
      }
    }
    directions.push(axis);
  }
  for (const height of (pickup ? [1.3, 3.5, .45] : [.45, 1.3, -.26])) for (let i = 0; i < 8; i++) {
    const azimuth = i * Math.PI / 4;
    directions.push(new Vector3(Math.sin(azimuth), height, Math.cos(azimuth)).normalize());
  }
  return directions.filter(d => Math.abs(d.y) < .9999).map(direction => {
    const alignment = axis ? direction.dot(axis) : 0;
    const cost = .42 * (1 - direction.dot(current)) + (pickup
      ? 1.8 * Math.abs(direction.y - .82)
      : .28 * Math.abs(direction.y - .4) + (axis ? 1.4 * Math.abs(alignment - .68) : 0));
    return {direction, cost};
  }).sort((a, b) => a.cost - b.cost);
}

export function planAssemblyView({bounds, seat, start, approach, pickup = false, probes = [], obstacles = [], camera, currentDirection,
  minDistance = .075, floor = -Infinity, area = {halfWidth: .84, top: .76, bottom: -.76}}) {
  const center = bounds.getCenter(new Vector3());
  const corners = [];
  for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) {
    for (const z of [bounds.min.z, bounds.max.z]) corners.push(new Vector3(x, y, z).sub(center));
  }
  const end = seat || center;
  const samples = [...probes, end];
  if (start && start.distanceToSquared(end) > camera.near ** 2) {
    samples.push(start);
    if (!pickup) samples.push(start.clone().lerp(end, .5));
  }
  const axis = approach?.lengthSq() > 0 ? approach.clone().normalize() : null;
  const current = currentDirection?.lengthSq() > 0 ? currentDirection.clone().normalize() : defaultDirection;
  const tanY = Math.tan(MathUtils.degToRad(camera.getEffectiveFOV()) / 2);
  const ray = new Raycaster(), hits = [];
  let bestCost = Infinity, best = null;
  for (const {direction, cost} of viewpoints(current, axis, pickup)) {
    if (cost >= bestCost) break;
    const shot = fitDirection(center, corners, direction, tanY, camera.aspect, area, minDistance, camera.near);
    if (shot.pos.y < floor) continue;
    const blockers = new Set();
    let visibilityCost = 0;
    for (const probe of samples) {
      ray.ray.origin.copy(shot.pos);
      ray.ray.direction.subVectors(probe, shot.pos);
      ray.far = ray.ray.direction.length() - camera.near * .25;
      ray.ray.direction.normalize();
      hits.length = 0;
      ray.intersectObjects(obstacles, false, hits);
      if (hits.length) {
        visibilityCost += pickup && probe === start ? 12 : probe === end ? 8 : 3;
        for (const hit of hits) blockers.add(hit.object);
      }
      if (cost + visibilityCost >= bestCost) break;
    }
    const total = cost + visibilityCost + blockers.size * .12;
    if (total < bestCost) {
      best = {...shot, blockers};
      bestCost = total;
    }
  }
  return best;
}
