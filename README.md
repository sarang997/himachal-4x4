# Switchback

A multiplayer off-road game for desktop browsers. Up to four people drive one pine-covered valley from an invite link, with no account. They can race the clock from camp to the lookout and winch each other out of the mud. Milestones M0 to M4 are done. See [PROGRESS.md](PROGRESS.md) for status and [OFFROAD_BUILD_PLAN.md](OFFROAD_BUILD_PLAN.md) for the full brief.

![One truck winching another out of deep mud](docs/winch.png)

## The expedition

Camp is at the south end of a 1,024 m square valley and a red lookout tower marks the far end. After the creek the trail splits. The gravel switchbacks are 916 m to where the routes meet again. The muddy shortcut is 596 m, with three bogs that catch anyone who takes them slowly.

1. Everyone presses **Ready for a timed run**, or Enter. Alone, the button says **Start a timed run**.
2. All trucks line up at camp and start on the same count.
3. Pass the Creek, the Elbow and the Saddle in that order, then reach the Lookout. The clock stops when the last driver arrives.
4. The result shows the time and the recoveries. Press **Drive it again** to go again in the same drive.

The roster is fixed at the start. Someone who joins later appears near the last truck, can help straight away and is in the next run. A driver who leaves, or stays disconnected for more than 15 seconds, drops out of the run, and the others go on.

**Winching.** Get within 12 m of the other truck with nothing in between and press G. The other driver presses G to accept or X to decline. The cable reels in slowly and pulls both trucks equally, so a rescuer on gravel should drive away gently in low range while the stuck driver adds a little throttle. X lets go for either driver. The cable also lets go when something blocks it, when the trucks are more than 16 m apart, or when either one recovers or disconnects.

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

The tests use your installed Google Chrome. To use Playwright's own Chromium instead:

```bash
pnpm exec playwright install chromium
E2E_CHANNEL=bundled pnpm test:e2e
```

## Benchmarks

`pnpm bench` opens a Chrome window for about 40 seconds and drives up the valley at 1600 × 900. Keep that window in front and leave the machine otherwise idle.

Below 20% battery Chrome's Energy Saver holds every page to 30 FPS. The benchmark uses its own throwaway profile with that setting off, and records the frame rate that an empty page reached. Players see 30 FPS too unless they turn Energy Saver off or plug in.

| Option | Default | Meaning |
| --- | --- | --- |
| `--seconds`, `--warmup` | 30, 5 | Measured and discarded time per run |
| `--runs` | 1 | Number of client runs |
| `--backend webgl2` | auto | Force the fallback renderer |
| `--route shortcut`, `--from`, `--to` | main, 0, end | Which trail to drive, in metres from its start |
| `--tour 3` | off | Drive the whole route up and down that many times at 12 times life speed, checking for missing ground and growing memory |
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
| `E2E_PORT` | 4174 | Port for browser tests |

## Layout and conventions

| Location | Contents |
| --- | --- |
| `packages/world` | Seeded terrain, trails, surfaces, props and gates |
| `packages/sim` | Headless Rapier world, truck, tyres, drivetrain, winch, tuning and scripted drivers |
| `packages/netcode` | Authoritative host, expedition and towing rules, prediction, interpolation and message encoding, free of any network library |
| `packages/protocol` | Versions, invites and validated messages |
| `apps/client` | Renderer, camera, input, session and HUD |
| `apps/client/src/valley` | The valley's streamed ground, forest, rocks, grass, creek and landmarks |
| `apps/server` | Rooms, health endpoint and static files |
| `tools/truck` | Blender scripts that model, bake and export the truck |
| `tools/map` | `node tools/map/preview.ts out.png` draws the valley from above and prints route figures |

Units are metres, seconds and kilograms. Y is up. A truck with zero yaw faces +Z, and positive yaw or steer turns left toward +X. Wheels are ordered front left, front right, rear left, rear right. Handling lives in [packages/sim/src/tuning.ts](packages/sim/src/tuning.ts).

## Art

Everything is original, with no third-party assets, so there are no asset licences to list. The truck is modelled by script for this project, so it can be rebuilt with Blender 5.2, which is needed only to change the model:

```bash
blender -b --factory-startup -P tools/truck/build.py
```

That writes `apps/client/public/models/truck.glb` and `truck-ao.webp`. If they fail to load, a simpler truck built in code takes their place.

| Asset | Source |
| --- | --- |
| Valley shape, trails, creek, mountains | Seeded code in `packages/world/src/valley.ts` |
| Ground, foliage, cloud and sign textures | Drawn by code when the page loads |
| Trees, rocks, grass, tower, camp, gates, winch cable | Meshes built by code in `apps/client/src` |
| Truck model and its baked shading | `tools/truck`, original to this project |
