import * as THREE from "three";
import type { Car } from "./car";
import { createContactShadowTexture } from "./textures";

export const CONTACT_SHADOW_SIZE = { width: 3.5, length: 5.9 } as const;

/**
 * Ombre di contatto per la qualità Prestazioni (dove le ombre dinamiche sono spente).
 * Un unico InstancedMesh per tutte le auto: una draw call, nessun pass o luce extra.
 */
export class ContactShadows {
  private readonly mesh: THREE.InstancedMesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly texture: THREE.CanvasTexture;
  private readonly capacity: number;
  private readonly pos = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3(CONTACT_SHADOW_SIZE.width, 1, CONTACT_SHADOW_SIZE.length);
  private readonly matrix = new THREE.Matrix4();

  constructor(
    private readonly scene: THREE.Scene,
    capacity: number,
  ) {
    this.capacity = capacity;
    this.texture = createContactShadowTexture();
    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.geometry.rotateX(-Math.PI / 2);
    this.material = new THREE.MeshBasicMaterial({
      map: this.texture,
      color: 0x000000,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    this.mesh.name = "contact-shadows";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.scene.add(this.mesh);
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  update(cars: Car[]): void {
    if (!this.mesh.visible) return;
    const count = Math.min(cars.length, this.capacity);
    this.mesh.count = count;
    for (let i = 0; i < count; i++) {
      const car = cars[i];
      car.getRenderGroundPose(this.pos, this.quat);
      // Piccolo scarto tra le ombre evita contese di profondità quando le auto si toccano.
      this.pos.y += 0.008 + i * 0.0004;
      // Da staccate l'ombra si allarga leggermente e resta proiettata sulla pista.
      const clearance = Math.max(0, car.group.position.y - this.pos.y - 0.46);
      const lift = 1 + Math.min(clearance, 2) * 0.07;
      this.scale.set(CONTACT_SHADOW_SIZE.width * lift, 1, CONTACT_SHADOW_SIZE.length * lift);
      this.matrix.compose(this.pos, this.quat, this.scale);
      this.mesh.setMatrixAt(i, this.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}
