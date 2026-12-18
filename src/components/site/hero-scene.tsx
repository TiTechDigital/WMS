"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Sfondo 3D del hero: carica un modello glTF/GLB (per esempio un magazzino con camion e carrelli) e lo mostra con luce
 * da studio, ombra a terra e una lenta rotazione della vista. Se il file non c'è o non si carica, il livello sparisce e
 * il hero resta pulito. Three.js si carica solo qui; l'animazione si ferma fuori schermo, con scheda in background,
 * con "riduci movimento" e su dispositivi deboli (un solo fotogramma).
 * Il file va messo in public/site/ (vedi docs/hero-3d.md): meglio sotto 3 MB, compresso con Draco o Meshopt.
 */
export function HeroScene({ src = "/site/hero-warehouse.glb", className = "" }: { src?: string; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [ok, setOk] = useState(true);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let stop = false;
    let cleanup: (() => void) | undefined;

    (async () => {
      const head = await fetch(src, { method: "HEAD" }).catch(() => null);
      if (!head || !head.ok) return setOk(false);
      const THREE = await import("three");
      const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
      const { MeshoptDecoder } = await import("three/examples/jsm/libs/meshopt_decoder.module.js");
      const { RoomEnvironment } = await import("three/examples/jsm/environments/RoomEnvironment.js");
      if (stop || !host.current) return;

      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const weak = (navigator.hardwareConcurrency || 4) <= 2;

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.setClearAlpha(0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      el.appendChild(renderer.domElement);
      renderer.domElement.style.cssText = "width:100%;height:100%;display:block;opacity:0;transition:opacity .9s ease";

      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 500);

      const sun = new THREE.DirectionalLight(0xffffff, 1.6);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      scene.add(sun);

      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.loadAsync(src).catch(() => null);
      if (!gltf || stop) {
        renderer.dispose();
        renderer.domElement.remove();
        if (!stop) setOk(false);
        return;
      }
      const model = gltf.scene;
      model.traverse((o) => {
        const m = o as import("three").Mesh;
        if (m.isMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
      scene.add(model);

      // inquadratura automatica: il modello sta tutto nel riquadro, appoggiato a terra
      const bb = new THREE.Box3().setFromObject(model);
      const size = bb.getSize(new THREE.Vector3());
      const center = bb.getCenter(new THREE.Vector3());
      model.position.y -= bb.min.y;
      center.y = size.y * 0.4;
      const radius = Math.max(size.x, size.z) * 0.5 + size.y * 0.5;
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(radius * 8, radius * 8), new THREE.ShadowMaterial({ opacity: 0.16 }));
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      scene.add(ground);
      sun.position.set(center.x + radius * 1.2, radius * 2.2, center.z + radius * 0.8);
      sun.target.position.copy(center);
      scene.add(sun.target);
      const sc = sun.shadow.camera;
      sc.left = sc.bottom = -radius * 1.6;
      sc.right = sc.top = radius * 1.6;
      sc.near = 0.1;
      sc.far = radius * 8;

      const mixer = gltf.animations.length ? new THREE.AnimationMixer(model) : null;
      gltf.animations.forEach((a) => mixer?.clipAction(a).play());

      const place = (angle: number, ratio: number) => {
        const dist = (radius * 2.1) / Math.tan((cam.fov * Math.PI) / 360) / Math.min(1, Math.max(0.62, ratio * 0.9));
        cam.position.set(center.x + Math.sin(angle) * dist * 0.62, center.y + dist * 0.42, center.z + Math.cos(angle) * dist * 0.62);
        cam.lookAt(center);
      };
      const resize = () => {
        const w = el.clientWidth || 1, h = el.clientHeight || 1;
        renderer.setSize(w, h, false);
        cam.aspect = w / h;
        cam.updateProjectionMatrix();
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      let visible = true;
      const io = new IntersectionObserver((e) => (visible = e[0]?.isIntersecting ?? true), { threshold: 0 });
      io.observe(el);

      const clock = new THREE.Clock();
      const frame = (t: number, dt: number) => {
        mixer?.update(dt);
        place(0.78 + Math.sin(t * 0.09) * 0.22, cam.aspect);
        renderer.render(scene, cam);
      };
      frame(0, 0);
      renderer.domElement.style.opacity = "1";
      let raf = 0, last = 0;
      const loop = (now: number) => {
        raf = requestAnimationFrame(loop);
        if (!visible || document.hidden || now - last < 33) return;
        last = now;
        frame(clock.elapsedTime, clock.getDelta());
      };
      if (!reduce && !weak) raf = requestAnimationFrame(loop);

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        scene.traverse((o) => {
          const m = o as import("three").Mesh;
          if (m.isMesh) {
            m.geometry?.dispose();
            (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x?.dispose());
          }
        });
        pmrem.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    })().catch(() => setOk(false));

    return () => {
      stop = true;
      cleanup?.();
    };
  }, [src]);

  return <div ref={host} aria-hidden="true" className={ok ? className : "hidden"} />;
}
