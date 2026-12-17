import {Box3, Matrix4, Vector3} from 'three';

// Evaluate the same local mesh transforms used by the assembly animation.
// Supplying a tray box adds the pickup to the shot before the part is selected.
export function createGuideFraming(workshop, entries) {
  const local = new Matrix4(), world = new Matrix4(), scratch = new Box3();
  function boundsAt(parts, at, t) {
    const bounds = new Box3();
    for (const part of parts) {
      const mesh = part.mesh;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const transform = at ? at(t,part,local) : mesh.matrix;
      world.multiplyMatrices(mesh.parent.matrixWorld,transform);
      bounds.union(scratch.copy(mesh.geometry.boundingBox).applyMatrix4(world));
    }
    return bounds;
  }

  // A curved cable's box center may lie in empty space. Probe the CAD
  // surface itself, including the end nearest the receiving component.
  function surfaceNear(parts, reference) {
    const closest = reference.clone(), vertex = new Vector3();
    let best = Infinity;
    for (const {mesh} of parts) {
      const vertices = mesh.geometry.getAttribute('position');
      for (let i = 0; i < vertices.count; i++) {
        vertex.fromBufferAttribute(vertices,i).applyMatrix4(mesh.matrixWorld);
        const distance = vertex.distanceToSquared(reference);
        if (distance < best) { best = distance; closest.copy(vertex); }
      }
    }
    return closest;
  }

  return function frameParts(parts, {at, seatAt=1, pickup, approach, extras=[], source, surface=false, curved=false, instant=false} = {}) {
    if (!parts.length) return;
    workshop.scene.updateMatrixWorld(true);
    const seatBox = boundsAt(parts,at,seatAt);
    if (seatBox.isEmpty()) return;
    let seat = seatBox.getCenter(new Vector3());
    const bounds = seatBox.clone();
    const probes = [];
    let start;
    if (source) {
      const sourceBox = boundsAt(source);
      const sourceCenter = sourceBox.getCenter(new Vector3());
      probes.push(sourceCenter,seat);
      start = surfaceNear(source,sourceCenter);
      seat = surfaceNear(parts,start);
      probes.push(surfaceNear(source,seat));
      bounds.union(sourceBox);
    } else if (surface) {
      probes.push(surfaceNear(parts,seat));
    }
    if (at) {
      const startBox = boundsAt(parts,at,1-seatAt);
      start = startBox.getCenter(new Vector3());
      bounds.union(startBox);
      if (curved) {
        for (const t of [.25,.5,.75]) bounds.union(boundsAt(parts,at,t));
      }
      approach ??= start.clone().sub(seat);
    }
    if (pickup) {
      bounds.union(pickup);
      start = pickup.getCenter(new Vector3());
    }
    const moving = new Set(source ? [...source,...parts] : parts);
    const obstacles = entries.filter(part => part.mesh.visible && !moving.has(part)).map(part => part.mesh);
    obstacles.push(...extras);
    workshop.frameAssembly({bounds,seat,start,approach,obstacles,probes,pickup:Boolean(pickup),instant});
  };
}
