# Switchback

## Quick start — drive the Himachal map

Install [Git](https://git-scm.com/downloads), [Node.js](https://nodejs.org/) 22.18 or newer, and [pnpm](https://pnpm.io/installation). Run these commands in a terminal. The map and vehicle models come with the clone.

```bash
git clone https://github.com/sarang997/himachal-4x4.git
cd himachal-4x4
pnpm install --frozen-lockfile
pnpm dev
```

Leave the terminal running and open [Himachal](http://localhost:5173/?map=himachal) in desktop Chrome. Choose a town and time, then press **Drive**. Press **N** for the route map. To stop the servers, press **Ctrl+C** in the terminal.

Himachal is single-player. For multiplayer, open [the valley](http://localhost:5173/) and choose **Drive with friends**. See [the journey to Himachal](#the-journey-to-himachal) for more controls.

## On the road in Himachal

| Manali · Morning in town | Jalori Pass · Forest bends |
| --- | --- |
| ![A 4×4 passing shops and hillside houses in Manali](docs/himachal/manali.jpg) | ![A mountain road curving through conifers at Jalori Pass](docs/himachal/jalori.jpg) |
| **Kullu · Rain by the river** | **Rohtang La · Snowbound pass** |
| ![Rain on the bridge beside the river in Kullu](docs/himachal/kullu.jpg) | ![A motorcycle ahead between high snowbanks at Rohtang La](docs/himachal/rohtang.jpg) |

## About Switchback

A multiplayer off-road game for desktop browsers. Up to four people drive one pine-covered valley from an invite link, with no account. They can race the clock from camp to the lookout, winch each other out of the mud, or join the buses and lorries on a mountain highway. Milestones M0 to M4 are done. See [PROGRESS.md](PROGRESS.md) for status and [OFFROAD_BUILD_PLAN.md](OFFROAD_BUILD_PLAN.md) for the full brief.

## The expedition

Camp is at the south end of a 1,024 m square valley and a red lookout tower marks the far end. After the creek the trail splits. The gravel switchbacks are 916 m to where the routes meet again. The muddy shortcut is 596 m, with three bogs that catch anyone who takes them slowly.

1. Everyone presses **Ready for a timed run**, or Enter. Alone, the button says **Start a timed run**.
2. All trucks line up at camp and start on the same count.
3. Pass the Creek, the Elbow and the Saddle in that order, then reach the Lookout. The clock stops when the last driver arrives.
4. The result shows the time and the recoveries. Press **Drive it again** to go again in the same drive.

The roster is fixed at the start. Someone who joins later appears near the last truck, can help straight away and is in the next run. A driver who leaves, or stays disconnected for more than 15 seconds, drops out of the run, and the others go on.

**Winching.** Get within 12 m of the other truck with nothing in between and press G. The other driver presses G to accept or X to decline. The cable reels in slowly and pulls both trucks equally, so a rescuer on gravel should drive away gently in low range while the stuck driver adds a little throttle. X lets go for either driver. The cable also lets go when something blocks it, when the trucks are more than 16 m apart, or when either one recovers or disconnects.

## The highway

Turn onto the tarmac just north of camp and you are on a two-lane mountain road, 1.6 km from one tunnel mouth to the other. It climbs 73 m through a village, over a steel bridge hung with prayer flags, and round hairpins with a dhaba, tea stalls, a temple and painted safety slogans. The two mouths join, so it can be driven round and round.

- **Twenty-two vehicles share it**: painted lorries, buses, shared taxis, cars, pickups and motorcycles. They keep left, slow for bends, queue behind each other and wait for you. Hit one and it reacts by its own weight, then goes back to its lane.
- **Everyone in a shared drive sees the same traffic.** The server runs it with everything else.
- **Tarmac has its own grip.** Trucks stop shorter, roll more easily, and leave rubber when a tyre slides.

## The journey to Himachal

A second map runs from Delhi to the high Himalaya: 43.5 × 59.7 km of real country with 36 roads, made from open map data. It has a build of its own and is not part of the valley build. It is for one driver, with no invite links and no timed run.

```bash
pnpm build:himachal
pnpm himachal
```

Then open http://127.0.0.1:4175. On the dev server the same map is at http://localhost:5173/?map=himachal.

- **Choose a town and an hour** on the opening card, then press **Drive**, or just press W. **Start somewhere else** at the top right brings the card back.
- **The world is smaller than the real one, but in proportion.** Mountains are 1:6, the plains are 1:16 from south to north, and heights are 1:5. The line at the top of the screen gives real figures: the next place in real kilometres, the real altitude, the hour and the temperature.
- **An hour at the wheel is twelve hours on the journey.** Night falls, showers wet the road, snow lies on the passes, meltwater freezes after dark, and tyres feel all of it.
- **N opens the route map.** Choose a town from the list or click it to see the way, the distance, the driving time and the highest point, then press **Drive there** to be told every turn. **V** shows or hides the small map in the corner.
- **Traffic keeps left**, overtakes, queues, stops at tea stalls, turns off at junctions and sometimes breaks down. It thins out at night.
- **You share the road** with flocks, cattle, yaks, mules, monkeys and people on foot. They get out of the way of a horn (H). Rocks come down below steep slopes, mostly in rain.
- **Signs are real:** kilometre stones count down to the next town, and boards name the roads ahead, in English and Hindi.

The other keys are the ones listed under [Controls](#controls), without the winch and the timed run. Holding R puts the truck back on the nearest road. The address can carry `?from=Kaza&hour=17` to set off from any town at any hour, and `&sky=100` to get the same weather each time.

### How the world is made

Heights, land cover, roads, rivers and towns are real. A script lays every road over the ground so that it can be driven, then packs everything into one file, `apps/client/public/worlds/himachal.world`, 3.7 MB compressed. Houses, trees, fields, signs and traffic are worked out from that file by code while you drive. Physics sees a window of 384 m that follows the truck, and the ground is drawn out to the horizon in squares that grow with distance.

You only need these steps to change the world. The first downloads the map data into `.cache/himachal` and needs a connection, and the others work from there:

```bash
node tools/himachal/fetch.ts
node tools/himachal/lay.ts
node tools/himachal/bake.ts
```

`node tools/himachal/robot.ts Delhi Manali` sends a robot along a route without graphics and lists every place where it had trouble. With no names it drives every road.

### Map credits and licences

The game shows these notices on the opening card, under **Map credits**. Keep them wherever this map goes.

| Data | Used for | Notice | Licence |
| --- | --- | --- | --- |
| Copernicus DEM GLO-90 | Heights | © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved | Free use with attribution, under the Copernicus DEM licence |
| ESA WorldCover 2021 v200 | Forest, farmland, bare ground | © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| OpenStreetMap | Roads, rivers, lakes, places | © OpenStreetMap contributors | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |

The roads, rivers, lakes and places inside `himachal.world` are a database derived from OpenStreetMap, and they are offered under the ODbL as well. Anyone who gets the game may take that data from the file, share it and change it under the same licence. [`packages/world/src/himachal/pack.ts`](packages/world/src/himachal/pack.ts) reads and writes the format, the scripts in `tools/himachal` show every change that was made, and [`LICENCE.txt`](apps/client/public/worlds/LICENCE.txt) travels with the file.

## Sound

Sound starts with your first click or key press. The speaker button at the top left, or M, turns it off, and the slider beside it sets the volume. Both are remembered.

Engines follow the real revs, load and gears of every truck and vehicle. Tyres sound different on gravel, grass, mud, water and tarmac. Everything has a place around you, dulls behind hills, shifts in pitch as it passes, and echoes in the valley and the tunnel. Birds, the creek, wind in the pines, temple bells and the dhaba's kitchen are where you would expect them.

All 99 sounds are worked out by code on your own computer while the game loads, so there is nothing to download. If that fails, the game runs in silence.

## Run it

You need Node 22.18 or newer and pnpm 12 (`npm install -g pnpm`). Without a global pnpm, put `npx pnpm@12.30.1` wherever these commands say `pnpm`.

```bash
pnpm install
pnpm dev
```

Open http://localhost:5173. `pnpm dev` starts the client there and the game server on port 2567.

To drive with someone, press **Drive with friends**, then **Copy invite link**. The link works for anyone who can reach the same address. Under `pnpm dev` that means other tabs and browsers on the same machine.

### Over the same Wi-Fi

```bash
pnpm build
pnpm wifi
```

This prints an address such as `http://192.168.1.20:4173`. Open it on every computer, including the one running the server, or the invite link will point at `localhost`. Anyone on the network can reach the game while it runs, so stop it with Ctrl+C when you finish. Browsers allow WebGPU only on https and localhost, so these drives use WebGL 2.

| Command | What it does |
| --- | --- |
| `pnpm check` | Types, lint, and the physics, networking and server tests |
| `pnpm build` | Production client and a single-file server |
| `pnpm preview` | Serves both production builds from one origin at http://127.0.0.1:4173 |
| `pnpm wifi` | The same production builds, open to other devices on your network |
| `pnpm build:himachal` | Production build of the journey map, kept apart in `dist-himachal` |
| `pnpm himachal` | Serves that build at http://127.0.0.1:4175 |
| `pnpm test:e2e` | Browser tests against a fresh production build |
| `pnpm bench` | Simulation and rendering benchmark, saved as JSON in `bench/reports` |
| `pnpm bench:crowd` | Frame times in a browser that shares its drive with three moving trucks |
| `pnpm bench:soak` | Four clients on a delayed connection, with dropped connections |
| `pnpm bench:expedition` | Two real browsers play a whole expedition, with a rescue. Takes about five minutes |

## Controls

| Input | Action |
| --- | --- |
| W / S or up / down | Throttle / brake, then reverse once nearly stopped |
| A / D or left / right | Steer |
| Space | Handbrake |
| Mouse | Click the view to capture the mouse, then look around. Esc releases it. Dragging works too |
| Mouse wheel | Zoom |
| C | Camera distance |
| L | Toggle low range, which engages at low speed |
| Hold R for two seconds | Recover to the last safe spot |
| G / X | Ask for or accept a winch / decline, cancel or let go |
| Enter | Ready for a timed run |
| H | Horn, for as long as you hold it. Everyone in the drive hears it |
| M | Sound on or off |
| F3 | Diagnostics: frame times, connection, truck positions, wheel contact and travel |

The view returns behind the truck once you have driven for a moment without moving the mouse. Add `?backend=webgl2` to the address to force the WebGL 2 renderer.

## How a shared drive works

The server runs the only simulation that counts, at 60 Hz, and sends every driver the same snapshot 20 times a second. Your own truck answers at once because your browser runs the same physics slightly ahead, then rewinds and replays when the server disagrees. Trucks near you are simulated locally so that contact feels solid. Distant ones are drawn about 100 ms in the past.

- An invite is `#join=ROOM.KEY`. Browsers never send that part of an address to a server, so keys stay out of access logs. The key travels only in the body of the join request.
- A dropped driver's seat is held for 15 seconds while the truck brakes to a stop. Reloading the page returns to the same seat.
- The drive outlives whoever started it and closes after the last seat is given up.
- A client with a different protocol, map, seed, tuning or ground is asked to reload. Each side builds the valley for itself, and the ground is compared by a checksum of every height.
- One-off requests, such as ready or winch, carry an id that only goes up, so a repeated or late one is never carried out twice.

## Browser tests

`pnpm test:e2e` builds and tests the valley first and then the journey, each on a server of its own. `pnpm exec playwright test --project=himachal`, or `--project=valley`, builds and tests only that one.

The tests use your installed Google Chrome. To use Playwright's own Chromium instead:

```bash
pnpm exec playwright install chromium
E2E_CHANNEL=bundled pnpm test:e2e
```

## Benchmarks

`pnpm bench` opens a Chrome window for about 40 seconds and drives up the valley at 1600 × 900. Keep that window in front and leave the machine otherwise idle.

The benchmark plays the game's sound as well, but sends it nowhere, so it stays quiet.

Below 20% battery Chrome's Energy Saver holds every page to 30 FPS. The benchmark uses its own throwaway profile with that setting off, and records the frame rate that an empty page reached. Players see 30 FPS too unless they turn Energy Saver off or plug in.

| Option | Default | Meaning |
| --- | --- | --- |
| `--seconds`, `--warmup` | 30, 5 | Measured and discarded time per run |
| `--runs` | 1 | Number of client runs |
| `--backend webgl2` | auto | Force the fallback renderer |
| `--route shortcut`, `--from`, `--to` | main, 0, end | Which trail to drive, in metres from its start |
| `--tour 3` | off | Drive the whole route up and down that many times at 12 times life speed, checking for missing ground and growing memory |
| `--route highway` | off | Drive the highway in traffic. `--way=-1` goes down instead of up, and `--from` is the metre to start at |
| `--uncapped` | off | Draw as fast as possible, to show how much is in hand |
| `--headless` | off | Run without a window |
| `--map proving-ground` | valley | Drive the M1 test track |
| `--sim-only` | off | Skip the browser |

The M5 acceptance procedure is `pnpm bench --seconds 120 --warmup 30 --runs 3`. The 15-minute multiplayer run is `pnpm bench:soak --seconds 900 --drop 45`; `--rtt` and `--jitter` set the connection, 100 and 20 ms by default.

## Environment variables

| Variable | Default | Used by |
| --- | --- | --- |
| `SERVER_PORT` | 2567 | Game server port under `pnpm dev` |
| `PORT` | 2567, or 4173 under `pnpm preview` | Server port |
| `HOST` | 127.0.0.1 | Server bind address |
| `CLIENT_DIR` | unset | Directory of built client files for the server to serve |
| `MAX_ROOMS` | 50 | Drives that one server will run at once |
| `MAP` | valley | Map that the server runs, or `proving-ground` for tests |
| `BUILD_DIR` | dist | Where builds go, so that tests never replace a build people are playing |
| `E2E_CHANNEL` | chrome | Browser for tests and benchmarks, or `bundled` |
| `E2E_PORT` | 4174 | Port for browser tests. The journey uses the one two above it |

## Layout and conventions

| Location | Contents |
| --- | --- |
| `packages/world` | Seeded terrain, trails, the highway and what stands beside it, surfaces, props and gates |
| `packages/sim` | Headless Rapier world, truck, tyres, drivetrain, winch, traffic, tuning and scripted drivers |
| `packages/netcode` | Authoritative host, expedition and towing rules, prediction, interpolation and message encoding, free of any network library |
| `packages/protocol` | Versions, invites and validated messages |
| `apps/client` | Renderer, camera, input, session and HUD |
| `apps/client/src/valley` | The valley's streamed ground, forest, rocks, grass, creek and landmarks |
| `packages/world/src/himachal` | The journey's world file, and the ground, roads, plants, houses and street life worked out from it |
| `packages/sim/src/journey` | The window that physics sees, traffic on a network of roads, weather, and a robot driver |
| `apps/client/src/journey` | The journey's streamed ground, sky, weather, plants, towns, rivers and lamps |
| `apps/client/src/audio` | Sounds made by code, the mixer, and the voices of trucks, traffic and the valley |
| `apps/server` | Rooms, health endpoint and static files |
| `tools/truck` | Blender scripts that model, bake and export the truck |
| `tools/roadside` | Blender scripts that model the traffic, village, signs, bridge and animals, and the script that paints their shared texture |
| `tools/map` | `node tools/map/preview.ts out.png` draws the valley from above and prints route figures |
| `tools/himachal` | Scripts that fetch the map data, lay the roads and write the world file, and one that sends a robot along them |

Units are metres, seconds and kilograms. Y is up. A truck with zero yaw faces +Z, and positive yaw or steer turns left toward +X. Wheels are ordered front left, front right, rear left, rear right. Handling lives in [packages/sim/src/tuning.ts](packages/sim/src/tuning.ts).

## Art

All models, textures and sounds are original, so they carry no licences of others. The only third-party material is the map data of the journey, which is listed under [Map credits and licences](#map-credits-and-licences). The truck is modelled by script for this project, so it can be rebuilt with Blender 5.2, which is needed only to change the model:

```bash
blender -b --factory-startup -P tools/truck/build.py
```

That writes `apps/client/public/models/truck.glb` and `truck-ao.webp`. If they fail to load, a simpler truck built in code takes their place.

The traffic and the roadside are made the same way. The first command paints the signs, slogans and lorry art, the second models everything:

```bash
node tools/roadside/atlas.mjs
```

```bash
blender -b --factory-startup -P tools/roadside/roadside.py
```

Those write `atlas.webp`, `traffic.glb` and `roadside.glb`. If they fail to load, plain shapes of the same size stand in. No vehicle copies a real make, and none carries a brand.

| Asset | Source |
| --- | --- |
| Valley shape, trails, creek, mountains | Seeded code in `packages/world/src/valley.ts` |
| Ground, foliage, cloud and sign textures | Drawn by code when the page loads |
| Trees, rocks, grass, tower, camp, gates, winch cable | Meshes built by code in `apps/client/src` |
| Truck model and its baked shading | `tools/truck`, original to this project |
| Highway, tarmac, lane markings, tunnel, power lines, birds | Seeded code in `packages/world/src/highway.ts` and `apps/client/src` |
| Traffic, village, dhaba, temple, bridge, signs, people, cows | `tools/roadside`, original to this project |
| Signs, slogans and lorry paintwork | Drawn by `tools/roadside/atlas.mjs`, original to this project |
| Shape of the land, roads, rivers and towns on the journey | Open map data, see [Map credits and licences](#map-credits-and-licences) |
| Houses, plants, fields, sky and weather on the journey | Built and drawn by code in `apps/client/src/journey` |
| Every sound | Synthesised by `apps/client/src/audio`, with no recordings |
