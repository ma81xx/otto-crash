import * as THREE from "three";

/** Tubo cilindrico orientato tra due punti nello spazio locale dell'auto. */
export function pipeGeo(a: THREE.Vector3, b: THREE.Vector3, radius: number, segments = 5): THREE.BufferGeometry {
  const dir = b.clone().sub(a);
  const len = Math.max(0.001, dir.length());
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  // I tubi sono quasi sempre nascosti o lontani: bastano 5 lati per non pesare sulla scena.
  const sides = Math.min(segments, 5);
  const g = new THREE.CylinderGeometry(radius, radius, len, sides, 1);
  g.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
  return g;
}

/** Applica rotazione (Euler XYZ) e traslazione a una geometria già costruita. */
export function placeGeo(
  geo: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  if (rx || ry || rz) {
    geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  }
  geo.translate(x, y, z);
  return geo;
}

/** Sfera schiacciata a basso numero di segmenti: cuscini, imbottiture, carenature. */
export function softBlob(
  rx: number,
  ry: number,
  rz: number,
  x: number,
  y: number,
  z: number,
  rxRot = 0,
  ryRot = 0,
  rzRot = 0,
  widthSegments = 8,
  heightSegments = 4,
): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, widthSegments, heightSegments);
  g.scale(rx, ry, rz);
  return placeGeo(g, x, y, z, rxRot, ryRot, rzRot);
}

/** Arco o anello toroidale (default nel piano XY, normale Z). */
export function torusGeo(
  radius: number,
  tube: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  radialSegments = 4,
  tubularSegments = 10,
  arc = Math.PI * 2,
): THREE.BufferGeometry {
  // Anelli e ventole sono piccoli: 4x10 segmenti bastano e alleggeriscono il modello.
  const g = new THREE.TorusGeometry(radius, tube, Math.min(radialSegments, 4), Math.min(tubularSegments, 10), arc);
  return placeGeo(g, x, y, z, rx, ry, rz);
}
