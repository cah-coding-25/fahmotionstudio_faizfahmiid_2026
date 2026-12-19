import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Film } from 'lucide-react';

interface StudioHero3DProps {
  theme: 'dark' | 'light';
}

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    const isSoft = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererName);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return isSoft;
  } catch {
    return true;
  }
}

export const StudioHero3D: React.FC<StudioHero3DProps> = ({ theme }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const themeStateRef = useRef<'dark' | 'light'>(theme);
  const sceneUpdaterRef = useRef<((mode: 'dark' | 'light') => void) | null>(null);

  useEffect(() => {
    themeStateRef.current = theme;
    sceneUpdaterRef.current?.(theme);
  }, [theme]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(container.clientWidth || 560, 260);
    const height = Math.max(container.clientHeight || 380, 260);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.setAttribute('aria-label', 'Animasi 3D Interaktif FAH MotionForge');

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    camera.position.set(0, 1.72, 6.95);
    camera.lookAt(0, 0.62, 0);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnvironment = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnvironment, 0.04);
    scene.environment = envTarget.texture;
    roomEnvironment.dispose();
    pmremGenerator.dispose();

    // 3-Point Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xc7d2fe, 0x1e1b4b, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff5e4, 2.3);
    keyLight.position.set(4.5, 6.5, 4.8);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 18;
      keyLight.shadow.camera.left = -4;
      keyLight.shadow.camera.right = 4;
      keyLight.shadow.camera.top = 4;
      keyLight.shadow.camera.bottom = -4;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xa855f7, 1.8);
    rimLight.position.set(-5.0, 3.2, -3.6);
    scene.add(rimLight);

    const cyanAccentLight = new THREE.PointLight(0x38bdf8, 1.6, 11);
    cyanAccentLight.position.set(2.4, 1.8, 3.2);
    scene.add(cyanAccentLight);

    // Track disposables cleanly
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    // Studio Ground Disc & Turntable Platform
    const studioRoot = new THREE.Group();
    scene.add(studioRoot);

    const floorMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0f1220,
        metalness: 0.25,
        roughness: 0.75,
      })
    );
    const floor = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(3.8, 3.8, 0.08, 64)), floorMat);
    floor.position.y = -0.78;
    floor.receiveShadow = true;
    studioRoot.add(floor);

    // Stepped Anodized Turntable Pedestal
    const pedestalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1c2135,
        metalness: 0.78,
        roughness: 0.34,
      })
    );
    const pedestalBase = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.48, 1.68, 0.26, 48)),
      pedestalMat
    );
    pedestalBase.position.y = -0.61;
    pedestalBase.castShadow = true;
    pedestalBase.receiveShadow = true;
    studioRoot.add(pedestalBase);

    const collarMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8b5cf6,
        metalness: 0.65,
        roughness: 0.3,
        emissive: 0x5b21b6,
        emissiveIntensity: 0.45,
      })
    );
    const collarRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(1.52, 0.032, 16, 64)),
      collarMat
    );
    collarRing.rotation.x = Math.PI / 2;
    collarRing.position.y = -0.47;
    studioRoot.add(collarRing);

    // Main Cinema Rig Group (tilted slightly with subtle levitation above pedestal)
    const rigGroup = new THREE.Group();
    rigGroup.position.y = 0.42;
    studioRoot.add(rigGroup);

    // 1. Cinema Camera Chassis (matte slate housing + satin metal trim)
    const chassisMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x161925,
        metalness: 0.38,
        roughness: 0.56,
      })
    );
    const chassis = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.45, 0.92, 1.05)), chassisMat);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    rigGroup.add(chassis);

    const trimMetalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        metalness: 0.88,
        roughness: 0.28,
      })
    );
    const sidePlateLeft = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.06, 0.74, 0.86)),
      trimMetalMat
    );
    sidePlateLeft.position.set(-0.74, 0, 0);
    rigGroup.add(sidePlateLeft);

    const sidePlateRight = sidePlateLeft.clone();
    sidePlateRight.position.x = 0.74;
    rigGroup.add(sidePlateRight);

    // Top Handle Assembly
    const handleBar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.22, 0.12, 0.88)),
      trimMetalMat
    );
    handleBar.position.set(0, 0.68, -0.02);
    handleBar.castShadow = true;
    rigGroup.add(handleBar);

    const handlePostFront = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.24, 16)),
      chassisMat
    );
    handlePostFront.position.set(0, 0.54, 0.28);
    rigGroup.add(handlePostFront);

    const handlePostRear = handlePostFront.clone();
    handlePostRear.position.z = -0.32;
    rigGroup.add(handlePostRear);

    // 2. Optical Lens Barrel + Physical Glass Element
    const barrelOuter = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.4, 0.44, 0.56, 36)),
      pedestalMat
    );
    barrelOuter.rotation.x = Math.PI / 2;
    barrelOuter.position.set(0, -0.02, 0.74);
    barrelOuter.castShadow = true;
    rigGroup.add(barrelOuter);

    const focusRingMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        metalness: 0.82,
        roughness: 0.3,
      })
    );
    const focusRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.415, 0.032, 16, 48)),
      focusRingMat
    );
    focusRing.position.set(0, -0.02, 0.86);
    rigGroup.add(focusRing);

    const glassLensMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x93c5fd,
        metalness: 0.05,
        roughness: 0.1,
        transmission: 0.8,
        ior: 1.5,
        thickness: 0.35,
        clearcoat: 0.9,
        clearcoatRoughness: 0.08,
      })
    );
    const lensGlass = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.32, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.45)),
      glassLensMat
    );
    lensGlass.rotation.x = Math.PI / 2;
    lensGlass.position.set(0, -0.02, 0.9);
    rigGroup.add(lensGlass);

    const coreEmissiveMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 1.5,
        roughness: 0.35,
        metalness: 0.2,
      })
    );
    const opticalCore = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 0.08, 24)),
      coreEmissiveMat
    );
    opticalCore.rotation.x = Math.PI / 2;
    opticalCore.position.set(0, -0.02, 0.84);
    rigGroup.add(opticalCore);

    // 3. Dual Cinema Reels on Top/Rear
    const buildReel = (zPos: number) => {
      const reel = new THREE.Group();
      reel.position.set(0, 0.68, zPos);

      const disc = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.34, 0.34, 0.08, 32)),
        pedestalMat
      );
      disc.rotation.z = Math.PI / 2;
      disc.castShadow = true;
      reel.add(disc);

      const hub = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.12, 20)),
        focusRingMat
      );
      hub.rotation.z = Math.PI / 2;
      reel.add(hub);

      const spokeGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.56, 0.05));
      for (let i = 0; i < 3; i++) {
        const spoke = new THREE.Mesh(spokeGeo, trimMetalMat);
        spoke.rotation.x = (i * Math.PI) / 3;
        reel.add(spoke);
      }
      return reel;
    };

    const reelFront = buildReel(0.28);
    const reelRear = buildReel(-0.42);
    reelFront.position.x = -0.36;
    reelRear.position.x = -0.36;
    rigGroup.add(reelFront, reelRear);

    // 4. Gyroscopic Holographic Orbit Rings
    const orbitGroup = new THREE.Group();
    orbitGroup.position.y = 0.42;
    studioRoot.add(orbitGroup);

    const ringVioletMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa855f7,
        metalness: 0.72,
        roughness: 0.28,
        emissive: 0x7e22ce,
        emissiveIntensity: 0.45,
      })
    );
    const ringCyanMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x06b6d4,
        metalness: 0.75,
        roughness: 0.28,
        emissive: 0x0891b2,
        emissiveIntensity: 0.4,
      })
    );

    const orbitRingA = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(1.78, 0.022, 14, 72)),
      ringVioletMat
    );
    orbitRingA.rotation.set(Math.PI * 0.36, 0.2, 0);

    const orbitRingB = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(2.04, 0.018, 14, 72)),
      ringCyanMat
    );
    orbitRingB.rotation.set(-Math.PI * 0.28, -0.35, 0.4);

    const orbitRingC = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(1.52, 0.015, 12, 64)),
      focusRingMat
    );
    orbitRingC.rotation.set(Math.PI * 0.46, 0.7, -0.3);

    orbitGroup.add(orbitRingA, orbitRingB, orbitRingC);

    // 5. Radial RGB Audio Spectrum Bars (Representing AI Studio TTS Audio-First Sync)
    const audioBars: THREE.Mesh[] = [];
    const audioBarMats: THREE.MeshStandardMaterial[] = [];
    const audioBarGeo = trackGeo(new THREE.BoxGeometry(0.085, 0.38, 0.085));

    const barCount = 18;
    const barRadius = 2.28;
    for (let i = 0; i < barCount; i++) {
      const hue = i / barCount;
      const barColor = new THREE.Color().setHSL(hue, 0.9, 0.56);
      const barMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: barColor,
          emissive: barColor.clone(),
          emissiveIntensity: 0.72,
          metalness: 0.52,
          roughness: 0.3,
        })
      );
      const angle = (i / barCount) * Math.PI * 2;
      const bar = new THREE.Mesh(audioBarGeo, barMat);
      bar.position.set(Math.cos(angle) * barRadius, -0.58, Math.sin(angle) * barRadius);
      bar.rotation.y = -angle;
      studioRoot.add(bar);
      audioBars.push(bar);
      audioBarMats.push(barMat);
    }

    // 6. Three Orbiting Storyboard Frame Plates
    const framePlates: THREE.Mesh[] = [];
    const plateGeo = trackGeo(new THREE.BoxGeometry(0.54, 0.34, 0.03));
    const plateMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        metalness: 0.4,
        roughness: 0.25,
        transparent: true,
        opacity: 0.78,
        emissive: 0x1d4ed8,
        emissiveIntensity: 0.35,
      })
    );
    for (let i = 0; i < 3; i++) {
      const plate = new THREE.Mesh(plateGeo, plateMat);
      studioRoot.add(plate);
      framePlates.push(plate);
    }

    // 7. Circular Orbiting 3D Text Marquee Above Centerpiece ("fahaividio by:Faiz_Fahmi_ID")
    const marqueeCanvas = document.createElement('canvas');
    marqueeCanvas.width = 2048;
    marqueeCanvas.height = 256;
    const marqueeCtx = marqueeCanvas.getContext('2d');
    const marqueeTexture = new THREE.CanvasTexture(marqueeCanvas);
    marqueeTexture.colorSpace = THREE.SRGBColorSpace;
    marqueeTexture.wrapS = THREE.RepeatWrapping;
    marqueeTexture.wrapT = THREE.ClampToEdgeWrapping;
    marqueeTexture.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy?.() || 4, 8);

    const drawMarqueeTexture = (mode: 'dark' | 'light') => {
      if (!marqueeCtx) return;
      const w = marqueeCanvas.width;
      const h = marqueeCanvas.height;
      marqueeCtx.clearRect(0, 0, w, h);

      // Subtle translucent ribbon backing for crisp 3D depth
      marqueeCtx.fillStyle =
        mode === 'light' ? 'rgba(255, 255, 255, 0.72)' : 'rgba(11, 14, 24, 0.68)';
      marqueeCtx.fillRect(0, 22, w, h - 44);

      const label = 'fahaividio by:Faiz_Fahmi_ID';
      const separator = '   ✦   ';
      const fullUnit = `${label}${separator}`;
      const repeats = 3;
      const slotWidth = w / repeats;

      marqueeCtx.font = '800 54px "Plus Jakarta Sans", system-ui, sans-serif';
      marqueeCtx.textAlign = 'center';
      marqueeCtx.textBaseline = 'middle';

      const grad = marqueeCtx.createLinearGradient(0, 0, w, 0);
      if (mode === 'light') {
        grad.addColorStop(0.0, '#0284c7');
        grad.addColorStop(0.2, '#7c3aed');
        grad.addColorStop(0.4, '#db2777');
        grad.addColorStop(0.6, '#d97706');
        grad.addColorStop(0.8, '#059669');
        grad.addColorStop(1.0, '#0284c7');
      } else {
        grad.addColorStop(0.0, '#38bdf8');
        grad.addColorStop(0.2, '#c084fc');
        grad.addColorStop(0.4, '#f472b6');
        grad.addColorStop(0.6, '#fbbf24');
        grad.addColorStop(0.8, '#34d399');
        grad.addColorStop(1.0, '#38bdf8');
      }

      for (let i = 0; i < repeats; i++) {
        const cx = slotWidth * (i + 0.5);
        marqueeCtx.lineWidth = 6;
        marqueeCtx.strokeStyle =
          mode === 'light' ? 'rgba(248, 250, 252, 0.9)' : 'rgba(5, 7, 14, 0.9)';
        marqueeCtx.strokeText(fullUnit, cx, h / 2);

        marqueeCtx.fillStyle = grad;
        marqueeCtx.fillText(fullUnit, cx, h / 2);
      }

      marqueeTexture.needsUpdate = true;
    };

    const marqueeGroup = new THREE.Group();
    marqueeGroup.position.set(0, 1.66, 0);
    marqueeGroup.rotation.set(0.06, 0, -0.03);
    studioRoot.add(marqueeGroup);

    const marqueeMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: marqueeTexture,
        transparent: true,
        side: THREE.FrontSide,
        depthWrite: false,
      })
    );
    const marqueeCylinder = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.74, 1.74, 0.42, 72, 1, true)),
      marqueeMat
    );
    marqueeGroup.add(marqueeCylinder);

    const marqueeInnerMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x0f172a,
        transparent: true,
        opacity: 0.24,
        side: THREE.BackSide,
        depthWrite: false,
      })
    );
    const marqueeInnerCylinder = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.72, 1.72, 0.4, 72, 1, true)),
      marqueeInnerMat
    );
    marqueeGroup.add(marqueeInnerCylinder);

    const marqueeTopTrim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(1.745, 0.012, 12, 72)),
      ringCyanMat
    );
    marqueeTopTrim.rotation.x = Math.PI / 2;
    marqueeTopTrim.position.y = 0.205;

    const marqueeBottomTrim = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(1.745, 0.012, 12, 72)),
      ringVioletMat
    );
    marqueeBottomTrim.rotation.x = Math.PI / 2;
    marqueeBottomTrim.position.y = -0.205;
    marqueeGroup.add(marqueeTopTrim, marqueeBottomTrim);

    // Theme adaptation helper (no WebGL context recreation)
    const applySceneTheme = (mode: 'dark' | 'light') => {
      drawMarqueeTexture(mode);
      if (mode === 'light') {
        const bgColor = new THREE.Color(0xfff3d6);
        scene.background = bgColor;
        scene.fog = new THREE.FogExp2(0xfff3d6, 0.042);
        floorMat.color.setHex(0xfde68a);
        floorMat.roughness = 0.85;
        pedestalMat.color.setHex(0x334155);
        chassisMat.color.setHex(0x1e293b);
        marqueeInnerMat.color.setHex(0xcbd5e1);
        marqueeInnerMat.opacity = 0.32;
        hemiLight.color.setHex(0xffffff);
        hemiLight.groundColor.setHex(0xcbd5e1);
        hemiLight.intensity = 1.15;
        keyLight.intensity = 2.4;
        rimLight.intensity = 1.4;
      } else {
        const bgColor = new THREE.Color(0x090b12);
        scene.background = bgColor;
        scene.fog = new THREE.FogExp2(0x090b12, 0.055);
        floorMat.color.setHex(0x0e111d);
        floorMat.roughness = 0.75;
        pedestalMat.color.setHex(0x1c2135);
        chassisMat.color.setHex(0x161925);
        marqueeInnerMat.color.setHex(0x0f172a);
        marqueeInnerMat.opacity = 0.26;
        hemiLight.color.setHex(0xc7d2fe);
        hemiLight.groundColor.setHex(0x1e1b4b);
        hemiLight.intensity = 0.85;
        keyLight.intensity = 2.3;
        rimLight.intensity = 1.8;
      }
    };

    applySceneTheme(themeStateRef.current);
    sceneUpdaterRef.current = applySceneTheme;

    // Interactive pointer parallax + drag-to-orbit
    let targetYaw = -0.35;
    let targetPitch = 0.08;
    let currentYaw = targetYaw;
    let currentPitch = targetPitch;
    let isDragging = false;
    let lastPointerX = 0;
    let lastPointerY = 0;

    const handlePointerDown = (e: PointerEvent) => {
      isDragging = true;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
    };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      if (isDragging) {
        const dx = e.clientX - lastPointerX;
        const dy = e.clientY - lastPointerY;
        lastPointerX = e.clientX;
        lastPointerY = e.clientY;
        targetYaw += dx * 0.008;
        targetPitch = THREE.MathUtils.clamp(targetPitch + dy * 0.005, -0.35, 0.55);
      } else {
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
        targetYaw = -0.35 + nx * 0.25;
        targetPitch = 0.08 + ny * 0.12;
      }
    };

    const handlePointerUp = () => {
      isDragging = false;
    };

    const handleDblClick = () => {
      targetYaw = -0.35;
      targetPitch = 0.08;
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    renderer.domElement.addEventListener('dblclick', handleDblClick);

    // ResizeObserver for crisp container scaling
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(Math.round(entry.contentRect.width), 240);
      const h = Math.max(Math.round(entry.contentRect.height), 220);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);

    // Context lost/restored safety
    let contextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // Animation loop with software GL fenceSync pacing
    let disposed = false;
    let rafId = 0;
    let timerId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        rafId = requestAnimationFrame(cb);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        rafId = requestAnimationFrame(cb);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const status = gl.clientWaitSync(sync, 0, 0);
        if (status === gl.WAIT_FAILED || status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
          gl.deleteSync(sync);
          rafId = requestAnimationFrame(cb);
        } else {
          timerId = window.setTimeout(poll, 4);
        }
      };
      timerId = window.setTimeout(poll, 0);
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (!prefersReducedMotion) {
        elapsed += dt;
        rigGroup.position.y = 0.42 + Math.sin(elapsed * 1.45) * 0.06;
        reelFront.rotation.x = -elapsed * 1.3;
        reelRear.rotation.x = -elapsed * 1.3;

        orbitRingA.rotation.z = elapsed * 0.38;
        orbitRingB.rotation.y = -elapsed * 0.3;
        orbitRingC.rotation.x = Math.PI * 0.46 + Math.sin(elapsed * 0.8) * 0.14;

        for (let i = 0; i < audioBars.length; i++) {
          const wave = 0.45 + 0.55 * Math.abs(Math.sin(elapsed * 2.4 + i * 0.42));
          audioBars[i].scale.y = wave;
          audioBars[i].position.y = -0.68 + 0.175 * wave;
          const hue = (elapsed * 0.18 + i / barCount) % 1;
          audioBarMats[i].color.setHSL(hue, 0.9, 0.56);
          audioBarMats[i].emissive.setHSL(hue, 0.9, 0.48);
        }

        for (let i = 0; i < framePlates.length; i++) {
          const a = elapsed * 0.52 + (i * Math.PI * 2) / 3;
          framePlates[i].position.set(
            Math.cos(a) * 1.95,
            0.35 + Math.sin(elapsed * 1.4 + i * 1.7) * 0.24,
            Math.sin(a) * 1.95
          );
          framePlates[i].lookAt(0, 0.4, 0);
        }

        // Putar tulisan 3D melingkar "fahaividio by:Faiz_Fahmi_ID" di atas objek
        marqueeCylinder.rotation.y = -elapsed * 0.72;
        marqueeGroup.position.y = 1.66 + Math.sin(elapsed * 1.3) * 0.035;
      }

      if (!isDragging && !prefersReducedMotion) {
        targetYaw += dt * 0.16;
      }

      currentYaw = THREE.MathUtils.damp(currentYaw, targetYaw, 5, dt);
      currentPitch = THREE.MathUtils.damp(currentPitch, targetPitch, 5, dt);
      studioRoot.rotation.y = currentYaw;
      studioRoot.rotation.x = currentPitch;

      if (!contextLost) {
        renderer.render(scene, camera);
      }

      if (prefersReducedMotion) return;
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (prefersReducedMotion) {
      renderer.render(scene, camera);
    } else {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      sceneUpdaterRef.current = null;
      cancelAnimationFrame(rafId);
      clearTimeout(timerId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('dblclick', handleDblClick);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      marqueeTexture.dispose();
      envTarget.dispose();
      renderer.dispose();
      container.innerHTML = '';
    };
  }, []);

  if (webglUnavailable) {
    return (
      <div className="w-full h-full min-h-[280px] flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-purple-950/50 via-indigo-950/30 to-transparent rounded-[10px] border-2 border-[#1d202e]">
        <div className="w-14 h-14 rounded-lg bg-[#7c3aed] border-2 border-white flex items-center justify-center text-white mb-3 shadow-[4px_4px_0px_#ffe500]">
          <Film className="w-7 h-7" />
        </div>
        <div className="text-sm font-extrabold text-white">FAH 3D Studio Stage</div>
        <div className="text-xs text-zinc-400 mt-1 max-w-xs">
          Visualisasi panggung studio produksi audio-visual multi-track.
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full min-h-[290px] sm:min-h-[340px] lg:min-h-[380px] rounded-[10px] overflow-hidden fah-rgb-border select-none">
      <div
        ref={containerRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
      />
    </div>
  );
};
