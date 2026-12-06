import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  motion,
  animate,
  useMotionValue,
  useMotionTemplate,
  type AnimationPlaybackControls,
} from 'framer-motion';
import { motionTokens } from '../../lib/motion-tokens';
import { markIntroSeen } from '../../lib/intro';
import { experiences } from '../Experience';
import { projectGroups } from '../Projects';

/**
 * First-visit intro. One accent dot carries the whole story:
 *   1. Requests pour from an API gateway, through a rate limit, into a database.
 *   2. The last request becomes the dot of the "ı" in "Hı, I'm Umair Ahsan".
 *   3. "I build APIs": the dot walks an endpoint list, lighting each response.
 *   4. "I build systems": it wipes into a system surface and routes a request.
 *   5. "I build AI integrations": it streams the answer to "should we hire umair?".
 *   6. It flies into the hero's live status dot and the page takes over.
 *
 * The page renders underneath the whole time; this is only an overlay. Any
 * wheel, touch, key or click skips it.
 */

/* Timeline, ms from mount */
const T = {
  gateOpen: 500,
  collapse: 2700,
  name: 2850,
  apis: 4700,
  systems: 6800,
  ai: 8900,
  handoff: 11600,
  end: 12700,
};

/** Base size of the DOM dot in px. Its real size comes from `scale`. */
const DOT = 16;

/** Where the tittle sits inside the dotless ı, in em. Tuned for Space Grotesk 700. */
const TITTLE = { top: '0.135em', size: 0.17 };

/** Delay (s) of each word after the name beat starts. "Hı" first, the rest after the dot lands. */
const WORD_DELAY = [0, 0.75, 0.9, 1.0];

const ORDER = ['pour', 'name', 'apis', 'systems', 'ai', 'out'] as const;
type Phase = (typeof ORDER)[number];
type Stage = 'before' | 'on' | 'after';
const stageOf = (scene: Phase, phase: Phase): Stage => {
  const a = ORDER.indexOf(phase);
  const b = ORDER.indexOf(scene);
  return a < b ? 'before' : a === b ? 'on' : 'after';
};

/* Scene content. Kept to the real stack and real projects. */
const SCENES = [
  { phase: 'apis', title: 'APIs', sub: 'REST · Spring Boot · Nest.js' },
  { phase: 'systems', title: 'systems', sub: 'Redis · MySQL · Docker' },
  { phase: 'ai', title: 'AI integrations', sub: 'OpenAI APIs · LLM pipelines' },
] as const;

const ROUTES = [
  { method: 'GET', path: '/api/orders', status: 200, ms: 14 },
  { method: 'POST', path: '/api/claims', status: 201, ms: 38 },
  { method: 'GET', path: '/api/reports', status: 200, ms: 94 },
  { method: 'PUT', path: '/api/users/42', status: 200, ms: 21 },
];

/* System map: node positions in % of the panel */
const NODES = {
  client: { x: 6, y: 50 },
  gateway: { x: 32, y: 50 },
  api: { x: 58, y: 50 },
  redis: { x: 90, y: 16 },
  mysql: { x: 90, y: 84 },
} as const;
type NodeId = keyof typeof NODES;
const EDGES: [NodeId, NodeId][] = [
  ['client', 'gateway'],
  ['gateway', 'api'],
  ['api', 'redis'],
  ['api', 'mysql'],
];
/** The request's route, with the log line shown at each hop */
const HOPS: [NodeId, string][] = [
  ['client', 'GET /api/orders'],
  ['gateway', 'gateway · auth ✓'],
  ['api', 'api · orders.list()'],
  ['redis', 'redis · cache MISS'],
  ['api', 'api · query'],
  ['mysql', 'mysql · 14ms'],
];

/* The visitor asks the question; the answer ends where the handoff lands:
   on the hero's "available for hire" dot. Counts come from the site's own data. */
const ROLE_COUNT = experiences.length;
const PROJECT_COUNT = projectGroups.reduce((sum, g) => sum + g.projects.length, 0);
const PROMPT = 'should we hire umair?';
const tokenize = (text: string) => text.match(/\S+\s*/g) ?? [text];
const TOOL_TOKENS = tokenize(
  `→ reading resume · ${ROLE_COUNT} roles · ${PROJECT_COUNT} projects shipped`
);
const VERDICT_TOKENS = tokenize('Verdict: yes. Status: available for hire.');
/** First verdict token drawn in the accent ("available for hire.") */
const VERDICT_ACCENT_FROM = VERDICT_TOKENS.findIndex((tk) => tk.startsWith('available'));
const TOKEN_MS = 75;
/** A beat of "thinking" between the tool line and the verdict */
const VERDICT_PAUSE_MS = 280;
const TOKEN_TOTAL = TOOL_TOKENS.length + VERDICT_TOKENS.length;

interface Point {
  x: number;
  y: number;
}

/** Centre of an element in viewport px, ignoring CSS transforms (offset chain). */
function layoutCenter(el: HTMLElement): Point & { w: number } {
  let x = 0;
  let y = 0;
  let e: HTMLElement | null = el;
  while (e) {
    x += e.offsetLeft;
    y += e.offsetTop;
    e = e.offsetParent as HTMLElement | null;
  }
  return {
    x: x + el.offsetWidth / 2 - window.scrollX,
    y: y + el.offsetHeight / 2 - window.scrollY,
    w: el.offsetWidth,
  };
}

/* ------------------------------------------------------------------ */
/* Beat 1: particle pour (canvas, position-based dynamics)             */
/* ------------------------------------------------------------------ */

interface Pour {
  /** Removes the particle nearest the neck and returns it; everything else fades. */
  collapse(): Point & { r: number };
  stop(): void;
}

function startPour(canvas: HTMLCanvasElement, accent: string, fg: string): Pour {
  const ctx = canvas.getContext('2d');
  const noop: Pour = {
    collapse: () => ({ x: window.innerWidth / 2, y: window.innerHeight / 2, r: 4 }),
    stop: () => {},
  };
  if (!ctx) return noop;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = window.innerWidth;
  const H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  /* Geometry: requests pour from an API-gateway funnel, through a rate-limited
     pipe, into a database cylinder. Same physics as an hourglass, backend shapes. */
  const small = W < 640;
  const r = small ? 2.9 : 3.4;
  const line = small ? 2 : 2.5; /* drawn stroke */
  const t = 1.5; /* collision half-thickness of every wall */
  const reach = r + t;
  const cx = W / 2;
  const nw = r * 4 + t; /* pipe half-width: ~4 grains wide */
  const cw = Math.min(W * 0.3, 150); /* cylinder half-width */
  const ry = cw * 0.22; /* cylinder ellipse half-height */
  const fw = cw * 1.25; /* funnel rim half-width */
  const fh = Math.min(H * 0.2, 190); /* funnel height */
  const pl = ry + (small ? 40 : 52); /* pipe length, funnel to lid centre: clears the lid's top edge */
  const ch = Math.min(H * 0.24, 210); /* cylinder body height */
  const total = fh + pl + ch + ry;
  const topY = H / 2 - total / 2 + (small ? 10 : 0); /* funnel rim */
  const neckY = topY + fh; /* funnel meets pipe */
  const lidY = neckY + pl; /* cylinder lid (ellipse centre) */
  const baseY = lidY + ch; /* cylinder base (ellipse centre) */
  const funnelHalf = (y: number) => nw + ((neckY - y) / fh) * (fw - nw);

  /* Collision segments: ax, ay, bx, by, minY, maxY */
  const segList: number[] = [];
  const addSeg = (ax: number, ay: number, bx: number, by: number) =>
    segList.push(ax, ay, bx, by, Math.min(ay, by), Math.max(ay, by));
  for (const side of [-1, 1]) {
    addSeg(cx + side * fw, topY, cx + side * nw, neckY); /* funnel wall */
    addSeg(cx + side * nw, neckY, cx + side * nw, lidY); /* pipe wall */
    addSeg(cx + side * nw, lidY, cx + side * cw, lidY); /* lid, inside */
    addSeg(cx + side * cw, lidY, cx + side * cw, baseY); /* cylinder side */
  }
  /* Curved base: the front half of the bottom ellipse */
  const BASE_SEGS = 20;
  const baseAt = (k: number) => {
    const a = Math.PI - (k / BASE_SEGS) * Math.PI;
    return [cx + Math.cos(a) * cw, baseY + Math.sin(a) * ry] as const;
  };
  for (let k = 0; k < BASE_SEGS; k++) {
    const [ax, ay] = baseAt(k);
    const [bx, by] = baseAt(k + 1);
    addSeg(ax, ay, bx, by);
  }
  const segs = new Float32Array(segList);
  const segCount = segs.length / 6;
  const gate = new Float32Array([cx - nw, neckY, cx + nw, neckY, neckY, neckY]);

  /* Static drawing, built once */
  const shapePath = new Path2D();
  for (const side of [-1, 1]) {
    shapePath.moveTo(cx + side * fw, topY);
    shapePath.lineTo(cx + side * nw, neckY);
    shapePath.lineTo(cx + side * nw, lidY - ry * 0.35);
    shapePath.moveTo(cx + side * cw, lidY);
    shapePath.lineTo(cx + side * cw, baseY);
  }
  shapePath.moveTo(cx + cw, lidY);
  shapePath.ellipse(cx, lidY, cw, ry, 0, 0, Math.PI * 2); /* lid */
  shapePath.moveTo(cx + cw, baseY);
  shapePath.ellipse(cx, baseY, cw, ry, 0, 0, Math.PI); /* base, front half */
  /* Funnel rim lips */
  const lip = small ? 8 : 10;
  shapePath.moveTo(cx - fw - lip, topY);
  shapePath.lineTo(cx - fw, topY);
  shapePath.moveTo(cx + fw, topY);
  shapePath.lineTo(cx + fw + lip, topY);

  /* The classic DB-icon bands, faint */
  const bandsPath = new Path2D();
  for (const f of [1 / 3, 2 / 3]) {
    const y = lidY + ch * f;
    bandsPath.moveTo(cx + cw, y);
    bandsPath.ellipse(cx, y, cw, ry, 0, 0, Math.PI);
  }

  /* Whisper fill: funnel, pipe and cylinder body */
  const fillPath = new Path2D();
  fillPath.moveTo(cx - fw, topY);
  fillPath.lineTo(cx + fw, topY);
  fillPath.lineTo(cx + nw, neckY);
  fillPath.lineTo(cx + nw, lidY);
  fillPath.lineTo(cx - nw, lidY);
  fillPath.lineTo(cx - nw, neckY);
  fillPath.closePath();
  fillPath.moveTo(cx - cw, lidY);
  fillPath.ellipse(cx, lidY, cw, ry, 0, Math.PI, 0);
  fillPath.lineTo(cx + cw, baseY);
  fillPath.ellipse(cx, baseY, cw, ry, 0, 0, Math.PI);
  fillPath.closePath();

  /* Spawn: rows of requests queued in the funnel above the (closed) pipe */
  const target = small ? 430 : 520;
  const MAX = 760;
  const xs = new Float32Array(MAX);
  const ys = new Float32Array(MAX);
  const pxs = new Float32Array(MAX);
  const pys = new Float32Array(MAX);
  const alive = new Uint8Array(MAX);
  const tone = new Uint8Array(MAX);
  const step = r * 2.04;
  /* A slanted wall needs more horizontal clearance than its perpendicular thickness */
  const slope = (fw - nw) / fh;
  const clearance = reach * Math.sqrt(1 + slope * slope) + 0.5;
  let n = 0;
  for (let row = 0; n < target && row < 400; row++) {
    const y = neckY - t - r - 0.5 - row * step * 0.87;
    if (y < topY + reach + 4) break;
    const half = funnelHalf(y) - clearance;
    if (half <= 0) continue;
    const count = Math.floor((2 * half) / step) + 1;
    const startX = cx - ((count - 1) * step) / 2;
    for (let k = 0; k < count && n < MAX; k++) {
      xs[n] = startX + k * step + (Math.random() - 0.5) * 0.6;
      ys[n] = y;
      pxs[n] = xs[n];
      pys[n] = ys[n];
      alive[n] = 1;
      tone[n] = Math.random() < 0.25 ? 1 : 0;
      n++;
    }
  }

  /* Physics */
  const G = 2100;
  const DT = 1 / 120;
  const DAMP = 0.997;
  const minD = r * 2;
  const minD2 = minD * minD;
  const cell = minD;
  const cols = Math.ceil(W / cell) + 2;
  const rows = Math.ceil(H / cell) + 2;
  const head = new Int32Array(cols * rows);
  const next = new Int32Array(n);
  let gateClosed = true;

  const collideSeg = (i: number, sg: Float32Array, o: number) => {
    if (ys[i] < sg[o + 4] - reach || ys[i] > sg[o + 5] + reach) return;
    const ax = sg[o];
    const ay = sg[o + 1];
    const dx = sg[o + 2] - ax;
    const dy = sg[o + 3] - ay;
    let u = ((xs[i] - ax) * dx + (ys[i] - ay) * dy) / (dx * dx + dy * dy);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const ex = xs[i] - (ax + u * dx);
    const ey = ys[i] - (ay + u * dy);
    const d2 = ex * ex + ey * ey;
    if (d2 < reach * reach && d2 > 1e-6) {
      const d = Math.sqrt(d2);
      const push = (reach - d) / d;
      xs[i] += ex * push;
      ys[i] += ey * push;
    }
  };

  const tick = () => {
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      let vx = (xs[i] - pxs[i]) * DAMP;
      let vy = (ys[i] - pys[i]) * DAMP;
      const v2 = vx * vx + vy * vy;
      if (v2 > r * r) {
        const k = r / Math.sqrt(v2);
        vx *= k;
        vy *= k;
      }
      pxs[i] = xs[i];
      pys[i] = ys[i];
      xs[i] += vx;
      ys[i] += vy + G * DT * DT;
      if (ys[i] > H + r * 4) alive[i] = 0;
    }

    for (let iter = 0; iter < 2; iter++) {
      head.fill(-1);
      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        const gx = Math.min(cols - 1, Math.max(0, Math.floor(xs[i] / cell) + 1));
        const gy = Math.min(rows - 1, Math.max(0, Math.floor(ys[i] / cell) + 1));
        const c = gy * cols + gx;
        next[i] = head[c];
        head[c] = i;
      }
      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        const gx = Math.min(cols - 1, Math.max(0, Math.floor(xs[i] / cell) + 1));
        const gy = Math.min(rows - 1, Math.max(0, Math.floor(ys[i] / cell) + 1));
        for (let oy = -1; oy <= 1; oy++) {
          const yy = gy + oy;
          if (yy < 0 || yy >= rows) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const xx = gx + ox;
            if (xx < 0 || xx >= cols) continue;
            for (let j = head[yy * cols + xx]; j !== -1; j = next[j]) {
              if (j <= i) continue;
              const dx = xs[j] - xs[i];
              const dy = ys[j] - ys[i];
              const d2 = dx * dx + dy * dy;
              if (d2 < minD2 && d2 > 1e-6) {
                const d = Math.sqrt(d2);
                const push = ((minD - d) / d) * 0.5;
                xs[i] -= dx * push;
                ys[i] -= dy * push;
                xs[j] += dx * push;
                ys[j] += dy * push;
              }
            }
          }
        }
      }
      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        for (let k = 0; k < segCount; k++) collideSeg(i, segs, k * 6);
        if (gateClosed) collideSeg(i, gate, 0);
        /* Safety net: a grain squeezed through a wall is put back inside */
        const off = xs[i] - cx;
        if (ys[i] < neckY) {
          const half = funnelHalf(ys[i]);
          if (Math.abs(off) > half - t * 0.5) xs[i] = cx + Math.sign(off) * Math.max(0, half - reach);
        } else if (ys[i] < lidY) {
          if (Math.abs(off) > nw - t * 0.5) xs[i] = cx + Math.sign(off) * (nw - reach);
        } else {
          if (Math.abs(off) > cw - t * 0.5) xs[i] = cx + Math.sign(off) * (cw - reach);
          const q = Math.min(1, Math.abs(xs[i] - cx) / cw);
          const floor = baseY + ry * Math.sqrt(1 - q * q) - reach;
          if (ys[i] > floor) ys[i] = floor;
        }
      }
    }
  };

  /* Render */
  const mono = `500 ${small ? 10 : 11}px "Fira Code", ui-monospace, monospace`;
  const draw = (alpha: number) => {
    ctx.clearRect(0, 0, W, H);
    if (alpha <= 0) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = fg;
    ctx.fillStyle = fg;

    ctx.globalAlpha = alpha * 0.035;
    ctx.fill(fillPath);
    ctx.globalAlpha = alpha * 0.22;
    ctx.lineWidth = 1.5;
    ctx.stroke(bandsPath);
    ctx.globalAlpha = alpha * 0.85;
    ctx.lineWidth = line;
    ctx.stroke(shapePath);

    /* Requests, two tones for grain. Count those already written. */
    let written = 0;
    ctx.fillStyle = accent;
    for (let b = 0; b < 2; b++) {
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        if (b === 0 && ys[i] > lidY) written++;
        if (tone[i] !== b) continue;
        ctx.moveTo(xs[i] + r, ys[i]);
        ctx.arc(xs[i], ys[i], r, 0, Math.PI * 2);
      }
      ctx.globalAlpha = alpha * (b === 0 ? 1 : 0.6);
      ctx.fill();
    }

    /* Labels */
    ctx.font = mono;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fg;
    ctx.globalAlpha = alpha * 0.55;
    ctx.textAlign = 'center';
    ctx.fillText('api-gateway', cx, topY - 18);
    ctx.textAlign = 'left';
    ctx.fillText('rate limit · 100 req/s', cx + nw + 12, (neckY + lidY - ry) / 2 + 2);
    ctx.textAlign = 'center';
    const rows = `rows written: ${written.toLocaleString('en-US')}`;
    ctx.fillText(`mysql · ${rows}`, cx, baseY + ry + 22);
    ctx.globalAlpha = 1;
  };

  /* Loop */
  const start = performance.now();
  let last = start;
  let acc = 0;
  let raf = 0;
  let collapseAt = -1;
  let stopped = false;

  const frame = (now: number) => {
    if (stopped) return;
    const el = now - start;
    acc += Math.min(now - last, 50) / 1000;
    last = now;
    gateClosed = el < T.gateOpen;
    while (acc >= DT) {
      tick();
      acc -= DT;
    }
    const appear = Math.min(el / 300, 1);
    const fade = collapseAt < 0 ? 1 : 1 - Math.min((now - collapseAt) / 320, 1);
    draw(appear * fade);
    if (fade <= 0) {
      stopped = true;
      return;
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    collapse() {
      let best = -1;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        const d = (xs[i] - cx) ** 2 + (ys[i] - (neckY + lidY) / 2) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      collapseAt = performance.now();
      if (best === -1) return { x: cx, y: (neckY + lidY) / 2, r };
      alive[best] = 0;
      return { x: xs[best], y: ys[best], r };
    },
    stop() {
      stopped = true;
      cancelAnimationFrame(raf);
      ctx.clearRect(0, 0, W, H);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Text pieces                                                         */
/* ------------------------------------------------------------------ */

const MASK = 'inline-block overflow-hidden align-bottom pb-[0.14em] -mb-[0.14em]';

/** A word of the name line: hidden while pouring, in during "name", out after. */
const Word: React.FC<{ i: number; phase: Phase; children: React.ReactNode }> = ({
  i,
  phase,
  children,
}) => {
  const st = stageOf('name', phase);
  return (
    <span className={MASK}>
      <motion.span
        className="inline-block"
        initial={{ y: '115%' }}
        animate={
          st === 'before'
            ? { y: '115%' }
            : st === 'on'
              ? {
                  y: '0%',
                  transition: {
                    duration: 0.55,
                    ease: motionTokens.easing.smooth,
                    delay: WORD_DELAY[i],
                  },
                }
              : {
                  y: '-115%',
                  transition: { duration: 0.4, ease: motionTokens.easing.sharp, delay: i * 0.03 },
                }
        }
      >
        {children}
      </motion.span>
    </span>
  );
};

/** Masked rise in, masked rise out. `className` goes on the mask. */
const Swap: React.FC<{ stage: Stage; delay?: number; className?: string; children: React.ReactNode }> = ({
  stage,
  delay = 0,
  className = '',
  children,
}) => (
  <span className={`${MASK} ${className}`}>
    <motion.span
      className="inline-block"
      initial={{ y: '115%' }}
      animate={
        stage === 'before'
          ? { y: '115%' }
          : stage === 'on'
            ? { y: '0%', transition: { duration: 0.55, ease: motionTokens.easing.smooth, delay } }
            : { y: '-115%', transition: { duration: 0.38, ease: motionTokens.easing.sharp } }
      }
    >
      {children}
    </motion.span>
  </span>
);

/** Content panel for one scene: fades and lifts in, fades out. */
const Panel: React.FC<{ stage: Stage; children: React.ReactNode }> = ({ stage, children }) => (
  <motion.div
    className="absolute inset-0"
    initial={{ opacity: 0, y: 12 }}
    animate={
      stage === 'on'
        ? { opacity: 1, y: 0, transition: { duration: 0.45, ease: motionTokens.easing.smooth, delay: 0.15 } }
        : { opacity: 0, y: stage === 'before' ? 12 : -8, transition: { duration: 0.25 } }
    }
  >
    {children}
  </motion.div>
);

/* ------------------------------------------------------------------ */

interface IntroProps {
  /** Start the hero's own reveal underneath. */
  onReveal: () => void;
  /** The intro is finished; unmount it. */
  onDone: () => void;
}

export default function Intro({ onReveal, onDone }: IntroProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tittleRef = useRef<HTMLSpanElement>(null);
  const rowRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const nodeRefs = useRef<Partial<Record<NodeId, HTMLSpanElement | null>>>({});
  const cursorRef = useRef<HTMLSpanElement>(null);
  const animsRef = useRef<AnimationPlaybackControls[]>([]);
  const skipRef = useRef<() => void>(() => {});
  const cbs = useRef({ onReveal, onDone });
  cbs.current = { onReveal, onDone };

  const [phase, setPhase] = useState<Phase>('pour');
  const [litRow, setLitRow] = useState(-1);
  const [litNode, setLitNode] = useState<NodeId | null>(null);
  const [visited, setVisited] = useState<NodeId[]>([]);
  const [log, setLog] = useState('');
  const [streamed, setStreamed] = useState(0);

  const dotX = useMotionValue(-100);
  const dotY = useMotionValue(-100);
  const dotScale = useMotionValue(0);
  const dotOpacity = useMotionValue(0);
  const bgOpacity = useMotionValue(1);
  const wipeR = useMotionValue(0);
  const wipeX = useMotionValue(0);
  const wipeY = useMotionValue(0);
  const wipeClip = useMotionTemplate`circle(${wipeR}px at ${wipeX}px ${wipeY}px)`;

  /* While streaming, the dot rides the end of the answer like a cursor */
  useLayoutEffect(() => {
    if (streamed === 0 || !cursorRef.current) return;
    /* Set, not animate: a tween would trail a token behind at this rate */
    const p = layoutCenter(cursorRef.current);
    dotX.set(p.x);
    dotY.set(p.y);
  }, [streamed, dotX, dotY]);

  useEffect(() => {
    markIntroSeen();
    window.scrollTo(0, 0);

    const root = document.documentElement;
    const accent = getComputedStyle(root).getPropertyValue('--color-accent').trim() || '#3ee08f';
    const fg = root.classList.contains('dark') ? '#f5f5f5' : '#111827';
    const pour = canvasRef.current ? startPour(canvasRef.current, accent, fg) : null;

    const timers: number[] = [];
    const anims = animsRef.current;
    /* `ms` is a delay from the moment `at` is called, not from mount */
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
    let revealed = false;
    let finished = false;
    let skipping = false;

    const reveal = () => {
      if (revealed) return;
      revealed = true;
      cbs.current.onReveal();
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      cbs.current.onDone();
    };

    /** Move the dot onto an element's centre, resizing it to `size` px. */
    const hop = (el: HTMLElement | null | undefined, size: number, duration = 0.28) => {
      if (!el) return;
      const p = layoutCenter(el);
      const ease = motionTokens.easing.smooth;
      anims.push(animate(dotX, p.x, { duration, ease }));
      anims.push(animate(dotY, p.y, { duration, ease }));
      anims.push(animate(dotScale, size / DOT, { duration, ease }));
    };

    /* Beat 1 → 2: the last request becomes a DOM dot */
    at(T.collapse, () => {
      const p = pour?.collapse() ?? { x: window.innerWidth / 2, y: window.innerHeight / 2, r: 4 };
      dotX.set(p.x);
      dotY.set(p.y);
      dotScale.set((p.r * 2) / DOT);
      dotOpacity.set(1);
    });

    /* Beat 2: "Hı" rises, the dot hops onto it */
    at(T.name, () => {
      setPhase('name');
      const marker = tittleRef.current;
      if (!marker) return;
      const tg = layoutCenter(marker);
      const sy = dotY.get();
      const peak = Math.min(sy, tg.y) - Math.max(70, Math.abs(sy - tg.y) * 0.4);
      const flight = 0.7;
      anims.push(animate(dotX, tg.x, { duration: flight, ease: [0.45, 0, 0.55, 1] }));
      anims.push(
        animate(dotY, [sy, peak, tg.y], {
          duration: flight,
          times: [0, 0.45, 1],
          ease: ['easeOut', 'easeIn'],
        })
      );
      anims.push(
        animate(dotScale, tg.w / DOT, { duration: 0.5, ease: motionTokens.easing.smooth })
      );
      /* Small landing bounce */
      at(flight * 1000, () => {
        anims.push(
          animate(dotY, [tg.y, tg.y - tg.w * 0.8, tg.y], {
            duration: 0.32,
            times: [0, 0.4, 1],
            ease: ['easeOut', 'easeIn'],
          })
        );
      });
    });

    /* Beat 3: I build APIs. The dot walks the routes; each lights its response. */
    at(T.apis, () => {
      setPhase('apis');
      ROUTES.forEach((_, i) => {
        at(300 + i * 350, () => {
          hop(rowRefs.current[i], 10, i === 0 ? 0.45 : 0.26);
          at(i === 0 ? 430 : 240, () => setLitRow(i));
        });
      });
    });

    /* Beat 4: I build systems. Wipe into the system surface, then route a request. */
    at(T.systems, () => {
      setPhase('systems');
      wipeX.set(dotX.get());
      wipeY.set(dotY.get());
      anims.push(
        animate(wipeR, Math.hypot(window.innerWidth, window.innerHeight), {
          duration: 0.7,
          ease: [0.65, 0, 0.35, 1],
        })
      );
      HOPS.forEach(([id, line], k) => {
        at(550 + k * 260, () => {
          hop(nodeRefs.current[id], 12, k === 0 ? 0.4 : 0.22);
          at(k === 0 ? 380 : 200, () => {
            setLitNode(id);
            setVisited((v) => (v.includes(id) ? v : [...v, id]));
            setLog(line);
          });
        });
      });
      at(550 + HOPS.length * 260 + 60, () => setLog('200 OK · 31ms'));
    });

    /* Beat 5: I build AI integrations. The dot becomes the stream cursor. */
    at(T.ai, () => {
      setPhase('ai');
      setLitNode(null);
      at(450, () => hop(cursorRef.current, 10, 0.4));
      for (let k = 0; k < TOKEN_TOTAL; k++) {
        const pause = k >= TOOL_TOKENS.length ? VERDICT_PAUSE_MS : 0;
        at(900 + k * TOKEN_MS + pause, () => setStreamed(k + 1));
      }
    });

    /* Beat 6: hand the dot to the hero's status dot */
    at(T.handoff, () => {
      setPhase('out');
      at(120, reveal);
      anims.push(
        animate(bgOpacity, 0, { duration: 0.7, delay: 0.25, ease: motionTokens.easing.smooth })
      );
      const target = document.querySelector<HTMLElement>('[data-intro-target]');
      const tg = target ? layoutCenter(target) : null;
      const onScreen =
        tg && tg.y > 0 && tg.y < window.innerHeight && tg.x > 0 && tg.x < window.innerWidth;
      if (tg && onScreen) {
        const duration = 0.85;
        anims.push(animate(dotX, tg.x, { duration, delay: 0.1, ease: motionTokens.easing.smooth }));
        anims.push(animate(dotY, tg.y, { duration, delay: 0.1, ease: [0.5, 0, 0.2, 1] }));
        anims.push(
          animate(dotScale, tg.w / DOT, { duration, delay: 0.1, ease: motionTokens.easing.smooth })
        );
        at(100 + duration * 1000, () => {
          anims.push(animate(dotOpacity, 0, { duration: 0.25 }));
        });
      } else {
        anims.push(animate(dotOpacity, 0, { duration: 0.3, delay: 0.2 }));
      }
    });

    at(T.end, finish);

    /* Skip: any intent to use the page ends the intro quickly */
    const skip = () => {
      if (skipping || finished) return;
      skipping = true;
      timers.forEach(clearTimeout);
      timers.length = 0;
      anims.forEach((a) => a.stop());
      pour?.stop();
      setPhase('out');
      reveal();
      anims.push(animate(bgOpacity, 0, { duration: 0.3, ease: motionTokens.easing.sharp }));
      anims.push(animate(dotOpacity, 0, { duration: 0.2 }));
      at(340, finish);
    };
    skipRef.current = skip;

    const opts = { passive: true } as const;
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'resize'] as const;
    events.forEach((e) => window.addEventListener(e, skip, opts));

    return () => {
      events.forEach((e) => window.removeEventListener(e, skip));
      timers.forEach(clearTimeout);
      anims.forEach((a) => a.stop());
      anims.length = 0;
      pour?.stop();
    };
  }, [bgOpacity, dotOpacity, dotScale, dotX, dotY, wipeR, wipeX, wipeY]);

  const inStage = phase === 'apis' || phase === 'systems' || phase === 'ai';
  const labelStage: Stage = ORDER.indexOf(phase) < ORDER.indexOf('apis') ? 'before' : inStage ? 'on' : 'after';

  return (
    <>
      <motion.div
        className="fixed inset-0 z-[200] bg-[var(--color-deep)] text-gray-900 dark:text-white"
        style={{ opacity: bgOpacity }}
        aria-hidden="true"
      >
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />

        {/* "systems" surface, revealed by a circular wipe from the dot */}
        <motion.div
          className="absolute inset-0 bg-[var(--color-card)] [background-image:radial-gradient(var(--color-border)_1px,transparent_1px)] [background-size:22px_22px]"
          style={{ clipPath: wipeClip }}
        />

        {/* Beat 2: the name */}
        <div className="absolute inset-0 flex items-center justify-center px-6">
          <p
            className="font-display font-bold tracking-tight leading-[1.04]"
            style={{ fontSize: 'clamp(2.75rem, 10.5vw, 8rem)' }}
          >
            <span className="block whitespace-nowrap">
              <Word i={0} phase={phase}>
                H
                <span className="relative inline-block">
                  ı
                  <span
                    ref={tittleRef}
                    className="absolute"
                    style={{
                      top: TITTLE.top,
                      left: `calc(50% - ${TITTLE.size / 2}em)`,
                      width: `${TITTLE.size}em`,
                      height: `${TITTLE.size}em`,
                    }}
                  />
                </span>
              </Word>
              <Word i={1} phase={phase}>
                ,&nbsp;I’m
              </Word>
            </span>
            <span className="block whitespace-nowrap">
              <Word i={2} phase={phase}>
                Umair
              </Word>{' '}
              <Word i={3} phase={phase}>
                Ahsan
              </Word>
            </span>
          </p>
        </div>

        {/* Beats 3–5: I build … */}
        <div className="absolute inset-0 flex items-center justify-center px-6">
          <div className="w-full max-w-[560px]">
            <p className="font-mono text-xs sm:text-sm uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">
              <Swap stage={labelStage} delay={0.2}>
                I build
              </Swap>
            </p>
            <h2
              className="grid font-display font-bold tracking-tight leading-[1.02]"
              style={{ fontSize: 'clamp(2.5rem, 9vw, 4.75rem)' }}
            >
              {SCENES.map((s) => (
                <Swap key={s.phase} stage={stageOf(s.phase, phase)} delay={0.25} className="[grid-area:1/1]">
                  {s.title}
                </Swap>
              ))}
            </h2>
            <p className="grid font-mono text-xs sm:text-sm text-[var(--color-accent)] mt-2">
              {SCENES.map((s) => (
                <Swap key={s.phase} stage={stageOf(s.phase, phase)} delay={0.35} className="[grid-area:1/1]">
                  {s.sub}
                </Swap>
              ))}
            </p>

            <div className="relative mt-8 sm:mt-10 h-[200px] sm:h-[220px]">
              {/* APIs: endpoint list */}
              <Panel stage={stageOf('apis', phase)}>
                <ul className="font-mono text-[13px] sm:text-base space-y-3 sm:space-y-4">
                  {ROUTES.map((r, i) => {
                    const lit = litRow >= i;
                    return (
                      <li key={r.path} className="flex items-center gap-3 sm:gap-4">
                        <span
                          ref={(el) => {
                            rowRefs.current[i] = el;
                          }}
                          className="w-2.5 h-2.5 shrink-0 rounded-full border border-[var(--color-border-hover)]"
                        />
                        <span className="w-10 sm:w-12 shrink-0 text-gray-500 dark:text-gray-400">{r.method}</span>
                        <span
                          className={`flex-1 transition-colors duration-200 ${lit ? '' : 'text-gray-400 dark:text-gray-600'}`}
                        >
                          {r.path}
                        </span>
                        <span
                          className={`text-[var(--color-success)] transition-opacity duration-200 ${lit ? 'opacity-100' : 'opacity-0'}`}
                        >
                          {r.status}
                        </span>
                        <span
                          className={`w-11 text-right text-gray-500 dark:text-gray-400 transition-opacity duration-200 ${lit ? 'opacity-100' : 'opacity-0'}`}
                        >
                          {r.ms}ms
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </Panel>

              {/* systems: a request routed through the stack */}
              <Panel stage={stageOf('systems', phase)}>
                <div className="absolute inset-x-0 top-0 bottom-8">
                  <svg className="absolute inset-0 w-full h-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
                    {EDGES.map(([a, b]) => (
                      <motion.line
                        key={`${a}-${b}`}
                        x1={NODES[a].x}
                        y1={NODES[a].y}
                        x2={NODES[b].x}
                        y2={NODES[b].y}
                        vectorEffect="non-scaling-stroke"
                        strokeWidth={1.5}
                        className={`transition-[stroke] duration-200 ${
                          visited.includes(a) && visited.includes(b)
                            ? 'stroke-[var(--color-accent)]'
                            : 'stroke-[var(--color-border-hover)]'
                        }`}
                        /* Opacity, not pathLength: dash lengths break under non-scaling-stroke */
                        initial={{ opacity: 0 }}
                        animate={{ opacity: phase === 'systems' ? 1 : 0 }}
                        transition={{ duration: 0.4, delay: 0.25 }}
                      />
                    ))}
                  </svg>
                  {/* Zero-size anchors; the circle is offset with margins, not transforms,
                      because the dot measures it through the offset chain. */}
                  {(Object.keys(NODES) as NodeId[]).map((id) => (
                    <span
                      key={id}
                      className="absolute w-0 h-0"
                      style={{ left: `${NODES[id].x}%`, top: `${NODES[id].y}%` }}
                    >
                      <span
                        ref={(el) => {
                          nodeRefs.current[id] = el;
                        }}
                        className={`absolute -ml-[7px] -mt-[7px] w-3.5 h-3.5 rounded-full border-2 bg-[var(--color-card)] transition-[border-color,box-shadow] duration-200 ${
                          litNode === id
                            ? 'border-[var(--color-accent)] shadow-[0_0_0_4px_var(--color-accent-wash)]'
                            : visited.includes(id)
                              ? 'border-[var(--color-accent)]'
                              : 'border-[var(--color-border-hover)]'
                        }`}
                      />
                      <span className="absolute top-3 left-0 -translate-x-1/2 whitespace-nowrap font-mono text-[11px] sm:text-xs text-gray-500 dark:text-gray-400">
                        {id}
                      </span>
                    </span>
                  ))}
                </div>
                <p className="absolute inset-x-0 bottom-0 font-mono text-xs sm:text-sm text-gray-500 dark:text-gray-400">
                  <span className="text-[var(--color-accent)]">›</span> {log}
                </p>
              </Panel>

              {/* AI integrations: the visitor's question, answered */}
              <Panel stage={stageOf('ai', phase)}>
                <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-elevated)] p-4 sm:p-5">
                  <p className="font-mono text-xs sm:text-sm text-gray-500 dark:text-gray-400 mb-3">
                    <span className="text-[var(--color-accent)]">›</span> {PROMPT}
                  </p>
                  <div className="min-h-[4.75em] sm:min-h-[4.5em]">
                    <p className="font-mono text-xs sm:text-sm text-gray-500 dark:text-gray-400">
                      {TOOL_TOKENS.slice(0, streamed).join('')}
                      {streamed <= TOOL_TOKENS.length && (
                        <span ref={cursorRef} className="inline-block w-[0.6em] h-[1em] align-middle" />
                      )}
                    </p>
                    {streamed > TOOL_TOKENS.length && (
                      <p className="mt-2 text-base sm:text-lg font-semibold leading-snug">
                        {VERDICT_TOKENS.slice(0, streamed - TOOL_TOKENS.length).map((tk, k) => (
                          <span
                            key={k}
                            className={k >= VERDICT_ACCENT_FROM ? 'text-[var(--color-accent)]' : undefined}
                          >
                            {tk}
                          </span>
                        ))}
                        <span ref={cursorRef} className="inline-block w-[0.6em] h-[1em] align-middle" />
                      </p>
                    )}
                  </div>
                </div>
              </Panel>
            </div>
          </div>
        </div>
      </motion.div>

      {/* The one request that makes it through. Outside the overlay so it outlives its fade. */}
      <motion.div
        aria-hidden="true"
        className="fixed left-0 top-0 z-[201] rounded-full bg-[var(--color-accent)] pointer-events-none shadow-[0_0_24px_var(--color-accent-glow)]"
        style={{
          width: DOT,
          height: DOT,
          marginLeft: -DOT / 2,
          marginTop: -DOT / 2,
          x: dotX,
          y: dotY,
          scale: dotScale,
          opacity: dotOpacity,
        }}
      />

      <motion.button
        type="button"
        onClick={() => skipRef.current()}
        style={{ opacity: bgOpacity }}
        className="fixed bottom-6 right-6 z-[202] font-mono text-xs tracking-wider uppercase px-3 py-2 rounded-full border border-[var(--color-border)] text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:border-[var(--color-border-hover)] transition-colors duration-150"
      >
        Skip intro
      </motion.button>
    </>
  );
}
