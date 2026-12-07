import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

interface QuantSurface3DProps {
  mode?: "PAYOFF" | "OPTIMIZATION";
  spot?: number;
  slPct?: number;
}

export function QuantSurface3D({ mode: initialMode = "PAYOFF", spot = 25144, slPct = 25 }: QuantSurface3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [surfaceMode, setSurfaceMode] = useState<"PAYOFF" | "OPTIMIZATION">(initialMode);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 520;
    const height = container.clientHeight || 260;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(5.4, 4.3, 6.2);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = 4;
    controls.maxDistance = 14;

    const ambient = new THREE.AmbientLight(0xffffff, 0.95);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.15);
    keyLight.position.set(6, 10, 7);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xf97316, 0.65);
    rimLight.position.set(-7, 4, -5);
    scene.add(rimLight);

    // Light warm sandstone reference grid (no black theme)
    const grid = new THREE.GridHelper(6.6, 16, 0xfdba74, 0xf3e8da);
    grid.position.y = -0.02;
    scene.add(grid);

    const segX = 42;
    const segZ = 42;
    const geom = new THREE.PlaneGeometry(6.2, 6.2, segX, segZ);
    geom.rotateX(-Math.PI / 2);

    const pos = geom.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const slScale = Math.max(0.5, Math.min(1.6, slPct / 25));

    const cWin = new THREE.Color("#059669");
    const cMid = new THREE.Color("#F97316");
    const cLoss = new THREE.Color("#DC2626");
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      let y = 0;

      if (surfaceMode === "PAYOFF") {
        const dist = Math.abs(x);
        const dte = (z + 3.1) / 6.2;
        const decayFactor = 1.35 - Math.min(1.1, dist * 0.65) - dte * 0.45;
        const tailLoss = Math.max(0, dist - 1.25 * slScale) * (0.95 - dte * 0.3);
        y = (decayFactor - tailLoss) * 1.15;
      } else {
        const nx = x / 1.5;
        const nz = z / 1.6;
        const peak1 = 1.65 * Math.exp(-((nx - 0.35) ** 2 + (nz + 0.25) ** 2) * 0.85);
        const peak2 = 0.85 * Math.exp(-((nx + 0.9) ** 2 + (nz - 0.7) ** 2) * 1.1);
        const cliff = Math.sin(x * 1.1) * Math.cos(z * 1.1) * 0.16;
        y = peak1 + peak2 + cliff - 0.38;
      }

      pos.setY(i, y);

      if (y >= 0.35) {
        tmp.copy(cMid).lerp(cWin, Math.min(1, (y - 0.35) / 1.0));
      } else if (y >= -0.15) {
        tmp.copy(cLoss).lerp(cMid, (y + 0.15) / 0.5);
      } else {
        tmp.copy(cLoss);
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geom.computeVertexNormals();

    const surfaceMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.4,
      metalness: 0.1,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const mesh = new THREE.Mesh(geom, surfaceMat);
    scene.add(mesh);

    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xea580c,
      wireframe: true,
      transparent: true,
      opacity: 0.16,
    });
    const wireMesh = new THREE.Mesh(geom, wireMat);
    wireMesh.position.y = 0.01;
    scene.add(wireMesh);

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth || 520;
      const h = container.clientHeight || 260;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    let disposed = false;
    renderer.setAnimationLoop(() => {
      if (disposed) return;
      controls.update();
      mesh.rotation.y += 0.0012;
      wireMesh.rotation.y = mesh.rotation.y;
      renderer.render(scene, camera);
    });

    return () => {
      disposed = true;
      renderer.setAnimationLoop(null);
      ro.disconnect();
      controls.dispose();
      geom.dispose();
      surfaceMat.dispose();
      wireMat.dispose();
      grid.dispose();
      renderer.dispose();
    };
  }, [surfaceMode, spot, slPct]);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div className="mono" style={{ fontSize: 11, color: "#374151" }}>
          {surfaceMode === "PAYOFF"
            ? `3D Options Surface · Spot ${spot.toLocaleString("en-IN")} × DTE (7→0) × MTM (Drag to Orbit)`
            : "3D Backtest Parameter Plateau · SL% × Trail% × Expectancy (Drag to Inspect)"}
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          <button
            onClick={() => setSurfaceMode("PAYOFF")}
            style={{
              padding: "4px 10px",
              borderRadius: 6,
              border: "1px solid #FDBA74",
              background: surfaceMode === "PAYOFF" ? "#EA580C" : "#FFF7ED",
              color: surfaceMode === "PAYOFF" ? "#FFFFFF" : "#111114",
              fontSize: 11,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            3D Payoff × Time
          </button>
          <button
            onClick={() => setSurfaceMode("OPTIMIZATION")}
            style={{
              padding: "4px 10px",
              borderRadius: 6,
              border: "1px solid #FDBA74",
              background: surfaceMode === "OPTIMIZATION" ? "#EA580C" : "#FFF7ED",
              color: surfaceMode === "OPTIMIZATION" ? "#FFFFFF" : "#111114",
              fontSize: 11,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            3D Param Heatmap
          </button>
        </div>
      </div>

      <div
        ref={mountRef}
        style={{
          flex: 1,
          minHeight: 235,
          borderRadius: 10,
          border: "1px solid #F0E3D5",
          background: "radial-gradient(circle at 50% 45%, #FFF7ED, #FFFFFF)",
          cursor: "grab",
        }}
      />

      <div className="mono" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "4px 12px", fontSize: 10.5, color: "#374151" }}>
        <span style={{ color: "#059669", fontWeight: 600 }}>● Emerald Peak: Profit / High PF</span>
        <span style={{ color: "#EA580C", fontWeight: 600 }}>● Saffron Orange: Theta Decay Zone</span>
        <span style={{ color: "#DC2626", fontWeight: 600 }}>● Crimson Valley: Drawdown / Tail Risk</span>
      </div>
    </div>
  );
}
