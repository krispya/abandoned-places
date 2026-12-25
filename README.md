# abandoned-places

[Play Abandoned Places](https://krispya.github.io/abandoned-places/) in a browser with WebGPU, on a computer or a phone.

You begin in the dark, already sliding, with only a speck of light far below. As it opens up you see where you are: head first in an office corridor that was built at a steep slant. It knocks you about harder and harder, then throws you out through the ceiling of an office. Click or tap on the way down to hear the air rush past, the knocks and the landing. Once you hit the carpet, look around or hold a movement control to get up sooner.

Click to take control. Move with WASD or the arrow keys, look with the mouse, and hold Shift to sprint. Press Escape to release the mouse.

On a phone, hold it upright and tap the scene once for sound. Touch anywhere to show the stick. Drag up to walk, down to back up, or sideways to turn. Reach the rim for full speed. Swipe with a second thumb to look around while the first keeps steering. Swipe with the turn to speed it up or against it to turn back.

To sprint, slide your movement thumb toward the dot above the stick. It expands into a runner. Hold there until it turns gold, then keep running until you lift that thumb.

Each visit generates a new layout. Share a layout by adding a seed to the URL, like [this office](https://krispya.github.io/abandoned-places/?seed=47). Add `&memory=1` to start at the first copy of the office or `&memory=14` to start where only the chair and clock remain.

## Finding the wings

Follow the brighter white ceiling panels beyond the first few rooms. They lead toward a large waiting room and then to the first attempts at remembering the office. The idle actor heads for these landmarks too, but can take different turns and explore side rooms each time, even on the same seed.

Try [the waiting room](https://krispya.github.io/abandoned-places/?seed=47&wing=waiting) and walk forward. A second floor of columns and ceiling lights briefly shows through the room. Crossing new ground brings the visions back, especially in open spaces. Standing still or pacing over the same patch lets them fade.

After the yellow doorway, keep going past the room with the flashing lights. The maze opens into high halls on the way to [the dome](https://krispya.github.io/abandoned-places/?seed=47&wing=dome). Watch the figure as you walk around it.

## The blue doorway

Once you enter the last copy, the same room stretches away in every direction. Blue light spills from one doorway onto the white carpet. Through it you can see a child’s desk on the left and a familiar clock on the right. Walk through or leave the controls alone for the idle actor to find it. Once you’re inside, a wall takes the place of the entrance. Turn left to see the rain on the window.

Use [the bedroom shortcut](https://krispya.github.io/abandoned-places/?bedroom) to start at child height. Click or tap for sound. Leave the controls alone and the child will walk over to the window and watch the rain. After 12 seconds the latch clicks and the door opens onto the upstairs landing. At the far end, yellow light spills onto the runner. You can see the larger office through the doorway and walk in at the same child height. The lights in the next room switch on and off, and its exits lead into a fresh maze.

The bedroom adapts Jorge Andres's [Child's room (day) - House - Room](https://sketchfab.com/3d-models/childs-room-day-house-room-058be6d2c1094a258099179f6a244564) from Sketchfab under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), retrieved via [Objaverse](https://huggingface.co/datasets/allenai/objaverse). The Blender adaptation uses the sight lines of the starting office. The same school chair and clock appear alongside a child’s writing desk, drawings and toys. The night lighting is baked into a shared texture. The window shader animates drops on the glass. The sound at the window loops a filtered excerpt of YostPeter's [Gentle Rain from Window](https://freesound.org/people/YostPeter/sounds/523405/) ([CC0](https://creativecommons.org/publicdomain/zero/1.0/)).

## Idle walks

Leave the controls alone and the character lies dazed for a moment, pushes up onto their hands and knees, rests, and then stands. They stroll a little way round the room looking at what is in it, then back up at the hole they fell through, and go over to the doorway. Once they have seen the room outside change they walk out, and take 7 seconds to reach their usual pace. Press or touch anything and they get up at once. Direct room previews start looking around after 2 seconds. There the character's gaze moves slowly at first, then their turns and footsteps ease up to full speed over 2.5 seconds. They glance at some objects in passing, often leaving them off-center, and step aside to study others from a different angle.

Click, touch the screen, move or look to take over where they are. After you've used the controls, the character waits for 7 seconds of inactivity and resumes exploring at their usual pace.

The director responds to the rooms and the lights. Tension slows the walk and sharpens turns. Interest draws the character closer to objects and holds their gaze. Mystery encourages detours and longer looks into adjoining spaces. Fear interrupts an inspection. If it persists, the actor can break into a run on clear ground, slow for corners and catch their breath. The repeating bare rooms build fear on their own.

They also run for its own sake. In a large room or down a long hallway, with little to look at and nothing to worry about, the urge builds up and they jog for a few seconds. They ease off for corners, doorways and stairs, when they are out of breath, and when something catches their eye or the lights go. High tension, interest or mystery keeps them walking, so `game.direct({ tension: 0, interest: 0, mystery: 0 })` brings on more of it.

The director can also pick out a point of interest. The more interest there is, the longer the actor watches it and the sooner they look back. Above 0.6 they stop for it, and at full interest they never look away. When a lamp or a heap of shopping carts starts to fall nearby, the director points to it until it has come down.

During development, try a cue in the browser console while the character is exploring. Each value runs from 0 to 1. This cue raises tension and mystery for 12 seconds while interest follows the scene.

```js
game.direct({ tension: 0.9, mystery: 0.8 }, 12)
```

Try `game.direct({ fear: 1 }, 8)` for a sustained scare. Use `game.direct({ point: { x: 2, y: 1, z: -4 } }, 10)` to have a place in the maze watched, in metres. It holds full interest unless the cue also gives `interest`, and only counts while it is in view. Use `game.direction()` to read the current values. Each cue replaces the last. Omit the duration to hold a cue or call `game.direct()` to release it. In a headless world the same commands are available through `directorActions(world).direct` and `world.get(Direction)`.

## Sound

Footsteps blend recordings with a synthesized scuff and thud. The floor underfoot and the pace of the walk select the recording. The lights, footsteps and air in the ducts share the room's reflections, which change with the floor finish, room dimensions and ceiling height.

Audio starts on the first click or tap. On iPhones with audio session support, the game uses media volume even in Silent Mode. Each floor loads one small mono MP3 on first contact. The synthesized footsteps play on their own until the recording is ready.

`carpet.mp3` and `linoleum.mp3` in `public/assets/audio` each contain six walking takes and four heavier takes in 300 ms slots. They were trimmed, filtered and levelled from [mlsulli's carpet footsteps](https://freesound.org/people/mlsulli/sounds/234855/) and SpliceSound's sneakers on tile at a [slow pace](https://freesound.org/people/SpliceSound/sounds/170506/) and a [run](https://freesound.org/people/SpliceSound/sounds/170505/). All three recordings are [CC0](https://creativecommons.org/publicdomain/zero/1.0/).

The shopping carts are recordings played by their own motion. The physics decides when one knocks into something, where and how hard, and only the hardest knock is heard. A light touch is a single clink. A cart that lands hard gets a clatter with a heavy footfall slowed down underneath. Wires rattle softly for as long as any are moving. `carts.mp3` holds twelve clinks, five clatters and three rattles, loaded when there are carts nearby. They were cut, filtered and levelled from qubodup's [taking and parking a shopping cart](https://freesound.org/people/qubodup/sounds/185123/) and Soundscape_Leuphana's [getting a shopping cart](https://freesound.org/people/Soundscape_Leuphana/sounds/209978/) and [shopping cart being removed](https://freesound.org/people/Soundscape_Leuphana/sounds/209746/). All three are [CC0](https://creativecommons.org/publicdomain/zero/1.0/).

The station announcements are spoken by [Piper](https://github.com/OHF-Voice/piper1-gpl)'s `en_US-ljspeech-medium` voice, trained on the public-domain LJ Speech recordings, and made with `scripts/announcements.py`.

Each maze has one television, usually one wing beyond the office. Follow the sound to the next opening. It fades over the last 16 metres of its 48-metre path through the maze. The signal gets clearer as you round each corner.

The TV shuffles three public-domain clips from the Prelinger Archives. Each plays once per cycle, with no immediate repeats between cycles.

- Masked cyclists in [_One Got Fat_](https://archive.org/details/OneGotFa1963) (Interlude Films, 1963, 02:19–03:03)
- A singing queen and a dancing dragon in [_A Touch of Magic_](https://archive.org/details/TouchofM1961) (MPO Television Films, 1961, 01:58–02:42)
- A queue of paper figures in [_All About Polymorphics_](https://archive.org/details/AllAboutPolymorphics) (Thompson Ramo Wooldridge, 1959, 00:48–01:32)

The mono soundtrack loads within earshot. The muted 320 × 240 picture and a track of average frame colors load closer to the set. All three follow the audio clock. Within their respective ranges, they preload the next clip during the final four seconds of the current one. The muffled sound through walls and the clearer sound coming around corners travel separately, with delays based on the lengths of their paths.

## Lighting

Light from the TV follows the average color of each film frame. Each light probe stores how much of the dark room it can see through the doorways, so the reflected light and haze can change color without tracing the room again. A soft patch on the carpet follows the angle from the set through each opening.

Every ceiling panel is an area light. When a stretch of floor loads, the game lists for each cell the panels that can reach it. With each panel it lists the walls, doorways and pillars that light could meet on its way to the cell. A pixel reads the list for the cell it is in, so it tests only those. A panel that no part of the cell can see is left off. Both tiers read the same lists, and a change to the floor rebuilds only the cells near it. `src/frontends/webgpu/light-lists.ts` writes the lists and `listedLight` in `shaders/shadows.wgsl` reads them, so the two have to pack a word the same way.

Furniture casts soft shadows from a depth atlas with one view for each panel near the camera. A second map, sixteen times coarser, holds the least depth near each place in the atlas. A surface with nothing between it and its panel finds that out in one lookup. Each pixel turns its shadow samples by its own angle, which trades the banding of a fixed pattern for fine grain.

## Figures and stones

The two scans are Miss Umataka, a clay figure from Japan ([CC0](https://creativecommons.org/publicdomain/zero/1.0/)), and a cast of the Pudicitia, KAS199 in the collection of [SMK](https://open.smk.dk), the National Gallery of Denmark (public domain). `node scripts/figure-forms.mjs` brings the distance fields made from them into `public/assets/figure`, halves them for a phone and packs both to about half the bytes.

The stones in `public/assets/stones` are packed by `node scripts/bake-stones.mjs` from [ambientCG](https://ambientcg.com) materials, all CC0: Marble009, Marble012, Marble016, Marble026, Onyx002, Granite005A and Plaster001.

The hall and the figure are too much work for a pass with four samples a pixel. On a computer they are worked out beforehand, once for each pixel, and the multisampled pass draws the same shapes with the result laid on them. `shaders/dome/laid.wgsl` does the laying on. At 2560 × 1440 on a Mac this took the slowest moment from 5 frames a second to 60.

## Quality tiers

A computer draws the full picture: every pixel up to 1440p, multisampled. A phone or tablet starts on the mobile tier, sized on an iPhone. It draws the scene at a fraction of the screen without multisampling, and the temporal path of [@pmndrs/upscaler](https://github.com/pmndrs/upscaler) brings it up to size and smooths its edges, with cheaper shadows. Four samples a pixel, with the floating-point targets the scene draws to, made the scene pass ten times slower on an iPhone's GPU.

The upscaler's core is vendored in `vendor/upscaler` from v0.6.1, so the game can change it. Its display-size passes are drawn as fullscreen triangles here instead of dispatched as compute passes, which an iPhone's GPU does about a fifth faster. `vendor/upscaler/README.md` lists every change and what was measured.

On the mobile tier each image is re-encoded on the GPU as it arrives, with [gputex](https://www.npmjs.com/package/gputex), into ASTC blocks the phone samples directly: a quarter of the memory, from the same JPEGs. The bigger copies are fetched and encoded by a worker with a GPU device of its own, a tile at a time, so no frame waits on them. A device without ASTC keeps its images as decoded.

While it runs, a governor moves along a ladder of sizes. It starts with the scene at the size of the page's own pixels, drops a step as soon as frames arrive late, and climbs when the time the GPU spends on a frame shows room for more. Safari reports a whole refresh of GPU time for every frame, so there it climbs after half a minute of smooth frames instead. Safari also goes on handing out frames on time while its GPU falls behind, and the picture then trails the hand by a tenth of a second with no frame late. So the governor also drops a step when a frame's work comes back more than three refreshes after it was sent. A step that had to be left is tried again after twice as long each time, up to several minutes. The last steps shrink the display buffer as well as the scene.

Add `?quality=full` or `?quality=mobile` to the URL to pick a tier yourself, and `?upscaling=spatial` to try the upscaler's spatial path on the mobile tier. `?passes=compute` runs the upscaler's display-size passes as compute passes, the way the published package does. `?stats` shows a line of frame times, the GPU time, how far behind the GPU is running and the governor's step, for reading on a phone. The tiers are defined in `src/frontends/webgpu/quality.ts`.

## Streaming

The game starts the way a film does on a phone: a short wait, then it plays, and the picture sharpens as the rest arrives. About 1.4 MB is fetched before the first frame, where it used to be 24 MB.

Every image comes in three sizes, 256 pixels across, half size and whole, and every model's geometry is packed with [meshoptimizer](https://meshoptimizer.org) into a file a seventh the size of its glTF, with a coarse copy beside the big ones. `src/stream/manifest.ts` lists every file with its sizes and a mark that changes when the file does. Before anything is fetched an image is drawn as its mean colour, and a model is only its bounds.

`src/frontends/webgpu/streaming.ts` works out how long the walk is to each loaded cell, through doorways and round walls, and asks for what stands there: whole images within two cells, half size within seven and the smallest beyond. `src/stream/scheduler.ts` decides what to fetch next, as a video player picks its next piece and its bit rate. It measures the line from what arrives, fetches first what is reached soonest, takes the biggest copy that can arrive in time, and leaves an image as it is when a bigger one would take more than eight seconds. The first frame waits only for the smallest copies of what is within five seconds' walk.

When things go wrong the game goes on with what it has:

- A room still waiting for the first copy of its surfaces or of what stands in it has its lights off. They come on when it is ready, and nobody sees a room of flat colour.
- A sharper image comes into focus over most of a second.
- A fetch that fails is tried again after a wait that doubles each time. After four failures a room stops waiting for that file and lights without it. Lights that have come on stay on.
- A connection that goes silent, as when a phone loses its signal, is given up after ten seconds and asked for again.
- When the line slows down, a big copy already on its way is dropped if it would take too long and something else has no copy at all.
- With the line down, a floor, wall or ceiling that has none of its own images is drawn as the nearest one that has. The maze repeats what it has shown, in rooms of the shape they always had, and takes on its own look again when the line is back.
- What was fetched is kept in the browser's Cache Storage under its marked address. A second visit fetches none of it again.
- Images take up a set amount of memory on the GPU, 512 MB on a computer and 96 MB on a phone. Where the images wanted would take more, the furthest from the walker are drawn from smaller copies, made from the ones held. The whole ones come back out of what the browser kept.

After adding or changing an image or a model, run `node scripts/shrink-assets.mjs` and then `node scripts/pack-assets.mjs`. The first writes the half-size images, and saves any image over 5 MB again at a quality that cannot be told apart in the game. The second writes the smallest ones, packs the models and rewrites the manifest. Both need `sips`, which comes with macOS, and the first needs `cjpeg` and `djpeg` for an image that big (`brew install jpeg-turbo`).

## Project Architecture

This project uses [Vite](https://vitejs.dev/) as the bundler for fast development and optimized production builds.

- `src/frontends/webgpu/main.ts` starts the browser game
- `tests/` contains your test files
- Static assets can be placed in the `public` folder

## Libraries

The following libraries are used - checkout the linked docs to learn more

- [Vite](https://vitejs.dev/) - Next generation frontend tooling

## Tools

- [Oxlint](https://oxc.rs/docs/guide/usage/linter) - A fast linter for JavaScript and TypeScript
- [Prettier](https://prettier.io/) - Opinionated code formatter

## Development Commands

- `pnpm install` to install the dependencies
- `pnpm run dev` to run the development server and preview the app with live updates
- `pnpm run build` to build the app into the `dist` folder
- `node --test tests/*.test.ts` to run the tests

## Deployment

Pushes to `main` run the type checker and tests, then build and publish `dist` to GitHub Pages. You can also run [the deployment workflow](https://github.com/krispya/abandoned-places/actions/workflows/pages.yml) manually.
