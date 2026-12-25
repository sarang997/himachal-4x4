# Progress

Last updated 25 December 2026. **M0 to M4 are complete, and so are the highway, traffic and sound. The map of Himachal, from Delhi to Spiti, can be played from start to end in a build of its own.**

| Milestone | State |
| --- | --- |
| M0 Measured baseline | Done |
| M1 One truck | Done, then rebuilt with realistic physics and a modelled truck |
| M2 Drive together | Done |
| M3 Valley and streaming | Done |
| M4 Expedition and winch | Done |
| Highway, traffic and sound, added at the user's request | Done |
| Himachal map, added at the user's request | Playable, see below for its known faults |
| M5 Profile and deliver | Not started |

Everything below was run on an Apple M3 with 16 GB, macOS (Darwin 27.3), Node 26.4 and installed Google Chrome.

## Himachal map

A build of its own: `pnpm build:himachal`, then `pnpm himachal`, at http://127.0.0.1:4175. On the dev server it is `http://localhost:5173/?map=himachal`, with `&from=Manali` or another town to start elsewhere. The playable build on port 4173 does not have it. [README.md](README.md#the-journey-to-himachal) says what it is and how it is made.

| Part | State |
| --- | --- |
| Land, 36 roads, rivers and towns from real map data, 43.5 x 59.7 km | Done |
| Ground streamed out to the horizon, tunnels, bridges | Done |
| Plants, fields, towns, rivers, roadside | Done |
| Traffic that overtakes, queues, turns off and breaks down | Done |
| Hours, weather, wet and icy roads, lightning, lamps that light the road | Done, seen in pictures |
| Start card with towns and hours, map credits on it, trip line with real distances | Done |
| Animals and people on the road: flocks with a shepherd and dog, cattle, yaks, mules, monkeys, dogs, people | Done, seen in pictures by day and night. How they move has only been judged from stills |
| Rockfalls, metro, birds, smoke, paragliders | Done, seen in pictures, except the birds |
| 6,499 signs with real names and distances, in English and Hindi | Done, seen in pictures. 4 of 113 ways into a junction have no board |
| Sounds of the journey: weather, rivers, birds, animals, bells, towns, trains, thunder after its flash | Done, measured, never listened to |
| Route map (N), directions to a destination, small map (V) | Done, tried out in Chrome |

### Driving times

Measured on 25 December with robots, without graphics. They keep to the left lane and to a sensible speed, on roads without other vehicles. Every road was driven both ways in pieces of about 6 km, starting anew at each piece.

| Route | Length in the game | There | Back | Trouble on the way |
| --- | --- | --- | --- | --- |
| Delhi to Manali | 61.4 km | 43.9 min for 59.8 km | 43.8 min for 60.0 km | None. One piece each way was cut off, because the time for the test was up |
| Manali to Kaza over Rohtang and Kunzum | 27.3 km | 37.2 min | 36.6 min | One hard jolt, sample 3008 on the way down |
| Narkanda to Kaza through Kinnaur | 45.7 km | 47.1 min | 46.5 min | Tipped over twice on fallen rocks, which this robot did not look out for |
| Chandigarh to Aut through Shimla | 51.4 km | 59.8 min | 59.7 min | None |
| Mandi to McLeod Ganj | 18.9 km | 19.8 min | 19.6 min | None |
| Kasol to Manikaran | 5.0 km | 5.5 min | 5.3 min | None |
| Atal, Naggar, Kibber, Koksar, Sangla and Kalpa roads | 34.7 km | 36.7 min | 35.4 min | Tipped over once on the Sangla road, probably on fallen rocks |
| The 24 trails | 52.3 km | 100.6 min | 93.6 min | None |
| **All 36 roads once** | **295 km driven** | **5.8 h** | **5.7 h** | |

- **Fallen rocks:** a robot that does look out for them drove the Sangla road both ways and 6 of the 8 pieces of the Kinnaur road each way, without getting stuck or tipping over. The free lane is wide enough.
- **Snow, ice and rain:** a robot that slows down as people do got through the Sangla road and most of Rohtang to Kaza in snow, the same part of Rohtang to Kaza on ice, and the Atal and Kibber roads in rain. It never got stuck, and tipped over once, near sample 2480 of the Atal road in rain. Snow makes the Sangla road take 9.3 minutes, where a dry one takes 6.5. A robot that drove on snow as if the road were dry slid off it.
- The whole map with traffic has not been driven by robots. Parts of it have.

### Frame times

1600 × 900 with everything running. The target is 60 frames a second on this laptop.

| Place | Backend | Median | p95 / p99 / worst | Main thread p95 / p99 | Conditions |
| --- | --- | --- | --- | --- | --- |
| Panipat | WebGPU | 16.7 ms | 16.7 / 16.8 / 16.8 ms | 4.0 / 4.5 ms | Four lanes, 10:00 |
| Shimla | WebGPU | 16.7 ms | 16.8 / 16.8 / 16.8 ms | 4.4 / 6.8 ms | Rain at 21:00 |
| Kullu | WebGPU | 16.7 ms | 16.7 / 16.8 / 16.8 ms | 5.2 / 7.2 ms | 11:00 |
| Kaza | WebGPU | 16.7 ms | 16.8 / 16.8 / 16.8 ms | 4.0 / 4.6 ms | 12:00 |
| Shimla | WebGL 2 | 16.7 ms | 50.0 / 50.0 / 83.4 ms | 18.9 / 24.6 ms | Rain at 21:00, 12 s |
| Kullu | WebGL 2 | 16.7 ms | 33.4 / 50.1 / 50.1 ms | 14.2 / 15.7 ms | 11:00, 12 s |

Measured on the final code with `node bench/himachal.mjs --seconds 15` in Chrome on an M3 MacBook Air, on 25 December at 16:24. None of the 3,596 WebGPU frames came late. These are short runs of a robot driving with everything on, and not the M5 acceptance runs of two minutes.

**WebGL 2 misses the target.** It averaged 44 frames a second in Shimla and 40 in Kullu, with 12 frames over 50 ms in 24 seconds. It is the fallback for browsers without WebGPU.

**On a busy computer it is less smooth.** Half an hour earlier, with other heavy jobs running (load 60 at the start, 26 at the end), the same places had the same median, but p99 went up to 33.4 ms, and in a minute four frames took 50 to 67 ms.

A frame has 163 to 221 draw calls and 1.4 to 1.8 million triangles. The program uses 427 to 438 MB, and the graphics card 340 to 357 MB. Eight jumps from town to town across the whole map, from Delhi to Kaza and Dharamshala, left both level: 432 to 497 MB and 337 to 359 MB. A jump itself holds the picture for up to 0.35 s.

**Download:** 18.8 MB, because the server sends its files as they are. Compressed with gzip they are 9.9 MB, and the limit for M5 is 15 MB, so whoever hosts the game has to compress them.

### Measured

- World file: 10.3 MB, 3.71 MB compressed. The budget is 3.8 MB, and a test holds it there. Worst height error 0.050 m.
- Traffic without graphics, six regions for 3 to 4 minutes each and three of them again after a repair: no vehicles overlapped, nobody was held up for more than 30 s, 0.26 to 0.36 ms a step. The robot driving through it got stuck up to twice in three minutes.
- Mean temperatures over 40 days with one seed, before dawn and in the afternoon: Delhi 19 and 29 °C, Shimla 8 and 15, Manali 8 and 15, Rohtang La −5 and 1, Kaza −2 and 6.
- A soaked road is dry enough to grip again after 84 s in the sun at noon, and after 198 s at night.
- **Rolling over:** until 25 December a truck that tipped over at speed on a slope could be flung up to 15 m into the air, spinning seven times a second. A wheel's probe that ran along the slope "found" ground up to 200 m away, and pushed with a lever as long as that. The valley uses the same code, so it could happen there too. In 272 tip-overs at 55 and 90 km/h on all 36 roads it happened 69 times before the repair in `ground.ts`, and not once after it. `tests/sim/rollover.test.ts` watches over it.

### Tests

`tests/sim/journey-*.test.ts` and `tests/client/journey.test.ts` cover the world file, the window that physics sees, weather, traffic, starting places and the trip line. `tests/e2e/himachal.spec.ts` plays the production build.

Last full run, on 25 December between 16:19 and 16:30, on the final code:

- Types and lint are clean, and all 258 unit tests pass.
- The 3 browser tests of the journey pass in 43 s.
- The 21 browser tests of the valley and of multiplayer pass. The first run had one failure: sound could be heard before the first key in a browser that trusts the page. The game now stays silent by itself until then, and that test has passed three times in a row since.
- `tools/himachal/bake.ts` was run in a copy of the project and gave the same world file, byte for byte.

These tests need the computer to themselves. With three games running side by side, the valley's countdowns and time limits were missed, and tests failed that pass alone.

### Not verified

- **By a person.** Nobody has driven the journey for pleasure yet. Handling at motorway speed, the pace of day and night, and how busy the roads feel all need that.
- Frame rate over a long drive. The measurements above are 15 seconds each.
- The sound by ear. Loudness, pitch and delays were measured.
- Long drives through traffic, and the whole map in snow, on ice and in rain.
- Browsers other than Chrome, and computers other than this one.
- Whether the notices satisfy each owner of the map data. They are worded as noted when the data was fetched, and nobody has checked them against the licences since.

### Known faults

- **Lorries get stuck behind a truck that is parked in the lane.** Cars and jeeps pass it after about 20 s, but a lorry near Kullu stood behind it for 142 s, with everyone else behind the lorry. It stops too close to swing out.
- The bridge on the Shimla road between samples 1376 and 1381 bumps a slow truck when it is driven onto the edge of the deck.
- A road in heavy rain looks patchy from far away, with crisp edges between wet and dry.
- Animals always dodge the truck, so nobody has seen yet what hitting a cow looks like. White cows are lumpy from close up, and animals in the shade of a mountain seem to float a little.
- The rainbow is built, but has not been caught in a picture.
- The overhead train can only be seen from some way off, because its own viaduct hides it from the road.

## Checks passed

For the valley before the journey was joined to it: `pnpm check` (types, lint and 146 tests) and `pnpm test:e2e` (20 tests against a production build). The latest results are under [Himachal map](#himachal-map).

`pnpm bench:expedition` also passed with the highway, traffic and sound in place: two browsers, one rescue in 5.7 s, both home in 4:18.1 with no recoveries, worst correction 2.1 cm, no page errors.

### Highway and traffic

| Criterion | Result |
| --- | --- |
| Drive the whole road both ways, over the bridge and through the tunnel | Pass with no recoveries: 139 s up, 130 s down |
| Traffic flows for five simulated minutes without touching, stalling or cornering too fast | Pass. 22 vehicles, 31 km/h on average, 3.5 m/s² at most in a bend |
| Traffic stops behind a parked truck, then goes round it | Pass, 9 to 12 s after stopping |
| A crash trades momentum by weight | Pass. At about 55 km/h the truck lost 21 km/h to a car and 48 km/h to a bus. The bus gained 8 km/h |
| Everybody sees the same traffic at 100 ms ± 20 ms | Pass. p95 error 0.000 m, 0.114 m at worst. A struck car ends up in the same place on every screen |
| Snapshot with two trucks and all the traffic | 1,076 bytes |
| Nothing beside the road touches it or the trail | Pass for all 481 things, the closest 0.9 m from the tarmac |
| 50 km/h stop, gravel against tarmac | 13.2 m against 11.7 m |

### Sound

Everything was checked by measurement: levels, spectrograms of what the game really played, and tests. **Nobody has listened to it yet.**

| Criterion | Result |
| --- | --- |
| All 99 sounds are made with no bad samples, and loops join without a tick | Pass. About 2 s in the background, 27 MB in memory, nothing to download |
| Engines sound the right note for their revs | Pass at every speed and load of all five engines |
| Loudness while driving / standing at camp | -14 to -17 / about -22 LUFS |
| Loudest peak in any place recorded | -3.7 dBFS, so nothing clips |
| Pitch as a pickup passes a parked truck | 3.0% high coming, 2.9% low going |
| Horn reaches the other drivers for as long as it is held | Pass |
| No sound available | The game plays on in silence |
| Main-thread cost | 0.1 ms a frame at the median, 0.4 ms at p99 |

**A correction.** Tyre tracks were drawn facing down, so nobody could see them in the M3 and M4 builds. They now show, on tarmac too, and a test keeps them facing up.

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

### With the highway, traffic and sound

1600 × 900 in Chrome without a window, 60 Hz, one run each with a 5 s warm-up and the sound playing.

| Stretch | Backend | Seconds | Median | p95 / p99 / worst | Over 50 ms | Main thread p95 |
| --- | --- | --- | --- | --- | --- | --- |
| Highway in traffic, up | WebGPU | 18 | 59.9 FPS | 16.8 / 16.8 / 16.8 ms | 0 | 3.7 ms |
| Highway in traffic, down | WebGL 2 | 18 | 59.9 FPS | 16.8 / 16.8 / 16.8 ms | 0 | 4.4 ms |
| Four trucks online, camp | WebGPU | 16 | 60 FPS | 16.7 ms p95 | 0 | not measured |

- With the frame rate uncapped the highway drew a median of 435 FPS, so there is a lot in hand. Its p99 was 39 ms, because frames queue up and arrive in bursts when nothing paces them.
- Three laps of the trail at 12 times life speed: no holes, no recoveries, and 1,471, 1,494 and 1,495 geometries after each lap. GPU memory 144.2, 144.2 and 144.4 MB. One 250 ms hitch, in the first lap, most likely came from opening the sound device, which measured 217 ms on its own. That now happens behind the loading screen, and the first key press no longer costs a frame.
- Four scripted clients for 50 s at 100 ms ± 20 ms, with traffic: no ticks dropped, server step p95 1.6 ms, one connection cut and resumed.
- The compressed client is 5.6 MB. The target is 15 MB.

### At the end of M4

1600 × 900 in a visible Chrome window with vsync at 60 Hz, one run each with a 4 s warm-up. Solo runs follow a scripted driver up the valley.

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

- **The sound, by ear.** Levels, pitch and spectra were measured. Whether it is a pleasure to listen to needs a person, ideally with headphones.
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
- **Protocol 4.** Snapshots carry the tow, the traffic and each driver's horn, and joining compares a checksum of the ground.
- **The valley is generated, not downloaded.** Only + − × ÷ and square roots are used, so every engine builds bit-identical ground in about half a second.
- **All terrain colliders stay loaded.** The measured cost allows it, so nobody can drive into missing collision.
- **One set of rules for solo and shared runs.** `Expedition` runs inside the server's host and inside solo practice.
- **The roster locks when the countdown begins**, because that is when the trucks are placed. Someone who joins during those three seconds is a helper.
- **A driver can leave a run without leaving the drive.** The brief does not ask for it, but it is the only way for a group to abandon a run and start again.
- **Late joiners appear near the last truck in the run**, not at camp, so that they can help at once.
- **The winch is a stiff spring that only pulls**, capped at 20 kN. Beyond that the drum pays out cable. A rescuer on gravel grips to about 14 kN, so freeing a truck usually takes both drivers.
- **Two drivers who ask each other for a winch have agreed.**
- **Bogs only catch slow trucks.** Low range and gentle throttle get stuck. About 6 m/s and full throttle gets through.
- **Traffic runs on rails until something touches it.** A vehicle in its lane costs almost nothing. When a truck comes near or hits it, it becomes a real body, then finds its lane again.
- **The two tunnel mouths are one tunnel.** That makes an endless road out of a 1 km map, and hides the join in the dark.
- **Sounds are made, not recorded.** It keeps the download small and leaves no licences to track. They use plain Web Audio nodes, because the newer worklets need https and Wi-Fi drives use http.
- **TypeScript stays on 6.0** because typescript-eslint does not support 7 yet.

## Next task

Start M5: hosting, long acceptance runs, quality presets, other browsers, and a way to get back to camp or to a friend.
