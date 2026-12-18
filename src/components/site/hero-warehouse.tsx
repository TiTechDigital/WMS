"use client";

import { useEffect, useRef } from "react";
import type * as ThreeNS from "three";

/**
 * Sfondo 3D del hero: un piccolo magazzino in vista isometrica (scaffali, bancali, rullo, carrello elevatore, camion alla baia).
 * Nessun file da scaricare (niente GLB): tutto è costruito in codice con forme semplici e colori tenui, così il testo resta leggibile.
 * Three.js si carica solo quando serve; si ferma quando il hero esce dallo schermo o la scheda è in background;
 * con "riduci movimento" o dispositivi deboli mostra un solo fotogramma.
 */
export function HeroWarehouse({ className = "" }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let stop = false;
    let cleanup: (() => void) | undefined;

    (async () => {
      const THREE = await import("three");
      if (stop || !host.current) return;

      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const weak = (navigator.hardwareConcurrency || 4) <= 2;

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setClearAlpha(0);
      el.appendChild(renderer.domElement);
      renderer.domElement.style.cssText = "width:100%;height:100%;display:block";

      const scene = new THREE.Scene();
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
      cam.position.set(24, 21, 24);
      cam.lookAt(3, 0, -2);

      scene.add(new THREE.AmbientLight(0xffffff, 1.15));
      const sun = new THREE.DirectionalLight(0xffffff, 0.85);
      sun.position.set(12, 24, 8);
      scene.add(sun);

      const mats = new Map<string, ThreeNS.MeshLambertMaterial>();
      const mat = (c: string) => {
        let m = mats.get(c);
        if (!m) mats.set(c, (m = new THREE.MeshLambertMaterial({ color: c })));
        return m;
      };
      const geos: ThreeNS.BufferGeometry[] = [];
      const box = (w: number, h: number, d: number, c: string, x = 0, y = 0, z = 0, parent: ThreeNS.Object3D = scene) => {
        const g = new THREE.BoxGeometry(w, h, d);
        geos.push(g);
        const m = new THREE.Mesh(g, mat(c));
        m.position.set(x, y + h / 2, z);
        parent.add(m);
        return m;
      };
      const cyl = (r: number, w: number, c: string, x: number, y: number, z: number, parent: ThreeNS.Object3D) => {
        const g = new THREE.CylinderGeometry(r, r, w, 16);
        geos.push(g);
        const m = new THREE.Mesh(g, mat(c));
        m.rotation.x = Math.PI / 2;
        m.position.set(x, y, z);
        parent.add(m);
        return m;
      };

      // palette tenue: blu del marchio, grigi chiari, cartone, un solo accento caldo
      const FLOOR = "#f7f9fe", LINE = "#d3dcf0", POST = "#7f9cf0", BEAM = "#f3bd6b", WOOD = "#d4b184";
      const CARTON = ["#e1c9a3", "#d5b88c", "#c8ddf8", "#eef1f8", "#b7cdf4"];

      box(46, 0.3, 34, FLOOR, 2, -0.3, 0);
      for (let i = -3; i <= 3; i++) box(0.12, 0.02, 30, LINE, i * 5.5 + 2, 0, 0);

      // scaffali: tre file da quattro campate, tre livelli di ripiani con cartoni
      const rack = (x: number, z: number, bays: number) => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        const len = bays * 3;
        for (let i = 0; i <= bays; i++) {
          box(0.18, 6.4, 0.18, POST, i * 3, 0, 0, g);
          box(0.18, 6.4, 0.18, POST, i * 3, 0, 2, g);
        }
        for (let lvl = 0; lvl < 3; lvl++) {
          const y = 0.6 + lvl * 2.1;
          box(len, 0.14, 0.12, BEAM, len / 2, y, 0, g);
          box(len, 0.14, 0.12, BEAM, len / 2, y, 2, g);
          for (let b = 0; b < bays; b++) {
            const n = (b + lvl) % 3 === 0 ? 1 : 2;
            for (let k = 0; k < n; k++) {
              const h = 0.9 + ((b * 7 + lvl * 3 + k) % 3) * 0.28;
              box(1.1, h, 1.5, CARTON[(b + lvl * 2 + k) % CARTON.length], b * 3 + 0.8 + k * 1.2, y + 0.07, 1, g);
            }
          }
        }
        scene.add(g);
      };
      [-9, -3.5, 2].forEach((z) => rack(-14, z, 5));
      rack(-14, 7.5, 5);

      // bancali a terra con cartoni, vicino alla baia
      for (let i = 0; i < 4; i++) {
        const px = 5 + (i % 2) * 2.6, pz = -9 + Math.floor(i / 2) * 2.4;
        box(2, 0.22, 2, WOOD, px, 0, pz);
        box(1.7, 0.9 + (i % 2) * 0.4, 1.7, CARTON[i % CARTON.length], px, 0.22, pz);
      }

      // rullo trasportatore con cartoni in movimento
      const belt = new THREE.Group();
      belt.position.set(-2, 0, 11);
      box(16, 0.7, 1.6, "#cfd7ea", 8, 0, 0, belt);
      box(16, 0.1, 1.2, "#8b97b3", 8, 0.7, 0, belt);
      const parcels: ThreeNS.Mesh[] = [];
      for (let i = 0; i < 6; i++) parcels.push(box(1, 0.8, 1, CARTON[i % CARTON.length], i * 2.8, 0.8, 0, belt));
      scene.add(belt);

      // carrello elevatore
      const fork = new THREE.Group();
      box(1.9, 0.9, 1.3, BEAM, 0, 0.35, 0, fork);
      box(0.9, 0.9, 1.2, "#3b63e0", -0.5, 1.25, 0, fork);
      box(0.12, 2.4, 0.12, "#6b7794", 1.05, 0, 0.45, fork);
      box(0.12, 2.4, 0.12, "#6b7794", 1.05, 0, -0.45, fork);
      box(1.3, 0.1, 0.18, "#6b7794", 1.7, 0.4, 0.4, fork);
      box(1.3, 0.1, 0.18, "#6b7794", 1.7, 0.4, -0.4, fork);
      const load = box(0.95, 0.8, 0.95, CARTON[0], 1.7, 0.5, 0, fork);
      [-0.6, 0.6].forEach((x) => [0.75, -0.75].forEach((z) => cyl(0.3, 0.25, "#2c3550", x, 0.3, z, fork)));
      scene.add(fork);

      // camion alla baia
      const truck = new THREE.Group();
      box(8.4, 3.4, 3, "#f8faff", 0, 0.8, 0, truck);
      box(8.4, 0.5, 3.02, "#3b63e0", 0, 1.9, 0, truck);
      box(2.6, 2.4, 2.9, "#2563eb", 5.6, 0.8, 0, truck);
      box(0.1, 1.1, 2.4, "#cfe0ff", 6.95, 1.8, 0, truck);
      box(9, 0.5, 2.6, "#4b5675", 0.5, 0.3, 0, truck);
      [-2.8, -1.4, 5.4].forEach((x) => [1.5, -1.5].forEach((z) => cyl(0.62, 0.5, "#2c3550", x, 0.62, z, truck)));
      truck.position.set(24, 0, -6);
      scene.add(truck);
      // banchina
      box(7, 0.7, 4.4, "#dfe6f6", 7, -0.1, -6);

      const resize = () => {
        const w = el.clientWidth || 1, h = el.clientHeight || 1;
        renderer.setSize(w, h, false);
        const ratio = w / h;
        const size = ratio < 1 ? 32 : 25; // su telefono si vede più magazzino
        cam.left = (-size * ratio) / 2;
        cam.right = (size * ratio) / 2;
        cam.top = size / 2;
        cam.bottom = -size / 2;
        cam.updateProjectionMatrix();
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(el);

      let visible = true;
      const io = new IntersectionObserver((e) => (visible = e[0]?.isIntersecting ?? true), { threshold: 0 });
      io.observe(el);

      const frame = (t: number) => {
        // camion: arriva, resta, riparte (ciclo di 22 s)
        const c = (t % 22) / 22;
        const ease = (x: number) => x * x * (3 - 2 * x);
        truck.position.x = c < 0.22 ? 24 - 14 * ease(c / 0.22) : c < 0.72 ? 10 : 10 + 16 * ease((c - 0.72) / 0.28);
        // carrello: va e viene tra baia e scaffali
        const f = (Math.sin(t * 0.35) + 1) / 2;
        fork.position.set(-9 + f * 15, 0, -2.2);
        fork.rotation.y = Math.cos(t * 0.35) > 0 ? 0 : Math.PI;
        load.visible = Math.cos(t * 0.35) > 0;
        // rullo
        parcels.forEach((p, i) => (p.position.x = (((i * 2.8 + t * 1.1) % 16.8) + 16.8) % 16.8));
        // lenta oscillazione della vista
        const a = Math.sin(t * 0.08) * 0.07;
        cam.position.set(24 * Math.cos(a) - 24 * Math.sin(a) * 0.0 + a * 10, 21, 24 * Math.cos(a) - a * 10);
        cam.lookAt(3, 0, -2);
        renderer.render(scene, cam);
      };

      let raf = 0, last = 0;
      const t0 = performance.now();
      const loop = (now: number) => {
        raf = requestAnimationFrame(loop);
        if (!visible || document.hidden || now - last < 33) return;
        last = now;
        frame((now - t0) / 1000);
      };
      frame(9); // un fotogramma subito
      if (!reduce && !weak) raf = requestAnimationFrame(loop);

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        geos.forEach((g) => g.dispose());
        mats.forEach((m) => m.dispose());
        renderer.dispose();
        renderer.domElement.remove();
      };
    })().catch(() => {});

    return () => {
      stop = true;
      cleanup?.();
    };
  }, []);

  return <div ref={host} aria-hidden="true" className={className} />;
}
