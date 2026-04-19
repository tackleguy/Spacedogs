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
| , .         | time warp − / + |
| M           | map view |
| B           | hangar (recovers + resets if landed/crashed) |
| F5 / F9     | save / quickload |

Mouse wheel zooms; drag pans the map.

## Implemented (vertical slice)

- Builder (VAB): part palette, stack assembly, click-to-add, click-to-cycle stage, shift-click delete, COM marker, live craft stats (mass, ΔV, TWR, Isp).
- Parts: pod, 3 tanks, 3 liquid engines, SRB, decoupler, parachute, landing legs, nose cone — data-driven.
- Tech tree (4 tiers) with science-gated unlocks.
- Flight scene: gravity, exponential atmosphere + drag, thrust/Isp interpolation between SL/Vac, fuel pool for liquids, per-SRB onboard fuel, decouplers, deployable parachutes, landing legs.
- Symplectic-Euler integrator with substeps; physics is stable through orbit + reentry.
- Time warp (1× → 100,000×) with safety clamps for atmosphere + active burn.
- Map view: patched-conic forward-integrated trajectory, apo/peri markers, SOI events, body labels, SOI rings, current orbit summary.
- Maneuver node (prograde only): adjustable Δv and time-of-burn, post-burn trajectory predictor.
- Contracts (7) auto-evaluated from mission stats; funds + science rewards.
- Save / autosave / wipe via localStorage.
- Recovery loop: land → hangar awards funds + resets mission.

## Known stubs / shortcuts (clean seams left in code)

- Fuel is a single shared pool across all liquid tanks, not per-tank cross-feed graphs.
- Per-stage ΔV uses a single-pool simulation; cosmetically right, conservatively low for true asparagus stagings.
- No per-part collision; ground contact uses COM distance to body center.
- No reaction-wheel torque physics; rotation is direct angular-rate input (SFS-style).
- No reentry heating damage — only `MAX Q` warning + camera shake.
- One maneuver node, prograde only (no normal / radial / multi-node chain).
- No interplanetary system: Mun and Minmus orbit Kerbin; no Sun yet.
- No radial part attachment, no symmetry, no fairings, no plane parts.
- Stage debris is decorative; doesn't physically interact.
- Touch UI present but only rotation pads + warp — throttle / stage on-screen could be richer.
- Trajectory prediction integrates ≤12 game-hours; long warps may outrun it (it auto-recomputes every 5s of game time).

## Next-best milestone

**Mun mission loop polish.** The bones exist — predict already shows SOI entry. To make the loop sing:

1. Per-stage ΔV that respects stage fuel separation (tank_groups divided by decouplers).
2. "Hold prograde / retrograde" SAS toggle so the player can warp through a transfer burn.
3. Maneuver-node Δv along normal/radial axes.
4. Persist `shipState` so Map → time-warp → return to flight is fully nondestructive across sessions.
5. Visual polish on landing — terrain noise on Mun + rover-camera-style closeup at touchdown.
