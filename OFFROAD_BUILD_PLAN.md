# Switchback | Multiplayer off-road game

**Build brief for Claude Code** · Desktop browser · Apple M3 MacBook Air as the reference laptop

## Start here

Read this file and existing repository instructions. Inspect the working tree and preserve unrelated changes. If the directory is empty, initialise the project here. Implement working software in milestone order. Start with M0 and M1 in the first session. If the user asks for the full build, continue through M5 as far as the available tools allow. Keep the game runnable between milestones.

At each milestone run the relevant tests, inspect the running game, fix regressions and update `PROGRESS.md`. Record completed checks, untested hardware, exact commands, measured results and the next concrete task. On resumption, verify the recorded state before continuing. When a real device or public host is unavailable, finish local work and mark that check pending. Never present estimates as benchmark results. Do not purchase services, publish publicly or commit secrets without authorisation.

## The first expedition

Two friends open the same invite link, choose callsigns and drive out of a pine-covered valley in separate 4×4s. A distant red lookout tower marks the summit. At the creek they can take the long gravel switchbacks or risk a muddy shortcut. One truck loses traction. Its driver requests a tow. The other finds firm ground and pulls it free. They reach the tower together and see their time and recoveries.

**First release** — one memorable 1,024 × 1,024 m valley, one original short-wheelbase 4×4 in several colours, private rooms for 2–4 friends, solo practice and a repeatable 5–10 minute expedition. Make the ridge visible from camp, then reveal the valley from above on the final turn. Give friends room to drive side by side.

**Priorities in order** — responsive handling, stable shared physics, sustained frame pacing, readable trails, visual detail, map size. Defer accounts, economy, permanent worlds, full soil simulation, mobile controls and eight-player rooms until this drive works.

## Implementation choices

Use a single TypeScript workspace with one lockfile. Default to pnpm, strict TypeScript, Vite, Three.js, Rapier 3D WASM, Node.js and Colyseus over WebSockets. Use Vitest for logic and Playwright for browser flows. Check installed APIs, pin compatible versions and document the runtime. Keep existing equivalent tooling where practical.

| Location | Responsibility |
| --- | --- |
| `apps/client` | Browser startup, renderer, chase camera, input, HUD, prediction, remote interpolation and terrain worker |
| `apps/server` | Room lifecycle, fixed simulation clock, authoritative contacts, recovery, checkpoints and snapshots |
| `packages/sim` | Headless Rapier world, vehicle tuning, controls, forces, state capture and reset |
| `packages/world` | Seeded terrain samples, surface IDs, trail splines, static collider descriptions and map version |
| `packages/protocol` | Validated messages, units, limits, sequence numbers and compatibility checks |
| `tests` and `bench` | Physics fixtures, scripted drives, multi-client tests, benchmark route and JSON reports |

Keep the simulation free of DOM and Three.js imports. Initialise Rapier once per runtime. Use metres, seconds, kilograms, Y up and a documented forward axis. Use one physics world per room. Solo practice runs the same simulation locally. A renderer swap must leave handling unchanged.

## Delivery sequence

### M0 · Establish a measured baseline

- Provide root commands for `pnpm dev` (client and server), `pnpm check` (types, lint and unit tests), `pnpm build`, `pnpm test:e2e` and `pnpm bench`. Explain browser installation and environment variables in the README. Each command must perform real work.
- Render a lit test track with a metre grid, ramps and a row of offset bumps. Show backend, frame interval and physics steps in an F3 overlay. Start with Three.js WebGPURenderer, await initialisation, report the actual backend and expose a forced WebGL 2 test mode. Show a clear recovery screen if neither starts.
- Use a fixed 1/60 s simulation step with an accumulator. Interpolate visual poses between steps. Cap client catch-up at five steps, record dropped time and resynchronise after a hidden tab resumes. Monitor server backlog independently.

**Pass** — a clean install starts locally. A production build opens on the available backend. Forced fallback renders the track where supported. A headless test advances exactly 600 ticks in ten simulated seconds at 30, 60 and 120 render FPS.

### M1 · Make one truck enjoyable to drive

Build a recognisable original truck from reusable geometry. Include independent wheel transforms, arches, cabin glass, bumper, spare tyre and working brake lights. Use a compound chassis collider with a low centre of mass. Start with Rapier's raycast vehicle controller, four driven wheels and front steering. Exclude the chassis from wheel queries. Update controls and suspension before stepping the physics world, then read wheel contact and pose for visuals.

Begin around 1,650 kg, 2.6 m wheelbase, 0.42 m tyre radius and 0.32 m total suspension travel. Treat these as tuning inputs. Set the resting ride height on a level pad. Tune damping on a drop test, then traction on a climb. Limit steering with speed, smooth keyboard input and let gravity cause rollback. Low range trades speed for wheel force. Reduce grip and increase rolling resistance on mud. Model the creek as shallow water with extra drag.

| Input | Action |
| --- | --- |
| W / S | Throttle / brake, then reverse once nearly stopped |
| A / D and Space | Steering and handbrake |
| L and C | Toggle low range and camera distance |
| Hold R for two seconds | Recover to the last safe checkpoint |
| G and X | Request or accept a tow and release it |
| F3 | Toggle diagnostics including wheel contact and suspension travel |

Clear held inputs on blur. Use a damped chase camera with obstacle checks, speed-dependent look-ahead and a stable horizon. Keep the uphill trail visible. Show speed in km/h, gear range and a discreet recovery hint.

**Pass** — drive a figure eight, stop, reverse and recover from a rollover. Check less than 0.25 m drift over ten seconds parked on level ground, a 20° dry climb in low range, visibly independent suspension over staggered bumps and longer braking distance on mud from the same speed. Log the tests and save a driving screenshot. Compare identical tick-indexed inputs across render rates.

### M2 · Drive together before expanding the scenery

Create a private room, copy an invite link and join in another browser context without an account. Assign distinct safe spawn pads, colours and labels. Support a late join, a 15-second reconnect window and a clean room-full message. Keep the room alive when the creator leaves and dispose it after the final reconnect window expires.

1. Exchange protocol version, map version, seed, tuning hash and current server tick. Reject incompatible clients with a reload prompt.
2. Sample controls each simulation tick. Batch two numbered input frames per send at roughly 30 Hz. Include throttle, brake, steer, handbrake and range. Send discrete actions with unique IDs. Validate limits, ownership and ordering. Bound queued input and neutralise stale controls after 250 ms.
3. Simulate on the server at 60 Hz. Send one coherent snapshot every third tick with server tick, last processed input per driver, poses, linear and angular velocities, drivetrain state, checkpoint progress and tow state. Use one replication path for vehicle motion. Never accept a client pose as truth.
4. Predict the local truck immediately. Restore authoritative state, discard acknowledged inputs and replay the remaining bounded history. Smooth small visual corrections and snap on recovery. Interpolate other trucks about 100 ms behind server time. Freeze after a short extrapolation limit. Use server results for vehicle impacts and towing. During coupled motion reduce prediction if corrections oscillate.
5. Instrument round trip time, snapshot age, queued bytes, correction distance and missed ticks. Avoid sending stale snapshots into a growing socket queue.

**Pass** — two independent sessions join by link, collide, separate, reconnect and see the same checkpoint results. Exercise four clients for 15 minutes. Simulate 100 ms round trip with ±20 ms jitter. On a clear straight trail aim for p95 local correction below 0.5 m, excluding resets and impacts. Record failures separately. Verify a fifth join is refused and abandoned trucks stop safely.

### M3 · Build the valley and stream it smoothly

Author a route spine through camp, creek, fork, switchbacks, saddle and lookout. Use a seed for surrounding terrain and vegetation. Carve trails into the height field before placing trees. Reserve clear corridors, spawn pads and passing bays. Make both routes converge before the next mandatory checkpoint.

- Divide the initial map into 8 × 8 chunks of 128 m. Sample a shared global grid with 1 m spacing near vehicles. Adjacent chunks must share identical edge heights and triangle orientation. Keep collision independent of visual detail. Start with all server terrain colliders resident if measured cost permits.
- Generate typed arrays in a worker and transfer buffers. Prioritise nearby chunks and prefetch along velocity. Keep the previous detail level visible until the replacement is ready. Use 1, 2 and 4 m visual spacing, stitched boundaries and hysteresis. Block entry into missing collision terrain. Test driving in opposite directions.
- Use warm late-afternoon light, cool distant ridges, darker wet ground and restrained fog. Cluster pines by slope and altitude. Instance vegetation by chunk, species and detail level. Use simple trunk colliders only where they affect driving. Add tyre dust, splashes and fading cosmetic tracks with bounded pools.
- Use original or licensed assets. Record asset sources and licences. Preserve a playable procedural fallback. Avoid fullscreen effects that obscure the terrain.

**Pass** — compare server and client heights at seams and trail junctions including triangle interiors. Drive across every internal boundary and repeat the route three times. Check for wheel pops, holes, disappearing terrain, stalled frames and increasing live resource counts. Capture camp, creek and summit views on both available backends.

### M4 · Finish the cooperative expedition

Add a compact room lobby, ready state and shared start. Lock the expedition roster at departure. Late joiners can help immediately and enter the next timed run. Track ordered checkpoints per driver on the server. Finish when all remaining roster members reach the lookout. Remove departed drivers after the reconnect window. Cancel the timed run if the roster empties. Show elapsed time, recoveries and a replay button. Keep solo completion possible.

For the first winch, allow one consenting pair within 12 m with a clear line between bumper anchors. Show the target name and acceptance prompt. Apply equal and opposite tension at the anchors only when taut. Cap force and reel speed, damp separating motion and release on obstruction, reset, disconnect or excessive separation. Never teleport the towed truck. Draw cable sag locally. Prevent double attachment and allow either player to release.

**Pass** — pull a bogged truck onto dry gravel, release under load and repeat after reconnecting. Test a blocked cable, declined request and recovery during towing. Complete both routes, finish together, replay in the same room and verify that previous progress has cleared.

### M5 · Profile and deliver a playable internet build

Build a repeatable 120-second camera replay through dense forest, creek spray and the summit panorama. Pair it with a separate scripted simulation drive. Benchmark production builds with fixed quality, a 30-second warm-up and three measured runs. Include a 20-minute sustained session on the M3 Air to expose heat-related slowdowns. Compare the first and final five minutes. Keep the browser foregrounded.

| Initial engineering target | How to measure |
| --- | --- |
| M3 Air, medium preset, 1600 × 900 internal pixels | Aim for 60 FPS, median at least 58 FPS, p95 frame interval ≤20 ms and p99 ≤33.4 ms |
| Frame stalls | Count frames over 50 ms, aim for at most one per measured two-minute run |
| Four-player server | p95 simulation step ≤8 ms, p99 below 16.67 ms, no accumulating tick debt |
| Initial load | ≤15 MB compressed to first drive, ≤8 seconds on a cold 25 Mbps connection with 50 ms round trip |
| Resource use | After warm-up, repeated laps must return to a bounded chunk, geometry, texture and collider count |

These are targets. Save raw JSON with commit, browser, OS, hardware, power mode, backend, resolution, preset and player count. Report GPU timings only when supported. Label CPU submission time separately. A headless test verifies behaviour and cannot certify laptop GPU performance.

**Optimisation order**

1. Profile the slowest section. Halve resolution temporarily to distinguish pixel cost from CPU or geometry cost. Capture CPU traces and GPU timings where available.
2. Cap internal pixel count on Retina displays. Reduce shadow distance, grass density and reflections before sacrificing terrain readability. Offer Low, Medium and High plus optional dynamic resolution with hysteresis. Disable adaptation for comparisons.
3. Cull chunks before individual objects, batch repeated meshes, reuse hot-loop objects and limit main-thread upload work per frame. Dispose evicted GPU resources and physics handles. Share materials and cache immutable assets.
4. Prefer portable Three.js materials and TSL. Introduce WebGPU compute or custom WGSL only for a measured bottleneck with a working fallback. Keep visual particles independent of authoritative physics. Avoid per-frame GPU readbacks. Compare results on identical routes before retaining complexity.

**Internet release checklist**

- Provide a local production preview and Docker configuration. Serve static assets and the room service behind one HTTPS origin with secure WebSocket upgrades. Configure allowed origins, proxy timeouts, message limits and health checks. Keep private invite tokens out of logs. Document that in-memory rooms end on server restart.
- Add `.env.example`, deployment instructions, rollback steps and a troubleshooting section for blank canvas, blocked WebSockets and incompatible map versions. Keep development-only controls out of public builds.
- On an authorised host, verify the invite from a second machine on a different network. Check that the URL contains no localhost address, both players can steer simultaneously and one can reconnect after a network interruption. Record the browsers tested. Test Safari and Chromium on macOS plus a friend's Windows browser when available.
- Deliver a README with exact run commands, controls, invite flow, benchmark reproduction, known issues and links to test reports. Clearly separate locally verified, internet verified and pending checks.

## Expansion after the first successful expedition

| Next experiment | Evidence required before expanding further |
| --- | --- |
| 4 × 4 km valley with a second biome | Bounded memory, stable streaming at top speed and four widely separated players |
| Eight-player convoy | Repeat server, bandwidth, collision and frame tests with eight active vehicles |
| Persistent mud | Try one 32 × 32 m test patch with server-owned displacement, bounded updates and late-join reconstruction. Verify tyre contact matches visible ruts |
| Longer journeys | Add weather, fuel and camps only after playtests identify useful route decisions |
| Larger regions | Test coordinate precision and streaming before adding world-origin shifts or region servers |

## Technical references

Check the API for the pinned version before implementing each subsystem.

- [Three.js WebGPU renderer and fallback](https://threejs.org/manual/pages/webgpurenderer)
- [MDN WebGPU API](https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API)
- [Rapier raycast vehicle controller](https://rapier.rs/javascript3d/classes/DynamicRayCastVehicleController.html)
- [Colyseus rooms and simulation lifecycle](https://docs.colyseus.io/room)

## Prompt to resume development

> Read OFFROAD_BUILD_PLAN.md and PROGRESS.md if present. Inspect the repo, run the latest working build and implement the next incomplete milestone. Test it, fix failures, update PROGRESS.md and tell me how to try it. Preserve all previous playable features. Flag any performance or multiplayer claims that still require real hardware or a second network.
