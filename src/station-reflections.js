import * as THREE from 'three';

export function loadStationPanorama() {
  return new THREE.TextureLoader().loadAsync('./assets/machine-shop.webp').catch(() => null);
}

// Bake the local workshop and its softboxes into a reflection map for this
// renderer. The caller owns the returned target; the source is only used here.
export function stationReflections(renderer, panorama) {
  const studio = new THREE.Scene();
  studio.background = new THREE.Color(0x62676a);
  if (panorama) {
    panorama.mapping = THREE.EquirectangularReflectionMapping;
    panorama.colorSpace = THREE.SRGBColorSpace;
    studio.background = panorama;
    studio.backgroundRotation.y = -.65;
    studio.backgroundIntensity = .82;
  }
  function card(width, height, position, tint, radiance, roll) {
    const mat = new THREE.MeshBasicMaterial({color:new THREE.Color(tint).multiplyScalar(radiance), toneMapped:false});
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    panel.position.fromArray(position);
    panel.lookAt(0, 0, 0);
    panel.rotateZ(roll);
    studio.add(panel);
  }
  card(4.0, 1.65, [2.9,2.5,-1.6], 0xfffaf2, 4.65, -.20);
  card(1.1, 4.8, [-3.2,1.1,1.1], 0xe7f2ff, 3.9, -.24);
  card(3.7, .65, [.3,2.0,3.4], 0xfffaf1, 3.55, .08);
  card(.8, 3.2, [2.6,-.35,1.5], 0x273237, .50, -.20);
  card(2.2, 1.1, [-2.5,-1.1,-1.7], 0x27292a, .64, .22);
  const generator = new THREE.PMREMGenerator(renderer);
  try {
    return generator.fromScene(studio, 0, .1, 12, {size:256});
  } finally {
    generator.dispose();
    for (const panel of studio.children) { panel.geometry.dispose(); panel.material.dispose(); }
    panorama?.dispose();
  }
}
