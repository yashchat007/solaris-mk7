# SOLARIS

A high-speed 3D aerial action flight shooter built with **TypeScript**, **Three.js**, and **Vite**, set over a golden-hour river metropolis.

**Play Live:** https://solaris-mk7.vercel.app

---

## Features

- **Golden-Hour Sunset Rendering** — Procedural twilight-to-sunset sky dome, PMREM environment reflections, directional sun-scattering fog, reflective river water with bridge contact shadows, soft billboarded clouds, and selective HDR bloom (`EffectComposer` + `UnrealBloomPass` + `ACESFilmicToneMapping`) with automatic WebGL/composer fallbacks.
- **Launch Bay Intro & Dual-Mode Flight** — Blast out of a dark anodized launch corridor into live city flight. Smooth spring-damped banking, supersonic afterburner (`Shift`) with translucent cyan vapor contrails, evasive 360° barrel rolls (`2×A/D` or `C`), and bridge underpass low-pass bonuses.
- **In-Run Suit Evolution** — Every sortie starts at **MK-VII** and evolves mid-flight as your score or Carrier kills climb:
  - **MK-VII (Start)** — Crimson & gold lacquer · `RMB / E` 4-lock Homing Micro-Salvo · `Q` Twin Sweep
  - **MK-IX (15,000 score or 1st Carrier kill)** — Matte obsidian & silver · +10% speed & faster roll cooldown · `RMB / E` 6-lock Cluster Arc Barrage · `Q` EMP Orbital Nova
  - **MK-XII (45,000 score or 2nd Carrier kill)** — Burnished gold & white · Faster reactor recharge & piercing repulsor bolts · `RMB / E` 8-lock Swarm Rain · `Q` Unibeam Overdrive
- **Assault Carrier Boss & Escalating Waves** — Every 15 kills, a multi-turbine Assault Carrier descends through the cloud deck with destructible turbines, flak turrets, and a Phase-2 telegraphed broadside beam.
- **Zero-Asset Procedural Web Audio** — Synthesized jet turbine hum, sonic boom ignition, repulsor blasts, missile lock chirps, explosions, and a master dynamics limiter with independent Master/SFX sliders and mute toggle.
- **Production HUD & Telemetry** — Minimalist visor telemetry, target-hover reticle, directional incoming threat cues, pause menu (`ESC`/`P`) with Low/Medium/High graphics presets, pilot grading (`S`/`A`/`B`/`C`), and a local Top-5 sortie leaderboard.

---

## Controls

| Action | Input |
| :--- | :--- |
| **Flight / Strafe / Altitude** | `W` `A` `S` `D` or Arrow Keys |
| **Aim** | Mouse |
| **Fire Repulsor Blasters** | `LMB` or `Space` |
| **Homing Missile Salvo Lock** | Hold & Release `RMB` or `E` |
| **Supersonic Afterburner** | Hold `Shift` |
| **Evasive Barrel Roll** | Double-tap `A`/`D` or `C` |
| **Suit Ultimate** | `Q` (when charge is full) |
| **Pause / Settings** | `ESC` or `P` |
| **Mute Audio** | `M` |

---

## Tech Stack

- **Engine & 3D:** [Three.js](https://threejs.org/) (`r172`) with `InstancedMesh` city skyline, bridges, clouds, and pre-allocated object pools (zero per-frame geometry/mesh allocations)
- **Language & Build:** TypeScript 5 + Vite 6
- **Audio:** Native Web Audio API (procedural synthesis, zero external audio assets)
- **Demo Export:** `mp4-muxer` + WebCodecs / `MediaRecorder` (dynamically loaded only in demo mode)

---

## Local Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```

---

## Built-In Cinematic Demo Mode

SOLARIS includes a self-contained 20-second scripted 1080p 60fps showcase triggered via URL query parameters (normal gameplay is completely unaffected when omitted):

- **Looping preview:** `https://solaris-mk7.vercel.app/?demo=1`
- **Auto-record & download MP4:** `https://solaris-mk7.vercel.app/?demo=1&record=1`

---

## Project Structure

```text
src/
├── main.ts                 # Entry point & demo query param bootstrap
├── style.css               # Visor HUD, overlays, and responsive layout
└── game/
    ├── GameEngine.ts       # Main loop, physics, camera, WebGL/composer fallbacks
    ├── ExoSuit.ts          # Articulated PBR exo-suit, 3 tiers, plumes & contrails
    ├── Environment.ts      # Sunset sky, directional fog, river, instanced city & bridges
    ├── LaunchTunnel.ts     # Anodized launch bay corridor & guide rails
    ├── CombatSystem.ts     # Waves, swept hit detection, missiles, particles & ultimates
    ├── BossCarrier.ts      # Multi-turbine Assault Carrier boss & Phase-2 broadside
    ├── AudioEngine.ts      # Procedural Web Audio synthesizer & dynamics limiter
    ├── HudController.ts    # Zero-thrash DOM HUD & pause/debrief controls
    ├── DemoDirector.ts     # 20s 6-shot scripted cinematic demo (lazy-loaded)
    ├── DemoRecorder.ts     # 1080p 60fps MP4 exporter (MediaRecorder / WebCodecs)
    └── types.ts            # Shared constants & state interfaces
```
