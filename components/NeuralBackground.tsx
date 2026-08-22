"use client";

import { useEffect, useRef } from "react";

type NeuralBackgroundProps = {
  typingTick: number;
  processing: boolean;
};

type Node = {
  x: number;
  y: number;
  radius: number;
  glow: number;
  parent: number | null;
  children: number[];
  depth: number;
  heading: number;
  revealed: boolean;
  appear: number;
  pruning: boolean;
  pop: number;
};

type Edge = {
  from: number;
  to: number;
  phase: number;
  grow: number;
  pruning: boolean;
  tree: boolean;
};

type Pulse = {
  from: number;
  to: number;
  startedAt: number;
  duration: number;
  hopsLeft: number;
};

type Graph = {
  nodes: Node[];
  edges: Edge[];
  width: number;
  height: number;
};

const EDGE_COLOR = "#d1d5db"; // gray-300
const BODY_COLOR = "#d1d5db"; // gray-300
const NUCLEUS_COLOR = "#6b7280"; // gray-500
const PULSE_COLOR = "#4b5563"; // gray-600
const PULSE_DURATION_MS = 600;
const PROCESSING_GROW_MS = 200;
const MAX_PULSES = 40;
const DENDRITE_GROW_S = 0.9;
const PRUNE_DURATION_S = 0.4;
const POP_DURATION_S = 0.28;
const IDLE_MS = 900;
const FIBER_STEPS = 10;
const STRAND_COUNT = 3;
const STRAND_AMPLITUDE = [3.2, 4.8, 3.8];
const STRAND_OFFSET = [-1.8, 0, 1.8];
const MAX_SOMAS = 68;
const MARGIN = 24;
const MIN_SOMA_GAP = 70;
const MIN_STEP = 130;
const MAX_STEP = 220;
const NEARBY_CHANCE = 0.1;
const LEAF_GROW_CHANCE = 0.9;
const HEADING_WANDER = 0.95;

function emptyGraph(width: number, height: number): Graph {
  return { nodes: [], edges: [], width, height };
}

function strokeFiber(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  phase: number,
  grow: number,
) {
  if (grow <= 0) {
    return;
  }

  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;

  ctx.lineWidth = 1.15;
  ctx.strokeStyle = EDGE_COLOR;

  for (let strand = 0; strand < STRAND_COUNT; strand++) {
    ctx.beginPath();
    const amplitude = STRAND_AMPLITUDE[strand];
    const offset = STRAND_OFFSET[strand];
    const strandPhase = phase + strand * 0.9;
    for (let step = 0; step <= FIBER_STEPS; step++) {
      const t = (step / FIBER_STEPS) * grow;
      const wave = Math.sin(t * Math.PI * 3 + strandPhase) * amplitude;
      const x = x0 + dx * t + nx * (wave + offset);
      const y = y0 + dy * t + ny * (wave + offset);
      if (step === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }
}

function somaBlobRadius(angle: number, bodyRadius: number, phase: number): number {
  const lobes =
    Math.sin(angle * 2 + phase) * 0.45 +
    Math.sin(angle * 3 + phase * 1.6) * 0.3 +
    Math.sin(angle * 5 + phase * 0.8) * 0.2;
  return bodyRadius * (0.75 + 0.25 * lobes);
}

function pathSomaBlob(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  bodyRadius: number,
  phase: number,
) {
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const radius = somaBlobRadius(angle, bodyRadius, phase);
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
}

function strokeBodyFibers(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  phase: number,
) {
  ctx.save();
  ctx.beginPath();
  pathSomaBlob(ctx, x, y, radius, phase);
  ctx.clip();
  ctx.strokeStyle = EDGE_COLOR;
  ctx.lineWidth = 0.8;
  const chords = 5;
  for (let i = 0; i < chords; i++) {
    const angle = phase + i * 0.85;
    const span = radius * 1.5;
    const ox = Math.cos(angle) * radius * 0.25;
    const oy = Math.sin(angle) * radius * 0.25;
    const tx = Math.cos(angle);
    const ty = Math.sin(angle);
    const nx = -ty;
    const ny = tx;
    ctx.beginPath();
    for (let step = 0; step <= 8; step++) {
      const t = step / 8;
      const along = (t - 0.5) * span;
      const wave = Math.sin(t * Math.PI * 3 + phase + i) * (radius * 0.18);
      const px = x + ox + tx * along + nx * wave;
      const py = y + oy + ty * along + ny * wave;
      if (step === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

function treeEdgeTo(graph: Graph, child: number): Edge | undefined {
  return graph.edges.find((edge) => edge.tree && edge.to === child);
}

function hasEdge(graph: Graph, a: number, b: number): boolean {
  return graph.edges.some(
    (edge) =>
      (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a),
  );
}

function isSettled(graph: Graph, index: number): boolean {
  const node = graph.nodes[index];
  if (!node?.revealed) {
    return false;
  }
  if (node.parent === null) {
    return node.appear >= 1;
  }
  const edge = treeEdgeTo(graph, index);
  return !!edge && edge.grow >= 1 && !edge.pruning;
}

function revealedCount(graph: Graph): number {
  return graph.nodes.filter((node) => node.revealed).length;
}

function tooClose(graph: Graph, x: number, y: number): boolean {
  return graph.nodes.some(
    (node) =>
      node.revealed && Math.hypot(node.x - x, node.y - y) < MIN_SOMA_GAP,
  );
}

function randomSomaRadius(): number {
  const roll = Math.random();
  if (roll < 0.15) {
    return 5 + Math.random() * 2;
  }
  if (roll < 0.85) {
    return 8 + Math.random() * 3;
  }
  return 13 + Math.random() * 3;
}

function addNode(
  graph: Graph,
  x: number,
  y: number,
  parent: number | null,
  heading: number,
  instant: boolean,
): number {
  const id = graph.nodes.length;
  graph.nodes.push({
    x,
    y,
    radius: randomSomaRadius(),
    glow: 0,
    parent,
    children: [],
    depth: parent === null ? 0 : graph.nodes[parent].depth + 1,
    heading,
    revealed: true,
    appear: parent === null ? (instant ? 1 : 0) : 0,
    pruning: false,
    pop: 0,
  });
  if (parent !== null) {
    graph.nodes[parent].children.push(id);
    graph.edges.push({
      from: parent,
      to: id,
      phase: Math.random() * Math.PI * 2,
      grow: instant ? 1 : 0,
      pruning: false,
      tree: true,
    });
  }
  return id;
}

function addLink(
  graph: Graph,
  from: number,
  to: number,
  instant: boolean,
) {
  graph.edges.push({
    from,
    to,
    phase: Math.random() * Math.PI * 2,
    grow: instant ? 1 : 0,
    pruning: false,
    tree: false,
  });
}

function randomEdgeSpawn(
  width: number,
  height: number,
): { x: number; y: number; heading: number } {
  const edge = Math.floor(Math.random() * 4);
  if (edge === 0) {
    return {
      x: MARGIN + Math.random() * (width - MARGIN * 2),
      y: MARGIN,
      heading: Math.PI / 2,
    };
  }
  if (edge === 1) {
    return {
      x: width - MARGIN,
      y: MARGIN + Math.random() * (height - MARGIN * 2),
      heading: Math.PI,
    };
  }
  if (edge === 2) {
    return {
      x: MARGIN + Math.random() * (width - MARGIN * 2),
      y: height - MARGIN,
      heading: -Math.PI / 2,
    };
  }
  return {
    x: MARGIN,
    y: MARGIN + Math.random() * (height - MARGIN * 2),
    heading: 0,
  };
}

function settledNodes(graph: Graph): number[] {
  return graph.nodes
    .map((_, index) => index)
    .filter((index) => isSettled(graph, index));
}

function isOnScreen(graph: Graph, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x <= graph.width && y <= graph.height;
}

function spawnOrigin(graph: Graph, instant: boolean): boolean {
  const point = randomEdgeSpawn(graph.width, graph.height);
  addNode(graph, point.x, point.y, null, point.heading, instant);
  return true;
}

function pickGrowSource(graph: Graph): number {
  const ready = settledNodes(graph).filter((index) => {
    const node = graph.nodes[index];
    return isOnScreen(graph, node.x, node.y);
  });
  if (ready.length === 0) {
    return -1;
  }
  const leaves = ready.filter((index) => {
    const node = graph.nodes[index];
    return !node.children.some((child) => graph.nodes[child].revealed);
  });
  if (Math.random() < LEAF_GROW_CHANCE && leaves.length > 0) {
    return leaves[Math.floor(Math.random() * leaves.length)];
  }
  return ready[Math.floor(Math.random() * ready.length)];
}

function tryNearbyLink(graph: Graph, from: number, instant: boolean): boolean {
  const source = graph.nodes[from];
  const maxRange = MAX_STEP;
  const options = settledNodes(graph).filter((index) => {
    if (index === from || hasEdge(graph, from, index)) {
      return false;
    }
    const other = graph.nodes[index];
    const d = Math.hypot(other.x - source.x, other.y - source.y);
    return d >= MIN_SOMA_GAP && d <= maxRange;
  });
  if (options.length === 0) {
    return false;
  }
  const to = options[Math.floor(Math.random() * options.length)];
  addLink(graph, from, to, instant);
  return true;
}

function tryNewSoma(graph: Graph, from: number, instant: boolean): boolean {
  if (revealedCount(graph) >= MAX_SOMAS) {
    return false;
  }
  const source = graph.nodes[from];
  for (let attempt = 0; attempt < 6; attempt++) {
    const wander = (Math.random() - 0.5) * HEADING_WANDER * 2 * (1 + attempt * 0.35);
    const angle = source.heading + wander;
    const step = MIN_STEP + Math.random() * (MAX_STEP - MIN_STEP);
    const x = source.x + Math.cos(angle) * step;
    const y = source.y + Math.sin(angle) * step;
    if (!isOnScreen(graph, x, y) || tooClose(graph, x, y)) {
      continue;
    }
    addNode(graph, x, y, from, angle, instant);
    return true;
  }
  return false;
}

function growOnce(graph: Graph, instant: boolean): boolean {
  for (const edge of graph.edges) {
    edge.pruning = false;
  }
  for (const node of graph.nodes) {
    node.pruning = false;
    node.pop = 0;
    if (node.revealed && node.parent === null && node.appear < 1) {
      node.appear = instant ? 1 : node.appear;
    }
  }

  if (revealedCount(graph) === 0) {
    graph.nodes = [];
    graph.edges = [];
    return spawnOrigin(graph, instant);
  }

  const from = pickGrowSource(graph);
  if (from === -1) {
    return false;
  }

  if (Math.random() < NEARBY_CHANCE && tryNearbyLink(graph, from, instant)) {
    return true;
  }
  if (tryNewSoma(graph, from, instant)) {
    return true;
  }
  return tryNearbyLink(graph, from, instant);
}

function startPrune(graph: Graph, instant: boolean): boolean {
  let leaf = -1;
  let leafDepth = -1;
  graph.nodes.forEach((node, index) => {
    if (!node.revealed || node.pop > 0) {
      return;
    }
    const hasRevealedChild = node.children.some(
      (child) => graph.nodes[child].revealed,
    );
    if (hasRevealedChild) {
      return;
    }
    if (node.depth > leafDepth) {
      leafDepth = node.depth;
      leaf = index;
    }
  });
  if (leaf === -1) {
    return false;
  }

  const incident = graph.edges.filter(
    (edge) => edge.from === leaf || edge.to === leaf,
  );

  graph.nodes[leaf].pruning = true;

  if (instant) {
    graph.edges = graph.edges.filter(
      (edge) => edge.from !== leaf && edge.to !== leaf,
    );
    graph.nodes[leaf].revealed = false;
    graph.nodes[leaf].appear = 0;
    graph.nodes[leaf].pruning = false;
    if (revealedCount(graph) === 0) {
      graph.nodes = [];
      graph.edges = [];
    }
    return true;
  }

  if (incident.length === 0) {
    graph.nodes[leaf].appear = Math.min(graph.nodes[leaf].appear, 0.99);
    return true;
  }

  for (const edge of incident) {
    edge.pruning = true;
  }
  return true;
}

export function NeuralBackground({
  typingTick,
  processing,
}: NeuralBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const graphRef = useRef<Graph | null>(null);
  const pulsesRef = useRef<Pulse[]>([]);
  const processingRef = useRef(processing);
  const lastGrowRef = useRef(0);
  const lastTypingRef = useRef(0);
  const reducedMotionRef = useRef(false);
  const growRef = useRef<() => void>(() => {});

  useEffect(() => {
    processingRef.current = processing;
  }, [processing]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    reducedMotionRef.current = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    let width = 0;
    let height = 0;
    let lastTime = performance.now();

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      width = window.innerWidth;
      height = window.innerHeight;
      canvas!.width = Math.round(width * dpr);
      canvas!.height = Math.round(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      graphRef.current = emptyGraph(width, height);
      pulsesRef.current = [];
      lastTime = performance.now();
      lastTypingRef.current = 0;
    }

    function neighborsOf(graph: Graph, index: number): number[] {
      const next = new Set<number>();
      for (const edge of graph.edges) {
        if (edge.grow < 1 || edge.pruning) {
          continue;
        }
        if (edge.from === index && isSettled(graph, edge.to)) {
          next.add(edge.to);
        }
        if (edge.to === index && isSettled(graph, edge.from)) {
          next.add(edge.from);
        }
      }
      return [...next];
    }

    function spawnPulse() {
      const graph = graphRef.current;
      if (!graph || reducedMotionRef.current) {
        return;
      }
      if (pulsesRef.current.length >= MAX_PULSES) {
        return;
      }
      const ready = settledNodes(graph).filter(
        (index) => neighborsOf(graph, index).length > 0,
      );
      if (ready.length === 0) {
        return;
      }
      const start = ready[Math.floor(Math.random() * ready.length)];
      const options = neighborsOf(graph, start);
      const to = options[Math.floor(Math.random() * options.length)];
      pulsesRef.current.push({
        from: start,
        to,
        startedAt: performance.now(),
        duration: PULSE_DURATION_MS,
        hopsLeft: 1 + Math.floor(Math.random() * 2),
      });
    }

    growRef.current = () => {
      const graph = graphRef.current;
      if (!graph) {
        return;
      }
      lastTypingRef.current = performance.now();
      growOnce(graph, reducedMotionRef.current);
      if (!reducedMotionRef.current) {
        spawnPulse();
      }
    };

    function draw(now: number) {
      const graph = graphRef.current;
      if (!graph) {
        return;
      }

      ctx!.clearRect(0, 0, width, height);

      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const animate = !reducedMotionRef.current;
      const idleClockStarted = lastTypingRef.current > 0;
      const active =
        processingRef.current ||
        (idleClockStarted && now - lastTypingRef.current < IDLE_MS);

      if (animate) {
        for (const node of graph.nodes) {
          node.glow = Math.max(0, node.glow - 0.02);
          if (
            active &&
            node.revealed &&
            node.parent === null &&
            node.appear < 1
          ) {
            node.appear = Math.min(1, node.appear + dt / DENDRITE_GROW_S);
          }
        }

        for (const edge of graph.edges) {
          if (edge.pruning) {
            edge.grow = Math.max(0, edge.grow - dt / PRUNE_DURATION_S);
          } else if (edge.grow < 1) {
            edge.grow = Math.min(1, edge.grow + dt / DENDRITE_GROW_S);
          }
        }

        graph.edges = graph.edges.filter(
          (edge) => !(edge.pruning && edge.grow <= 0),
        );

        graph.nodes.forEach((node, index) => {
          if (!node.pruning || !node.revealed) {
            return;
          }
          const stillLinked = graph.edges.some(
            (edge) => edge.from === index || edge.to === index,
          );
          if (stillLinked) {
            return;
          }
          node.pop = Math.min(1, node.pop + dt / POP_DURATION_S);
          if (node.pop < 1) {
            return;
          }
          node.revealed = false;
          node.appear = 0;
          node.pruning = false;
          node.pop = 0;
        });

        if (revealedCount(graph) === 0 && graph.nodes.length > 0) {
          graph.nodes = [];
          graph.edges = [];
        }

        if (processingRef.current && now - lastGrowRef.current > PROCESSING_GROW_MS) {
          lastGrowRef.current = now;
          lastTypingRef.current = now;
          growOnce(graph, false);
          spawnPulse();
        }

        if (
          idleClockStarted &&
          !active &&
          !graph.edges.some((edge) => edge.pruning)
        ) {
          startPrune(graph, false);
        }
      }

      for (const edge of graph.edges) {
        if (edge.grow <= 0) {
          continue;
        }
        const from = graph.nodes[edge.from];
        const to = graph.nodes[edge.to];
        if (!from?.revealed || !to?.revealed) {
          continue;
        }
        strokeFiber(ctx!, from.x, from.y, to.x, to.y, edge.phase, edge.grow);
      }

      graph.nodes.forEach((node, index) => {
        if (!node.revealed) {
          return;
        }
        const incoming = node.parent === null ? null : treeEdgeTo(graph, index);
        if (incoming && incoming.grow < 1 && !incoming.pruning) {
          return;
        }
        const appear = node.parent === null ? node.appear : 1;
        if (appear <= 0) {
          return;
        }
        const scale = 0.4 + appear * 0.6;
        const swell =
          node.pop <= 0
            ? 1
            : node.pop < 1 / 3
              ? 1 + 0.25 * (node.pop / (1 / 3))
              : 1.25 * (1 - (node.pop - 1 / 3) / (2 / 3));
        const bodyRadius = (node.radius + node.glow * 2) * scale * swell;
        const alpha =
          (node.glow > 0 ? 0.4 + node.glow * 0.6 : 1) * appear * (1 - node.pop);
        ctx!.beginPath();
        ctx!.fillStyle = node.glow > 0 ? PULSE_COLOR : BODY_COLOR;
        ctx!.globalAlpha = alpha;
        pathSomaBlob(ctx!, node.x, node.y, bodyRadius, node.heading);
        ctx!.fill();
        strokeBodyFibers(ctx!, node.x, node.y, bodyRadius, node.heading);
        ctx!.beginPath();
        ctx!.fillStyle = NUCLEUS_COLOR;
        ctx!.arc(node.x, node.y, bodyRadius * 0.35, 0, Math.PI * 2);
        ctx!.fill();
        ctx!.globalAlpha = 1;
      });

      if (animate && active) {
        const alive: Pulse[] = [];
        for (const pulse of pulsesRef.current) {
          if (!isSettled(graph, pulse.from) || !isSettled(graph, pulse.to)) {
            continue;
          }
          const progress = (now - pulse.startedAt) / pulse.duration;
          const fromNode = graph.nodes[pulse.from];
          const toNode = graph.nodes[pulse.to];

          if (progress >= 1) {
            toNode.glow = 1;
            if (pulse.hopsLeft > 0) {
              const options = neighborsOf(graph, pulse.to).filter(
                (n) => n !== pulse.from,
              );
              const next =
                options.length > 0
                  ? options[Math.floor(Math.random() * options.length)]
                  : pulse.from;
              alive.push({
                from: pulse.to,
                to: next,
                startedAt: now,
                duration: PULSE_DURATION_MS,
                hopsLeft: pulse.hopsLeft - 1,
              });
            }
            continue;
          }

          const x = fromNode.x + (toNode.x - fromNode.x) * progress;
          const y = fromNode.y + (toNode.y - fromNode.y) * progress;
          ctx!.beginPath();
          ctx!.fillStyle = PULSE_COLOR;
          ctx!.arc(x, y, 2, 0, Math.PI * 2);
          ctx!.fill();
          alive.push(pulse);
        }
        pulsesRef.current = alive;
      } else {
        pulsesRef.current = [];
      }
    }

    let frame = 0;
    function loop(now: number) {
      draw(now);
      if (!reducedMotionRef.current) {
        frame = requestAnimationFrame(loop);
      }
    }

    resize();
    frame = requestAnimationFrame(loop);

    function onResize() {
      resize();
      if (reducedMotionRef.current) {
        draw(performance.now());
      }
    }
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  useEffect(() => {
    if (typingTick > 0) {
      growRef.current();
    }
  }, [typingTick]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 -z-10 pointer-events-none"
    />
  );
}
