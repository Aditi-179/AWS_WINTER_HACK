"use client";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { useReducedMotion } from "framer-motion";
import { tablePlaces } from "@/lib/roster";
import { Canvas, ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { Line, OrbitControls, PointerLockControls, Text } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { PointerLockControls as PointerLockControlsImpl } from "three-stdlib";
import type { Guest, MovedGuest, Table, VenueMetadata } from "@/types/seating";
import { guestColor, venueTheme as C } from "./venueTheme";

const W = 40,
  D = 28,
  R = 0.9;
type P = [number, number, number];
type View = "top" | "overview" | "focus" | "walk" | "autowalk";
type Props = {
  tables: Table[];
  layoutTables: Table[];
  guests: Guest[];
  venue: VenueMetadata;
  movedGuests: MovedGuest[];
  isPreviewMode: boolean;
  thermalView: boolean;
  uncleRadar: boolean;
  selectedTableId: string | null;
  onSelectTable: (id: string | null) => void;
  coupleNames?: [string, string];
};
function Box({
  p,
  s,
  color,
  emissive,
  roughness = 0.75,
}: {
  p: P;
  s: P;
  color: string;
  emissive?: string;
  roughness?: number;
}) {
  return (
    <mesh position={p} castShadow receiveShadow>
      <boxGeometry args={s} />
      <meshStandardMaterial
        color={color}
        roughness={roughness}
        emissive={emissive || C.wall}
        emissiveIntensity={emissive ? 0.6 : 0}
      />
    </mesh>
  );
}
function Disc({
  p,
  r,
  color,
  opacity = 1,
}: {
  p: P;
  r: number;
  color: string;
  opacity?: number;
}) {
  return (
    <mesh position={p} rotation={[-Math.PI / 2, 0, 0]}>
      <circleGeometry args={[r, 32]} />
      <meshBasicMaterial
        color={color}
        transparent
        opacity={opacity}
        depthWrite={false}
      />
    </mesh>
  );
}
function Flowers({ p, scale = 1 }: { p: P; scale?: number }) {
  return (
    <group position={p} scale={scale}>
      <mesh>
        <sphereGeometry args={[0.26, 10, 8]} />
        <meshStandardMaterial color={C.leaf} roughness={0.9} />
      </mesh>
      {Array.from({ length: 6 }, (_, i) => {
        const a = (i * Math.PI) / 3;
        return (
          <mesh
            key={i}
            position={[Math.cos(a) * 0.18, 0.08, Math.sin(a) * 0.18]}
          >
            <sphereGeometry args={[0.11, 8, 6]} />
            <meshStandardMaterial color={i % 3 ? C.flower : C.rose} />
          </mesh>
        );
      })}
    </group>
  );
}
function Garland({
  x,
  z,
  w,
  y,
}: {
  x: number;
  z: number;
  w: number;
  y: number;
}) {
  return (
    <group>
      {Array.from({ length: 17 }, (_, i) => {
        const u = i / 16;
        return (
          <Flowers
            key={i}
            p={[x + (u - 0.5) * w, y + Math.sin(u * Math.PI) * 0.62, z]}
            scale={i % 3 ? 0.7 : 1}
          />
        );
      })}
    </group>
  );
}
function Floor() {
  const planks = useMemo(() => {
    const plankWidth = 0.52;
    const plankLength = 5.2;
    const rows = Math.ceil(D / plankWidth);
    const data: Array<{ x: number; z: number; length: number; color: string }> =
      [];
    for (let row = 0; row < rows; row++) {
      const z = -D / 2 + ((row + 0.5) * D) / rows;
      const offset = (row % 2) * (plankLength / 2);
      for (let start = -W / 2 - offset; start < W / 2; start += plankLength) {
        const left = Math.max(-W / 2, start);
        const right = Math.min(W / 2, start + plankLength);
        if (right <= left) continue;
        const variation = ((((row * 13 + Math.floor(start * 7)) % 7) - 3) * 0.008);
        data.push({
          x: (left + right) / 2,
          z,
          length: right - left - 0.025,
          color: new THREE.Color(row % 4 === 0 ? C.woodLight : C.wood)
            .offsetHSL(0, 0, variation)
            .getStyle(),
        });
      }
    }
    return data;
  }, []);
  const planksRef = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = planksRef.current;
    if (!mesh) return;
    const transform = new THREE.Object3D();
    const color = new THREE.Color();
    planks.forEach((plank, index) => {
      transform.position.set(plank.x, 0, plank.z);
      transform.scale.set(plank.length, 1, D / Math.ceil(D / 0.52) - 0.025);
      transform.updateMatrix();
      mesh.setMatrixAt(index, transform.matrix);
      mesh.setColorAt(index, color.set(plank.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [planks]);
  return (
    <group>
      <Box p={[0, -0.13, 0]} s={[W, 0.24, D]} color={C.woodSeam} />
      <instancedMesh
        ref={planksRef}
        args={[undefined, undefined, planks.length]}
        receiveShadow
      >
        <boxGeometry args={[1, 0.02, 1]} />
        <meshStandardMaterial
          color={C.linenHighlight}
          roughness={0.54}
          metalness={0.02}
        />
      </instancedMesh>
    </group>
  );
}
function Window({ p, side = false }: { p: P; side?: boolean }) {
  return (
    <group position={p} rotation={[0, side ? Math.PI / 2 : 0, 0]}>
      <mesh position={[0, 0, 0.025]}>
        <boxGeometry args={[2.35, 2.45, 0.035]} />
        <meshStandardMaterial
          color={C.windowGlass}
          emissive={C.daylight}
          emissiveIntensity={0.12}
          metalness={0.04}
          roughness={0.28}
        />
      </mesh>
      {[-1.25, 0, 1.25].map((x) => (
        <Box
          key={x}
          p={[x, 0, 0.08]}
          s={[0.11, 2.65, 0.14]}
          color={C.windowFrame}
        />
      ))}
      {[-1.3, 0, 1.3].map((y) => (
        <Box
          key={y}
          p={[0, y, 0.08]}
          s={[2.65, y === 0 ? 0.07 : 0.11, 0.14]}
          color={C.windowFrame}
        />
      ))}
      <Box p={[0, -1.35, 0.11]} s={[2.75, 0.14, 0.26]} color={C.windowFrame} />
    </group>
  );
}
function GlassDoors({
  p,
  width,
  rotation = 0,
}: {
  p: P;
  width: number;
  rotation?: number;
}) {
  return (
    <group position={p} rotation={[0, rotation, 0]}>
      <mesh position={[0, 1.12, 0]}>
        <boxGeometry args={[width - 0.22, 2.2, 0.045]} />
        <meshStandardMaterial
          color={C.windowGlass}
          emissive={C.daylight}
          emissiveIntensity={0.08}
          metalness={0.05}
          roughness={0.26}
        />
      </mesh>
      {[-width / 2, -0.055, width / 2].map((x) => (
        <Box
          key={x}
          p={[x, 1.12, 0.07]}
          s={[0.1, 2.42, 0.13]}
          color={C.windowFrame}
        />
      ))}
      <Box p={[0, 2.32, 0.07]} s={[width, 0.12, 0.13]} color={C.windowFrame} />
      {[-width / 4, width / 4].map((x) => (
        <mesh key={x} position={[x, 1.12, 0.13]}>
          <sphereGeometry args={[0.055, 8, 6]} />
          <meshStandardMaterial color={C.gold} metalness={0.55} roughness={0.34} />
        </mesh>
      ))}
    </group>
  );
}
function wallSpans(
  length: number,
  openings: ReadonlyArray<readonly [number, number]>,
) {
  const half = length / 2;
  const spans: Array<[number, number]> = [];
  let cursor = -half;
  for (const [start, end] of openings) {
    const openingStart = Math.max(-half, start);
    const openingEnd = Math.min(half, end);
    if (openingStart > cursor) {
      spans.push([(cursor + openingStart) / 2, openingStart - cursor]);
    }
    cursor = Math.max(cursor, openingEnd);
  }
  if (cursor < half) spans.push([(cursor + half) / 2, half - cursor]);
  return spans;
}
// Leave the roof out of the overhead cutaway. Interior finishes don't cast
// shadows, so the existing daylight rig can still reach the tables.
function Canopy() {
  return (
    <group>
      <mesh position={[0, 6.6, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[W, D]} />
        <meshStandardMaterial color={C.linen} emissive={C.trim} emissiveIntensity={0.46} />
      </mesh>
      {[0,1,2,3].map(i => {
        const width = i % 2 ? D : W;
        const depth = i % 2 ? W : D;
        return <group key={i} rotation={[0,i*Math.PI/2,0]}>
          <mesh position={[0,4.6,-depth/2]}>
            <planeGeometry args={[width,4]} />
            <meshStandardMaterial color={C.linenFold} emissive={C.woodSeam} emissiveIntensity={0.28}/>
          </mesh>
          {[2.8,5.95,6.45].map(y=>
            <mesh key={y} position={[0,y,-depth/2+0.07]}>
              <boxGeometry args={[width,0.1,0.16]}/>
              <meshStandardMaterial color={C.gold}/>
            </mesh>)}
          {Array.from({length:width/4},(_,j)=>
            <mesh key={j} position={[j*4-width/2+2,4.35,-depth/2+0.04]}>
              <boxGeometry args={[0.12,3.1,0.12]}/>
              <meshStandardMaterial color={C.trim}/>
            </mesh>)}
        </group>
      })}
      {[-12,-8,-4,0,4,8,12].map(z=>
        <group key={z} position={[0,6.43,z]}>
          <mesh><boxGeometry args={[W,0.28,0.22]}/><meshStandardMaterial color={C.darkWood}/></mesh>
          <mesh position={[0,-0.15,0]}><boxGeometry args={[W,0.035,0.09]}/><meshBasicMaterial color={C.candle}/></mesh>
        </group>)}
    </group>
  )
}
function Hall() {
  const backSpans = wallSpans(W, [
    [-16.4, -13.6],
    [-2.8, 2.8],
    [13.6, 16.4],
  ]);
  const leftSpans = wallSpans(D, [
    [-6.4, -3.6],
    [4, 6],
  ]);
  const rightSpans = wallSpans(D, [[-6.4, -3.6]]);
  return (
    <group>
      <mesh position={[0,-0.28,0]} rotation={[-Math.PI/2,0,0]} receiveShadow>
        <planeGeometry args={[320,320]}/>
        <meshStandardMaterial color={C.sage}/>
      </mesh>
      <Box p={[0,-0.21,0]} s={[W+5,0.32,D+5]} color={C.marbleVein}/>
      <Floor />
      <Box p={[0, 1.3, D / 2]} s={[W, 2.6, 0.3]} color={C.wall} />
      {leftSpans.map(([z, length], i) => (
        <Box
          key={`left-${i}`}
          p={[-W / 2, 1.3, z]}
          s={[0.3, 2.6, length]}
          color={C.wall}
        />
      ))}
      {rightSpans.map(([z, length], i) => (
        <Box
          key={`right-${i}`}
          p={[W / 2, 1.3, z]}
          s={[0.3, 2.6, length]}
          color={C.wall}
        />
      ))}
      {backSpans.map(([x, length], i) => (
        <Box
          key={`back-${i}`}
          p={[x, 1.3, -D / 2]}
          s={[length, 2.6, 0.3]}
          color={C.wall}
        />
      ))}
      <GlassDoors p={[0, 0, -D / 2 + 0.16]} width={5.3} />
      <Garland x={0} z={-D / 2 + 0.3} y={2.65} w={5.8} />
      <Garland x={-2.95} z={-D / 2 + 0.28} y={1.3} w={0.5} />
      <Garland x={2.95} z={-D / 2 + 0.28} y={1.3} w={0.5} />
      <Window p={[-15, 1.4, -D / 2 + 0.17]} />
      <Window p={[15, 1.4, -D / 2 + 0.17]} />
      <Window p={[-W / 2 + 0.17, 1.4, -5]} side />
      <Window p={[W / 2 - 0.17, 1.4, -5]} side />
      <GlassDoors
        p={[-W / 2 + 0.16, 0, 5]}
        width={1.9}
        rotation={Math.PI / 2}
      />
      {[-W / 2, W / 2].map((x) => (
        <Box
          key={"t" + x}
          p={[x, 2.65, 0]}
          s={[0.34, 0.12, D]}
          color={C.wallEdge}
        />
      ))}
      {[-D / 2, D / 2].map((z) => (
        <Box
          key={"t" + z}
          p={[0, 2.65, z]}
          s={[W, 0.12, 0.34]}
          color={C.wallEdge}
        />
      ))}
    </group>
  );
}
function Stage({
  venue,
  world,
}: {
  venue: VenueMetadata;
  world: (x: number, y: number) => [number, number];
}) {
  const [x, z] = world(venue.stage.x, venue.stage.y),
    w = Math.max(6, (venue.stage.width * W) / venue.size.width),
    d = Math.max(2.6, (venue.stage.height * D) / venue.size.height);
  const shape = useMemo(() => {
    const s = new THREE.Shape(),
      a = w / 2,
      b = d / 2,
      c = 0.55;
    s.moveTo(-a + c, -b);
    s.lineTo(a - c, -b);
    s.lineTo(a, -b + c);
    s.lineTo(a, b - c);
    s.lineTo(a - c, b);
    s.lineTo(-a + c, b);
    s.lineTo(-a, b - c);
    s.lineTo(-a, -b + c);
    return s;
  }, [w, d]);
  return (
    <group position={[x, 0, z]}>
      <Box p={[0, 0.2, 0]} s={[w - 0.5, 0.4, d - 0.5]} color={C.darkWood} />
      <mesh position={[0, 0.41, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <shapeGeometry args={[shape]} />
        <meshStandardMaterial color={C.darkWood} roughness={0.48} />
      </mesh>
      <Box
        p={[0, 0.13, 0]}
        s={[w - 0.35, 0.08, d - 0.35]}
        color={C.gold}
      />
      <mesh position={[0, 0.46, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <shapeGeometry args={[shape]} />
        <meshStandardMaterial color={C.woodAlt} roughness={0.42} />
      </mesh>
      <Box
        p={[0, 0.12, d / 2 + 0.3]}
        s={[w * 0.7, 0.22, 0.5]}
        color={C.darkWood}
      />
      <Box
        p={[0, 0.04, d / 2 + 0.7]}
        s={[w * 0.7, 0.08, 0.5]}
        color={C.wood}
      />
      <Box p={[0, 0.9, 0]} s={[w * 0.72, 0.9, 1]} color={C.linen} />
      <Box
        p={[0, 1.36, 0]}
        s={[w * 0.74, 0.06, 1.05]}
        color={C.linenHighlight}
      />
      {[-1.15, 1.15].map((cx) => (
        <group key={cx}>
          <Box p={[cx, 0.64, -1.15]} s={[0.72, 0.18, 0.72]} color={C.linen} />
          <Box
            p={[cx, 1.03, -1.43]}
            s={[0.72, 0.62, 0.16]}
            color={C.linenHighlight}
          />
          {[-0.25, 0.25].map((legX) => (
            <Box
              key={legX}
              p={[cx + legX, 0.28, -1.15]}
              s={[0.055, 0.48, 0.055]}
              color={C.chairWood}
            />
          ))}
        </group>
      ))}
      {Array.from({ length: 9 }, (_, i) => (
        <Flowers key={i} p={[(i - 4) * w * 0.07, 1.42, 0]} scale={0.6} />
      ))}
      {[-1.7, 0, 1.7].map((x) => (
        <mesh key={x} position={[x, 1.43, 0.32]}>
          <cylinderGeometry args={[0.045, 0.05, 0.09, 10]} />
          <meshStandardMaterial
            color={C.candle}
            emissive={C.candle}
            emissiveIntensity={C.candleGlow}
          />
        </mesh>
      ))}
    </group>
  );
}
function MonogramDecal({ initials }: { initials: string }) {
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);
  useEffect(() => {
    let active = true;
    let createdTexture: THREE.CanvasTexture | null = null;
    void document.fonts.ready.then(() => {
      if (!active) return;
      const canvas = document.createElement("canvas");
      canvas.width = 1024;
      canvas.height = 512;
      const context = canvas.getContext("2d");
      if (!context) return;

      const family =
        getComputedStyle(document.documentElement)
          .getPropertyValue("--font-display")
          .trim() || "Georgia, serif";
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = C.gold;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.font = `600 250px ${family}`;
      context.fillText(initials, 512, 214);

      context.strokeStyle = C.gold;
      context.lineWidth = 3;
      context.lineCap = "round";
      context.beginPath();
      context.moveTo(390, 356);
      context.quadraticCurveTo(512, 395, 634, 356);
      context.stroke();
      for (const direction of [-1, 1]) {
        for (let index = 0; index < 4; index++) {
          const x = 512 + direction * (36 + index * 24);
          const y = 365 - index * 5;
          context.save();
          context.translate(x, y);
          context.rotate(direction * (0.32 + index * 0.08));
          context.beginPath();
          context.ellipse(0, 0, 8, 19, 0, 0, Math.PI * 2);
          context.stroke();
          context.restore();
        }
      }

      createdTexture = new THREE.CanvasTexture(canvas);
      createdTexture.colorSpace = THREE.SRGBColorSpace;
      createdTexture.anisotropy = 4;
      if (active) setTexture(createdTexture);
      else createdTexture.dispose();
    });
    return () => {
      active = false;
      createdTexture?.dispose();
    };
  }, [initials]);

  if (!texture) {
    return (
      <Text
        position={[0, 0.085, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        color={C.gold}
        fontSize={1.5}
        anchorX="center"
        anchorY="middle"
      >
        {initials}
      </Text>
    );
  }
  return (
    <mesh
      position={[0, 0.086, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      renderOrder={2}
    >
      <planeGeometry args={[4.8, 2.4]} />
      <meshBasicMaterial
        map={texture}
        transparent
        toneMapped={false}
        depthWrite={false}
      />
    </mesh>
  );
}
function DanceFloor({ initials }: { initials: string }) {
  return (
    <group>
      <Box
        p={[0, 0.04, 0]}
        s={[9, 0.06, 8.8]}
        color={C.marble}
        roughness={0.34}
      />
      {Array.from({ length: 8 }, (_, i) => (
        <React.Fragment key={i}>
          <Box
            p={[(i - 3.5) * 1.12, 0.075, 0]}
            s={[0.012, 0.004, 8.8]}
            color={C.marbleVein}
          />
          <Box
            p={[0, 0.075, (i - 3.5) * 1.1]}
            s={[9, 0.004, 0.012]}
            color={C.marbleVein}
          />
        </React.Fragment>
      ))}
      <MonogramDecal initials={initials} />
    </group>
  );
}
function FairyLights({ low }: { low: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const { curves, points } = useMemo(() => {
    const corners: Array<[number, number]> = [
      [-5, -5],
      [5, -5],
      [5, 5],
      [-5, 5],
    ];
    const runs = corners.map(([x, z], i) => {
      const [endX, endZ] = corners[(i + 1) % corners.length];
      return new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(x, 2.85, z),
        new THREE.Vector3((x + endX) / 2, 2.42, (z + endZ) / 2),
        new THREE.Vector3(endX, 2.85, endZ),
      );
    });
    const bulbs = runs.flatMap((curve) =>
      Array.from({ length: 20 }, (_, i) => {
        const point = curve.getPoint(i / 19);
        point.y -= 0.06;
        return [point.x, point.y, point.z] as P;
      }),
    );
    return { curves: runs, points: bulbs };
  }, []);
  useLayoutEffect(() => {
    const m = ref.current,
      d = new THREE.Object3D();
    if (!m) return;
    points.forEach((p, i) => {
      d.position.set(...p);
      d.updateMatrix();
      m.setMatrixAt(i, d.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  }, [points]);
  return (
    <group>
      {curves.map((curve, i) => (
        <mesh key={i} castShadow>
          <tubeGeometry args={[curve, 24, 0.012, 4, false]} />
          <meshStandardMaterial color={C.wire} metalness={0.28} roughness={0.55} />
        </mesh>
      ))}
      {[
        [-5, -5],
        [5, -5],
        [5, 5],
        [-5, 5],
      ].map(([x, z], i) => (
        <group key={i}>
          <mesh position={[x, 1.4, z]} castShadow>
            <cylinderGeometry args={[0.035, 0.05, 2.8, 8]} />
            <meshStandardMaterial
              color={C.gold}
              metalness={0.4}
              roughness={0.45}
            />
          </mesh>
          <mesh position={[x, 2.85, z]}>
            <sphereGeometry args={[0.085, 10, 8]} />
            <meshStandardMaterial color={C.gold} metalness={0.4} roughness={0.4} />
          </mesh>
        </group>
      ))}
      <instancedMesh ref={ref} args={[undefined, undefined, points.length]}>
        <sphereGeometry args={[0.065, 8, 6]} />
        <meshStandardMaterial
          color={C.amber}
          emissive={C.amber}
          emissiveIntensity={low ? 0.45 : C.fairy}
        />
      </instancedMesh>
      {!low &&
        [9, 29, 49, 69].map((i) => (
          <pointLight
            key={i}
            position={points[i]}
            color={C.amber}
            intensity={0.38}
            distance={4.5}
          />
        ))}
    </group>
  );
}
function Plants() {
  const spots: [number, number][] = [
    [-18, -12],
    [18, -12],
    [-18, 1],
    [18, 1],
    [-11, -12],
    [11, -12],
    [-8, 13],
    [8, 13],
  ];
  return (
    <group>
      {spots.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <mesh position={[0, 0.33, 0]}>
            <cylinderGeometry args={[0.36, 0.29, 0.65, 14]} />
            <meshStandardMaterial color={C.pot} roughness={0.78} />
          </mesh>
          <mesh position={[0, 0.66, 0]}>
            <cylinderGeometry args={[0.37, 0.34, 0.07, 14]} />
            <meshStandardMaterial color={C.gold} metalness={0.3} roughness={0.5} />
          </mesh>
          {[[-0.22, 0.9, 0], [0.2, 0.95, 0.04], [0, 1.18, 0.02]].map(
            ([x, y, z], leafIndex) => (
              <mesh key={leafIndex} position={[x, y, z]} castShadow>
                <sphereGeometry args={[leafIndex === 2 ? 0.48 : 0.43, 12, 9]} />
                <meshStandardMaterial
                  color={leafIndex % 2 ? C.sage : C.leaf}
                  roughness={0.88}
                />
              </mesh>
            ),
          )}
        </group>
      ))}
    </group>
  );
}
function LoungeCorner() {
  return (
    <group position={[-18.4, 0, 11.3]} scale={0.62}>
      <Box p={[0, 0.36, 1]} s={[3, 0.56, 1.05]} color={C.linen} />
      <Box
        p={[0, 0.78, 1.48]}
        s={[3, 0.82, 0.18]}
        color={C.linenHighlight}
      />
      {[-0.95, 0, 0.95].map((x) => (
        <Box
          key={x}
          p={[x, 0.68, 0.86]}
          s={[0.84, 0.13, 0.76]}
          color={C.linenFold}
        />
      ))}
      <Box p={[-1.2, 0.35, -0.7]} s={[1.05, 0.55, 1]} color={C.linen} />
      <Box
        p={[-1.2, 0.72, -1.12]}
        s={[1.05, 0.76, 0.17]}
        color={C.linenHighlight}
      />
      <Box p={[-1.69, 0.65, -0.7]} s={[0.14, 0.68, 1]} color={C.linen} />
      <Box p={[-0.71, 0.65, -0.7]} s={[0.14, 0.68, 1]} color={C.linen} />
      <mesh position={[0.3, 0.45, -0.5]}>
        <cylinderGeometry args={[0.48, 0.42, 0.12, 24]} />
        <meshStandardMaterial color={C.darkWood} roughness={0.45} />
      </mesh>
      <Flowers p={[0.3, 0.56, -0.5]} scale={0.52} />
    </group>
  );
}
function Bar() {
  return (
    <group position={[18.7, 0, 11.4]} rotation={[0, Math.PI / 2, 0]} scale={0.72}>
      <Box p={[0, 0.62, 0]} s={[5, 1.22, 1.15]} color={C.darkWood} />
      <Box
        p={[0, 1.28, 0]}
        s={[5.2, 0.12, 1.35]}
        color={C.marble}
        roughness={0.3}
      />
      <Box
        p={[0, 0.18, 0.6]}
        s={[4.7, 0.08, 0.07]}
        color={C.candle}
        emissive={C.candle}
      />
      {[-1.8, -0.95, -0.1, 0.75].map((x, i) => (
        <group key={i} position={[x, 1.36, -0.18]}>
          <mesh position={[0, 0.14, 0]}>
            <cylinderGeometry args={[0.09, 0.12, 0.28, 10]} />
            <meshStandardMaterial
              color={i % 2 ? C.sage : C.eucalyptus}
              roughness={0.3}
              metalness={0.12}
            />
          </mesh>
          <mesh position={[0, 0.31, 0]}>
            <cylinderGeometry args={[0.045, 0.09, 0.08, 10]} />
            <meshStandardMaterial color={C.gold} metalness={0.45} roughness={0.35} />
          </mesh>
        </group>
      ))}
      <mesh position={[1.65, 1.38, 0]}>
        <cylinderGeometry args={[0.055, 0.075, 0.18, 10]} />
        <meshStandardMaterial
          color={C.windowGlass}
          transparent
          opacity={0.7}
          roughness={0.15}
        />
      </mesh>
      <Flowers p={[2.0, 1.42, 0]} scale={0.62} />
    </group>
  );
}
function Lighting({ low }: { low: boolean }) {
  return (
    <>
      <hemisphereLight args={[C.daylight, C.darkWood, C.ambient]} />
      <ambientLight color={C.daylight} intensity={C.fill} />
      <directionalLight
        position={[-11, 17, -10]}
        color={C.amber}
        intensity={C.sun}
        castShadow={!low}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-25}
        shadow-camera-right={25}
        shadow-camera-top={22}
        shadow-camera-bottom={-22}
        shadow-radius={4}
      />
      {!low &&
        [
          [-14, -12],
          [14, -12],
          [-19, 4],
          [19, 4],
        ].map(([x, z], i) => (
          <pointLight
            key={i}
            position={[x, 2, z]}
            color={C.amber}
            intensity={0.38}
            distance={7}
          />
        ))}
    </>
  );
}
function WallSconces({ low }: { low: boolean }) {
  const positions: Array<{ p: P; side: boolean }> = [
    { p: [-W / 2 + 0.18, 1.9, 0], side: true },
    { p: [W / 2 - 0.18, 1.9, 0], side: true },
    { p: [-8, 1.9, D / 2 - 0.18], side: false },
    { p: [8, 1.9, D / 2 - 0.18], side: false },
  ];
  return (
    <group>
      {positions.map(({ p, side }, i) => {
        const inward = side ? (p[0] < 0 ? 1 : -1) : -1;
        return (
          <group
            key={i}
            position={p}
            rotation={[0, side ? Math.PI / 2 : 0, 0]}
          >
            <mesh position={[0, 0, inward * 0.08]}>
              <boxGeometry args={[0.24, 0.36, 0.1]} />
              <meshStandardMaterial
                color={C.gold}
                metalness={0.35}
                roughness={0.45}
              />
            </mesh>
            <mesh position={[0, 0, inward * 0.16]}>
              <sphereGeometry args={[0.13, 10, 8]} />
              <meshStandardMaterial
                color={C.candle}
                emissive={C.candle}
                emissiveIntensity={C.candleGlow}
              />
            </mesh>
            {!low && (
              <pointLight
                position={[0, 0, inward * 0.32]}
                color={C.amber}
                intensity={0.32}
                distance={5}
              />
            )}
          </group>
        );
      })}
    </group>
  );
}
type Seat = {
  x: number;
  z: number;
  a: number;
  scale: number;
  tableId: string;
  guest?: Guest;
  moved: boolean;
};
function Wheelchair({seat}: {seat: Seat}) {
  return (
    <group position={[seat.x, 0, seat.z]} rotation={[0, -seat.a, 0]} scale={seat.scale}>
      <Box p={[0, 0.4, 0]} s={[0.54, 0.1, 0.55]} color={C.guestWheelchair} />
      <Box p={[0.25, 0.7, 0]} s={[0.08, 0.6, 0.55]} color={C.teal} />
      {[-1, 1].map(side => (
        <group key={side} position={[0, 0, side * 0.32]}>
          <mesh position={[0.09, 0.34, 0]}>
            <torusGeometry args={[0.31, 0.035, 6, 24]} />
            <meshStandardMaterial color={C.wall} />
          </mesh>
          <mesh position={[-0.29, 0.1, 0]}>
            <torusGeometry args={[0.08, 0.024, 6, 12]} />
            <meshStandardMaterial color={C.wall} />
          </mesh>
          <Box p={[-0.29, 0.25, 0]} s={[0.04, 0.32, 0.04]} color={C.trim} />
        </group>
      ))}
    </group>
  );
}
function Chair({ seats }: { seats: Seat[] }) {
  const base = useRef<THREE.InstancedMesh>(null),
    back = useRef<THREE.InstancedMesh>(null),
    legs = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const d = new THREE.Object3D();
    seats.forEach((s, i) => {
      d.scale.set(s.scale, s.scale, s.scale);
      d.rotation.set(0, 0, 0);
      d.position.set(s.x, 0.37 * s.scale, s.z);
      d.updateMatrix();
      base.current?.setMatrixAt(i, d.matrix);
      d.position.set(
        s.x + Math.cos(s.a) * 0.23 * s.scale,
        0.69 * s.scale,
        s.z + Math.sin(s.a) * 0.23 * s.scale,
      );
      d.updateMatrix();
      back.current?.setMatrixAt(i, d.matrix);
      const tangentX = -Math.sin(s.a);
      const tangentZ = Math.cos(s.a);
      for (let leg = 0; leg < 4; leg++) {
        const radial = leg < 2 ? -0.2 : 0.2;
        const tangent = leg % 2 === 0 ? -0.2 : 0.2;
        d.scale.setScalar(s.scale);
        d.position.set(
          s.x + (Math.cos(s.a) * radial + tangentX * tangent) * s.scale,
          0.18 * s.scale,
          s.z + (Math.sin(s.a) * radial + tangentZ * tangent) * s.scale,
        );
        d.updateMatrix();
        legs.current?.setMatrixAt(i * 4 + leg, d.matrix);
      }
    });
    [base, back, legs].forEach((r) => {
      if (r.current) r.current.instanceMatrix.needsUpdate = true;
    });
  }, [seats]);
  return (
    <group>
      <instancedMesh
        ref={base}
        args={[undefined, undefined, seats.length]}
        castShadow
      >
        <cylinderGeometry args={[0.31, 0.33, 0.14, 14]} />
        <meshStandardMaterial color={C.linen} roughness={0.9} />
      </instancedMesh>
      <instancedMesh
        ref={back}
        args={[undefined, undefined, seats.length]}
        castShadow
      >
        <capsuleGeometry args={[0.25, 0.12, 4, 8]} />
        <meshStandardMaterial color={C.linenHighlight} roughness={0.86} />
      </instancedMesh>
      <instancedMesh ref={legs} args={[undefined, undefined, seats.length * 4]}>
        <cylinderGeometry args={[0.022, 0.026, 0.36, 6]} />
        <meshStandardMaterial color={C.chairWood} roughness={0.48} />
      </instancedMesh>
    </group>
  );
}
function PlaceSetting({ seats }: { seats: Seat[] }) {
  const charger = useRef<THREE.InstancedMesh>(null),
    plate = useRef<THREE.InstancedMesh>(null),
    napkin = useRef<THREE.InstancedMesh>(null),
    glass = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const d = new THREE.Object3D();
    seats.forEach((s, i) => {
      const x = s.x - Math.cos(s.a) * 0.52 * s.scale,
        z = s.z - Math.sin(s.a) * 0.52 * s.scale;
      d.scale.setScalar(s.scale);
      d.position.set(x, 0.82 * s.scale, z);
      d.updateMatrix();
      charger.current?.setMatrixAt(i, d.matrix);
      d.position.set(x, 0.83 * s.scale, z);
      d.updateMatrix();
      plate.current?.setMatrixAt(i, d.matrix);
      d.rotation.y = -s.a;
      d.position.set(x + 0.05 * s.scale, 0.85 * s.scale, z);
      d.updateMatrix();
      napkin.current?.setMatrixAt(i, d.matrix);
      d.rotation.y = 0;
      d.position.set(x - 0.18 * s.scale, 0.89 * s.scale, z);
      d.updateMatrix();
      glass.current?.setMatrixAt(i, d.matrix);
    });
    [charger, plate, napkin, glass].forEach((r) => {
      if (r.current) r.current.instanceMatrix.needsUpdate = true;
    });
  }, [seats]);
  return (
    <group>
      <instancedMesh ref={charger} args={[undefined, undefined, seats.length]}>
        <cylinderGeometry args={[0.19, 0.19, 0.022, 16]} />
        <meshStandardMaterial color={C.gold} metalness={0.32} roughness={0.44} />
      </instancedMesh>
      <instancedMesh ref={plate} args={[undefined, undefined, seats.length]}>
        <cylinderGeometry args={[0.165, 0.165, 0.025, 16]} />
        <meshStandardMaterial color={C.linenHighlight} roughness={0.28} />
      </instancedMesh>
      <instancedMesh ref={napkin} args={[undefined, undefined, seats.length]}>
        <boxGeometry args={[0.13, 0.02, 0.09]} />
        <meshStandardMaterial color={C.sage} roughness={0.92} />
      </instancedMesh>
      <instancedMesh ref={glass} args={[undefined, undefined, seats.length]}>
        <cylinderGeometry args={[0.045, 0.035, 0.09, 8]} />
        <meshStandardMaterial
          color={C.windowGlass}
          transparent
          opacity={0.62}
          roughness={0.16}
        />
      </instancedMesh>
    </group>
  );
}
function GuestTokens({ seats }: { seats: Seat[] }) {
  const tokens = useRef<THREE.InstancedMesh>(null);
  const outlines = useRef<THREE.InstancedMesh>(null);
  const movedRings = useRef<THREE.InstancedMesh>(null);
  const heads = useRef<THREE.InstancedMesh>(null);
  const bodies = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const d = new THREE.Object3D(),
      color = new THREE.Color();
    if (!tokens.current || !outlines.current || !movedRings.current || !heads.current || !bodies.current) return;
    const conflictGuests = new Set<string>();
    seats.forEach(({ guest }) => {
      if (!guest?.avoid_guest_ids.length) return;
      conflictGuests.add(guest.guest_id);
      guest.avoid_guest_ids.forEach((id) => conflictGuests.add(id));
    });
    seats.forEach((s, i) => {
      const guest = s.guest;
      const hasConflict = !!guest && conflictGuests.has(guest.guest_id);
      const category = guestColor(guest);
      const headColor = hasConflict ? C.conflict : category;
      d.rotation.set(-Math.PI / 2, 0, 0);
      d.position.set(s.x, 0.46 * s.scale, s.z);
      d.scale.setScalar(s.guest ? s.scale : 0.00001);
      d.updateMatrix();
      tokens.current!.setMatrixAt(i, d.matrix);
      tokens.current!.setColorAt(i, color.set(category));
      d.position.set(s.x, 0.47 * s.scale, s.z);
      d.scale.setScalar(s.guest ? s.scale : 0.00001);
      d.updateMatrix();
      outlines.current!.setMatrixAt(i, d.matrix);
      outlines.current!.setColorAt(
        i,
        color.set(hasConflict ? C.conflict : C.linenHighlight),
      );
      d.scale.setScalar(guest && s.moved ? s.scale : 0.00001);
      d.updateMatrix();
      movedRings.current!.setMatrixAt(i, d.matrix);
      d.rotation.set(0, 0, 0);
      d.scale.setScalar(guest ? s.scale : 0.00001);
      d.position.set(s.x, 0.88 * s.scale, s.z);
      d.updateMatrix();
      bodies.current!.setMatrixAt(i, d.matrix);
      d.position.set(s.x, 1.26 * s.scale, s.z);
      d.updateMatrix();
      heads.current!.setMatrixAt(i, d.matrix);
      heads.current!.setColorAt(i, color.set(headColor));
    });
    for (const mesh of [tokens.current, outlines.current, movedRings.current, heads.current, bodies.current]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }, [seats]);
  return (
    <group>
      <instancedMesh ref={tokens} args={[undefined, undefined, seats.length]}>
        <circleGeometry args={[0.16, 16]} />
        <meshBasicMaterial color={C.linenHighlight} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={outlines} args={[undefined, undefined, seats.length]}>
        <torusGeometry args={[0.18, 0.018, 5, 16]} />
        <meshBasicMaterial color={C.linenHighlight} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={movedRings} args={[undefined, undefined, seats.length]}>
        <torusGeometry args={[0.23, 0.022, 5, 16]} />
        <meshBasicMaterial color={C.teal} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={bodies} args={[undefined, undefined, seats.length]} castShadow>
        <cylinderGeometry args={[0.14, 0.23, 0.52, 8]} />
        <meshStandardMaterial color={C.linen} roughness={0.86} />
      </instancedMesh>
      <instancedMesh ref={heads} args={[undefined, undefined, seats.length]} castShadow>
        <sphereGeometry args={[0.2, 12, 10]} />
        <meshStandardMaterial color="#ffffff" roughness={0.72} />
      </instancedMesh>
    </group>
  );
}
function Centerpiece() {
  return (
    <group>
      <mesh position={[0, 0.9, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.28, 0.07, 6, 18]} />
        <meshStandardMaterial color={C.leaf} />
      </mesh>
      <Flowers p={[0, 0.95, 0]} scale={0.65} />
      {[-0.16, 0.16].map((x) => (
        <mesh key={x} position={[x, 1.03, 0]}>
          <cylinderGeometry args={[0.035, 0.04, 0.11, 8]} />
          <meshStandardMaterial
            color={C.candle}
            emissive={C.candle}
            emissiveIntensity={C.candleGlow}
          />
        </mesh>
      ))}
    </group>
  );
}
function RoundTable({
  t,
  p,
  scale,
  filledGuests,
  selected,
  hovered,
  changed,
  thermal,
  onHover,
  onSelect,
}: {
  t: Table;
  p: P;
  scale: number;
  filledGuests: number;
  selected: boolean;
  hovered: boolean;
  changed: boolean;
  thermal: boolean;
  onHover: (id: string | null, e?: ThreeEvent<PointerEvent>) => void;
  onSelect: (id: string) => void;
}) {
  const ring = useRef<THREE.Mesh>(null);
  const clothMaterial = useRef<THREE.MeshStandardMaterial>(null);
  const reduceMotion = useReducedMotion();
  const pulseTime = useRef(0);
  const emissiveTarget = useMemo(() => new THREE.Color(), []);
  const active = selected || hovered || changed;
  useFrame((_, delta) => {
    if (!reduceMotion) pulseTime.current += delta;
    if (ring.current) {
      ring.current.scale.setScalar(
        1 + Math.sin(pulseTime.current * 2.4) * 0.025,
      );
    }
    if (clothMaterial.current) {
      const ease = reduceMotion ? 1 : 1 - Math.exp(-delta / 0.22);
      clothMaterial.current.emissive.lerp(
        emissiveTarget.set(active ? C.teal : C.wall),
        ease,
      );
      const targetIntensity = selected
        ? 0.12
        : hovered
          ? 0.075
          : changed
            ? 0.045
            : 0;
      clothMaterial.current.emissiveIntensity +=
        (targetIntensity - clothMaterial.current.emissiveIntensity) * ease;
    }
  });
  return (
    <group
      position={p}
      scale={scale}
      onPointerOver={(event) => {
        event.stopPropagation();
        document.body.style.cursor = "pointer";
        onHover(t.table_id, event);
      }}
      onPointerMove={(event) => onHover(t.table_id, event)}
      onPointerOut={() => {
        document.body.style.cursor = "auto";
        onHover(null);
      }}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(t.table_id);
      }}
    >
      {active && (
        <Disc
          p={[0, 0.035, 0]}
          r={R * 1.36}
          color={C.teal}
          opacity={selected ? 0.2 : changed ? 0.12 : 0.1}
        />
      )}
      {selected && (
        <mesh
          ref={ring}
          position={[0, 0.055, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[R * 1.31, R * 1.36, 48]} />
          <meshBasicMaterial
            color={C.teal}
            transparent
            opacity={0.72}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
      <mesh
        position={[0, 0.41, 0]}
        castShadow
        receiveShadow
      >
        <cylinderGeometry args={[R, R + 0.12, 0.8, 32]} />
        <meshStandardMaterial
          ref={clothMaterial}
          color={
            thermal
              ? t.draught_risk > 0.35
                ? C.thermalCool
                : t.warmth_score >= 7.5
                  ? C.thermalWarm
                  : C.linen
              : C.linen
          }
          roughness={0.88}
          emissive={C.wall}
          emissiveIntensity={0}
        />
      </mesh>
      <mesh position={[0, 0.82, 0]}>
        <cylinderGeometry args={[R + 0.025, R + 0.025, 0.025, 24]} />
        <meshStandardMaterial color={thermal && t.draught_risk > 0.35 ? C.thermalCool
          : thermal && t.warmth_score >= 7.5 ? C.thermalWarm : C.linenHighlight} roughness={0.72} />
      </mesh>
      <Centerpiece />
      {(selected || hovered || changed) && (
        <Text
          position={[0, 1.05, -0.6]}
          rotation={[-Math.PI / 2, 0, 0]}
          color={C.darkWood}
          fontSize={0.18}
          anchorX="center"
        >
          {t.label || t.table_id}
        </Text>
      )}
      {(selected || changed) && (
        <Text
          position={[0, 1.12, 0.62]}
          rotation={[-Math.PI / 2, 0, 0]}
          color={C.teal}
          fontSize={0.16}
        >
          {filledGuests} guests
        </Text>
      )}
    </group>
  );
}
function ConflictArcs({
  guests,
  seats,
  visible,
}: {
  guests: Guest[];
  seats: Seat[];
  visible: boolean;
}) {
  const arcs = useMemo(() => {
    if (!visible) return [];
    const seatByGuest = new Map<string, Seat>();
    for (const seat of seats) {
      if (seat.guest) seatByGuest.set(seat.guest.guest_id, seat);
    }
    const out: THREE.Vector3[][] = [];
    for (const g of guests)
      for (const id of g.avoid_guest_ids) {
        if (g.guest_id > id) continue;
        const a = seatByGuest.get(g.guest_id);
        const b = seatByGuest.get(id);
        if (!a || !b) continue;
        out.push(
          new THREE.QuadraticBezierCurve3(
            new THREE.Vector3(a.x, 0.62 * a.scale, a.z),
            new THREE.Vector3(
              (a.x + b.x) / 2,
              1.6 * Math.max(a.scale, b.scale),
              (a.z + b.z) / 2,
            ),
            new THREE.Vector3(b.x, 0.62 * b.scale, b.z),
          ).getPoints(20),
        );
      }
    return out;
  }, [guests, seats, visible]);
  return (
    <group>
      {arcs.map((pts, i) => (
        <Line
          key={i}
          points={pts}
          color={C.conflict}
          lineWidth={1}
          dashed
          dashSize={0.22}
          gapSize={0.16}
        />
      ))}
    </group>
  );
}
function CameraRig({
  view,
  focus,
  controls,
}: {
  view: View;
  focus: [number, number] | null;
  controls: React.RefObject<OrbitControlsImpl | null>;
}) {
  const { camera, size } = useThree();
  const reduceMotion = useReducedMotion();
  const top = view === "top";
  const aspect = size.width / Math.max(1,size.height);
  const fit = Math.max(D+10,(W+5)/aspect)/(2*Math.tan(THREE.MathUtils.degToRad(29)));
  const selected = view === "focus" ? focus : null;
  useLayoutEffect(() => {
    const orbit = controls.current;
    if (!orbit) return;
    if (top) {
      orbit.target.set(0,0,0);
      camera.position.set(0,fit,0.01);
    } else if (selected) {
      const [x,z] = selected;
      orbit.target.set(x,0.8,z);
      camera.position.set(x+(x>0?-1.6:1.6),3.45,z+(z>0?-3.5:3.5));
    } else {
      orbit.target.set(0,0.85,-1);
      camera.position.set(0,4.3,12.8);
    }
    orbit.update();
  },[camera,controls,fit,selected,top]);
  // Apply bounds after OrbitControls updates, including inertial pan and zoom.
  useFrame(()=>{
    const orbit=controls.current;
    if (!orbit) return;
    const target=orbit.target;
    target.set(
      THREE.MathUtils.clamp(target.x,-W/2+1,W/2-1),
      top ? 0 : THREE.MathUtils.clamp(target.y,0,1.5),
      THREE.MathUtils.clamp(target.z,-D/2+1,D/2-1)
    );
    if (!top) {
      const p = camera.position;
      p.set(
        THREE.MathUtils.clamp(p.x,-W/2+0.6,W/2-0.6),
        THREE.MathUtils.clamp(p.y,1.65,5.7),
        THREE.MathUtils.clamp(p.z,-D/2+0.6,D/2-0.6)
      );
    }
    camera.lookAt(target);
  });
  return (
    <OrbitControls
      ref={controls}
      enableDamping={!reduceMotion}
      dampingFactor={0.08}
      minPolarAngle={0.001}
      maxPolarAngle={top?0.65:1.54}
      minDistance={top?6:1.5}
      maxDistance={top?Math.max(60,fit*1.2):32}
    />
  );
}
function AutoWalkRig({
  venue,
  tables,
  tableWorld,
  onComplete,
}: {
  venue: VenueMetadata;
  tables: Table[];
  tableWorld: (x: number, y: number) => [number, number];
  onComplete: () => void;
}) {
  const { camera } = useThree();
  const progress = useRef(0);
  const path = useMemo(() => {
    const aisle = [...venue.wheelchair_aisles].sort((a, b) => b.width - a.width)[0];
    const desiredY = aisle ? aisle.y + aisle.height / 2 : venue.size.height / 2;
    const rows = [...new Set(tables.map((table) => table.y))].sort((a, b) => a - b);
    const lanes = rows.slice(0, -1).map((row, index) => ({
      y: (row + rows[index + 1]) / 2,
      width: rows[index + 1] - row,
    }));
    // Aisle metadata is fixed, while custom halls can place a row inside it.
    const lane = lanes.sort(
      (a, b) => b.width - a.width || Math.abs(a.y - desiredY) - Math.abs(b.y - desiredY),
    )[0];
    const y = lane?.y ?? desiredY;
    const left = venue.size.width * 0.06;
    const right = venue.size.width * 0.94;
    const points = [left, (left + right) / 2, right].map((x) => {
      const [wx, wz] = tableWorld(x, y);
      return new THREE.Vector3(wx, 1.65, wz);
    });
    return new THREE.CatmullRomCurve3(points);
  }, [venue.wheelchair_aisles, venue.size, tables, tableWorld]);
  useFrame((_, delta) => {
    progress.current = Math.min(1, progress.current + Math.min(delta, 0.05) * 0.07);
    const position = path.getPointAt(progress.current);
    const ahead = path.getPointAt(Math.min(1, progress.current + 0.025));
    camera.position.copy(position);
    camera.lookAt(ahead.x, 1.5, ahead.z);
    if (progress.current === 1) onComplete();
  });
  return null;
}
function SpatialHallAudio({ enabled }: { enabled: boolean }) {
  const { camera, scene } = useThree();
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    const listener = new THREE.AudioListener();
    camera.add(listener);
    const context = listener.context;
    const length = context.sampleRate * 2;
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const samples = buffer.getChannelData(0);
    let filtered = 0;
    for (let i = 0; i < length; i++) {
      filtered = filtered * 0.985 + (Math.random() * 2 - 1) * 0.015;
      samples[i] = filtered * 0.25;
    }
    const sounds = [
      { position: [0, 1.5, D / 2 - 1] as const, volume: 0.22 },
      { position: [0, 1.5, -D / 3] as const, volume: 0.12 },
    ].map(({ position, volume }) => {
      const anchor = new THREE.Object3D();
      anchor.position.set(...position);
      const sound = new THREE.PositionalAudio(listener);
      sound.setBuffer(buffer);
      sound.setRefDistance(4);
      sound.setMaxDistance(18);
      sound.setLoop(true);
      sound.setVolume(volume);
      anchor.add(sound);
      scene.add(anchor);
      return { anchor, sound };
    });
    void context.resume().then(() => {
      if (!disposed) sounds.forEach(({ sound }) => sound.play());
    }).catch(() => {
      // The browser may block audio until a later user gesture.
    });
    return () => {
      disposed = true;
      sounds.forEach(({ anchor, sound }) => {
        if (sound.isPlaying) sound.stop();
        scene.remove(anchor);
      });
      camera.remove(listener);
    };
  }, [camera, enabled, scene]);
  return null;
}
function WalkRig({
  tables,
  venue,
  world,
  tableWorld,
  tableScale,
  controls,
  active,
  onLockChange,
  onAim,
  onInspect,
}: {
  tables: Table[];
  venue: VenueMetadata;
  world: (x: number, y: number) => [number, number];
  tableWorld: (x: number, y: number) => [number, number];
  tableScale: number;
  controls: React.RefObject<PointerLockControlsImpl | null>;
  active: boolean;
  onLockChange: (locked: boolean) => void;
  onAim: (tableId: string | null) => void;
  onInspect: (tableId: string) => void;
}) {
  const { camera } = useThree();
  const keys = useRef(new Set<string>());
  const aimed = useRef<string | null>(null);
  const aimElapsed = useRef(0);
  const forward = useRef(new THREE.Vector3());
  const right = useRef(new THREE.Vector3());
  const movement = useRef(new THREE.Vector3());
  const tablePositions = useMemo(
    () => tables.map((t) => ({ id: t.table_id, point: tableWorld(t.x, t.y) })),
    [tables, tableWorld],
  );
  const stage = useMemo(() => world(venue.stage.x, venue.stage.y), [venue.stage, world]);
  const stageHalfWidth = Math.max(6, (venue.stage.width * W) / venue.size.width) / 2;
  const stageHalfDepth = Math.max(2.6, (venue.stage.height * D) / venue.size.height) / 2;
  const isWalkPositionClear = useCallback(
    (x: number, z: number) =>
      x > -W / 2 + 0.7 &&
      x < W / 2 - 0.7 &&
      z > -D / 2 + 0.7 &&
      z < D / 2 - 0.7 &&
      !(
        Math.abs(x - stage[0]) < stageHalfWidth + 0.4 &&
        Math.abs(z - stage[1]) < stageHalfDepth + 0.45
      ) &&
      tablePositions.every(
        ({ point }) => Math.hypot(x - point[0], z - point[1]) > 1.85 * tableScale + 0.35,
      ),
    [stage, stageHalfWidth, stageHalfDepth, tablePositions, tableScale],
  );
  const spawn = useMemo(() => {
    const doorPoints = venue.doors.map((door) => world(door.x, door.y));
    const doorCenter = doorPoints.length
      ? doorPoints.reduce(
          (center, point) => [center[0] + point[0], center[1] + point[1]],
          [0, 0],
        ).map((coordinate) => coordinate / doorPoints.length)
      : [0, D / 2];
    const preferredX = doorCenter[0];
    const preferredZ =
      doorCenter[1] - (Math.sign(doorCenter[1]) || 1) * 2;
    let best: [number, number] = [0, preferredZ];
    let bestDistance = Infinity;
    for (let x = -W / 2 + 1; x <= W / 2 - 1; x += 0.5) {
      for (let z = -D / 2 + 1; z <= D / 2 - 1; z += 0.5) {
        if (!isWalkPositionClear(x, z)) continue;
        const distance = Math.hypot(x - preferredX, z - preferredZ);
        if (distance < bestDistance) {
          best = [x, z];
          bestDistance = distance;
        }
      }
    }
    return best;
  }, [isWalkPositionClear, venue.doors, world]);

  React.useEffect(() => {
    const pressedKeys = keys.current;
    camera.position.set(spawn[0], 1.65, spawn[1]);
    camera.lookAt(0, 1.55, 0);
    const down = (event: KeyboardEvent) => {
      if (!active) return;
      if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight"].includes(event.code)) {
        event.preventDefault();
        keys.current.add(event.code);
      }
      if (event.code === "KeyE" && controls.current?.isLocked && aimed.current) {
        event.preventDefault();
        onInspect(aimed.current);
        controls.current.unlock();
      }
    };
    const up = (event: KeyboardEvent) => keys.current.delete(event.code);
    document.addEventListener("keydown", down);
    document.addEventListener("keyup", up);
    return () => {
      document.removeEventListener("keydown", down);
      document.removeEventListener("keyup", up);
      pressedKeys.clear();
      onAim(null);
    };
  }, [active, camera, controls, onAim, onInspect, spawn]);

  useFrame((_, delta) => {
    if (!active) return;
    const k = keys.current;
    camera.getWorldDirection(forward.current);
    forward.current.y = 0;
    forward.current.normalize();
    right.current.crossVectors(forward.current, new THREE.Vector3(0, 1, 0)).normalize();
    movement.current.set(0, 0, 0);
    if (k.has("KeyW") || k.has("ArrowUp")) movement.current.add(forward.current);
    if (k.has("KeyS") || k.has("ArrowDown")) movement.current.sub(forward.current);
    if (k.has("KeyD") || k.has("ArrowRight")) movement.current.add(right.current);
    if (k.has("KeyA") || k.has("ArrowLeft")) movement.current.sub(right.current);
    if (movement.current.lengthSq()) {
      const speed = k.has("ShiftLeft") || k.has("ShiftRight") ? 6 : 3.7;
      movement.current.normalize().multiplyScalar(speed * Math.min(delta, 0.05));
      const x = camera.position.x + movement.current.x;
      if (isWalkPositionClear(x, camera.position.z)) camera.position.setX(x);
      const z = camera.position.z + movement.current.z;
      if (isWalkPositionClear(camera.position.x, z)) camera.position.setZ(z);
    }
    camera.position.setY(1.65);
    aimElapsed.current += delta;
    if (aimElapsed.current < 0.12) return;
    aimElapsed.current = 0;
    camera.getWorldDirection(forward.current);
    let target: string | null = null;
    let nearest = Infinity;
    for (const { id, point } of tablePositions) {
      const to = new THREE.Vector3(point[0] - camera.position.x, 0.85 - camera.position.y, point[1] - camera.position.z);
      const distance = to.length();
      if (distance < 6 && distance < nearest && to.normalize().dot(forward.current) > 0.94) {
        nearest = distance;
        target = id;
      }
    }
    if (target !== aimed.current) {
      aimed.current = target;
      onAim(target);
    }
  });
  return (
    <PointerLockControls
      ref={controls}
      onLock={() => onLockChange(true)}
      onUnlock={() => { keys.current.clear(); onLockChange(false); }}
    />
  );
}
function SelectedLeader({
  focus,
  onPosition,
}: {
  focus: [number, number] | null;
  onPosition: (p: [number, number] | null) => void;
}) {
  const { camera, size } = useThree();
  const elapsed = useRef(0);
  useFrame((_, delta) => {
    elapsed.current += delta;
    if (elapsed.current < 0.09) return;
    elapsed.current = 0;
    if (!focus) {
      onPosition(null);
      return;
    }
    const v = new THREE.Vector3(focus[0], 1, focus[1]).project(camera);
    onPosition(
      v.z < 1
        ? [(v.x * 0.5 + 0.5) * size.width, (-v.y * 0.5 + 0.5) * size.height]
        : null,
    );
  });
  return null;
}
function Scene({
  props,
  low,
  view,
  hover,
  onHover,
  controls,
  walkControls,
  walkActive,
  audioEnabled,
  onWalkLockChange,
  onAim,
  onLeader,
  onAutoWalkComplete,
}: {
  props: Props;
  low: boolean;
  view: View;
  hover: string | null;
  onHover: (id: string | null, e?: ThreeEvent<PointerEvent>) => void;
  controls: React.RefObject<OrbitControlsImpl | null>;
  walkControls: React.RefObject<PointerLockControlsImpl | null>;
  walkActive: boolean;
  audioEnabled: boolean;
  onWalkLockChange: (locked: boolean) => void;
  onAim: (tableId: string | null) => void;
  onLeader: (p: [number, number] | null) => void;
  onAutoWalkComplete: () => void;
}) {
  const {
    tables,
    guests,
    venue,
    movedGuests,
    thermalView,
    uncleRadar,
    selectedTableId,
    onSelectTable,
  } = props;
  const world = useCallback(
    (x: number, y: number): [number, number] => [
      ((x - venue.size.width / 2) * W) / venue.size.width,
      ((y - venue.size.height / 2) * D) / venue.size.height,
    ],
    [venue.size],
  );
  // Keep the same coordinates when a table goes into or out of reserve.
  const { layoutTables } = props;
  const tableWorld = useMemo(() => {
    if (!layoutTables.length) return world;
    const positions = layoutTables.map((table) => world(table.x, table.y));
    const xs = positions.map(([x]) => x);
    const zs = positions.map(([, z]) => z);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const rows = new Map<number, number>();
    layoutTables.forEach((table) => rows.set(table.y, (rows.get(table.y) ?? 0) + 1));
    const columns = Math.max(...rows.values());
    const xSpan = maxX - minX, zSpan = maxZ - minZ;
    // Bring sparse layouts in from the hall corners; keep dense layouts' spacing.
    const xFactor = xSpan ? Math.min(1, Math.max(17, (columns - 1) * 4.6) / xSpan) : 1;
    const zFactor = zSpan ? Math.min(1, Math.max(15, (rows.size - 1) * 5.1) / zSpan) : 1;
    const centerX = (minX + maxX) / 2, centerZ = (minZ + maxZ) / 2;
    return (x: number, y: number): [number, number] => {
      const [wx, wz] = world(x, y);
      return [centerX + (wx - centerX) * xFactor, centerZ + (wz - centerZ) * zFactor];
    };
  }, [layoutTables, world]);
  const grouped = useMemo(() => {
    const m = new Map<string, Guest[]>();
    guests.forEach((g) => {
      if (g.current_table_id) {
        const a = m.get(g.current_table_id) || [];
        a.push(g);
        m.set(g.current_table_id, a);
      }
    });
    for (const a of m.values())
      a.sort((x, y) => x.guest_id.localeCompare(y.guest_id));
    return m;
  }, [guests]);
  const moved = useMemo(
    () => new Set(movedGuests.map((g) => g.guest_id)),
    [movedGuests],
  );
  const changedTables = useMemo(() => {
    const ids = new Set<string>();
    movedGuests.forEach((move) => {
      ids.add(move.to_table_id);
      if (move.from_table_id) ids.add(move.from_table_id);
    });
    return ids;
  }, [movedGuests]);
  // Custom halls can pack up to 80 tables into the same footprint.
  const tableScale = useMemo(() => {
    const positions = layoutTables.map((t) => tableWorld(t.x, t.y));
    let closest = Infinity;
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        closest = Math.min(
          closest,
          Math.hypot(
            positions[i][0] - positions[j][0],
            positions[i][1] - positions[j][1],
          ),
        );
      }
    }
    // Two chair rings span about 3.7 scaled units; leave a 1.2-unit passage.
    return Math.min(1, Math.max(0.24, (closest - 1.2) / 3.7));
  }, [layoutTables, tableWorld]);
  const seats = useMemo(
    () =>
      tables.flatMap((t) => {
        const gs = grouped.get(t.table_id) || [],
          [x, z] = tableWorld(t.x, t.y);
        return tablePlaces(t, gs).map(({angle: a, guest: g}) => {
          return {
            x: x + Math.cos(a) * 1.38 * tableScale,
            z: z + Math.sin(a) * 1.38 * tableScale,
            a,
            scale: tableScale,
            tableId: t.table_id,
            guest: g,
            moved: !!g && moved.has(g.guest_id),
          };
        });
      }),
    [tables, grouped, tableWorld, moved, tableScale],
  );
  const standardSeats = useMemo(() => seats.filter(s => !s.guest?.needs_wheelchair), [seats]);
  const focus = useMemo(() => {
    const t = tables.find((t) => t.table_id === selectedTableId);
    return t ? tableWorld(t.x, t.y) : null;
  }, [tables, selectedTableId, tableWorld]);
  const initials = (props.coupleNames || ["C", "T"])
    .map((name) => name.trim().charAt(0).toUpperCase())
    .join(" & ");
  const inspect = useCallback((id: string) => {
    onSelectTable(id);
    if (view === "walk") walkControls.current?.unlock();
  }, [onSelectTable, view, walkControls]);
  return (
    <>
      <color attach="background" args={[C.canvasBackdrop]} />
      <Lighting low={low} />
      <SpatialHallAudio enabled={audioEnabled} />
      <Hall />
      {view !== "top" && <Canopy />}
      <WallSconces low={low} />
      <Stage venue={venue} world={world} />
      <DanceFloor initials={initials} />
      <FairyLights low={low} />
      <Plants />
      <LoungeCorner />
      <Bar />
      <Chair seats={standardSeats} />
      {seats.map(s => s.guest?.needs_wheelchair &&
        <Wheelchair key={s.guest.guest_id} seat={s} />)}
      <PlaceSetting seats={seats} />
      <GuestTokens seats={seats} />
      {selectedTableId &&
        seats
          .filter((s) => s.tableId === selectedTableId && s.guest)
          .map((s) => (
            <Text
              key={s.guest!.guest_id}
              position={[s.x, 0.5 * s.scale, s.z]}
              rotation={[-Math.PI / 2, 0, 0]}
              color={C.darkWood}
              fontSize={0.13 * s.scale}
              anchorX="center"
            >
              {s
                .guest!.name.split(" ")
                .map((n) => n[0])
                .slice(0, 2)
                .join("")}
            </Text>
          ))}
      {tables.map((t) => {
        const filledGuests = grouped.get(t.table_id)?.length ?? 0;
        if (filledGuests === 0 && selectedTableId !== t.table_id) return null;
        const [x, z] = tableWorld(t.x, t.y);
        return (
          <RoundTable
            key={t.table_id}
            t={t}
            p={[x, 0, z]}
            scale={tableScale}
            filledGuests={filledGuests}
            selected={selectedTableId === t.table_id}
            hovered={hover === t.table_id}
            changed={changedTables.has(t.table_id)}
            thermal={thermalView}
            onHover={onHover}
            onSelect={inspect}
          />
        );
      })}
      <ConflictArcs
        guests={guests}
        seats={seats}
        visible={uncleRadar}
      />
      <SelectedLeader focus={view === "walk" || view === "autowalk" ? null : focus} onPosition={onLeader} />
      {view === "walk" ? (
        <WalkRig
          tables={tables}
          venue={venue}
          world={world}
          tableWorld={tableWorld}
          tableScale={tableScale}
          controls={walkControls}
          active={walkActive}
          onLockChange={onWalkLockChange}
          onAim={onAim}
          onInspect={inspect}
        />
      ) : view === "autowalk" ? (
        <AutoWalkRig venue={venue} tables={tables} tableWorld={tableWorld} onComplete={onAutoWalkComplete} />
      ) : (
        <CameraRig key={view} view={view} focus={focus} controls={controls} />
      )}
    </>
  );
}
export function ThreeFloorMap(props: Props) {
  const [view, setView] = useState<View>("overview"),
    [low, setLow] = useState(false),
    [audioEnabled, setAudioEnabled] = useState(false),
    [hover, setHover] = useState<string | null>(null),
    [walkLocked, setWalkLocked] = useState(false),
    [walkActive, setWalkActive] = useState(false),
    [aimedTableId, setAimedTableId] = useState<string | null>(null),
    [tip, setTip] = useState<[number, number]>([0, 0]),
    [leader, setLeader] = useState<[number, number] | null>(null);
  const controls = useRef<OrbitControlsImpl>(null),
    walkControls = useRef<PointerLockControlsImpl>(null),
    hovered = props.tables.find((t) => t.table_id === hover);
  const hoveredGuests = hovered
    ? props.guests.filter((guest) => guest.current_table_id === hovered.table_id)
    : [];
  const guestCount = hoveredGuests.length;
  const occupiedUnits = hoveredGuests.reduce(
    (sum, guest) => sum + guest.seat_units,
    0,
  );
  const onHover = (id: string | null, e?: ThreeEvent<PointerEvent>) => {
    setHover(id);
    if (e) setTip([e.nativeEvent.offsetX, e.nativeEvent.offsetY]);
  };
  const changeView = (next: View) => {
    if (view === "walk") {
      walkControls.current?.unlock();
      setWalkActive(false);
    }
    setAimedTableId(null);
    setView(next);
  };
  useEffect(
    () => () => {
      document.body.style.cursor = "auto";
    },
    [],
  );
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ backgroundColor: C.canvasBackdrop }}
    >
      <Canvas
        shadows={low ? false : "percentage"}
        dpr={[1, 2]}
        camera={{ position: [0, 4.3, 12.8], fov: 58, near: 0.05, far: 350 }}
        gl={{
          antialias: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.15,
        }}
      >
        <Scene
          props={props}
          low={low}
          view={view}
          hover={hover}
          onHover={onHover}
          controls={controls}
          walkControls={walkControls}
          walkActive={walkActive}
          audioEnabled={audioEnabled}
          onWalkLockChange={setWalkLocked}
          onAim={setAimedTableId}
          onLeader={setLeader}
          onAutoWalkComplete={() => setView("overview")}
        />
      </Canvas>
      {leader && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
          <line
            x1={leader[0]}
            y1={leader[1]}
            x2="100%"
            y2="70"
            stroke={C.teal}
            strokeWidth="2"
            strokeDasharray="6 6"
            className="venue-leader"
          />
        </svg>
      )}
      <div className="camera-tools" role="group" aria-label="3D view controls">
        {(["top", "overview"] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
          onClick={() => changeView(v)}
            className={`rounded-lg px-3 py-1.5 font-semibold transition-colors duration-200 ${view === v ? "bg-[var(--wine)] text-white" : "text-[var(--ink)] hover:bg-[var(--paper)]"}`}
          >
            {v === "top" ? "Bird's-eye view" : "Perspective"}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={view === "walk"}
          onClick={() => changeView("walk")}
          className={`rounded-lg px-3 py-1.5 font-semibold transition-colors duration-200 ${view === "walk" ? "bg-[var(--wine)] text-white" : "text-[var(--ink)] hover:bg-[var(--paper)]"}`}
        >
          Walk (WASD)
        </button>
        <button
          type="button"
          aria-pressed={view === "autowalk"}
          onClick={() => changeView("autowalk")}
          className={`rounded-lg px-3 py-1.5 font-semibold transition-colors duration-200 ${view === "autowalk" ? "bg-[var(--wine)] text-white" : "text-[var(--ink)] hover:bg-[var(--paper)]"}`}
        >
          Aisle tour
        </button>
        <select
          aria-label="Fly to table"
          value={view === "focus" ? props.selectedTableId ?? "" : ""}
          onChange={(event) => {
            if (!event.target.value) return;
            props.onSelectTable(event.target.value);
            changeView("focus");
          }}
          className="max-w-40 rounded-lg border border-[var(--rule)] bg-[var(--surface)] px-2 py-1.5 font-semibold text-[var(--ink)]"
        >
          <option value="">Table…</option>
          {props.tables.map((table) => (
            <option key={table.table_id} value={table.table_id}>
              {table.table_id} · {table.zone}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-pressed={audioEnabled}
          onClick={() => {
            setAudioEnabled((enabled) => !enabled);
          }}
          className={`rounded-lg px-3 py-1.5 font-semibold transition-colors duration-200 ${audioEnabled ? "bg-[var(--wine)] text-white" : "text-[var(--ink)] hover:bg-[var(--paper)]"}`}
        >
          <span className="max-sm:sr-only">Spatial </span>Audio {audioEnabled ? "on" : "off"}
        </button>
        <button
          type="button"
          disabled={!props.selectedTableId}
          onClick={() => changeView("focus")}
          className="rounded-lg px-3 py-1.5 font-semibold text-[var(--ink)] transition-colors duration-200 hover:bg-[var(--paper)] disabled:opacity-40"
        >
          Focus table
        </button>
        <label className="flex cursor-pointer items-center gap-1 px-2 text-[var(--ink)]">
          <input
            type="checkbox"
            checked={low}
            onChange={(e) => setLow(e.target.checked)}
          />
          Low quality
        </label>
      </div>
      {view === "autowalk" && (
        <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-[#e5c995] bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white shadow-xl">
          <span>Touring the central aisle</span>
          <button type="button" onClick={() => changeView("overview")} className="rounded-md border border-white/30 px-2 py-1 hover:bg-white/10">
            Stop tour
          </button>
        </div>
      )}
      {view === "walk" && (
        <>
          <div className="pointer-events-none absolute left-1/2 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_5px_#000]" />
          {!walkActive ? (
            <button
              type="button"
              onClick={() => setWalkActive(true)}
              className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-xl border border-[#e5c995] bg-[var(--ink)] px-5 py-3 text-center text-sm font-semibold text-white shadow-xl hover:bg-[#564035]"
            >
              Click to walk · WASD / arrows to move
            </button>
          ) : (
            <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-white/20 bg-[var(--ink)] px-3 py-2 text-center text-xs text-white shadow-lg">
              <span>
                {walkLocked && aimedTableId
                  ? `Table ${aimedTableId} · E or click to inspect`
                  : "WASD / arrows move · Shift faster"}
              </span>
              {!walkLocked && (
                <button
                  type="button"
                  onClick={() => walkControls.current?.lock()}
                  className="rounded-md border border-white/30 px-2 py-1 hover:bg-white/10"
                >
                  Capture mouse
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  walkControls.current?.unlock();
                  setWalkActive(false);
                }}
                className="rounded-md border border-white/30 px-2 py-1 hover:bg-white/10"
              >
                Pause
              </button>
            </div>
          )}
        </>
      )}
      {hovered && (
        <div
          className="pointer-events-none absolute rounded-lg border border-teal-700/40 bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)] shadow-lg"
          style={{
            left: `clamp(4px, ${tip[0] + 15}px, 100% - 226px)`,
            maxWidth: "min(220px, 90%)",
            top: `min(${tip[1] + 15}px, 100% - 74px)`,
            transition: "opacity 220ms ease, transform 220ms ease",
          }}
        >
          {hovered.label} · {guestCount} guests · {occupiedUnits}/
          {Math.floor(hovered.max_slot_units)} seat units
        </div>
      )}
    </div>
  );
}
