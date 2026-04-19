# Spacedogs — TODO

## Run it

```sh
./serve.sh         # → http://localhost:8080
# or
npm run serve      # → http://localhost:8765
```

Open the URL in a browser. No build step.

## Controls

| | |
|---|---|
| W / S / ↑ ↓ | throttle up / down |
| Z / X       | full / cut throttle |
| A / D / ← → | rotate left / right (Shift = fine) |
| Q / E       | fine rotate |
| Space       | fire next stage |
| T / 0       | SAS hold / off |
| 1 / 2       | SAS prograde / retrograde |
| 3 / 4       | SAS radial out / radial in |
| 5           | SAS surface (up) |
| , .         | time warp − / + |
| M           | map view |
| B           | hangar (recovers + resets if landed/crashed) |
| F5 / F9     | save / quickload |

Mouse wheel zooms; drag pans the map.

## Implemented (vertical slice → upgraded)

**Builder / Hangar**
- Part palette with thumbnails, tech-gated unlocks.
- Per-stage ΔV / TWR / burn time computed with real crossfeed (decoupler-separated tank groups).
- Launch-readiness verdict: flags missing pods/engines/chutes, low TWR, low ΔV.
- COM marker, craft stats summary.

**Parts**
- Per-tank fuel mass (no more global pool). Engines draw only from tanks in their own attached segment; drops mid-mission cost you fuel.
- SRBs burn onboard fuel independently; liquid engines flame out when their group is dry.
- Gimbal capacity, reaction-wheel torque on pods, heat tolerances per part.

**Flight model**
- Symplectic-Euler integrator, dominant-body gravity, exponential atmosphere.
- Angle-of-attack-aware drag (nose-on ≈ 1×, broadside ≈ 3×).
- Aerodynamic weathervaning torque — tilted rockets in dense atmosphere pitch back toward velocity.
- Torque-based rotation: command torque (reaction wheels) + engine-gimbal torque + aero torque → angular acceleration = τ / I.
- SAS hold modes: hold, prograde, retrograde, radial+, radial−, surface — PD controller against peak torque.
- Reentry heating: heat accumulates from q·v (scaled by AoA), dissipates passively; pod heatshield reduces inflow; parts that exceed heatTol burn up (dramatic if the pod goes).
- Plume visuals react to throttle and atmosphere (narrow at sea level, flared in vacuum), SRBs orange, LF blue/white/yellow.
- Plasma trail during hot reentry.

**Ground & landing**
- Procedural multi-octave noise terrain per body (Kerbin gentle, Mun rugged, Minmus flat w/ peaks).
- Terrain ring renders at close range — you can see where you're landing.
- Contact detection uses the rotated bottom point + terrain elevation at that longitude.
- Landing evaluates vertical speed, horizontal skid, and tilt — legs raise the envelope; too steep a tilt = tipped crash.

**Stage separation**
- Decouplers now conserve momentum: upper + lower push apart with physical impulse.
- Dropped segment becomes a debris craft with its own gravity, drag, and tumble — it falls away believably (and visibly).

**Map**
- Patched-conic forward-integrated prediction (RK4, adaptive dt), apo/peri markers, SOI transitions, SOI rings, body labels.
- Target lock (None / Mun / Minmus) with closest-approach marker on both current and post-burn trajectories.
- Maneuver node on prograde **and** radial axes, with Δv magnitude + estimated burn time using current thrust / Isp.
- Post-burn apo/peri preview.

**Presentation**
- Altitude-driven sky color (daytime sky at surface → starfield in space).
- Camera look-ahead tuned by current speed; tighter zoom near the surface.
- Richer explosion (fireball + smoke), heavier shake at high q.
- Stage-separation puff FX.

**Career**
- 7 contracts auto-evaluated from mission stats, reward funds + science.
- 4-tier tech tree with science-gated part unlocks.
- Save / autosave / quickload / wipe via localStorage.
- Recovery loop: land → hangar awards funds + resets mission.

## Known stubs / shortcuts

- 2D in-plane only. No normal maneuver axis (doesn't exist in 2D).
- Atmospheric heating is a single-craft scalar with per-part failure thresholds; not a full surface-flux map.
- No per-part structural failure beyond heat (e.g., overpressure, high-g snapping).
- Maneuver: single node, no multi-node chain.
- No planes, fairings, radial/symmetry, resource mining.
- Map trajectory prediction integrates ≤ 24 game-hours; very-long orbits may outrun it (auto-recomputes every 5 s of game time).
- No wind or weather beyond uniform exponential atmosphere.
- Terrain detail renders in a local arc around the ship, not the full body (intentional — cheap and clean).

## Next-best milestone

1. **Wind + variable atmosphere** — let local atmosphere density have random perturbations so ascents aren't always identical.
2. **Structural g-tolerance** — oversteering in dense air costs you a part.
3. **Multi-maneuver node chain** for circularization + transfer + capture planning.
4. **Better landing UX** — retrograde hold + a descending-rate ladder + radar-altitude HUD element.
5. **Persist ship state across sessions** so Mun transfers survive a browser close.
6. **Proper solar system** with Kerbin orbiting a star; unlocks interplanetary design constraints.
