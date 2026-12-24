# Progress

Last updated 24 December 2026. **M0 to M4 are complete. M5 is next.**

| Milestone | State |
| --- | --- |
| M0 Measured baseline | Done |
| M1 One truck | Done, then rebuilt with realistic physics and a modelled truck |
| M2 Drive together | Done |
| M3 Valley and streaming | Done |
| M4 Expedition and winch | Done |
| M5 Profile and deliver | Not started |

Everything below was run on an Apple M3 with 16 GB, macOS (Darwin 27.3), Node 26.4 and installed Google Chrome.

## Checks passed

`pnpm check` (types, lint and 122 tests), `pnpm test:e2e` (18 tests against a production build).

Both passed in full on the final code. Three browser tests had failed in earlier runs, all because of the tests themselves. In one, the scripted driver turned too fast and ran into the trees. The other two opened up to five full games in one browser, which is more than this laptop's graphics can draw (see "Not verified").

### M4 Expedition and winch

| Criterion | Result |
| --- | --- |
| Pull a bogged truck onto dry gravel | Pass at all three bogs: 5.3 to 6.6 s with both drivers helping, 10.4 kN at most |
| Release under load, by either driver | Pass at 7.4 kN, without a jump or a spin |
| Repeat after reconnecting | Pass over a simulated link at 100 ms ± 20 ms. The real-server test covers attaching and letting go when a driver drops, but not attaching again |
| Blocked cable, declined request, recovery during towing | Pass. Each one is refused or lets go, and says why |
| Complete both routes, finish together | Pass. Gravel 4:07, shortcut 3:42, by scripted drivers at up to 43 km/h |
| Replay in the same room with nothing left over | Pass, in simulation and in two real browsers |
| Solo completion | Pass |

`pnpm bench:expedition` plays the brief's whole story in two real Chrome windows. Tenzin sank 24 cm into the first bog, asked for a winch, and was on gravel 5.7 s after it attached. Both reached the lookout, in 4:17.6 with no recoveries, saw the same result and started again with clean sheets. The worst correction in either window was 2.1 cm.

| Towing over a delayed link, 100 ms ± 20 ms | Result |
| --- | --- |
| Correction while towing uphill, p95 / worst | 0.000 / 0.001 m |
| Longest step of the towed truck between ticks | 0.041 m |
| Cable length change while reeling | at most 0.6 m/s |

### M3 Valley and streaming

| Criterion | Result |
| --- | --- |
| Server and client heights agree at seams, junctions and inside triangles | 0.000 mm under wheels and 0.042 mm for bodies over 12,600 points. Browsers also compare a checksum of every height when they join |
| Drive across every internal boundary, both ways | 111 of 112 tile edges. The last is cliff or water along its whole length |
| Repeat the route three times | Three laps up and down in Chrome at 12 times life speed, with no recoveries |
| Holes and disappearing terrain | None. All 64 tiles were drawn in every frame, and the ground under the truck was always at full detail |
| Stalled frames | None over 50 ms |
| Live resource counts | 1,452, 1,464 and 1,464 geometries after each lap. GPU memory 94.46, 94.47 and 94.47 MB |
| Wheel pops | Hardest vertical jolt on a tile edge 31 m/s², which is ordinary bump travel |
| Captures on both backends | [Camp](docs/camp-webgpu.png), [creek](docs/creek-webgpu.png) and [summit](docs/summit-webgpu.png), and the same three with WebGL 2 ([camp](docs/camp-webgl2.png), [creek](docs/creek-webgl2.png), [summit](docs/summit-webgl2.png)) |

| The valley | |
| --- | --- |
| Main route | 2,446 m, steepest 10 m at 15.8% |
| Shortcut | 596 m, steepest 10 m at 21.8%, three bogs, against 916 m of gravel |
| Camp to lookout at up to 40 km/h | 4:05 |
| Trees / rocks | about 11,200 / 2,300 |
| Page ready | 1.6 to 4.8 s on this machine |

### M2 Drive together

| Criterion | Result |
| --- | --- |
| Two sessions join by link, collide, separate, reconnect and see the same checkpoint results | Pass in two real Chrome contexts |
| p95 local correction on a clear straight at 100 ms ± 20 ms, under 0.5 m | 0.000 m in the simulated link, see the long run below for a real one |
| Fifth join refused | Pass, with a clear message |
| Abandoned truck stops safely | Stops and holds within 6 s from over 43 km/h |
| Late join, 15 s reconnect window, creator leaving, room closing | Pass against a real server |
| Incompatible client | Asked to reload |
| Four clients for 15 minutes | Pass, 901 s: all 19 cut connections resumed, none lost |

The 15-minute run used four scripted clients through a proxy that added 100 ms of round trip with ±20 ms of jitter, and cut a connection about every 45 seconds. Between them they drove 21 km.

| Measure | 15 minutes | 50 s repeat at the end of M2 |
| --- | --- | --- |
| Round trip measured, p50 / p95 | 102 / 115 ms | 101 / 115 ms |
| Correction driving alone, p95 / p99 / worst | 0.0004 / 0.006 / 0.106 m | 0 / 0 / 0.002 m |
| Correction near other trucks, p95 / p99 / worst | 0.000 / 0.017 / 0.068 m | 0.000 / 0.032 / 0.053 m |
| Connections cut / resumed | 19 / 19 | 1 / 1 |
| Late snapshots per client | 91 to 114 of about 17,970 | 9 to 38 of about 1,010 |
| Full resyncs per client | 4 to 5 | 0 |
| Server step p95 | 1.29 ms | 1.43 ms |
| Server ticks dropped | 9 of about 54,000 | 0 |

The long run started before the last physics change, which lets the truck roll to a stop off the throttle in high range. The 50-second repeat covers that change.

### M1 One truck, with the new physics

| Measure | Result |
| --- | --- |
| 0 to 50 / 0 to 80 km/h | 3.5 s / 7.6 s |
| Stop from 36 km/h, gravel against mud | 6.9 m against 11.9 m |
| 20° and 30° climbs in low range from a standstill | 4.1 s and 5.5 s |
| Descent off the throttle, low against high range | 8.7 against 27.0 km/h |
| Turning circle, across the path of the truck's centre | 7.9 m |
| Body roll in a 60 km/h lane change | 5.7° |
| Left to right suspension difference on bumps | 20.6 cm |
| Parked drift over 10 s, and handbrake creep on 20° | 0.000 m |
| Figure eight / full lap | 27.2 s / 78.1 s |
| Same inputs at 30, 60 and 120 FPS | Bit-identical |

## Benchmark

1600 × 900 in a visible Chrome window with vsync at 60 Hz, one run each with a 4 s warm-up. Solo runs follow a scripted driver up the valley. All four ran on the final game code.

| Stretch | Backend | Seconds | Median | p95 / p99 | Over 50 ms | Main thread p95 |
| --- | --- | --- | --- | --- | --- | --- |
| Camp to the creek | WebGPU | 25 | 59.9 FPS | 17.6 / 17.7 ms | 0 | 4.0 ms |
| Summit approach | WebGPU | 14 | 59.9 FPS | 17.7 / 17.8 ms | 0 | 4.4 ms |
| Shortcut | WebGL 2 | 16 | 59.9 FPS | 17.4 / 17.7 ms | 0 | 4.7 ms |
| Four trucks online, camp | WebGPU | 16 | 59.9 FPS | 17.5 / 17.7 ms | 0 | not measured |
| M5 target | | 120 | at least 58 | 20 / 33.4 ms | at most 1 | none set |

- Four trucks on both routes cost the simulation 0.09 ms a tick at the median and 0.16 / 0.21 ms at p95 / p99, with every collider in the valley loaded. The budget is 16.7 ms.
- Four scripted clients for 50 s at 100 ms ± 20 ms: correction p99 0.008 m alone and 0.059 m near others, 0.067 m at worst. One connection cut and resumed. Server step p95 1.7 ms, no ticks dropped.
- The compressed client is 3.7 MB with gzip, of which the truck is 1.7 MB. The target is 15 MB.

These are short runs with the frame rate capped by the display. They show no trouble, but they are not the M5 acceptance runs of two minutes, three times over.

**Chrome's Energy Saver** holds every page to 30 FPS below 20% battery. An empty page showed the same limit. The benchmark now switches it off in its own profile, but players on a low battery will see 30 FPS.

## Not verified

- **Play between two machines.** Every network test ran on this computer, with delay added by a proxy. Nothing has been deployed.
- Safari, Firefox and Windows browsers.
- **The expedition with people.** Every run so far was driven by scripts. Whether 4 minutes at 40 km/h becomes the brief's 5 to 10 with real drivers, and whether the bogs and the winch feel right, needs friends to try it.
- **Slower graphics.** With other apps running, three games in one browser held 60 FPS on this laptop. Five starved it: the fifth never finished loading until the others were closed, and then took 0.3 s. A computer with much weaker graphics could be just as slow to start with one game. Quality presets are part of M5.
- The 15-minute, four-client run has not been repeated on the valley. The 50-second one has.
- The three-lap streaming drive was made just before the winch and the expedition panel were added. The streaming code has not changed since.
- Handling feel. The figures match what a light diesel 4×4 should do, but a person needs to drive it.
- GPU time, heat and battery. The 20-minute session belongs to M5.
- Overload. With about eight games drawing at once on this laptop, the server dropped hundreds of ticks and joining became slow. It recovers, but a public server needs its own machine.
- Packet loss. The proxy adds delay and jitter, and WebSockets hide loss as further delay.

## Decisions worth knowing

- **The tyres, springs and drivetrain are our own.** Rapier handles collisions only. Each tick probes the ground, then integrates tyres, struts, wheels and engine in six short substeps.
- **Forces, not impulses.** Suspension force is spread over Rapier's solver steps the way gravity is. As an impulse it made parked trucks creep uphill.
- **Trees share one collider per 40 m tile**, because Rapier's step cost grows with collider count. An empty step fell from 57 to 10 µs.
- **Mild stability control** brakes one front wheel in high range above 6 m/s. The handbrake and low range switch it off.
- **Prediction replays the whole nearby scene.** Trucks within about 14 m are simulated in your browser too, which is what makes contact feel solid.
- **Inputs are stamped with the tick they are for.** The client's clock leans by up to 5% to keep them arriving about two ticks early.
- **Protocol 3.** Snapshots now carry the tow, and joining compares a checksum of the ground.
- **The valley is generated, not downloaded.** Only + − × ÷ and square roots are used, so every engine builds bit-identical ground in about half a second.
- **All terrain colliders stay loaded.** The measured cost allows it, so nobody can drive into missing collision.
- **One set of rules for solo and shared runs.** `Expedition` runs inside the server's host and inside solo practice.
- **The roster locks when the countdown begins**, because that is when the trucks are placed. Someone who joins during those three seconds is a helper.
- **A driver can leave a run without leaving the drive.** The brief does not ask for it, but it is the only way for a group to abandon a run and start again.
- **Late joiners appear near the last truck in the run**, not at camp, so that they can help at once.
- **The winch is a stiff spring that only pulls**, capped at 20 kN. Beyond that the drum pays out cable. A rescuer on gravel grips to about 14 kN, so freeing a truck usually takes both drivers.
- **Two drivers who ask each other for a winch have agreed.**
- **Bogs only catch slow trucks.** Low range and gentle throttle get stuck. About 6 m/s and full throttle gets through.
- **TypeScript stays on 6.0** because typescript-eslint does not support 7 yet.

## Next task

Start M5: long acceptance runs, quality presets, sound, and delivery.
