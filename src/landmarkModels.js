import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';

const files = import.meta.glob('./landmarks/*.glb', { eager: true, query: '?url&no-inline', import: 'default' });

export function createLandmarkLoader(scene, shadows) {
  const templates = new Map();
  return function placeLandmark(site, route, anchor, parent) {
    const key = site.model;
    if (!templates.has(key)) {
      templates.set(key, LoadAssetContainerAsync(files['./landmarks/' + key + '.glb'], scene,
        { pluginExtension: '.glb' }).catch((error) => {
        templates.delete(key);
        throw new Error('Could not load roadside model ' + key, { cause: error });
      }));
    }

    return templates.get(key).then((template) => {
      if (parent.isDisposed()) return;
      const marker = new TransformNode(key, scene);
      const pose = route.sample(site.distance);
      marker.parent = parent;
      marker.position.set(pose.x - anchor.x + Math.cos(pose.heading) * site.offset,
        site.height + 0.018, pose.z - anchor.z - Math.sin(pose.heading) * site.offset);
      marker.rotation.y = pose.heading - Math.sign(site.offset) * Math.PI / 2 + site.rotation;
      const instance = template.instantiateModelsToScene(undefined, false);
      for (const root of instance.rootNodes) root.parent = marker;
      for (const mesh of marker.getChildMeshes()) {
        mesh.isPickable = false;
        mesh.receiveShadows = true;
        if (mesh.getTotalVertices() === 0) continue;
        shadows.addShadowCaster(mesh, false);
        mesh.onDisposeObservable.addOnce(() => shadows.removeShadowCaster(mesh, false));
      }
    });
  };
}
