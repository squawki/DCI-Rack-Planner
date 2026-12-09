# DCI Rack Planner

A single-page tool for planning a server rack in the browser: place equipment by the unit, record
what each device does, check the power draw on both feeds and the weight on the floor, then export
the plan as a file and print it as a document.

No build step, no dependencies, no server. Open `index.html` and it runs.

![The planner with the example rack loaded](docs/demo.png)

## Two ways to use it

**On the site.** <https://datacentreinfo.com/tools/rack-planner/> runs the current build in any
browser. Nothing to install, and the plan is kept in that browser.

**From this repository.** The tool is four files with no build step and no dependencies:
`index.html`, `tokens.css`, `rack-planner.css` and `rack-planner.js`. Take them from the repository
(Code, then Download ZIP, or open a file and use Raw) and open `index.html` in a browser. It runs
from disk, and the plan is saved in the browser exactly as it is on the site.

## What it does

- **Rack elevation.** Units are counted from the bottom, as on the rail. Drag from the palette or
  press Enter to drop a device into the next free space. Racks run from a 6U wall cabinet to a 48U
  full rack; quarter and half racks are in the list.
- **Equipment.** Each device records a name, function, make, model, serial, draw in watts, weight,
  height in units and its ports. Anything the palette does not cover can be added as a custom item,
  and it stays in the palette for the rest of the plan.
- **Power.** Two feeds, A and B, each with its own circuit rating: single-phase 230 V from 6 A to
  63 A, three-phase 400 V from 16 A to 400 A. Each PDU carries the share of a device's draw on its
  own leads, so a dual-corded server shows half on each; the meter also reports what a side would
  carry if the other failed, which is the number a feed is sized on. Load is measured against 80
  per cent of the circuit rating, the continuous figure a circuit is designed to hold.
- **Weight.** Totalled in kilograms and per square metre over a 600 × 1200 mm footprint, with a
  warning when the upper half of the rack is heavier than the lower half.
- **Cables.** Ports take a type and patching two ports records the far end, the cable, its length
  and a label. A patch panel has a front and a rear at the same position, so a run through it is
  recorded as the lead in and the lead out.
- **Mounting.** A PDU or vertical manager can be mounted on the left or right of the frame instead
  of in the units. Devices mounted that way are listed above the rack so they can always be found
  again.
- **Notes.** Racks and devices take timestamped notes with a name, and each note can be removed.
- **Print.** Printing produces a document: rack elevation, feed meters, the device table and the
  patch list. The toolbar, palette, inspector and guidance are left off the page; blanking plates
  are counted rather than listed.
- **Export.** JSON keeps the whole plan for re-import. The two CSV exports are for a spreadsheet:
  one for equipment, one for cables.

## Where the plan lives

The working copy is kept in this browser's local storage, under the key `dc-rack-planner-v1`.
Nothing is uploaded, there is no account and there is no analytics on the page. Export writes a JSON
file wherever downloads go; import reads one back from disk. Clearing site data removes the plan, so
export anything worth keeping.

## File format

`Export JSON` writes `{ format, version, exported, active, racks, links, types }`. `active` is the id of
the rack that was open, so a multi-rack plan reopens where it was left. A trimmed export:

```json
{
  "format": "dc-rack-planner",
  "version": 2,
  "exported": "2026-12-07T09:12:44.310Z",
  "racks": [
    {
      "id": "rack-1",
      "name": "Rack A1",
      "u": 42,
      "amps": 32,
      "phases": 3,
      "volts": 400,
      "notes": [
        { "id": "n-1", "text": "Access via loading bay 2, 08:00-17:00", "who": "JF", "at": "2026-12-07T08:32:00.000Z" }
      ],
      "devices": [
        {
          "id": "d-1",
          "type": "server-2u",
          "u": 13,
          "size": 2,
          "name": "esx-01",
          "fn": "Hypervisor",
          "make": "Dell",
          "model": "R650",
          "serial": "7XK2M43",
          "watts": 420,
          "kg": 22,
          "feeds": "ab",
          "colour": "#3d7fbf",
          "ports": [
            { "id": "p-1", "name": "eth0", "type": "RJ45 1G", "face": "front", "prefix": "eth0", "pair": null }
          ],
          "notes": []
        }
      ]
    }
  ],
  "links": [
    {
      "id": "l-1",
      "a": { "d": "d-1", "p": "p-1" },
      "b": { "d": "d-9", "p": "p-4" },
      "ext": "",
      "type": "Cat6A",
      "length": 3,
      "label": "A1-U13-P01"
    }
  ],
  "types": {}
}
```

Notes on the fields:

- A rack's circuit is three numbers, not a string: `amps`, `phases` (1 or 3) and `volts`. 32 A
  three-phase is `32 / 3 / 400`.
- `feeds` is `a`, `b`, `ab` or `none`, and describes which supplies the device has.
- `mount` is `rack`, `left` or `right`, and defaults to `rack` on import.
- `colour` is absent unless the device's colour was changed.
- A link joins two ports by `{ d: deviceId, p: portId }`. `b` is `null` when the run leaves the rack
  to the outside world, in which case `ext` holds the far end as text.
- `types` holds custom item definitions added to the palette, so an import can rebuild them.

`format` must equal `dc-rack-planner` for an import to be accepted; anything else is rejected rather
than guessed at. Unknown fields are ignored, values are coerced and clamped on import (`size` to
1-10U, rack height to 4-60U), and `version` is written but not currently enforced.

## Keyboard

| Key | Action |
| --- | --- |
| `↑` `↓` | Move the selected device one unit, when the rack has focus |
| `Delete` or `Backspace` | Remove the selected device |
| `Enter` or `Space` | Drop the focused palette item into the next free space |
| `Ctrl`/`Cmd` + `Z` | Undo |
| `Ctrl`/`Cmd` + `Shift` + `Z`, or `Ctrl`/`Cmd` + `Y` | Redo |
| `Esc` | Deselect, or clear the find box |

## Licence

Licensed under the [Functional Source License, Version 1.1, Apache 2.0
future](LICENSE), FSL-1.1-Apache-2.0.

This is **not** an open-source licence, and the tool is not offered under open-source terms. You may
use, copy, modify and redistribute it for any purpose other than a competing product. Personal use,
internal business use, teaching, research and consulting for someone who already holds a licence are
all permitted. A competing use is making the tool available to others in a commercial product or
service that substitutes for this software, for the directory it runs on, or that offers substantially
the same functionality. Copies must carry the licence and the copyright notice, and no trademark
rights are granted.

The version published now may also be used under Apache 2.0 from 9 December 2028, and each later
version converts two years after its own release.

Contributions are welcome and, if accepted, are licensed to the author under the same terms so they
can be published on the site.
