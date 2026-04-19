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

## Implemented (v0.3 realism + drama pass)

**Atmosphere & flight tension**
- Per-mission seeded wind model (`src/wind.js`): low-level trade drift, mid-tropospheric jet band (~10 km), short-timescale gusts, ±6 % density perturbation. Attenuates above ~40 km.
- Wind readout and drift arrow in HUD. Rotation is still fair between seeds but never identical.

**Structural stress & failure**
- Load integrator combining `dynP × sin²(AoA) + ω² + gust buffeting`. Each part has a stressTol (pods > engines > tanks > legs/decouplers > deployed chutes).
- Warn state at 78 % fuse → red strobe strip + `STRUCT` tag in HUD.
- ≥ 90 % fuse: random shimmy (angular buffeting) before break.
- Over the fuse: part rips off, becomes tumbling debris + spark spray. Pod rip = mission end.

**Landing UX**
- On-screen landing panel (radar alt, V↓, H-spd, tilt, suicide-burn distance + margin, contextual status).
- Surface-retrograde + prograde pips drawn at a fixed screen ring during descent.
- Touchdown grading (soft / firm / hard / crash) with dust burst proportional to speed and body.
- Status banner reports exact v↓, lateral, tilt, and crash reason.

**Map planning**
- Maneuver chain: active (N1) + queued (N2), with "↑ promote" to commit.
- Per-node burn-time estimate, start-burn cue (~dt − burnTime/2), queued Δv + absolute T+ time in sidebar.
- Closest approach evaluated on the *final* segment.
- Full SOI events drawn per segment.
- Flight HUD surfaces the next-burn countdown with color flip inside the start-burn window.

**Mission persistence**
- `serializeShipState` / `restoreShipState` in `save.js` capture position, velocity, attitude, per-part fuel, stage counter, maneuver chain, wind seed, heating, landing/SOI flags.
- Autosave fires on: launch ignition, stage fire, Mun SOI entry, landing, crash, and every 15 s of game time.
- On boot, if a persisted ship exists, the game drops straight into flight with a "Mission restored" toast.
- Recovery from hangar clears the persisted ship.

**World richness**
- Layered cloud bands for atmospheric bodies (1.1 / 2.8 / 6.8 km), drifting slowly.
- Sky is now a gradient + warm horizon glow near surface; per-body sky tint (Kerbin blue, airless bodies deep navy).
- Mun gains maria + crater-rim rings; Minmus gains icy veined rifts + frosted plains.

**Spectacle**
- Explosions: initial white flash, fireball, smoky tail, and secondary orange chunks that linger.
- Stage separation: sparks + larger yellow-tinted puff + small shake.
- "Perfect touchdown" flash callout for clean landings.

**Guidance without clutter**
- HUD warning line adds `STRUCT` when relevant.
- Landing panel auto-hides when not applicable.
- Stress strip only renders past 50 % load.
- Wind readout only appears ≥ 2 m/s.

## Carried forward (already strong, not rewritten)

- Per-tank fuel & crossfeed, torque-based rotation + SAS PD, aero weathervaning, reentry heating, multi-octave terrain, stage-separation momentum + debris craft, contracts + tech tree, patched-conic RK4 map prediction, altitude-driven camera zoom.

## Known stubs / shortcuts

- 2D in-plane only — no normal maneuver axis.
- Maneuver chain is capped at 2 (active + queued) for this pass.
- Structural model is scalar per ship (weakest-link); parts don't report per-part load or localized failure modes.
- Heating is still a single scalar with per-part heatTol fuses.
- Map trajectory still integrates ≤ 24 game-hours; ultra-long transfers re-predict every 5 s.
- No planes, fairings, radial/symmetry, resource mining, or full plasma surface-flux map.
- Cloud bands are geometric strips, not a volumetric layer; they don't cast shadows or react to wind.
- Landed-on-moon + refreshed: position is frozen in *inertial* world coords but primaryPos is reconciled each frame, so the ship rides its moon. Still worth keeping an eye on over very long warps.

## Next-best milestone

1. **Execute-node UI** — one click to arm the active node and auto-hold a pointable burn vector with dynamic throttle cutoff at Δv remaining ≤ 0.05 m/s.
2. **Real wind warnings** — ascent-profile coach (AoA * dynP cost readout, ideal pitch kick hint) so new players learn without reading docs.
3. **Per-part structural reporting** — highlight the stressed part in the side-on HUD silhouette so failures read clearly.
4. **Multi-node execution logging** — persist maneuver chain across refresh (data already survives; UI needs to show pending count).
5. **Proper solar system** with Kerbin orbiting a star; interplanetary design constraints.
6. **Weather events** — transient fronts, surface-level wind shear warnings on descent.
7. **Mission log / debrief screen** with apoapsis curves, fuel used, Δv remaining, landing quality, and recovery breakdown.
