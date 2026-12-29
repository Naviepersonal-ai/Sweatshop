# Office renderers

Both camera systems receive only the occupants of the current floor and use `seat % 20` for worker picking. A room or floor change clears the previous view’s movement paths, arrival state and selection. See the [shared contract](contract.md).

## Player and manager desks

Both views keep all 20 worker stations. The two extra desks along the south edge belong to Ellis on the left and the player on the right. The pixel scene uses `staffDesks` from `web/studio.js`. The Three.js scene uses `world.privateDesks`.

Clicking a desk calls `desk('boss')` or `desk('ellis')`. The player panel calls `sitAtDesk()` and `leaveDesk()` on the active renderer. A manual exit can call `stand()` to close the panel. Ellis’s desk opens Manager even when he is off the floor. Clicking Ellis himself calls `manager()`, which checks the equipped item.

## Pixel office

`web/studio.js` creates the original 1040 × 714 background, furnishings and five-by-four workstation grid. `web/sprites.js` draws employee poses and roster avatars. `web/office2d.js` tracks the manager, animated arrivals, collisions, click-to-walk paths, feedback bubbles, monitor focus and zoom. The starting point is in the south aisle. A worker’s visual movement never creates an activity event.

## Three.js office

The 3D world uses one unit per metre and positive Y up. The windows face north along negative Z. The floor spans X from −14 to 14 and Z from −10 to 10. Station centres are spaced 3.6 units apart. The character sits south of the desk facing the monitor. The keyboard surface is at approximately 0.78 units. The player begins near the south entrance.

| Module | Contract |
| --- | --- |
| `web/world.js` | `buildWorld(scene)` builds the city, office, 20 workstations, four clickable management areas and collision rectangles. Its update redraws monitor contents and lamps from the supplied workers. |
| `web/characters.js` | `createPeople(scene, world, patrol)` updates articulated characters, arrival paths, chair positions, name labels and activity poses. |
| `web/view3d.js` | `create3D(canvas, callbacks)` owns raycasting, first-person movement, overview framing, transitions, monitor focus, rendering and resource cleanup. |
| `web/main.js` | Selects the active renderer, passes the local floor and routes employee inspection, room visits, forms, keyboard shortcuts and native menu events. |

Scene callbacks report `select(seat)`, `nearest(seatOrNull)`, `area(id)` and `error(message)`. The `blocked()` callback protects open monitors, dialogs and text fields from game inputs. Neither canvas can issue provider commands. Switching between 2D and 3D disposes the old canvas and its listeners. Switching between first person and the overview reuses the same Three.js scene.

The 3D office uses WebGL 2. The 2D view is the lower-overhead default and fallback. All art and geometry are generated locally. The browser bundle contains its fonts and icons.
