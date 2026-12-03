# Theme files

A theme file changes the colors of Katraineo: the windows and panels, the board, the graph, and the evaluation of the
moves (the dots and the top moves). It can also choose a board and a stone style, and how the territory is shown. [`themes/forest.json`](themes/forest.json)
is an example to start from.

## Using a theme

* **Import:** *Settings* (<kbd>F8</kbd>) → *Appearance* → *Theme* → *Import…* and pick the `.json` file. Katraineo keeps a
  copy: in its data folder as `themes.json` (on the web version, in the browser's local storage), so the original can
  go. Importing a theme with the name of one imported before replaces it; *Remove* forgets the theme shown.
* **The themes folder (desktop):** put the file in the `themes` folder of the app's data folder, which the *Theme*
  setting names; Katraineo makes it on its first start. ↻ reads the folder again, without a restart. The data folder
  is `io.github.yongjer.katraineo`:
  * macOS: in `~/Library/Application Support/`.
  * Windows: in `%APPDATA%`.
  * Linux: in `~/.local/share/`.

Theme files are listed after *Dark*, *Light* and *System*, by name, and apply when you press *Apply*. Choosing one that
names a board or stone style, or how the territory is shown, chooses those too; you can change them afterwards.

## The format

```json
{
  "name": "Forest",
  "description": "Dark greens, a wood board and slate and shell stones.",
  "author": "you",
  "base": "dark",
  "board": "wood",
  "stones": "slate-shell",
  "colors": {
    "bg": "#1d2b24",
    "box": "#263a30",
    "board": "#c99a5b"
  },
  "eval": ["#6b2f8a", "#c8341f", "#e57b26", "#e8d33a", "#93c947", "#2a8f4e"]
}
```

Every key is optional:

| Key | What it is |
| --- | --- |
| `name` | What the *Theme* setting calls it (the file's name when there is none). Two themes cannot have the same name; the themes folder's come first. |
| `description`, `author` | For people reading the file; Katraineo does not show them. |
| `base` | `dark` (the default) or `light`: the built-in theme whose colors it starts from. Its colors are the ones it does not set. |
| `board` | A board style: `classic`, `wood`, `light` or `gray`. |
| `stones` | A stone style: `classic`, `slate-shell` or `flat`. |
| `territory` | How the expected territory is drawn: `blended`, `shaded`, `marks` or `blocks`. |
| `stoneMarks` | Which stones get a mark that says whose they are: `weak` (those expected to die), `all` or `none`. |
| `colors` | Colors by name, from the list below. |
| `eval` | Six colors for the evaluation of a move, from the worst mistake to the best move (the classes of *point loss threshold* in the teacher settings). They replace the normal colors while the theme is chosen; the colorblind-friendly palette stays as it is. |

### Colors

| Name | Where |
| --- | --- |
| `bg` | the window behind everything |
| `box`, `box-light` | panels and dialogs, and their borders and raised parts |
| `text`, `muted` | text, and quieter text (labels, hints) |
| `accent`, `accent-text`, `focus` | the yellow of active buttons; the accent as text; the ring around what has the keyboard's focus |
| `orange`, `danger`, `error-text` | warnings; destructive buttons; error messages |
| `score`, `winrate`, `points-lost` | the series of the graph and the stats |
| `graph-b`, `graph-w`, `graph-mid` | the graph's halves (Black ahead, White ahead) and its middle line |
| `tree-line` | the lines of the move tree |
| `viz-series`, `viz-context` | the charts of *Progress* |
| `board`, `board-approx` | the board, and the board under the text of hints |
| `board-line`, `board-coord` | the lines and the coordinates of the board |

A color is hex (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`), or `rgb()`, `rgba()`, `hsl()` or `hsla()` of numbers, such as
`rgb(30 40 50 / 80%)`. Names (`red`), `var()` and `url()` are not taken: a theme cannot load anything.

Keep text readable: `text` against `bg` and `box` needs a contrast of at least 4.5:1, and `muted` too, as it is used
for small text.

## When something is wrong

A file that is not a JSON object is left out. In one that is, what Katraineo does not understand (an unknown key or
color name, a value that is not a color, an `eval` list without six colors) is left out and the rest applies. Either
way the *KataGo log* (in the ☰ menu) says what and why, as lines that start with `Theme` and the file's name.
